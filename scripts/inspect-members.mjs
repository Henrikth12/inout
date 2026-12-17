// Kortlægning af medarbejdernes placering i træet — read only.
import { db } from '../db.js';

const members = db
  .prepare('SELECT id, name, team_id, department_id, role, active FROM members ORDER BY name')
  .all();
console.log('MEDARBEJDERE', members.length);
for (const m of members) {
  console.log(`  ${m.id} ${m.name} team=${m.team_id} dept=${m.department_id} active=${m.active}`);
}

const teams = db.prepare('SELECT id, name, department_id FROM teams ORDER BY id').all();
console.log('\nTEAMS', teams.length);
for (const t of teams) {
  const n = db.prepare('SELECT COUNT(*) n FROM members WHERE team_id = ? AND active = 1').get(t.id).n;
  console.log(`  ${t.id} ${t.name} dept=${t.department_id} medlemmer=${n}`);
}

const depts = db.prepare('SELECT id, name, parent_id FROM departments ORDER BY id').all();
console.log('\nDEPARTMENTS', depts.length);
for (const d of depts) {
  const n = db
    .prepare('SELECT COUNT(*) n FROM members WHERE department_id = ? AND team_id IS NULL AND active = 1')
    .get(d.id).n;
  console.log(`  ${d.id} ${d.name} parent=${d.parent_id} løse=${n}`);
}
