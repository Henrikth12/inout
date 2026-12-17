// Tjekker den nye struktur efter migreringen.
import { db } from '../db.js';

const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name").all().map((r) => r.name);
console.log('tabeller:', tables.join(', '));

const cols = (table) => db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
console.log('members:', cols('members').join(', '));
console.log('entries:', cols('entries').join(', '));
console.log('medarbejdere:', db.prepare('SELECT COUNT(*) n FROM members').get().n);
