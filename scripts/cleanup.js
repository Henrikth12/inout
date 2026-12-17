// Fjerner testdata (statusser oprettet af selvtesten) og nulstiller adgangskoder,
// så alle medarbejdere selv sætter deres egen kode ved første login.
import { db, members, statuses } from '../db.js';

const removed = db.prepare("DELETE FROM statuses WHERE label LIKE 'Teststatus%'").run().changes;
const removedEntries = db.prepare("DELETE FROM entries WHERE note = 'Test'").run().changes;
const removedDepts = db.prepare("DELETE FROM departments WHERE name LIKE 'Testområde%'").run().changes;
let cleared = 0;
for (const member of members.all()) {
  if (member.password_hash) {
    members.update(member.id, { password_hash: null });
    cleared += 1;
  }
}

console.log(`Fjernet ${removed} teststatusser, ${removedEntries} test-registreringer og ${removedDepts} testafdelinger.`);
console.log(`Nulstillet ${cleared} adgangskoder.`);
console.log(`Aktive statusser: ${statuses.activeCount()} / 20`);
console.log('Indstillingen "vis mailadresser på login-siden" er ikke ændret — den er administratorens valg.');
