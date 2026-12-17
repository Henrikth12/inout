// Viser de seneste registreringer for en medarbejder — read only.
import { db } from '../db.js';

const rows = db
  .prepare(
    `SELECT e.id, e.action, e.at, e.note, e.return_at, e.status_id, s.label AS status
     FROM entries e LEFT JOIN statuses s ON s.id = e.status_id
     WHERE e.member_id = 1
     ORDER BY e.id DESC LIMIT 5`,
  )
  .all();
for (const row of rows) {
  console.log(
    `#${row.id} ${row.action} ${row.at} status=${row.status || '—'} retur=${row.return_at || '—'} note=${row.note || '—'}`,
  );
}
