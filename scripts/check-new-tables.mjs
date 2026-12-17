// Viser indholdet i de nye tabeller — read only.
import { db } from '../db.js';

console.log('BEGIVENHEDER');
for (const row of db.prepare('SELECT id, member_id, title, location, starts_at, ends_at FROM events ORDER BY id').all()) {
  console.log(`  #${row.id} "${row.title}" ${row.location || ''} ${row.starts_at}`);
}

console.log('BESKEDER');
for (const row of db
  .prepare('SELECT m.id, s.name AS sender, r.name AS recipient, m.body, m.created_at, m.read_at FROM messages m JOIN members s ON s.id = m.sender_id JOIN members r ON r.id = m.recipient_id ORDER BY m.id')
  .all()) {
  console.log(`  #${row.id} ${row.sender} -> ${row.recipient}: "${row.body}" (${row.created_at}, læst=${row.read_at ? 'ja' : 'nej'})`);
}

console.log('RESSOURCER');
for (const row of db.prepare('SELECT id, name, kind, location FROM resources').all()) {
  console.log(`  #${row.id} ${row.name} (${row.kind}) ${row.location || ''}`);
}

console.log('BESTILLINGER');
for (const row of db
  .prepare('SELECT b.id, r.name AS ressource, m.name AS af, b.title, b.starts_at FROM bookings b JOIN resources r ON r.id = b.resource_id JOIN members m ON m.id = b.member_id')
  .all()) {
  console.log(`  #${row.id} ${row.ressource} · ${row.af} · ${row.title || ''} ${row.starts_at}`);
}
