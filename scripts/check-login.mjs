// Viser login-status for alle medarbejdere — read only.
import { db } from '../db.js';

const rows = db
  .prepare('SELECT id, name, email, role, active, password_hash, job_title FROM members ORDER BY id')
  .all();
for (const row of rows) {
  console.log(
    `${row.id} ${row.name} <${row.email}> role=${row.role} active=${row.active} kode=${
      row.password_hash ? 'sat' : 'ikke sat'
    } stilling=${row.job_title || '—'}`,
  );
}
const entries = db.prepare('SELECT COUNT(*) n FROM entries').get().n;
console.log('registreringer:', entries);
