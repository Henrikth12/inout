// Tjek at .htaccess-reglerne fanger både "/server.js" og "server.js".
// (?i) i .htaccess svarer til 'i'-flagget her.
const patterns = [
  '^/?(server|db|csv|auth|shortcuts|branding|mailer|status-colors)\\.js$',
  '^/?data/',
  '^/?scripts/',
  '^/?public/',
  '^/?(package\\.json|readme\\.md|deploy\\.md|releases\\.md|\\.gitignore)$',
  '^/?\\.(ht|git|env)',
];

const urls = [
  '/server.js', 'server.js', '/db.js', '/auth.js', '/shortcuts.js', '/csv.js',
  '/branding.js', '/mailer.js', '/status-colors.js',
  '/data/inout.db', 'data/inout.db', '/data/', 'data/',
  '/scripts/seed.js', 'scripts/seed.js', '/scripts/', '/public/index.html', 'public/index.html',
  '/package.json', '/README.md', '/DEPLOY.md', '/RELEASES.md', '/.gitignore', '/.htaccess',
  // Disse skal PASSERE — appen serverer dem selv
  '/', '/app.js', '/modules.js', '/styles.css', '/img/inout-mark.svg',
  '/api/me', '/api/login', '/avatars/12.png',
];

let fejl = 0;
for (const url of urls) {
  const ramt = patterns.some((p) => new RegExp(p, 'i').test(url));
  const skalBlockeres = !/^\/?(app\.js|modules\.js|styles\.css|api\/|img\/|avatars\/|favicon|$)/.test(url);
  const ok = ramt === skalBlockeres;
  if (!ok) fejl += 1;
  console.log(`${ok ? '  OK  ' : ' FEJL '} ${url.padEnd(38)} ${ramt ? 'blokeres' : 'passerer'}`);
}
console.log(fejl ? `\n${fejl} fejl.` : '\nAlle mønstre fanger det, de skal.');
process.exit(fejl ? 1 : 0);
