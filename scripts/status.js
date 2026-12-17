// Kort status: vis den aktuelle tilstand for en medarbejder (bruges til kontrol).
import { db } from '../db.js';

const email = process.argv[2] || 'aline@example.com';
const row = db
  .prepare(
    `SELECT m.email, m.name, m.role, e.action, e.at, e.note, s.label AS status
     FROM members m
     LEFT JOIN entries e ON e.id = (SELECT id FROM entries WHERE member_id = m.id ORDER BY id DESC LIMIT 1)
     LEFT JOIN statuses s ON s.id = e.status_id
     WHERE m.email = ?`,
  )
  .get(email);

console.log(row ? JSON.stringify(row, null, 2) : `Ingen medarbejder med ${email}`);
console.log(`Adgangskode sat: ${row ? Boolean(db.prepare('SELECT password_hash FROM members WHERE email = ?').get(email).password_hash) : false}`);
