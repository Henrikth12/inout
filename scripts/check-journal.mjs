// Midlertidig kontrol af journal-tilstandene i db.js.
// Sætter INOUT_SQLITE_JOURNAL og importerer db.js, som kører logikken.
const wanted = process.argv[2] ?? '';
if (wanted) process.env.INOUT_SQLITE_JOURNAL = wanted;

const { db } = await import('../db.js');
const mode = db.prepare('PRAGMA journal_mode').get();
console.log(`RESULTAT env=${wanted || '(ikke sat)'} -> journal_mode=${mode.journal_mode}`);
process.exit(0);
