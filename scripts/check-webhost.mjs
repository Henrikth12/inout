// Tjek af de to ting, der kan få appen til at dø på en delt webhost:
//  1. HOST der ikke kan bindes — appen skal falde tilbage, ikke dø.
//  2. COOKIE_SECURE skrevet med små bogstaver — Linux er case-følsomt.
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = join(root, 'data', 'webhost-check.db');

function cleanDb() {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`;
    if (existsSync(file)) rmSync(file);
  }
}

function seed() {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/seed.js'], {
      cwd: root,
      env: { ...process.env, INOUT_DB: dbPath },
      stdio: 'ignore',
    });
    child.on('exit', (code) => resolve(code ?? 0));
  });
}

function startServer(port, extraEnv) {
  const env = { ...process.env, INOUT_DB: dbPath, PORT: String(port), ...extraEnv };
  // Sørg for at den anden stavemåde ikke findes, når vi ikke vil have den.
  for (const key of Object.keys(env)) {
    if (key.toLowerCase() === 'cookie_secure' && !(key in extraEnv)) delete env[key];
  }
  const child = spawn(process.execPath, ['server.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => { output += d.toString(); });
  child.stderr.on('data', (d) => { output += d.toString(); });
  return { child, log: () => output };
}

async function waitFor(port, tries = 80) {
  for (let i = 0; i < tries; i += 1) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/health`);
      if (res.ok) return true;
    } catch { /* endnu ikke klar */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

async function stopServer(child) {
  if (child.exitCode !== null) return;
  child.kill();
  await new Promise((resolve) => {
    child.on('exit', resolve);
    setTimeout(resolve, 3000);
  });
}

function cookies(res) {
  if (typeof res.headers.getSetCookie === 'function') return res.headers.getSetCookie();
  const one = res.headers.get('set-cookie');
  return one ? [one] : [];
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
  console.log(`${ok ? '  OK  ' : ' FAIL '} ${name}${detail ? ` — ${detail}` : ''}`);
}

cleanDb();
if ((await seed()) !== 0) {
  console.error('Seeding mislykkedes.');
  process.exit(1);
}

/* 1 — HOST, der ikke kan bindes, skal ikke dræbe appen */
{
  const port = 8151;
  const srv = startServer(port, { HOST: '203.0.113.99' });
  const up = await waitFor(port);
  const log = srv.log();
  check(
    'Uselig HOST giver ingen 503 — appen falder tilbage til 127.0.0.1',
    up && /prøver næste adresse/.test(log),
    up ? 'serveren svarer, fallbackLogged=' + /prøver næste adresse/.test(log) : 'serveren startede ikke',
  );
  await stopServer(srv.child);
}

/* 2 — COOKIE_SECURE med små bogstaver skal stadig tænde Secure */
for (const [label, env, shouldBeSecure] of [
  ['cookie_secure=1 (små bogstaver)', { cookie_secure: '1' }, true],
  ['COOKIE_SECURE=1 (store bogstaver)', { COOKIE_SECURE: '1' }, true],
  ['ingen af dem', {}, false],
]) {
  const port = 8152 + results.length;
  const srv = startServer(port, env);
  const up = await waitFor(port);
  let secure = false;
  if (up) {
    const email = 'aline@example.com';
    const password = 'Eksempel2026';
    await fetch(`http://127.0.0.1:${port}/api/password`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, confirm: password }),
    });
    const login = await fetch(`http://127.0.0.1:${port}/api/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    secure = cookies(login).some((c) => /;\s*Secure/i.test(c));
  }
  check(
    `${label} → Secure-flag ${shouldBeSecure ? 'sæt' : 'IKKE sæt'}`,
    up && secure === shouldBeSecure,
    up ? `secure=${secure}` : 'serveren startede ikke',
  );
  await stopServer(srv.child);
}

cleanDb();
const failed = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failed} bestået, ${failed} fejlede.`);
process.exit(failed ? 1 : 0);
