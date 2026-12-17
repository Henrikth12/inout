// Udskriver organisationen som træ, så den kan holdes op mod organisationsdiagrammet.
import { organisation } from '../db.js';

const org = organisation();

function print(node, depth) {
  const pad = '  '.repeat(depth);
  const leader = node.leader ? ` — ${node.leader}` : '';
  const teams = (node.teams || []).length;
  const subs = (node.departments || []).length;
  console.log(`${pad}${node.name}${leader}  [${teams} teams, ${subs} underafdelinger]`);
  for (const team of node.teams || []) {
    const teamLeader = team.leader ? ` — ${team.leader}` : '';
    console.log(`${pad}  · ${team.name}${teamLeader}`);
  }
  for (const child of node.departments || []) print(child, depth + 1);
}

console.log('ORGANISATION (som seedet)');
for (const root of org.tree) print(root, 0);
console.log(`\nI alt: ${org.tree.length} rod, ${org.loose.members.length} uden tilknytning.`);
