// Nulstiller appen til levering: ingen adgangskoder, ingen check in/ud,
// ingen demo-udseende, ingen testbeskeder, begivenheder eller bestillinger.
// Strukturen (afdelinger, teams, medarbejdere, statusser) bliver.
import { db, members, statuses, departments, teams } from '../db.js';

const entries = db.prepare('DELETE FROM entries').run().changes;
const messages = db.prepare('DELETE FROM messages').run().changes;
const events = db.prepare('DELETE FROM events').run().changes;
const bookings = db.prepare('DELETE FROM bookings').run().changes;
const resources = db.prepare('DELETE FROM resources').run().changes;
const avatars = db.prepare('UPDATE members SET avatar = NULL, avatar_color = NULL').run().changes;
let cleared = 0;
for (const member of members.all()) {
  if (member.password_hash) {
    members.update(member.id, { password_hash: null });
    cleared += 1;
  }
}

const admin = members.all().filter((m) => m.role === 'admin');
console.log(
  `Slet ${entries} registreringer, ${messages} beskeder, ${events} begivenheder, ${bookings} bestillinger og ${resources} ressourcer.`,
);
console.log(`Nulstillet ${avatars} avatarer og ${cleared} adgangskoder.`);
console.log(`Medarbejdere: ${members.count()} (${admin.map((m) => m.name).join(', ') || 'ingen'} som administrator).`);
console.log(`Afdelinger: ${departments.all().length}, teams: ${teams.all().length}.`);
console.log(`Statusser: ${statuses.activeCount()} / 20 aktive.`);
