// Kører hele selvtesten i en egen database og på en egen port,
// så den aldrig rører den rigtige app.
import { spawn } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dbPath = join(root, 'data', 'selftest.db');
const port = process.env.TEST_PORT || '8091';

function run(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, ...env },
      stdio: 'inherit',
    });
    child.on('exit', (code) => resolve(code ?? 0));
  });
}

async function waitForServer(base, tries = 60) {
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return true;
    } catch {
      /* endnu ikke klar */
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

function removeDb() {
  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`;
    if (existsSync(file)) rmSync(file);
  }
}

removeDb();

console.log('1/3 — seed testdatabasen');
if ((await run(['scripts/seed.js'], { INOUT_DB: dbPath })) !== 0) process.exit(1);

console.log('2/3 — starter testserveren');
const server = spawn(process.execPath, ['server.js'], {
  cwd: root,
  env: { ...process.env, INOUT_DB: dbPath, PORT: port },
  stdio: 'ignore',
});

const base = `http://127.0.0.1:${port}`;
if (!(await waitForServer(base))) {
  console.error('Testserveren startede ikke.');
  server.kill();
  removeDb();
  process.exit(1);
}

console.log('3/3 — kører selvtesten\n');
const code = await run(['scripts/test.js'], { BASE: base });

// Luk serveren og vent på, at den slipper databasefilen.
await new Promise((resolve) => {
  if (server.exitCode !== null) return resolve();
  server.on('exit', resolve);
  server.kill();
  setTimeout(resolve, 3000);
});
await new Promise((r) => setTimeout(r, 400));

for (let attempt = 0; attempt < 5; attempt += 1) {
  try {
    removeDb();
    break;
  } catch {
    await new Promise((r) => setTimeout(r, 400));
  }
}
process.exit(code);
