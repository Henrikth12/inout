// Test af hele "kom ind"-vejen på en frisk installation:
//  1. Operatørkontoen oprettes ved opstart (INOUT_ADMIN_EMAIL).
//  2. Opsættelseskoden (INOUT_ADMIN_CODE) skal med, før adgangskoden sættes.
//  3. Første login siger "sæt adgangskode".
//  4. Efter at kodeordet er sat, er kontoen administrator.
//  5. Administratoren kan hente medarbejderlisten.
//
// Kør:  node scripts/check-admin-flow.mjs
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'data', 'test-admin-flow');
const dbPath = join(dataDir, 'admin-flow.db');
const port = '8166';
const email = 'admin@example.com';
const setupCode = 'TESTKODE1234';
const password = 'MidlertidigKodeord2026';

function clean() {
  if (existsSync(dataDir)) rmSync(dataDir, { recursive: true, force: true });
}

const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? '  OK  ' : ' FAIL '} ${name}${detail ? ` — ${detail}` : ''}`);
}

clean();

const server = spawn(process.execPath, ['server.js'], {
  cwd: root,
  env: {
    ...process.env,
    INOUT_DATA_DIR: dataDir,
    INOUT_DB: dbPath,
    PORT: port,
    INOUT_ADMIN_EMAIL: email,
    INOUT_ADMIN_NAME: 'Testadministrator',
    INOUT_ADMIN_CODE: setupCode,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
server.stdout.on('data', (d) => { output += d.toString(); });
server.stderr.on('data', (d) => { output += d.toString(); });

const base = `http://127.0.0.1:${port}`;
let up = false;
for (let i = 0; i < 80; i += 1) {
  try {
    const res = await fetch(`${base}/health`);
    if (res.ok) { up = true; break; }
  } catch { /* endnu ikke klar */ }
  await new Promise((r) => setTimeout(r, 250));
}
check('Serveren starter med INOUT_ADMIN_EMAIL', up, up ? '' : output.slice(-300));

if (up) {
  check('Admin-kontoen er oprettet ved opstart', output.includes('Admin-konto oprettet'));
  check('Opsættelseskoden er skrevet i loggen', output.includes(setupCode));
  check('Opsættelseskoden ligger i data/setup-kode.txt', existsSync(join(dataDir, 'setup-kode.txt')));

  // 1. Første login: den skal bede om et adgangskode
  const first = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  const firstBody = await first.json();
  check(
    'Første login beder om adgangskode',
    first.status === 409 && firstBody.needsPassword === true,
    `HTTP ${first.status} ${JSON.stringify(firstBody)}`,
  );
  check('Første login beder om opsættelseskode', firstBody.needsCode === true);

  // 2. En forkert opsættelseskode må ikke sætte adgangskoden
  const wrong = await fetch(`${base}/api/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, code: 'HELTFEJL' }),
  });
  const wrongBody = await wrong.json();
  check('Forkert opsættelseskode afvises', wrong.status === 401, `HTTP ${wrong.status} ${JSON.stringify(wrongBody)}`);

  // 3. Sæt adgangskode med den rigtige kode
  const set = await fetch(`${base}/api/password`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, confirm: password, code: setupCode }),
  });
  const setBody = await set.json();
  const cookie = (set.headers.getSetCookie?.() ?? [set.headers.get('set-cookie')])
    .filter(Boolean)
    .map((c) => c.split(';')[0])
    .join('; ');
  check('Adgangskoden sættes med koden', set.status === 200 && setBody.ok === true, `HTTP ${set.status}`);
  check('Opsættelseskoden er brugt op', !existsSync(join(dataDir, 'setup-kode.txt')));

  // 4. Log ind med kodeordet
  const login = await fetch(`${base}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  const loginBody = await login.json();
  check('Login med kodeord virker', login.status === 200 && loginBody.ok === true, `HTTP ${login.status}`);
  check('Kontoen melder sig som administrator', loginBody.isAdmin === true);

  // 5. Er kontoen administrator?
  const me = await fetch(`${base}/api/me`, { headers: { cookie } });
  const meBody = await me.json();
  check('Kontoen er administrator', me.status === 200 && meBody.member?.role === 'admin', `role=${meBody.member?.role}`);

  const session = await fetch(`${base}/api/session`, { headers: { cookie } });
  const sessionBody = await session.json();
  check('Sessionen melder sig som administrator', sessionBody.authenticated === true && sessionBody.isAdmin === true);

  // 6. Kan administratoren hente medarbejderlisten?
  const list = await fetch(`${base}/api/admin/members.csv`, { headers: { cookie } });
  const csv = await list.text();
  check(
    'Administratoren kan hente medarbejderlisten',
    list.status === 200 && csv.includes(email),
    `HTTP ${list.status}`,
  );

  // 7. Ikke-administratoren må ikke
  const denied = await fetch(`${base}/api/admin/members.csv`);
  check('Uden cookie er listen lukket', denied.status === 401, `HTTP ${denied.status}`);

  // 8. En genstart må ikke give en ny opsættelseskode til en konto med adgangskode
  const before = output.length;
  const restart = spawn(process.execPath, ['server.js'], {
    cwd: root,
    env: {
      ...process.env,
      INOUT_DATA_DIR: dataDir,
      INOUT_DB: dbPath,
      PORT: '8167',
      INOUT_ADMIN_EMAIL: email,
      INOUT_ADMIN_CODE: setupCode,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let restartOutput = '';
  restart.stdout.on('data', (d) => { restartOutput += d.toString(); });
  restart.stderr.on('data', (d) => { restartOutput += d.toString(); });
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch('http://127.0.0.1:8167/health');
      if (res.ok) break;
    } catch { /* endnu ikke klar */ }
    await new Promise((r) => setTimeout(r, 250));
  }
  check('Genstart genopretter ikke kontoen', restartOutput.includes('Admin-konto findes allerede'), restartOutput.slice(-200));
  check('Genstart skriver ingen ny opsættelseskode', !restartOutput.includes('Opsættelseskode:'));
  restart.kill();
  await new Promise((r) => { restart.on('exit', r); setTimeout(r, 2500); });
  void before;
}

// Ryd op
server.kill();
await new Promise((r) => { server.on('exit', r); setTimeout(r, 2500); });
try { clean(); } catch { /* ligegyldigt */ }

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} bestået, ${failed} fejlede.`);
process.exit(failed ? 1 : 0);
