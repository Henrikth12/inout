// Efterligner LiteSpeeds lsnode.js: appen indlæses med require() fra CommonJS.
// Det er præcis den måde, webserveren starter appen på — så dette er den
// test, der fanger fejl som ERR_REQUIRE_ASYNC_MODULE.
//
// Kør:  node scripts/check-lsnode.cjs

const path = require('node:path');
const os = require('node:os');
const fs = require('node:fs');

const appPath = path.resolve(__dirname, '..', 'server.js');
const port = process.env.CHECK_PORT || '8159';
const dbPath = path.join(os.tmpdir(), `inout-lsnode-${Date.now()}.db`);

process.env.PORT = port;
process.env.INOUT_DB = dbPath;
process.env.HOST = process.env.HOST || '127.0.0.1';

console.log(`Indlæser ${appPath} med require() — som LiteSpeed gør`);

let mod;
try {
  mod = require(appPath);
} catch (error) {
  console.error('FEJL — appen kan ikke indlæses:');
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
}

console.log('OK — modulet blev indlæst.');
console.log('Eksporter:', Object.keys(mod).length ? Object.keys(mod).join(', ') : '(ingen)');

(async () => {
  const res = await fetch(`http://127.0.0.1:${port}/health`);
  const data = await res.json();
  const ok = res.ok && data.ok === true && data.version;
  console.log(`/health -> HTTP ${res.status} ${JSON.stringify(data)}`);
  console.log(ok ? 'PASS — appen starter og svarer, præcis som på webhosten.' : 'FAIL — /health svarer ikke som forventet.');

  for (const suffix of ['', '-wal', '-shm']) {
    const file = `${dbPath}${suffix}`;
    // Filen kan stadig være låst, fordi appen kører. Det er ligegyldigt —
    // den ligger i %TEMP% og ryddes af Windows selv.
    try {
      if (fs.existsSync(file)) fs.unlinkSync(file);
    } catch {
      /* låst — lad den ligge */
    }
  }
  process.exit(ok ? 0 : 1);
})();
