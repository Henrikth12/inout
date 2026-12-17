// Test af nulstilling af adgangskode — hele vejen fra mail til ny adgangskode.
//
// Der kører en lille SMTP-server på maskinen, som fanger mailen. Så kan
// hele vejen testes uden en rigtig mailserver:
//  1. "Send mig en kode" lægger en 6-cifret kode i mailen.
//  2. Linket i mailen indeholder tokenet til anmodningen.
//  3. En forkert kode afvises — og tælles.
//  4. Den rigtige kode giver adgang til "Lav en ny adgangskode".
//  5. Den nye adgangskode virker, og den gamle holder ikke længere.
//  6. Koden kan ikke bruges to gange.
//  7. Ukendte mailadresser svarer præcis som kendte (ingen afsløring).
//
// Kør:  node scripts/check-mail-flow.mjs
import { spawn } from 'node:child_process';
import net from 'node:net';
import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'data', 'test-mail-flow');
const dbPath = join(dataDir, 'mail-flow.db');
const port = '8168';
const smtpPort = 8169;
const email = 'aline@example.com';
const gammelKode = 'GammeltKodeord2026';
const nyKode = 'NytNytKodeord2026';

const results = [];
function check(name, ok, detail = '') {
  results.push(ok);
  console.log(`${ok ? '  OK  ' : ' FAIL '} ${name}${detail ? ` — ${detail}` : ''}`);
}

function clean() {
  if (existsSync(dataDir)) rmSync(dataDir, { recursive: true, force: true });
}

/* ------------------------------------------------------ en fake SMTP-server */

const modtagne = [];

function startSmtp() {
  const server = net.createServer((socket) => {
    let buffer = '';
    let inData = false;
    let data = '';
    let authStep = 0;
    let modtager = '';
    let afsender = '';

    socket.write('220 test.local ESMTP\r\n');
    socket.on('error', () => {});
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8');
      let idx;
      while ((idx = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);

        if (inData) {
          if (line === '.') {
            inData = false;
            modtagne.push({ to: modtager, from: afsender, body: data });
            data = '';
            socket.write('250 OK queued\r\n');
          } else {
            data += `${line}\n`;
          }
          continue;
        }

        const upper = line.toUpperCase();
        if (upper.startsWith('EHLO')) socket.write('250-test.local\r\n250 AUTH LOGIN PLAIN\r\n');
        else if (upper.startsWith('HELO')) socket.write('250 test.local\r\n');
        else if (upper.startsWith('AUTH LOGIN')) {
          authStep = 1;
          socket.write('334 VXNlcm5hbWU6\r\n');
        } else if (upper.startsWith('AUTH PLAIN')) socket.write('235 Authentication successful\r\n');
        else if (authStep === 1) {
          authStep = 2;
          socket.write('334 UGFzc3dvcmQ6\r\n');
        } else if (authStep === 2) {
          authStep = 0;
          socket.write('235 Authentication successful\r\n');
        } else if (upper.startsWith('MAIL FROM')) {
          afsender = (line.match(/<([^>]*)>/) || [])[1] || '';
          socket.write('250 OK\r\n');
        } else if (upper.startsWith('RCPT TO')) {
          modtager = (line.match(/<([^>]*)>/) || [])[1] || '';
          socket.write('250 OK\r\n');
        } else if (upper.startsWith('DATA')) {
          inData = true;
          socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
        } else if (upper.startsWith('QUIT')) {
          socket.write('221 Bye\r\n');
          socket.end();
        } else socket.write('250 OK\r\n');
      }
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(smtpPort, '127.0.0.1', () => resolve(server));
  });
}

const smtp = await startSmtp();
clean();

// Først seedes testdatabasen, så der er en medarbejder at nulstille.
const seed = spawn(process.execPath, ['scripts/seed.js'], {
  cwd: root,
  env: { ...process.env, INOUT_DATA_DIR: dataDir, INOUT_DB: dbPath },
  stdio: 'ignore',
});
await new Promise((resolve) => seed.on('exit', resolve));
check('Testdatabasen er seedet', existsSync(dbPath), dbPath);

/* --------------------------------------------------------------- appen kører */

const server = spawn(process.execPath, ['server.js'], {
  cwd: root,
  env: {
    ...process.env,
    INOUT_DATA_DIR: dataDir,
    INOUT_DB: dbPath,
    PORT: port,
    INOUT_SMTP_HOST: '127.0.0.1',
    INOUT_SMTP_PORT: String(smtpPort),
    INOUT_SMTP_USER: 'no-reply@example.com',
    INOUT_SMTP_PASSWORD: 'hemmelighed',
    INOUT_MAIL_FROM: 'no-reply@example.com',
    INOUT_APP_URL: 'https://inout.example.com',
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
check('Serveren starter med mailopsætning', up, up ? '' : output.slice(-400));

async function post(path, body, cookie) {
  const res = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

if (up) {
  // Sæt en adgangskode, så kontoen ligner en rigtig medarbejder.
  const sat = await post('/api/password', { email, password: gammelKode, confirm: gammelKode });
  check('Medarbejderen får en adgangskode', sat.status === 200 || sat.status === 409, `HTTP ${sat.status}`);

  // 1. Bed om en kode
  const request = await post('/api/password-reset/request', { email });
  check('Anmodningen svarer 200', request.status === 200, JSON.stringify(request.data));
  check('Svaret afslører ikke om mailadressen findes', /Hvis mailadressen findes/.test(request.data.message || ''));
  check('Anmodningen giver et token', typeof request.data.token === 'string' && request.data.token.length > 10);

  // 2. Mailen skal være kommet med koden og linket
  await new Promise((r) => setTimeout(r, 600));
  const mail = modtagne[modtagne.length - 1];
  check('Der er sendt én mail', Boolean(mail), `antal=${modtagne.length}`);
  check('Mailen er sendt til medarbejderen', mail?.to === email, mail?.to);
  check('Mailen er sendt fra afsenderadressen', mail?.from === 'no-reply@example.com', mail?.from);
  const kodeMatch = /Din kode er:\s*(\d{6})/.exec(mail?.body || '');
  check('Mailen indeholder en 6-cifret kode', Boolean(kodeMatch), (mail?.body || '').slice(0, 120));
  const kode = kodeMatch?.[1] || '';
  check(
    'Linket i mailen indeholder tokenet',
    (mail?.body || '').includes(`nulstil=${request.data.token}`),
    (mail?.body || '').split('\n').find((l) => l.includes('nulstil')) || '',
  );

  // 3. En forkert kode afvises
  const forkert = await post('/api/password-reset/verify', { token: request.data.token, code: '000000' === kode ? '111111' : '000000' });
  check('En forkert kode afvises', forkert.status === 400, JSON.stringify(forkert.data));
  check('Fejlmeldingen fortæller hvor mange forsøg der er', /forsøg tilbage/.test(forkert.data.error || ''), forkert.data.error);

  // 4. Den rigtige kode virker
  const rigtig = await post('/api/password-reset/verify', { token: request.data.token, code: kode });
  check('Den rigtige kode godkendes', rigtig.status === 200 && rigtig.data.ok === true, JSON.stringify(rigtig.data));

  // 5. Den nye adgangskode sættes
  const ny = await post('/api/password-reset/complete', {
    token: request.data.token,
    code: kode,
    password: nyKode,
    confirm: nyKode,
  });
  check('Den nye adgangskode gemmes', ny.status === 200 && ny.data.ok === true, JSON.stringify(ny.data));

  const loginNy = await post('/api/login', { email, password: nyKode });
  check('Login med den nye adgangskode virker', loginNy.status === 200 && loginNy.data.ok === true, `HTTP ${loginNy.status}`);
  const loginGammel = await post('/api/login', { email, password: gammelKode });
  check('Den gamle adgangskode holder ikke længere', loginGammel.status === 401, `HTTP ${loginGammel.status}`);

  // 6. Koden må ikke bruges to gange
  const igen = await post('/api/password-reset/verify', { token: request.data.token, code: kode });
  check('Koden kan ikke bruges to gange', igen.status === 400, JSON.stringify(igen.data));

  // 7. En ny kode annullerer den gamle
  const request2 = await post('/api/password-reset/request', { email });
  await new Promise((r) => setTimeout(r, 500));
  const mail2 = modtagne[modtagne.length - 1];
  const kode2 = /Din kode er:\s*(\d{6})/.exec(mail2?.body || '')?.[1] || '';
  const gammeltToken = request.data.token;
  const medGammel = await post('/api/password-reset/verify', { token: gammeltToken, code: kode2 });
  check('En ny kode annullerer den gamle', medGammel.status === 400, JSON.stringify(medGammel.data));
  const medNy = await post('/api/password-reset/verify', { token: request2.data.token, code: kode2 });
  check('Den nyeste kode virker', medNy.status === 200, JSON.stringify(medNy.data));

  // 8. Ukendte mailadresser må ikke afsløres
  const ukendt = await post('/api/password-reset/request', { email: 'findesikke@example.com' });
  check(
    'Ukendt mailadresse svarer som en kendt',
    ukendt.status === 200 && ukendt.data.message === request.data.message && !ukendt.data.token,
    JSON.stringify(ukendt.data),
  );

  // 9. Kodefeltet accepterer kun 6 tal
  const bogstaver = await post('/api/password-reset/verify', { token: request2.data.token, code: 'abcdef' });
  check('Kodefeltet afviser andet end 6 tal', bogstaver.status === 400, JSON.stringify(bogstaver.data));
}

/* --------------------------------------------------------------- oprydning */

server.kill();
smtp.close();
await new Promise((r) => setTimeout(r, 400));
clean();

const fejl = results.filter((ok) => !ok).length;
console.log(`\n${results.length - fejl} bestået, ${fejl} fejlede.`);
process.exit(fejl ? 1 : 0);
