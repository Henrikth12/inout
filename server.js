// In/Out — webserver (kun Node's indbyggede moduler, ingen npm-afhængigheder)
// Tjek ind og ud for teams og afdelinger — bruges af enhver organisation.

import http from 'node:http';
import crypto from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  DATA_DIR,
  MAX_STATUSES,
  attendanceReport,
  currentStates,
  departmentPath,
  departments,
  entries,
  ensureDepartmentPath,
  ensureTeam,
  events,
  members,
  membersOf,
  messages,
  organisation,
  passwordResets,
  resources,
  settings,
  statusBoard,
  statuses,
  teams,
} from './db.js';
import { detectSeparator, parseCsv, toCsv } from './csv.js';
import { adStatus, syncFromAD } from './scripts/ad-sync.js';
import { DEFAULT_STATUS_COLOR, STATUS_COLORS, isHexColor } from './status-colors.js';
import {
  ACTIONS,
  ACTION_LABELS,
  SLOT_COUNT,
  effectiveSlots,
  globalSlots,
  resetUserSlots,
  saveGlobalSlots,
  saveUserSlots,
  userSlots,
} from './shortcuts.js';
import {
  COOKIE_NAME,
  attemptState,
  clearCookie,
  clearFailures,
  generateResetCode,
  generateSalt,
  generateSetupCode,
  hashPassword,
  hashResetCode,
  parseCookies,
  passwordProblem,
  readSession,
  registerFailure,
  safeEqual,
  sessionCookie,
  verifyPassword,
  verifyResetCode,
} from './auth.js';
import { mailStatus, sendMail } from './mailer.js';
import {
  MODULE_KEYS,
  MODULE_LABELS,
  getBranding,
  getModules,
  hasLogo,
  logoPath,
  moduleOn,
  removeLogo,
  saveLogo,
  setBranding,
  setModule,
} from './branding.js';

/**
 * Hvilket modul en sti hører til. Bruges til at slå ruter fra, når
 * administratoren har slået et modul fra.
 */
function moduleForPath(pathname) {
  if (pathname.startsWith('/api/messages')) return 'beskeder';
  if (pathname.startsWith('/api/events')) return 'kalender';
  if (pathname.startsWith('/api/resources')) return 'ressourcer';
  return null;
}

const root = dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = resolve(join(root, 'public'));
const PORT = Number(process.env.PORT || 8090);
const HOST = process.env.HOST || '127.0.0.1';

/**
 * Versionen bruges i /health, så man kan se at en ny udgivelse kører.
 *
 * Læses SYNCHRONT. LiteSpeed indlæser appen med require() fra CommonJS
 * (lsnode.js), og Node kan ikke require()'e en ESM-graf med top-level await.
 * Derfor må der ikke være nogen top-level await nogen steder i modulgrafen.
 */
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const APP_VERSION = String(pkg.version || '0.0.0');
const STARTED_AT = new Date().toISOString();

/**
 * Ligger databasen uden for application root?
 *
 * På en delt webhost er application root også document root, og så kan
 * webserveren hente databasefilen direkte. Sæt INOUT_DATA_DIR til en mappe
 * uden for, så er den ude af webserverens rækkevidde.
 */
const DATA_OUTSIDE_ROOT = !DATA_DIR.startsWith(root + sep);

/**
 * Cookie'en skal have Secure, når appen ligger bag HTTPS.
 * Sæt COOKIE_SECURE=1 i cPanel, når subdomænet har certifikat.
 *
 * Linux er case-følsomt for miljøvariabler, og cPanel lader dig skrive
 * "cookie_secure" med små bogstaver. Der læses derfor begge stavemåder.
 */
const SECURE_COOKIES = ['1', 'true', 'yes'].includes(
  String(process.env.COOKIE_SECURE || process.env.cookie_secure || '').toLowerCase(),
);

/** Så mange gange må den 6-cifrede nulstillingskode indtastes forkert. */
const RESET_MAX_ATTEMPTS = 5;

/* --------------------------------------------------------------- routing */

const routes = [];
const splitPath = (path) => path.split('/').filter(Boolean);

function route(method, path, ...handlers) {
  routes.push({ method, parts: splitPath(path), handlers });
}

function matchRoute(method, pathname) {
  const parts = splitPath(pathname);
  for (const candidate of routes) {
    if (candidate.method !== method || candidate.parts.length !== parts.length) continue;
    const params = {};
    let ok = true;
    for (let i = 0; i < parts.length; i += 1) {
      const expected = candidate.parts[i];
      if (expected.startsWith(':')) params[expected.slice(1)] = decodeURIComponent(parts[i]);
      else if (expected !== parts[i]) {
        ok = false;
        break;
      }
    }
    if (ok) return { ...candidate, params };
  }
  return null;
}

/* --------------------------------------------------------------- hjælpere */

/** Normal kropgrænse. Avatarer har deres egen, større grænse. */
const BODY_LIMIT = 512 * 1024;
const AVATAR_BODY_LIMIT = 3 * 1024 * 1024;

function json(res, status, payload, headers = {}) {
  if (status === 204) {
    res.writeHead(204, { 'Cache-Control': 'no-store', ...headers });
    res.end();
    return;
  }
  const body = JSON.stringify(payload);
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}

/**
 * Klientens IP-adresse.
 * Bag Apache/LiteSpeed kommer den i X-Forwarded-For. Vi tager den SIDSTE
 * adresse i listen, fordi proxyen lægger den rigtige adresse til sidst —
 * så en klient ikke kan snyde ved at sende en falsk header selv.
 */
function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] || '');
  const parts = forwarded.split(',').map((part) => part.trim()).filter(Boolean);
  if (parts.length) return parts[parts.length - 1].slice(0, 64);
  return req.socket?.remoteAddress || 'ukendt';
}

function clientKey(req, email) {
  return `${clientIp(req)}|${String(email || '').toLowerCase()}`;
}

function publicMember(member) {
  if (!member) return null;
  return {
    id: member.id,
    email: member.email,
    name: member.name,
    role: member.role,
    job_title: member.job_title ?? null,
    department_id: member.department_id,
    team_id: member.team_id,
    avatar: member.avatar ?? null,
    avatar_color: member.avatar_color ?? null,
    default_status_id: member.default_status_id ?? null,
    has_password: Boolean(member.password_hash),
  };
}

function currentStateOf(memberId) {
  const row = currentStates().get(memberId);
  return {
    action: row?.action ?? 'out',
    at: row?.at ?? null,
    note: row?.note ?? null,
    return_at: row?.return_at ?? null,
    status_id: row?.status_id ?? null,
    status_label: row?.status_label ?? null,
    status_color: row?.status_color ?? null,
  };
}

const asId = (value) => {
  const n = Number(value);
  return Number.isInteger(n) && n > 0 ? n : null;
};

/**
 * Tilbage-tidspunktet: hvornår personen forventes tilbage.
 * `undefined` betyder ugyldigt input, `null` betyder "ryd feltet".
 */
function parseReturnAt(value) {
  if (value == null) return null;
  const text = String(value).trim();
  if (!text) return null;
  const date = new Date(text);
  if (Number.isNaN(date.getTime())) return undefined;
  return date.toISOString();
}

async function readBody(req, limit = BODY_LIMIT) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error(`For stor anmodning (maks. ${Math.round(limit / 1024)} kB).`);
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return {};
  }
}

/* --------------------------------------------------------------- session */

route('GET', '/api/session', (req, res) => {
  const email = readSession(parseCookies(req.headers.cookie || '')[COOKIE_NAME]);
  if (!email) return json(res, 200, { authenticated: false });
  const member = members.byEmail(email);
  if (!member || !member.active) return json(res, 200, { authenticated: false });
  if (!member.password_hash) return json(res, 200, { authenticated: false, needsPassword: true, needsCode: Boolean(pendingSetup(member.email)), email: member.email });
  return json(res, 200, { authenticated: true, member: publicMember(member), isAdmin: member.role === 'admin' });
});

/**
 * Opslag på login-siden: find din mailadresse.
 *
 * Funktionen er fjernet — en offentlig login-side må ikke afsløre hele
 * medarbejderlisten. Administratoren finder mailadresserne under
 * Admin → Medarbejdere.
 */
route('GET', '/api/directory', (req, res) =>
  json(res, 404, { error: 'Opslag på mailadresser er fjernet. En administrator kan finde din mailadresse under Admin → Medarbejdere.' }),
);

/**
 * Login i to trin: først mailadressen, så adgangskoden.
 * Dermed skriver brugeren sit kodeord præcis én gang — og kun den gang
 * den skal sættes.
 */
route('POST', '/api/login', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  if (!email) return json(res, 400, { error: 'Udfyld mailadressen.' });

  const member = members.byEmail(email);
  if (!member || !member.active) {
    return json(res, 404, { error: 'Mailadressen er ikke kendt i systemet. Spørg en administrator om hjælp.' });
  }

  // Første gang: kontoen har intet kodeord endnu.
  if (!member.password_hash) {
    clearFailures(clientKey(req, email));
    return json(res, 409, {
      error: 'Du skal først sætte din adgangskode.',
      needsPassword: true,
      needsCode: Boolean(pendingSetup(member.email)),
      email: member.email,
    });
  }

  // Kodeordet indgives i næste trin — derfor ingen fejltælling her.
  if (!password) {
    return json(res, 200, { authenticated: false, needsPasswordOnly: true, email: member.email });
  }

  const key = clientKey(req, email);
  const state = attemptState(key);
  if (state.locked) {
    const min = Math.ceil((state.until - Date.now()) / 60000);
    return json(res, 429, { error: `For mange forkerte forsøg. Prøv igen om ${min} min.` });
  }

  if (!verifyPassword(password, member.password_hash)) {
    const after = registerFailure(key);
    const message = after.locked
      ? 'Adgangskoden var forkert. Kontoen er låst i 15 minutter.'
      : `Adgangskoden var forkert. ${after.left} forsøg tilbage.`;
    return json(res, 401, { error: message });
  }

  clearFailures(key);
  res.setHeader('Set-Cookie', sessionCookie(member.email, SECURE_COOKIES));
  return json(res, 200, { ok: true, member: publicMember(member), isAdmin: member.role === 'admin' });
});

route('POST', '/api/password', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');
  const confirm = String(req.body?.confirm || '');

  const member = members.byEmail(email);
  if (!member || !member.active) return json(res, 404, { error: 'Mailadressen er ikke kendt i systemet.' });
  if (member.password_hash) return json(res, 409, { error: 'Adgangskoden er allerede sat. Log ind i stedet.' });

  // Opsættelseskode: kontoen blev oprettet ved opstart, så koden skal med.
  // Ellers kunne en fremmed gætte mailadressen og overtage kontoen.
  const setup = pendingSetup(email);
  if (setup) {
    const key = `${clientKey(req, email)}|opsaettelseskode`;
    const state = attemptState(key);
    if (state.locked) {
      const min = Math.ceil((state.until - Date.now()) / 60000);
      return json(res, 429, {
        error: `For mange forkerte opsættelseskoder. Prøv igen om ${min} min.`,
        needsCode: true,
      });
    }
    const code = String(req.body?.code || '').trim().toUpperCase();
    if (!code) return json(res, 400, { error: 'Opsættelseskode mangler.', needsCode: true });
    if (!safeEqual(code, setup.code)) {
      const after = registerFailure(key);
      return json(res, 401, {
        error: after.locked
          ? 'Opsættelseskoden var forkert. Kontoen er låst i 15 minutter.'
          : `Opsættelseskoden var forkert. ${after.left} forsøg tilbage.`,
        needsCode: true,
      });
    }
    clearFailures(key);
  }

  const problem = passwordProblem(password);
  if (problem) return json(res, 400, { error: problem });
  if (confirm && password !== confirm) return json(res, 400, { error: 'De to adgangskoder er ikke ens.' });

  const patch = { password_hash: hashPassword(password) };
  if (members.adminCount() === 0) patch.role = 'admin'; // første bruger bliver administrator
  const updated = members.update(member.id, patch);
  if (setup) clearSetupCode(); // koden har gjort sit — den bruges ikke igen

  res.setHeader('Set-Cookie', sessionCookie(updated.email, SECURE_COOKIES));
  return json(res, 200, { ok: true, member: publicMember(updated), isAdmin: updated.role === 'admin' });
});

/* --------------------------------------- nulstilling af adgangskode */

/** Hvor appen ligger — bruges til linket i mailen. */
function appUrl(req) {
  const configured = String(process.env.INOUT_APP_URL || '').trim();
  if (configured) return configured.replace(/\/+$/, '');
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  if (!host) return '';
  const local = /^(localhost|127\.0\.0\.1|inout\.test)(:\d+)?$/i.test(host);
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() || (local ? 'http' : 'https');
  return `${proto}://${host}`;
}

/**
 * Tæller anmodninger pr. mailadresse. En medarbejder må ikke få appen til at
 * sende uvedende mail — derfor højst tre i timen.
 */
const resetRequests = new Map();

function countResetRequest(email) {
  const rec = resetRequests.get(email) || { count: 0, first: Date.now() };
  if (Date.now() - rec.first > 3600000) {
    rec.count = 0;
    rec.first = Date.now();
  }
  rec.count += 1;
  resetRequests.set(email, rec);
  return rec.count;
}

/**
 * Finder den anmodning, koden hører til.
 *
 * Normalt kommer der et token fra mailens link (eller fra svaret på
 * "send mig en kode"). Har man kun mailadressen — fx fordi man ikke har
 * åbnet linket — findes den nyeste igangværende anmodning i stedet.
 */
function findResetRow(token, email) {
  if (token) {
    const row = passwordResets.byToken(token);
    if (row) return row;
  }
  const mail = String(email || '').trim().toLowerCase();
  if (!mail) return null;
  const member = members.byEmail(mail);
  if (!member) return null;
  return passwordResets.activeFor(member.id);
}

/**
 * Trin 1 — bed om en kode.
 *
 * Svaret er altid det samme, uanset om mailadressen findes: ellers kunne en
 * fremmed se, hvilke medarbejdere der er oprettet.
 */
route('POST', '/api/password-reset/request', async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const member = members.byEmail(email);

  const svar = {
    ok: true,
    message: 'Hvis mailadressen findes i systemet, har du fået en 6-cifret kode på mail.',
    token: null,
  };

  if (!member || !member.active) return json(res, 200, svar);
  if (countResetRequest(email) > 3) {
    console.warn(`[inout] Nulstilling: for mange anmodninger for ${email}`);
    return json(res, 200, svar);
  }

  const code = generateResetCode();
  const salt = generateSalt();
  const token = crypto.randomBytes(24).toString('base64url');
  const row = passwordResets.create({
    member_id: member.id,
    token,
    code_hash: hashResetCode(code, salt),
    salt,
  });

  const base = appUrl(req);
  const link = base
    ? `${base}/?nulstil=${encodeURIComponent(token)}`
    : 'Log ind på In/Out, og vælg "Glemt din adgangskode".';
  const gyldig = new Date(row.expires_at).toLocaleString('da-DK');

  try {
    await sendMail({
      to: member.email,
      subject: 'Nulstil din adgangskode i In/Out',
      text: [
        `Hej ${member.name || ''},`.trim(),
        '',
        'Du har bedt om at nulstille din adgangskode i In/Out.',
        '',
        `Din kode er: ${code}`,
        '',
        `Gå til denne side og indtast koden:`,
        link,
        '',
        `Koden gælder til ${gyldig}.`,
        '',
        'Hvis det ikke var dig, så ignorer denne mail — din adgangskode bliver uændret.',
      ].join('\n'),
    });
  } catch (err) {
    // Kunden skal ikke vide, at mailen ikke kom ud. Administratoren ser
    // fejlen i loggen og kan rette opsætningen.
    console.error(`[inout] Nulstilling: mailen kunne ikke sendes — ${err.message}`);
  }

  return json(res, 200, { ...svar, token });
});

/** Trin 2 — kontrollér den 6-cifrede kode. */
route('POST', '/api/password-reset/verify', (req, res) => {
  const token = String(req.body?.token || '').trim();
  const email = String(req.body?.email || '').trim();
  const code = String(req.body?.code || '').trim();
  const row = findResetRow(token, email);

  if (!row || row.used_at) return json(res, 400, { error: 'Koden er udløbet. Bed om en ny kode.' });
  if (new Date(row.expires_at) <= new Date()) {
    return json(res, 400, { error: 'Koden er udløbet. Bed om en ny kode.' });
  }
  if (row.attempts >= RESET_MAX_ATTEMPTS) {
    return json(res, 429, { error: 'Der har været for mange forsøg. Bed om en ny kode.' });
  }
  if (!/^\d{6}$/.test(code)) return json(res, 400, { error: 'Koden består af 6 tal.' });

  if (!verifyResetCode(code, row.salt, row.code_hash)) {
    const attempts = passwordResets.bumpAttempts(row);
    return json(res, 400, {
      error:
        attempts >= RESET_MAX_ATTEMPTS
          ? 'Der har været for mange forsøg. Bed om en ny kode.'
          : `Koden er forkert. ${RESET_MAX_ATTEMPTS - attempts} forsøg tilbage.`,
    });
  }

  const member = members.byId(row.member_id);
  return json(res, 200, { ok: true, email: member?.email ?? null });
});

/** Trin 3 — lav en ny adgangskode. */
route('POST', '/api/password-reset/complete', (req, res) => {
  const token = String(req.body?.token || '').trim();
  const email = String(req.body?.email || '').trim();
  const code = String(req.body?.code || '').trim();
  const password = String(req.body?.password || '');
  const confirm = String(req.body?.confirm || '');

  const row = findResetRow(token, email);
  if (!row || row.used_at) return json(res, 400, { error: 'Koden er udløbet. Bed om en ny kode.' });
  if (new Date(row.expires_at) <= new Date()) {
    return json(res, 400, { error: 'Koden er udløbet. Bed om en ny kode.' });
  }
  if (row.attempts >= RESET_MAX_ATTEMPTS) {
    return json(res, 429, { error: 'Der har været for mange forsøg. Bed om en ny kode.' });
  }
  if (!verifyResetCode(code, row.salt, row.code_hash)) {
    const attempts = passwordResets.bumpAttempts(row);
    return json(res, 400, {
      error:
        attempts >= RESET_MAX_ATTEMPTS
          ? 'Der har været for mange forsøg. Bed om en ny kode.'
          : 'Koden er forkert.',
    });
  }

  const problem = passwordProblem(password);
  if (problem) return json(res, 400, { error: problem });
  if (confirm && password !== confirm) return json(res, 400, { error: 'De to adgangskoder er ikke ens.' });

  const member = members.byId(row.member_id);
  if (!member || !member.active) return json(res, 400, { error: 'Kontoen findes ikke længere.' });

  members.update(member.id, { password_hash: hashPassword(password) });
  passwordResets.markUsed(row.id);
  clearFailures(clientKey(req, member.email));

  res.setHeader('Set-Cookie', sessionCookie(member.email, SECURE_COOKIES));
  return json(res, 200, { ok: true, member: publicMember(member), isAdmin: member.role === 'admin' });
});

route('POST', '/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', clearCookie(SECURE_COOKIES));
  return json(res, 200, { ok: true });
});

/* -------------------------------------------------------------- mit board */

function requireAuth(req, res, next) {
  const email = readSession(parseCookies(req.headers.cookie || '')[COOKIE_NAME]);
  if (!email) return json(res, 401, { error: 'Du er ikke logget ind.' });
  const member = members.byEmail(email);
  if (!member || !member.active) return json(res, 401, { error: 'Din adgang er ikke længere aktiv.' });
  if (!member.password_hash) return json(res, 401, { error: 'Du skal sætte din adgangskode.', needsPassword: true });
  req.member = member;
  return next();
}

function requireAdmin(req, res, next) {
  if (req.member?.role !== 'admin') return json(res, 403, { error: 'Det kræver administrator-rettigheder.' });
  return next();
}

route('GET', '/api/me', requireAuth, (req, res) =>
  json(res, 200, {
    member: publicMember(req.member),
    state: currentStateOf(req.member.id),
    statuses: statuses.all(),
    team: req.member.team_id ? teams.byId(req.member.team_id) : null,
    unread: messages.unreadCount(req.member.id),
    shortcuts: effectiveSlots(req.member.id),
  }),
);

/* --------------------------------------------------------- tastaturgenveje */

/**
 * De genveje, der gælder for den loggede ind — og appens standard, så en
 * administrator kan se og ændre den.
 */
route('GET', '/api/shortcuts', requireAuth, (req, res) =>
  json(res, 200, {
    slots: effectiveSlots(req.member.id),
    own: userSlots(req.member.id),
    global: globalSlots(),
    canEditGlobal: req.member.role === 'admin',
    slotCount: SLOT_COUNT,
    actions: ACTION_LABELS,
  }),
);

/** Brugeren gemmer sine egne genveje. */
route('PUT', '/api/me/shortcuts', requireAuth, (req, res) => {
  try {
    const slots = saveUserSlots(req.member.id, req.body?.slots);
    return json(res, 200, { slots });
  } catch (error) {
    return json(res, 400, { error: error.message });
  }
});

/** Brugeren går tilbage til appens standard. */
route('DELETE', '/api/me/shortcuts', requireAuth, (req, res) =>
  json(res, 200, { slots: resetUserSlots(req.member.id) }),
);

/** Administratoren sætter standarden for hele appen. */
route('PUT', '/api/admin/shortcuts', requireAuth, requireAdmin, (req, res) => {
  try {
    const slots = saveGlobalSlots(req.body?.slots);
    return json(res, 200, { slots });
  } catch (error) {
    return json(res, 400, { error: error.message });
  }
});

/* --------------------------------------------------- profil og medarbejdere */

/** Medlemmerne i ét team — hentes kun for det, der kigges på. */
route('GET', '/api/members', requireAuth, (req, res) => {
  const teamId = asId(req.query?.team);
  const deptId = asId(req.query?.department);
  const limit = Math.min(Math.max(Number(req.query?.limit) || 100, 1), 300);
  const offset = Math.max(Number(req.query?.offset) || 0, 0);
  const data = membersOf({
    team_id: teamId,
    department_id: deptId,
    loose: req.query?.loose === '1',
    limit,
    offset,
  });
  return json(res, 200, { members: data.rows, total: data.total, limit, offset });
});

/** Den indloggede retter sine egne oplysninger. */
route('PATCH', '/api/me', requireAuth, (req, res) => {
  const patch = {};
  if (req.body?.name != null) {
    const name = String(req.body.name).trim();
    if (!name) return json(res, 400, { error: 'Navnet kan ikke være tomt.' });
    patch.name = name;
  }
  if (req.body?.email != null) {
    const email = String(req.body.email).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, 400, { error: 'Angiv en gyldig mailadresse.' });
    const other = members.byEmail(email);
    if (other && other.id !== req.member.id) return json(res, 409, { error: 'Mailadressen er allerede i brug.' });
    patch.email = email;
  }
  if (req.body?.avatar != null) patch.avatar = String(req.body.avatar).slice(0, 200);
  if (req.body?.avatar_color != null) patch.avatar_color = String(req.body.avatar_color).slice(0, 20);
  if (req.body?.team_id !== undefined) {
    const teamId = asId(req.body.team_id);
    if (teamId && !teams.byId(teamId)) return json(res, 400, { error: 'Holdet findes ikke.' });
    patch.team_id = teamId;
  }
  // Standardstatus: den sættes automatisk, når brugeren trykker genvejen.
  if (req.body?.default_status_id !== undefined) {
    if (req.body.default_status_id === null || req.body.default_status_id === '') {
      patch.default_status_id = null;
    } else {
      const statusId = asId(req.body.default_status_id);
      if (!statusId || !statuses.byId(statusId)) return json(res, 400, { error: 'Statusen findes ikke.' });
      patch.default_status_id = statusId;
    }
  }
  const updated = members.update(req.member.id, patch);
  return json(res, 200, { member: publicMember(updated) });
});

/** Skift eget adgangskode — det nuværende skal være rigtigt. */
route('POST', '/api/me/password', requireAuth, async (req, res) => {
  const current = String(req.body?.current || '');
  const password = String(req.body?.password || '');
  if (!req.member.password_hash) return json(res, 400, { error: 'Du skal først sætte din adgangskode.' });
  if (!verifyPassword(current, req.member.password_hash)) {
    return json(res, 401, { error: 'Det nuværende kodeord er forkert.' });
  }
  const problem = passwordProblem(password);
  if (problem) return json(res, 400, { error: problem });
  members.update(req.member.id, { password_hash: hashPassword(password) });
  return json(res, 200, { ok: true });
});

/**
 * Avatarerne ligger i DATA_DIR — altså uden for application root, hvis
 * INOUT_DATA_DIR er sat. Ellers ville profilbilleder blive hentbare
 * direkte fra webserveren.
 */
const AVATAR_DIR = join(DATA_DIR, 'avatars');
const AVATAR_TYPES = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' };

/** Avatar: upload (data-URL) eller valg af udseende (emoji/farve). */
route('POST', '/api/me/avatar', requireAuth, async (req, res) => {
  const dataUrl = String(req.body?.dataUrl || '');

  if (dataUrl) {
    const match = /^data:image\/(png|jpe?g|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) return json(res, 400, { error: 'Billedet skal være PNG, JPG eller WEBP.' });
    const bytes = Buffer.from(match[2], 'base64');
    if (bytes.length > 2 * 1024 * 1024) return json(res, 413, { error: 'Billedet er for stort (max 2 MB).' });
    const ext = match[1] === 'png' ? '.png' : match[1] === 'webp' ? '.webp' : '.jpg';
    await mkdir(AVATAR_DIR, { recursive: true });
    const file = `${req.member.id}${ext}`;
    await writeFile(join(AVATAR_DIR, file), bytes);
    const updated = members.update(req.member.id, { avatar: `avatars/${file}` });
    return json(res, 200, { member: publicMember(updated) });
  }

  const emoji = req.body?.emoji != null ? String(req.body.emoji).slice(0, 8) : null;
  const color = req.body?.avatar_color != null ? String(req.body.avatar_color).slice(0, 20) : null;
  if (!emoji && !color) return json(res, 400, { error: 'Vælg et billede, en emoji eller en farve.' });
  const updated = members.update(req.member.id, {
    avatar: emoji ? `emoji:${emoji}` : null,
    avatar_color: color || req.member.avatar_color || '#77b8d8',
  });
  return json(res, 200, { member: publicMember(updated) });
});

/** Avatarbilledet serveres herfra, så det ikke ligger i public-mappen. */
const serveAvatar = async (req, res) => {
  const file = String(req.params.file || '');
  if (!/^[a-zA-Z0-9._-]+$/.test(file)) return json(res, 400, { error: 'Ugyldigt filnavn.' });
  const ext = extname(file).toLowerCase();
  if (!AVATAR_TYPES[ext]) return json(res, 404, { error: 'Ikke fundet.' });
  try {
    const data = await readFile(join(AVATAR_DIR, file));
    res.writeHead(200, { 'Content-Type': AVATAR_TYPES[ext], 'Cache-Control': 'private, max-age=3600' });
    res.end(data);
  } catch {
    res.writeHead(404).end('Ikke fundet');
  }
  return undefined;
};

// Stien i databasen er "avatars/<fil>", så klienten beder om /api/avatars/<fil>.
route('GET', '/api/avatars/:file', requireAuth, serveAvatar);
route('GET', '/api/avatar/:file', requireAuth, serveAvatar);

route('GET', '/api/statuses', requireAuth, (req, res) =>
  json(res, 200, { statuses: statuses.all(), maxStatuses: MAX_STATUSES }),
);

route('GET', '/api/teams', requireAuth, (req, res) => {
  const org = organisation();
  return json(res, 200, {
    tree: org.tree,
    loose: org.loose,
    myTeamId: req.member.team_id,
    myDepartmentId: req.member.department_id,
    activity: req.member.team_id ? entries.recentForTeam(req.member.team_id, 8) : [],
  });
});

route('POST', '/api/checkin', requireAuth, async (req, res) => {
  const action = req.body?.action === 'in' ? 'in' : req.body?.action === 'out' ? 'out' : null;
  if (!action) return json(res, 400, { error: 'Ugyldig handling.' });

  const note = req.body?.note != null ? String(req.body.note).slice(0, 280) : null;
  let status_id = asId(req.body?.status_id);
  const return_at = parseReturnAt(req.body?.return_at);
  if (return_at === undefined) return json(res, 400, { error: 'Tilbage-tidspunktet er ugyldigt.' });

  if (status_id) {
    const status = statuses.byId(status_id);
    if (!status || !status.active) return json(res, 400, { error: 'Status findes ikke.' });
  }

  const current = currentStates().get(req.member.id);
  const currentAction = current?.action ?? 'out';
  if (action === 'in' && currentAction === 'out' && !status_id) {
    const fallback = statuses.all()[0];
    status_id = fallback ? fallback.id : null;
  }

  entries.add({
    member_id: req.member.id,
    action,
    status_id: action === 'out' ? null : status_id,
    note,
    return_at,
  });
  return json(res, 200, { ok: true, state: currentStateOf(req.member.id) });
});

route('POST', '/api/state', requireAuth, async (req, res) => {
  const current = currentStates().get(req.member.id);
  const action = current?.action ?? 'out';
  const status_id = asId(req.body?.status_id);
  if (status_id) {
    const status = statuses.byId(status_id);
    if (!status || !status.active) return json(res, 400, { error: 'Status findes ikke.' });
  }
  const note = req.body?.note != null ? String(req.body.note).slice(0, 280) : null;
  const return_at = parseReturnAt(req.body?.return_at);
  if (return_at === undefined) return json(res, 400, { error: 'Tilbage-tidspunktet er ugyldigt.' });
  entries.add({ member_id: req.member.id, action, status_id, note, return_at });
  return json(res, 200, { ok: true, state: currentStateOf(req.member.id) });
});

/**
 * Sæt status for en kollega.
 * Din egen status må du altid ændre; andres kræver administrator.
 */
route('POST', '/api/state/:id', requireAuth, async (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  if (id !== req.member.id && req.member.role !== 'admin') {
    return json(res, 403, { error: 'Kun administratorer kan ændre andres status.' });
  }
  const target = members.byId(id);
  if (!target || !target.active) return json(res, 404, { error: 'Personen findes ikke.' });

  let status_id = asId(req.body?.status_id);
  if (status_id) {
    const status = statuses.byId(status_id);
    if (!status || !status.active) return json(res, 400, { error: 'Status findes ikke.' });
  }
  const note = req.body?.note != null ? String(req.body.note).slice(0, 280) : null;
  const return_at = parseReturnAt(req.body?.return_at);
  if (return_at === undefined) return json(res, 400, { error: 'Tilbage-tidspunktet er ugyldigt.' });

  const current = currentStates().get(id);
  const wanted = req.body?.action === 'in' ? 'in' : req.body?.action === 'out' ? 'out' : null;
  const action = wanted || (current?.action === 'in' ? 'in' : 'out');
  if (action === 'out') status_id = null;

  entries.add({ member_id: id, action, status_id, note, return_at });
  return json(res, 200, { ok: true, state: currentStateOf(id) });
});

/* ---------------------------------------------------------- status boardet */

/**
 * Statusboardet — ét overblik over hele organisationen:
 * hver persons status, tilbage-tidspunkt, stilling og sidste opdatering.
 */
route('GET', '/api/status-board', requireAuth, (req, res) => {
  const data = statusBoard({
    q: req.query?.q || '',
    status: req.query?.status || null,
    team_id: asId(req.query?.team),
    department_id: asId(req.query?.department),
    limit: Math.min(Math.max(Number(req.query?.limit) || 300, 1), 500),
    viewer_id: req.member.id,
  });
  return json(res, 200, {
    people: data.rows.map((row) => ({ ...row, has_unread: Number(row.unread_from || 0) > 0 })),
    total: data.total,
    statuses: statuses.all(),
    departments: departments.all(),
    teams: teams.all(),
  });
});

/* --------------------------------------------------------------- beskeder */

route('GET', '/api/messages', requireAuth, (req, res) =>
  json(res, 200, {
    inbox: messages.inbox(req.member.id),
    sent: messages.sent(req.member.id),
    unread: messages.unreadCount(req.member.id),
  }),
);

route('POST', '/api/messages', requireAuth, (req, res) => {
  const recipient_id = asId(req.body?.recipient_id);
  const body = String(req.body?.body || '').trim().slice(0, 2000);
  if (!recipient_id) return json(res, 400, { error: 'Vælg en modtager.' });
  if (!body) return json(res, 400, { error: 'Skriv en besked.' });
  const recipient = members.byId(recipient_id);
  if (!recipient || !recipient.active) return json(res, 404, { error: 'Modtageren findes ikke.' });
  if (recipient.id === req.member.id) return json(res, 400, { error: 'Du kan ikke sende en besked til dig selv.' });
  const id = messages.send({ sender_id: req.member.id, recipient_id, body });
  return json(res, 201, { id, recipient: publicMember(recipient) });
});

route('POST', '/api/messages/:id/read', requireAuth, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  messages.markRead(id, req.member.id);
  return json(res, 200, { ok: true, unread: messages.unreadCount(req.member.id) });
});

route('DELETE', '/api/messages/:id', requireAuth, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  messages.remove(id, req.member.id);
  return json(res, 200, { ok: true });
});

/** Marker alle ulæste beskeder fra én afsender som læst (bruges fra boardet). */
route('POST', '/api/messages/read-from', requireAuth, (req, res) => {
  const sender_id = asId(req.body?.sender_id);
  if (!sender_id) return json(res, 400, { error: 'Ugyldigt input.' });
  messages.markAllReadFrom(sender_id, req.member.id);
  return json(res, 200, { ok: true, unread: messages.unreadCount(req.member.id) });
});

/* --------------------------------------------------------------- kalender */

route('GET', '/api/events', requireAuth, (req, res) => {
  const from = String(req.query?.from || '').trim();
  const to = String(req.query?.to || '').trim();
  const fallbackFrom = new Date();
  fallbackFrom.setDate(fallbackFrom.getDate() - 30);
  const fallbackTo = new Date();
  fallbackTo.setDate(fallbackTo.getDate() + 60);
  const start = from ? new Date(from) : fallbackFrom;
  const end = to ? new Date(to) : fallbackTo;
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return json(res, 400, { error: 'Ugyldigt tidsrum.' });
  }
  const scope = req.query?.scope === 'team' ? 'team' : 'mine';
  const list = events.inRange({
    from: start.toISOString(),
    to: end.toISOString(),
    member_id: scope === 'mine' ? req.member.id : null,
    team_id: scope === 'team' ? req.member.team_id : null,
  });
  return json(res, 200, {
    events: list,
    bookings: resources.bookingsInRange(start.toISOString(), end.toISOString()),
    scope,
  });
});

route('POST', '/api/events', requireAuth, (req, res) => {
  const title = String(req.body?.title || '').trim();
  const starts_at = String(req.body?.starts_at || '').trim();
  if (!title) return json(res, 400, { error: 'Begivenheden skal have en titel.' });
  const start = new Date(starts_at);
  if (Number.isNaN(start.getTime())) return json(res, 400, { error: 'Starttidspunktet er ugyldigt.' });
  let ends = null;
  if (req.body?.ends_at) {
    const end = new Date(String(req.body.ends_at));
    if (Number.isNaN(end.getTime())) return json(res, 400, { error: 'Sluttidspunktet er ugyldigt.' });
    ends = end.toISOString();
  }
  const event = events.create({
    member_id: req.member.id,
    title,
    location: req.body?.location ? String(req.body.location).slice(0, 120) : null,
    starts_at: start.toISOString(),
    ends_at: ends,
    all_day: Boolean(req.body?.all_day),
  });
  return json(res, 201, { event });
});

route('DELETE', '/api/events/:id', requireAuth, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  events.remove(id, req.member.id);
  return json(res, 200, { ok: true });
});

/* -------------------------------------------------------------- ressourcer */

route('GET', '/api/resources', requireAuth, (req, res) => {
  const from = String(req.query?.from || '').trim();
  const to = String(req.query?.to || '').trim();
  const start = from ? new Date(from) : new Date();
  const end = to ? new Date(to) : new Date(Date.now() + 7 * 24 * 3600 * 1000);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return json(res, 400, { error: 'Ugyldigt tidsrum.' });
  }
  const list = resources.all().map((resource) => ({
    ...resource,
    bookings: resources.bookingsFor(resource.id, start.toISOString(), end.toISOString()),
  }));
  return json(res, 200, { resources: list });
});

route('POST', '/api/resources', requireAuth, requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return json(res, 400, { error: 'Ressourcen skal have et navn.' });
  const resource = resources.create({
    name,
    kind: req.body?.kind === 'udstyr' ? 'udstyr' : 'rum',
    location: req.body?.location ? String(req.body.location).slice(0, 120) : null,
    capacity: asId(req.body?.capacity),
  });
  return json(res, 201, { resource });
});

route('POST', '/api/resources/:id/book', requireAuth, (req, res) => {
  const resource_id = asId(req.params.id);
  if (!resource_id) return json(res, 400, { error: 'Ugyldigt input.' });
  if (!resources.byId(resource_id)) return json(res, 404, { error: 'Ressourcen findes ikke.' });
  const start = new Date(String(req.body?.starts_at || ''));
  const end = new Date(String(req.body?.ends_at || ''));
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return json(res, 400, { error: 'Tidsrummet er ugyldigt.' });
  }
  if (end <= start) return json(res, 400, { error: 'Sluttidspunktet skal være efter starttidspunktet.' });
  const result = resources.book({
    resource_id,
    member_id: req.member.id,
    title: req.body?.title ? String(req.body.title).slice(0, 120) : null,
    starts_at: start.toISOString(),
    ends_at: end.toISOString(),
  });
  if (!result.ok) return json(res, 409, { error: result.error });
  return json(res, 201, { id: result.id });
});

route('DELETE', '/api/bookings/:id', requireAuth, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  resources.cancelBooking(id, req.member.id);
  return json(res, 200, { ok: true });
});

/* --------------------------------------------------------------- rapporter */

route('GET', '/api/reports/attendance', requireAuth, requireAdmin, (req, res) => {
  const now = new Date();
  const from = req.query?.from ? new Date(String(req.query.from)) : new Date(now.getTime() - 30 * 24 * 3600 * 1000);
  const to = req.query?.to ? new Date(String(req.query.to)) : now;
  if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
    return json(res, 400, { error: 'Ugyldigt tidsrum.' });
  }
  const report = attendanceReport({ from: from.toISOString(), to: to.toISOString() });
  return json(res, 200, { ...report, from: from.toISOString(), to: to.toISOString() });
});

/* ------------------------------------------------------------------ admin */

route('GET', '/api/admin/overview', requireAuth, requireAdmin, (req, res) =>
  json(res, 200, {
    departments: departments.all(),
    teams: teams.all(),
    tree: organisation().tree,
    memberCount: members.count(),
    statuses: statuses.adminAll(),
    maxStatuses: MAX_STATUSES,
    palette: STATUS_COLORS,
    settings: {
      login_message: settings.get('login_message', ''),
    },
    branding: getBranding(),
    modules: getModules(),
    ad: adStatus(),
    mail: mailStatus(),
    data: { outsideRoot: DATA_OUTSIDE_ROOT },
    config: configReport(),
  }),
);

/**
 * Medarbejderlisten er sideinddelt og søgbar, så den kan holde
 * 1600 medarbejdere uden at blive uoverskuelig.
 */
route('GET', '/api/admin/members', requireAuth, requireAdmin, (req, res) => {
  const limit = Math.min(Math.max(Number(req.query?.limit) || 50, 1), 200);
  const offset = Math.max(Number(req.query?.offset) || 0, 0);
  const page = members.page({
    q: req.query?.q || '',
    limit,
    offset,
    team_id: asId(req.query?.team),
    department_id: asId(req.query?.department),
    includeInactive: req.query?.inactive === '1',
  });
  return json(res, 200, {
    members: page.rows.map((m) => ({
      id: m.id,
      email: m.email,
      name: m.name,
      role: m.role,
      job_title: m.job_title,
      department_id: m.department_id,
      team_id: m.team_id,
      avatar: m.avatar,
      avatar_color: m.avatar_color,
      active: m.active,
      has_password: Boolean(m.password_hash),
    })),
    total: page.total,
    limit: page.limit,
    offset: page.offset,
  });
});

/* --------------------------------------------------------------- CSV */

/**
 * Kolonnerne i medarbejderlisten — samme rækkefølge i skabelon og eksport.
 * Afdelingen er hele stien, så hele organisationstræet følger med.
 */
const CSV_HEADERS = ['Navn', 'Mailadresse', 'Stilling', 'Afdeling', 'Team', 'Rolle', 'Aktiv'];

/** Overskrifter, der genkendes ved import (dansk og engelsk). */
const CSV_COLUMN_ALIASES = {
  navn: 'name',
  name: 'name',
  medarbejder: 'name',
  medarbejdernavn: 'name',
  fulde_navn: 'name',
  mailadresse: 'email',
  mail: 'email',
  email: 'email',
  e_mail: 'email',
  stilling: 'job_title',
  job_title: 'job_title',
  jobtitle: 'job_title',
  titel: 'job_title',
  afdeling: 'department',
  department: 'department',
  afdelingssti: 'department',
  team: 'team',
  gruppe: 'team',
  rolle: 'role',
  role: 'role',
  aktiv: 'active',
  active: 'active',
};

const ROLE_LABELS = { admin: 'Administrator', member: 'Medarbejder' };

function normalizeHeader(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_');
}

function roleFromText(text) {
  const value = String(text || '').trim().toLowerCase();
  if (!value) return null;
  if (value === 'admin' || value === 'administrator') return 'admin';
  return 'member';
}

function activeFromText(text) {
  const value = String(text || '').trim().toLowerCase();
  if (!value) return null;
  if (['ja', 'j', 'x', '1', 'true', 'yes', 'y', 'aktiv', 'active'].includes(value)) return 1;
  if (['nej', 'n', '0', 'false', 'no', 'inaktiv', 'inactive'].includes(value)) return 0;
  return null;
}

function csvResponse(res, filename, body) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${filename}"`,
    'Cache-Control': 'no-store',
  });
  // BOM, så Excel genkender UTF-8 med danske bogstaver.
  res.end(`\uFEFF${body}`);
}

/** Eksport af hele medarbejderlisten — også de inaktive. */
route('GET', '/api/admin/members.csv', requireAuth, requireAdmin, (req, res) => {
  const rows = members.all().map((member) => {
    const team = member.team_id ? teams.byId(member.team_id) : null;
    return [
      member.name,
      member.email,
      member.job_title || '',
      departmentPath(member.department_id),
      team ? team.name : '',
      ROLE_LABELS[member.role] || 'Medarbejder',
      member.active ? 'Ja' : 'Nej',
    ];
  });
  return csvResponse(res, 'inout-medarbejdere.csv', toCsv([CSV_HEADERS, ...rows], ';'));
});

/** Skabelon med overskrifter og to eksempler, så formatet er utydeligt. */
route('GET', '/api/admin/members-template.csv', requireAuth, requireAdmin, (req, res) => {
  const rows = [
    [
      'Fornavn Efternavn',
      'fornavn.efternavn@example.com',
      'Stilling',
      'Organisation › Afdeling',
      'Team',
      'Medarbejder',
      'Ja',
    ],
    [
      'Fornavn Efternavn',
      'fornavn.efternavn@example.com',
      'Stilling',
      'Organisation › Afdeling',
      'Team',
      'Medarbejder',
      'Ja',
    ],
  ];
  return csvResponse(res, 'inout-skabelon.csv', toCsv([CSV_HEADERS, ...rows], ';'));
});

/**
 * Import af en CSV-fil.
 * Medarbejdere matches på mailadressen; manglende afdelinger og teams
 * oprettes ud fra stien, så hele organisationstræet kan med i én fil.
 */
route('POST', '/api/admin/import', requireAuth, requireAdmin, (req, res) => {
  const text = String(req.body?.csv || '');
  if (!text.trim()) return json(res, 400, { error: 'Der var ingen CSV-indhold i filen.' });

  const separator = detectSeparator(text);
  const rows = parseCsv(text, separator);
  if (!rows.length) return json(res, 400, { error: 'CSV-filen er tom.' });

  const map = {};
  rows[0].forEach((cell, index) => {
    const key = CSV_COLUMN_ALIASES[normalizeHeader(cell)];
    if (key && !(key in map)) map[key] = index;
  });
  if (!('name' in map) || !('email' in map)) {
    return json(res, 400, {
      error: 'CSV\'en skal have en overskriftsrække med mindst Navn og Mailadresse.',
    });
  }

  const cell = (row, key) => (key in map ? String(row[map[key]] ?? '').trim() : '');
  const summary = { created: 0, updated: 0, departmentsCreated: 0, teamsCreated: 0, errors: [] };

  for (let i = 1; i < rows.length; i += 1) {
    const row = rows[i];
    const line = i + 1;
    const name = cell(row, 'name');
    const email = cell(row, 'email').toLowerCase();

    if (!email) {
      summary.errors.push(`Række ${line}: mailadressen mangler.`);
      continue;
    }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
      summary.errors.push(`Række ${line}: "${email}" er ikke en gyldig mailadresse.`);
      continue;
    }
    if (!name) {
      summary.errors.push(`Række ${line}: navnet mangler for ${email}.`);
      continue;
    }

    const departmentText = cell(row, 'department');
    const teamText = cell(row, 'team');
    if (teamText && !departmentText) {
      summary.errors.push(`Række ${line}: teamet "${teamText}" mangler en afdeling.`);
      continue;
    }

    let departmentId = null;
    let teamId = null;
    if (departmentText) {
      const before = departments.all().length;
      const dept = ensureDepartmentPath(departmentText);
      summary.departmentsCreated += Math.max(0, departments.all().length - before);
      departmentId = dept ? dept.id : null;
    }
    if (teamText && departmentId) {
      const before = teams.all().length;
      const team = ensureTeam(departmentId, teamText);
      summary.teamsCreated += Math.max(0, teams.all().length - before);
      teamId = team ? team.id : null;
    }

    const role = roleFromText(cell(row, 'role'));
    const active = activeFromText(cell(row, 'active'));
    const jobTitle = cell(row, 'job_title');
    const existing = members.byEmail(email);

    if (existing) {
      const patch = {};
      if ('name' in map) patch.name = name;
      if ('job_title' in map) patch.job_title = jobTitle || null;
      if ('department' in map) patch.department_id = departmentId;
      if ('team' in map) patch.team_id = teamId;
      if (role) patch.role = role;
      if (active != null) patch.active = active;
      members.update(existing.id, patch);
      summary.updated += 1;
    } else {
      const created = members.create({
        email,
        name,
        department_id: departmentId,
        team_id: teamId,
        role: role || 'member',
        job_title: jobTitle || null,
      });
      if (active != null) members.update(created.id, { active });
      summary.created += 1;
    }
  }

  return json(res, 200, { ok: true, ...summary });
});

/** Hent brugere ind fra Active Directory. */
route('GET', '/api/admin/ad-status', requireAuth, requireAdmin, (req, res) =>
  json(res, 200, { ad: adStatus() }),
);route('POST', '/api/admin/ad-sync', requireAuth, requireAdmin, async (req, res) => {
  try {
    const summary = await syncFromAD();
    return json(res, 200, { ok: true, summary });
  } catch (err) {
    return json(res, err.code === 'AD_NOT_CONFIGURED' ? 400 : 502, { error: err.message });
  }
});

route('PATCH', '/api/admin/settings', requireAuth, requireAdmin, (req, res) => {
  if (req.body?.login_message !== undefined) {
    const text = String(req.body.login_message || '').trim().slice(0, 600);
    settings.set('login_message', text);
  }
  return json(res, 200, {
    settings: {
      login_message: settings.get('login_message', ''),
    },
  });
});

/**
 * Beskeden på login-siden. Den er offentlig, så den hentes uden login —
 * det er netop derfor, den skal kunne bruges.
 */
route('GET', '/api/login-notice', (req, res) =>
  json(res, 200, { message: settings.get('login_message', '') }),
);

/* --------------------------------------------------------------- branding */

/**
 * Branding og moduler er offentlige, så login-siden og topbaren kan vise
 * organisationens navn, logo og farve — også for dem der ikke er logget ind.
 */
route('GET', '/api/branding', (req, res) => json(res, 200, getBranding()));

/** Logoet, hvis der er uploadet ét. */
route('GET', '/api/branding/logo', (req, res) => {
  const file = logoPath();
  if (!file) return json(res, 404, { error: 'Der er ikke uploadet et logo.' });
  const ext = file.split('.').pop().toLowerCase();
  const type = ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : ext === 'gif' ? 'image/gif' : 'image/jpeg';
  let buffer;
  try {
    buffer = readFileSync(file);
  } catch {
    return json(res, 404, { error: 'Logoet kunne ikke findes.' });
  }
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': buffer.length,
    'Cache-Control': 'no-cache',
  });
  return res.end(buffer);
});

route('PATCH', '/api/admin/branding', requireAuth, requireAdmin, (req, res) => {
  const result = setBranding(req.body || {});
  if (result.error) return json(res, 400, { error: result.error });
  return json(res, 200, result);
});

route('POST', '/api/admin/branding/logo', requireAuth, requireAdmin, (req, res) => {
  const result = saveLogo(req.body?.dataUrl);
  if (result.error) return json(res, 400, { error: result.error });
  return json(res, 200, result);
});

route('DELETE', '/api/admin/branding/logo', requireAuth, requireAdmin, (req, res) =>
  json(res, 200, removeLogo()),
);

/** Moduler til/fra. */
route('PATCH', '/api/admin/modules', requireAuth, requireAdmin, (req, res) => {
  for (const key of MODULE_KEYS) {
    if (req.body?.[key] !== undefined) setModule(key, Boolean(req.body[key]));
  }
  return json(res, 200, { modules: getModules(), labels: MODULE_LABELS });
});

route('POST', '/api/admin/departments', requireAuth, requireAdmin, (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) return json(res, 400, { error: 'Afdelingen skal have et navn.' });
  const parent_id = asId(req.body?.parent_id);
  if (parent_id && !departments.byId(parent_id)) return json(res, 400, { error: 'Overafdelingen findes ikke.' });
  const leader = req.body?.leader ? String(req.body.leader).trim() : null;
  const sort_order = Number.isFinite(Number(req.body?.sort_order)) ? Number(req.body.sort_order) : 0;
  return json(res, 201, {
    department: departments.create(name, { parent_id, leader, sort_order }),
  });
});

/**
 * Er den ene afdeling en del af den anden? Når en afdeling flyttes, må den
 * ikke flyttes under sit eget barn — det ville give en cyklus i træet.
 */
function isDescendant(candidateId, ancestorId) {
  let current = departments.byId(candidateId);
  let guard = 0;
  while (current && guard < 50) {
    if (current.id === ancestorId) return true;
    current = current.parent_id ? departments.byId(current.parent_id) : null;
    guard += 1;
  }
  return false;
}

route('PATCH', '/api/admin/departments/:id', requireAuth, requireAdmin, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  const patch = {};
  if (req.body?.name != null) patch.name = String(req.body.name).trim();
  if (req.body?.parent_id !== undefined) {
    const parent = asId(req.body.parent_id);
    if (parent && parent === id) return json(res, 400, { error: 'En afdeling kan ikke være under sig selv.' });
    if (parent && isDescendant(parent, id)) {
      return json(res, 400, { error: 'En afdeling kan ikke flyttes under et af sine egne børn.' });
    }
    if (parent && !departments.byId(parent)) return json(res, 400, { error: 'Overafdelingen findes ikke.' });
    patch.parent_id = parent;
  }
  if (req.body?.leader !== undefined) patch.leader = req.body.leader ? String(req.body.leader).trim() : null;
  if (req.body?.sort_order != null) patch.sort_order = Number(req.body.sort_order);
  if (patch.name === '') return json(res, 400, { error: 'Afdelingen skal have et navn.' });
  return json(res, 200, { department: departments.update(id, patch) });
});

route('DELETE', '/api/admin/departments/:id', requireAuth, requireAdmin, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  departments.remove(id);
  return json(res, 200, { ok: true });
});

route('POST', '/api/admin/teams', requireAuth, requireAdmin, (req, res) => {
  const department_id = asId(req.body?.department_id);
  const name = String(req.body?.name || '').trim();
  if (!department_id || !departments.byId(department_id)) return json(res, 400, { error: 'Vælg en gyldig afdeling.' });
  if (!name) return json(res, 400, { error: 'Teamet skal have et navn.' });
  if (teams.all().some((t) => t.department_id === department_id && t.name.toLowerCase() === name.toLowerCase())) {
    return json(res, 409, { error: 'Teamet findes allerede i afdelingen.' });
  }
  const leader = req.body?.leader ? String(req.body.leader).trim() : null;
  const sort_order = Number.isFinite(Number(req.body?.sort_order)) ? Number(req.body.sort_order) : 0;
  return json(res, 201, { team: teams.create(department_id, name, { leader, sort_order }) });
});

route('PATCH', '/api/admin/teams/:id', requireAuth, requireAdmin, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  const patch = {};
  if (req.body?.name != null) patch.name = String(req.body.name).trim();
  if (req.body?.department_id != null) {
    const did = asId(req.body.department_id);
    if (!did || !departments.byId(did)) return json(res, 400, { error: 'Ugyldig afdeling.' });
    patch.department_id = did;
  }
  if (req.body?.leader !== undefined) patch.leader = req.body.leader ? String(req.body.leader).trim() : null;
  if (req.body?.sort_order != null) patch.sort_order = Number(req.body.sort_order);
  if (patch.name === '') return json(res, 400, { error: 'Teamet skal have et navn.' });
  if (!teams.byId(id)) return json(res, 404, { error: 'Teamet findes ikke.' });
  teams.update(id, patch);
  return json(res, 200, { team: teams.byId(id) });
});

route('DELETE', '/api/admin/teams/:id', requireAuth, requireAdmin, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  teams.remove(id);
  return json(res, 200, { ok: true });
});

route('POST', '/api/admin/members', requireAuth, requireAdmin, (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const name = String(req.body?.name || '').trim();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    return json(res, 400, { error: 'Angiv en gyldig mailadresse.' });
  }
  if (!name) return json(res, 400, { error: 'Medarbejderen skal have et navn.' });
  if (members.byEmail(email)) return json(res, 409, { error: 'Mailadressen findes allerede.' });
  const member = members.create({
    email,
    name,
    department_id: asId(req.body?.department_id),
    team_id: asId(req.body?.team_id),
    role: req.body?.role === 'admin' ? 'admin' : 'member',
  });
  return json(res, 201, { member: publicMember(member) });
});

route('PATCH', '/api/admin/members/:id', requireAuth, requireAdmin, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  const patch = {};
  if (req.body?.email != null) {
    const email = String(req.body.email).trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json(res, 400, { error: 'Angiv en gyldig mailadresse.' });
    const other = members.byEmail(email);
    if (other && other.id !== id) return json(res, 409, { error: 'Mailadressen er allerede i brug.' });
    patch.email = email;
  }
  if (req.body?.name != null) patch.name = String(req.body.name).trim();
  if (req.body?.job_title !== undefined) {
    patch.job_title = req.body.job_title ? String(req.body.job_title).trim().slice(0, 120) : null;
  }
  if (req.body?.department_id !== undefined) patch.department_id = asId(req.body.department_id);
  if (req.body?.team_id !== undefined) patch.team_id = asId(req.body.team_id);
  if (req.body?.role != null) patch.role = req.body.role === 'admin' ? 'admin' : 'member';
  if (req.body?.active != null) patch.active = req.body.active ? 1 : 0;
  if (req.body?.avatar != null) patch.avatar = req.body.avatar === null ? null : String(req.body.avatar).slice(0, 200);
  if (req.body?.avatar_color != null) patch.avatar_color = String(req.body.avatar_color).slice(0, 20);
  const member = members.byId(id);
  if (!member) return json(res, 404, { error: 'Medarbejderen findes ikke.' });
  if (member.id === req.member.id && patch.role === 'member') {
    return json(res, 400, { error: 'Du kan ikke fjerne din egen administrator-rettighed.' });
  }
  members.update(id, patch);
  return json(res, 200, { member: publicMember(members.byId(id)) });
});

route('POST', '/api/admin/members/:id/reset-password', requireAuth, requireAdmin, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  if (!members.byId(id)) return json(res, 404, { error: 'Medarbejderen findes ikke.' });
  members.update(id, { password_hash: null });
  return json(res, 200, { ok: true });
});

route('POST', '/api/admin/statuses', requireAuth, requireAdmin, (req, res) => {
  const label = String(req.body?.label || '').trim();
  if (!label) return json(res, 400, { error: 'Statussen skal have et navn.' });
  if (statuses.activeCount() >= MAX_STATUSES) {
    return json(res, 409, { error: `Der kan højst være ${MAX_STATUSES} statusser.` });
  }
  const color = isHexColor(req.body?.color) ? String(req.body.color).trim() : DEFAULT_STATUS_COLOR;
  const sort_order = Number.isFinite(Number(req.body?.sort_order)) ? Number(req.body.sort_order) : statuses.activeCount();
  return json(res, 201, { status: statuses.create({ label, color, sort_order }) });
});

route('PATCH', '/api/admin/statuses/:id', requireAuth, requireAdmin, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  const status = statuses.byId(id);
  if (!status) return json(res, 404, { error: 'Statussen findes ikke.' });
  const patch = {};
  if (req.body?.label != null) patch.label = String(req.body.label).trim();
  if (req.body?.color != null) {
    if (!isHexColor(req.body.color)) return json(res, 400, { error: 'Ugyldig farve.' });
    patch.color = String(req.body.color).trim();
  }
  if (req.body?.sort_order != null) patch.sort_order = Number(req.body.sort_order);
  if (req.body?.active != null) {
    if (req.body.active && !status.active && statuses.activeCount() >= MAX_STATUSES) {
      return json(res, 409, { error: `Der kan højst være ${MAX_STATUSES} statusser.` });
    }
    patch.active = req.body.active ? 1 : 0;
  }
  if (patch.label === '') return json(res, 400, { error: 'Statussen skal have et navn.' });
  return json(res, 200, { status: statuses.update(id, patch) });
});

route('DELETE', '/api/admin/statuses/:id', requireAuth, requireAdmin, (req, res) => {
  const id = asId(req.params.id);
  if (!id) return json(res, 400, { error: 'Ugyldigt input.' });
  statuses.remove(id);
  return json(res, 200, { ok: true });
});

route('GET', '/api/admin/log', requireAuth, requireAdmin, (req, res) =>
  json(res, 200, { entries: entries.recent(Number(req.query?.limit) || 100) }),
);

/* ------------------------------------------------------------------ statisk */

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

async function serveStatic(res, pathname) {
  const clean = decodeURIComponent(pathname.split('?')[0]);
  const relative = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
  const target = resolve(join(PUBLIC_DIR, relative));
  if (target !== PUBLIC_DIR && !target.startsWith(PUBLIC_DIR + sep)) {
    res.writeHead(403).end('Adgang nægtet');
    return;
  }
  try {
    const data = await readFile(target);
    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[extname(target).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(data);
    return;
  } catch {
    // Ukendte stier viser appen (SPA-opførsel).
  }
  try {
    const data = await readFile(join(PUBLIC_DIR, 'index.html'));
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(data);
  } catch {
    res.writeHead(404).end('Ikke fundet');
  }
}

/* ------------------------------------------------------------------ server */

/**
 * Robust URL-parsning. En proxy kan sende stier som "//" eller "//api/me",
 * som new URL() ellers læser som et værtnavn — det gav en 500. Sådanne stier
 * behandles som almindelige stier i stedet.
 */
function parseUrl(req) {
  const raw = String(req.url || '/');
  const host = req.headers.host || 'localhost';
  const target = raw.startsWith('//') ? `/${raw.replace(/^\/+/, '')}` : raw;
  try {
    const url = new URL(target, `http://${host}`);
    if (!url.pathname.startsWith('/')) return null;
    return url;
  } catch {
    return null;
  }
}

async function handleRequest(req, res) {
  try {
    const url = parseUrl(req);
    if (!url) return json(res, 400, { error: 'Ugyldig adresse.' });
    req.query = Object.fromEntries(url.searchParams);
    const limit = url.pathname === '/api/me/avatar' ? AVATAR_BODY_LIMIT : BODY_LIMIT;
    req.body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req, limit) : {};

    if (url.pathname === '/health') {
      // startedAt og pid skifter, når appen genstarteres. Det er sådan man
      // verificerer et restart, fordi LiteSpeed/Passenger ikke melder det tilbage.
      return json(res, 200, {
        ok: true,
        service: 'inout',
        version: APP_VERSION,
        startedAt: STARTED_AT,
        pid: process.pid,
        node: process.version,
        dataOutsideRoot: DATA_OUTSIDE_ROOT,
      });
    }

    const matched = matchRoute(req.method, url.pathname);
    if (matched) {
      // Et modul, der er slået fra i admin, svarer ikke på sine ruter.
      const module = moduleForPath(url.pathname);
      if (module && !moduleOn(module)) {
        return json(res, 403, { error: 'Modulet er slået fra i indstillingerne.' });
      }
      req.params = matched.params;
      const handlers = matched.handlers;
      let index = 0;
      const next = async () => {
        const handler = handlers[index];
        index += 1;
        if (!handler) return;
        await handler(req, res, next);
      };
      await next();
      if (!res.writableEnded) json(res, 204, {});
      return undefined;
    }

    if (url.pathname.startsWith('/api/')) return json(res, 404, { error: 'Ukendt adresse.' });
    return await serveStatic(res, url.pathname);
  } catch (error) {
    console.error('[inout]', error);
    if (!res.headersSent) json(res, 500, { error: 'Noget gik galt. Prøv igen.' });
    else res.end();
    return undefined;
  }
}

/* --------------------------------------------------------- opsættelseskode */

const SETUP_CODE_KEY = 'setup_code';
const SETUP_CODE_FILE = join(DATA_DIR, 'setup-kode.txt');

/**
 * Den konto, der endnu mangler sin første adgangskode, og som derfor skal
 * have en opsættelseskode med, før adgangskoden kan sættes.
 */
function pendingSetup(email) {
  const raw = settings.get(SETUP_CODE_KEY, null);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!data || typeof data !== 'object') return null;
    if (String(data.email || '').toLowerCase() !== String(email || '').toLowerCase()) return null;
    return data;
  } catch {
    return null;
  }
}

function saveSetupCode(email, code) {
  settings.set(SETUP_CODE_KEY, JSON.stringify({ email, code, created_at: new Date().toISOString() }));
  try {
    writeFileSync(
      SETUP_CODE_FILE,
      `In/Out — opsættelseskode\n\nMailadresse: ${email}\nKode: ${code}\n\n` +
        'Koden bruges, når adgangskoden sættes for første gang. Filen slettes,\n' +
        'så snart adgangskoden er sat.\n',
      { mode: 0o600 },
    );
  } catch (error) {
    console.warn(`[inout] Kunne ikke skrive ${SETUP_CODE_FILE}: ${error.message}`);
  }
}

function clearSetupCode() {
  settings.remove(SETUP_CODE_KEY);
  try {
    rmSync(SETUP_CODE_FILE, { force: true });
  } catch {
    // ligegyldigt — filen skal bare ikke ligge og flere
  }
}

/** Koden fra cPanel, hvis brugeren har sat en. Ellers null. */
function setupCodeFromEnv() {
  const code = String(process.env.INOUT_ADMIN_CODE || '').trim().toUpperCase();
  return code || null;
}

/**
 * Operatørkonto.
 *
 * Sæt INOUT_ADMIN_EMAIL (fx admin@example.com), så oprettes kontoen
 * ved opstart, hvis den ikke findes. Kontoen får INGEN adgangskode — den
 * sættes af den, der logger ind første gang. Det er sådan man kommer ind
 * på en frisk installation, uden at kende nogen adgangskode i forvejen.
 *
 * Sæt INOUT_ADMIN_CODE til en kode, du selv vælger, så du kender den. Hvis
 * du ikke gør det, genererer appen en og skriver den til loggen og til
 * data/setup-kode.txt. Koden skal indtastes, når adgangskoden sættes, så
 * ingen anden kan overtage kontoen, mens du er i gang.
 */
function bootstrapAdmin() {
  const email = String(process.env.INOUT_ADMIN_EMAIL || '').trim().toLowerCase();
  if (!email) return;
  if (!email.includes('@')) {
    console.error(`[inout] INOUT_ADMIN_EMAIL ser ikke ud som en mailadresse: ${email}`);
    return;
  }
  const existing = members.byEmail(email);
  if (existing) {
    if (existing.role !== 'admin') members.update(existing.id, { role: 'admin' });
    console.log(`[inout] Admin-konto findes allerede: ${email}`);
    // Kontoen findes, men har endnu ingen adgangskode — sørg for at den
    // stadig er beskyttet af en opsættelseskode.
    if (!existing.password_hash && !pendingSetup(email)) {
      const code = setupCodeFromEnv() || generateSetupCode();
      saveSetupCode(email, code);
      console.log(`[inout] Opsættelseskode: ${code}`);
    }
    return existing;
  }
  const name = String(process.env.INOUT_ADMIN_NAME || '').trim() || email.split('@')[0];
  const created = members.create({ email, name, role: 'admin' });
  const code = setupCodeFromEnv() || generateSetupCode();
  saveSetupCode(email, code);
  console.log(`[inout] Admin-konto oprettet: ${email} — log ind og sæt dit adgangskode.`);
  console.log(`[inout] Opsættelseskode: ${code}`);
  return created;
}

/**
 * Hvilke opsætningsvariabler appen faktisk ser.
 *
 * Kun navne og "sat/mangler" — aldrig adgangskoder eller koder. Det er den
 * hurtigste måde at finde ud af, hvorfor en variabel ikke virker: cPanel
 * springer nogle variabler over, hvis navnet eller værdien ikke er gyldig
 * ("set_env_vars.py: skipped 1 environment variable(s)").
 */
function configReport() {
  const mail = mailStatus();
  return [
    `INOUT_ADMIN_EMAIL=${process.env.INOUT_ADMIN_EMAIL ? String(process.env.INOUT_ADMIN_EMAIL).trim() : 'MANGLER'}`,
    `INOUT_ADMIN_CODE=${process.env.INOUT_ADMIN_CODE ? 'sat' : 'MANGLER'}`,
    `COOKIE_SECURE=${SECURE_COOKIES ? 'sat' : 'MANGLER'}`,
    `INOUT_DATA_DIR=${process.env.INOUT_DATA_DIR ? 'sat' : 'MANGLER'}`,
    `INOUT_MAIL_FROM=${mail.from || 'MANGLER'}`,
    `INOUT_SMTP_HOST=${process.env.INOUT_SMTP_HOST ? 'sat' : 'MANGLER'}`,
    `INOUT_SMTP_PASSWORD=${process.env.INOUT_SMTP_PASSWORD ? 'sat' : 'MANGLER'}`,
    `INOUT_APP_URL=${process.env.INOUT_APP_URL ? 'sat' : 'MANGLER'}`,
    `MAIL_TRANSPORT=${mail.transport || 'MANGLER'}`,
  ].join(', ');
}

bootstrapAdmin();

console.log(
  `[inout] Data-mappe: ${DATA_DIR}${DATA_OUTSIDE_ROOT ? ' (uden for application root)' : ' (i application root)'}`,
);
console.log(`[inout] Opsætning: ${configReport()}`);

/**
 * Appen kører under Passenger, som bruger "reverse port binding": porten i
 * listen() ignoreres, og Passenger sætter sin egen. Adressen skal være
 * 127.0.0.1 — det er cPanels eget eksempel — men bindes den af en grund,
 * prøver vi den næste adresse i stedet for at appen dø med en 503.
 */
function startServer() {
  const candidates = [...new Set([HOST, '127.0.0.1', '0.0.0.0'])];
  let index = 0;

  const attempt = () => {
    if (index >= candidates.length) {
      console.error('[inout] Kunne ikke binde til nogen adresse. Sæt HOST=127.0.0.1 i cPanel.');
      process.exit(1);
      return;
    }
    const host = candidates[index];
    index += 1;
    const instance = http.createServer(handleRequest);
    instance.once('error', (error) => {
      console.error(`[inout] Kunne ikke binde til ${host}: ${error.message} — prøver næste adresse.`);
      attempt();
    });
    instance.listen(PORT, host, () => {
      console.log(`In/Out kører på http://${host}:${PORT}`);
    });
  };

  attempt();
}

startServer();
