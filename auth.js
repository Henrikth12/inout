// In/Out — autentifikation: adgangskoder (scrypt) og session-cookie med mailadresse.

import crypto from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DATA_DIR } from './db.js';

export const COOKIE_NAME = 'inout_session';
const SESSION_MAX_AGE_MS = 12 * 60 * 60 * 1000; // 12 timer
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;

/* ------------------------------------------------------------- hemmelighed */

function loadSecret() {
  const file = join(DATA_DIR, 'session.key');
  if (existsSync(file)) return readFileSync(file, 'utf8').trim();
  const secret = crypto.randomBytes(32).toString('hex');
  writeFileSync(file, secret, { mode: 0o600 });
  return secret;
}

const SECRET = loadSecret();

/* -------------------------------------------------------------- adgangskode */

export function hashPassword(password) {
  const N = 16384;
  const r = 8;
  const p = 1;
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export function verifyPassword(password, stored) {
  if (!stored || typeof password !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  try {
    const salt = Buffer.from(saltB64, 'base64url');
    const expected = Buffer.from(hashB64, 'base64url');
    const actual = crypto.scryptSync(password, salt, expected.length, { N: +N, r: +r, p: +p });
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function passwordProblem(password) {
  if (typeof password !== 'string' || password.length < 8) return 'Adgangskoden skal være på mindst 8 tegn.';
  if (password.length > 200) return 'Adgangskoden er for lang.';
  return null;
}

/* --------------------------------------------------------- opsættelseskode */

/**
 * Kort kode, som skal indtastes, når den første adgangskode sættes.
 *
 * Bogstaverne er valgt, så ingen ligner hinanden (0/O, 1/I/L) — koden skal
 * kunne læses og tastes fra en skærm. Otte tegn giver 32^8 muligheder, som
 * sammen med låsningen efter fem forsøg gør gætning uinteressant.
 */
export function generateSetupCode() {
  const alphabet = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (const byte of bytes) code += alphabet[byte % alphabet.length];
  return code;
}

/** Sammenligning i konstant tid, så koden ikke kan gættes ad gangen. */
export function safeEqual(a, b) {
  const left = Buffer.from(String(a ?? ''));
  const right = Buffer.from(String(b ?? ''));
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

/* ------------------------------------------------ nulstillingskode (6 cifre) */

/**
 * En 6-cifret kode, som sendes til mailadressen ved nulstilling.
 *
 * Koden er kort, så den må aldrig ligge i klartekst i databasen. Den gemmes
 * som en salted hash, og der er kun fem forsøg — desuden udløber koden
 * efter 15 minutter.
 */
export function generateResetCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

/** Tilfældigt salt til hver kode. */
export function generateSalt() {
  return crypto.randomBytes(16).toString('base64url');
}

/** Hash af koden med sit eget salt. */
export function hashResetCode(code, salt) {
  return crypto.createHash('sha256').update(`${salt}:${String(code)}`).digest('base64url');
}

/** Tjekker koden mod den gemte hash — i konstant tid. */
export function verifyResetCode(code, salt, stored) {
  if (!stored) return false;
  return safeEqual(hashResetCode(code, salt), stored);
}

/* ------------------------------------------------------------------ cookie */

export function parseCookies(header = '') {
  const out = {};
  for (const part of String(header).split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    const key = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (key) out[key] = decodeURIComponent(value);
  }
  return out;
}

export function signSession(email) {
  const payload = Buffer.from(JSON.stringify({ email: String(email).toLowerCase(), iat: Date.now() })).toString('base64url');
  const sig = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

/** Læser cookie'en og returnerer mailadressen, hvis signatur og alder holder. */
export function readSession(value) {
  if (!value || typeof value !== 'string') return null;
  const idx = value.lastIndexOf('.');
  if (idx < 1) return null;
  const payload = value.slice(0, idx);
  const sig = value.slice(idx + 1);
  const expected = crypto.createHmac('sha256', SECRET).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data?.email) return null;
    if (!Number.isFinite(data.iat) || Date.now() - data.iat > SESSION_MAX_AGE_MS) return null;
    return data.email;
  } catch {
    return null;
  }
}

export function sessionCookie(email, secure = false) {
  const maxAge = Math.floor(SESSION_MAX_AGE_MS / 1000);
  const parts = [
    `${COOKIE_NAME}=${encodeURIComponent(signSession(email))}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAge}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

export function clearCookie(secure = false) {
  const parts = [`${COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

/* ---------------------------------------------------------- loginforsøg */

const attempts = new Map();

export function attemptState(key) {
  const rec = attempts.get(key);
  if (!rec) return { locked: false, left: MAX_ATTEMPTS };
  if (rec.until && rec.until > Date.now()) return { locked: true, until: rec.until };
  if (rec.until && rec.until <= Date.now()) attempts.delete(key);
  return { locked: false, left: Math.max(0, MAX_ATTEMPTS - rec.count) };
}

export function registerFailure(key) {
  const rec = attempts.get(key) || { count: 0, until: 0 };
  rec.count += 1;
  if (rec.count >= MAX_ATTEMPTS) rec.until = Date.now() + LOCK_MS;
  attempts.set(key, rec);
  return attemptState(key);
}

export function clearFailures(key) {
  attempts.delete(key);
}
