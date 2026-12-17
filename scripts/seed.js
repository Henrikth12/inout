// Seed: en generisk eksempelorganisation.
//
// Strukturen er lavet, så en ny installation har noget at vise sig med:
// en organisation, en række hovedområder, teams under dem og en håndfuld
// demokonti, der er tjekket ind og ud.
//
// Alle navne er opdigtede, og alle mailadresser ligger på example.com —
// et domæne, der er reserveret til eksempler og aldrig modtager post.
// Demokontiene skal slettes, når de rigtige medarbejdere kommer på plads.

import { db, departments, entries, members, statuses, teams } from '../db.js';
import { setBranding } from '../branding.js';

const STATUSES = [
  { label: 'På arbejde', color: '#34d399' },
  { label: 'I møde', color: '#f5b544' },
  { label: 'Hjemme', color: '#a78bfa' },
  { label: 'Hjemmearbejde', color: '#818cf8' },
  { label: 'Ferie', color: '#22d3ee' },
  { label: 'Syg', color: '#f87171' },
  { label: 'Barsel', color: '#f472b6' },
  { label: 'Orlov', color: '#a3e635' },
  { label: 'Undervisning', color: '#c084fc' },
  { label: 'Service', color: '#fbbf24' },
  { label: 'Support', color: '#06b6d4' },
  { label: 'Udflugt', color: '#fb923c' },
  { label: 'Møde ude', color: '#f97316' },
  { label: 'Workshop', color: '#ec4899' },
  { label: 'Arbejder i felten', color: '#84cc16' },
  { label: 'Løntidsfrie', color: '#94a3b8' },
];

/**
 * Eksempelorganisationen.
 *
 * Lederne er stillingstitler — ikke navne — så der ikke står en rigtig
 * persons navn i en installation, der deles videre.
 */
const ORG = {
  name: 'Eksempelorganisationen',
  leader: 'Direktør',
  areas: [
    {
      name: 'Ledelse',
      leader: 'Ledelsesfunktion',
      teams: [],
      sub: [
        { name: 'HR og Fællesskab', leader: 'HR-chef' },
        { name: 'Kommunikation', leader: 'Kommunikationschef' },
        { name: 'Økonomi og Kontrakter', leader: 'Økoniechef' },
      ],
    },
    {
      name: 'Drift',
      leader: 'Driftschef',
      teams: [
        { name: 'Infrastruktur', leader: 'Teamleder' },
        { name: 'Netværk', leader: 'Teamleder' },
        { name: 'Databaser', leader: 'Teamleder' },
        { name: 'Serverdrift', leader: 'Teamleder' },
      ],
    },
    {
      name: 'Support',
      leader: 'Supportchef',
      teams: [
        { name: 'Servicedesk', leader: 'Teamleder' },
        { name: 'Brugersupport', leader: 'Teamleder' },
        { name: 'Onsite', leader: 'Teamleder' },
        { name: 'Service og vedligehold', leader: 'Teamleder' },
      ],
    },
    {
      name: 'Udvikling',
      leader: 'Udviklingschef',
      teams: [
        { name: 'Applikationer', leader: 'Teamleder' },
        { name: 'Integrationer', leader: 'Teamleder' },
        { name: 'Kvalitet og test', leader: 'Teamleder' },
        { name: 'Data og rapportering', leader: 'Teamleder' },
      ],
    },
    {
      name: 'Sikkerhed',
      leader: 'Sikkerhedschef',
      teams: [
        { name: 'Informationssikkerhed', leader: 'Teamleder' },
        { name: 'Driftssikkerhed', leader: 'Teamleder' },
      ],
    },
    {
      name: 'Administration',
      leader: 'Administrationschef',
      teams: [
        { name: 'Facility', leader: 'Teamleder' },
        { name: 'Juridisk', leader: 'Teamleder' },
        { name: 'Indkøb', leader: 'Teamleder' },
      ],
    },
  ],
};

/** Demokonti — fordelt i organisationen. */
const DEMO_MEMBERS = [
  { name: 'Aline Sørensen', email: 'aline@example.com', path: ['Drift', 'Infrastruktur'], role: 'admin' },
  { name: 'Bo Jørgensen', email: 'bo@example.com', path: ['Drift', 'Netværk'] },
  { name: 'Camilla Holm', email: 'camilla@example.com', path: ['Support', 'Servicedesk'] },
  { name: 'Daniel Bæk', email: 'daniel@example.com', path: ['Support', 'Brugersupport'] },
  { name: 'Emil Thomsen', email: 'emil@example.com', path: ['Udvikling', 'Applikationer'] },
  { name: 'Freja Madsen', email: 'freja@example.com', path: ['Udvikling', 'Data og rapportering'] },
  { name: 'Gustav Nissen', email: 'gustav@example.com', path: ['Drift', 'Databaser'] },
  { name: 'Hanne Kirk', email: 'hanne@example.com', path: ['Ledelse', 'HR og Fællesskab'] },
  { name: 'Ida Vendelboe', email: 'ida@example.com', path: ['Udvikling', 'Integrationer'] },
  { name: 'Jonas Riis', email: 'jonas@example.com', path: ['Sikkerhed', 'Driftssikkerhed'] },
  { name: 'Karen Vester', email: 'karen@example.com', path: ['Administration', 'Indkøb'] },
  { name: 'Lars Øster', email: 'lars@example.com', path: ['Ledelse', 'Økonomi og Kontrakter'] },
];

/** Hvilke demokonti der står som tjekket ind, med status og bemærkning. */
const PRESENT = {
  'aline@example.com': { status: 'På arbejde', minutes: 95, note: 'Udbudt licens til et nyt system' },
  'bo@example.com': { status: 'I møde', minutes: 40, note: 'Driftsmøde' },
  'camilla@example.com': { status: 'På arbejde', minutes: 150, note: 'Kode review' },
  'daniel@example.com': { status: 'Support', minutes: 25, note: 'Nede i et mødelokale' },
  'hanne@example.com': { status: 'Ferie', minutes: 0 },
  'freja@example.com': { status: 'På arbejde', minutes: 75 },
  'gustav@example.com': { status: 'Undervisning', minutes: 30, note: 'Data-workshop' },
  'emil@example.com': { status: 'Service', minutes: 20, note: 'Serverudskiftning' },
  'lars@example.com': { status: 'Møde ude', minutes: 60 },
};

function main() {
  const existing = members.count();
  if (existing > 0) {
    console.log(`Der er allerede ${existing} medarbejdere i databasen. Kør "npm run reset" forfra.`);
    return;
  }

  STATUSES.forEach((status, index) => {
    statuses.create({ label: status.label, color: status.color, sort_order: index });
  });
  const statusByLabel = new Map(statuses.all().map((s) => [s.label, s]));

  const root = departments.create(ORG.name, { leader: ORG.leader, sort_order: 0 });
  const deptIds = new Map([[root.name, root.id]]);
  const teamIds = new Map();

  ORG.areas.forEach((area, index) => {
    const dept = departments.create(area.name, { parent_id: root.id, leader: area.leader, sort_order: index });
    deptIds.set(area.name, dept.id);
    area.teams.forEach((team, teamIndex) => {
      const created = teams.create(dept.id, team.name, { leader: team.leader, sort_order: teamIndex });
      teamIds.set(`${area.name}|${team.name}`, created.id);
    });
    (area.sub || []).forEach((sub, subIndex) => {
      const created = departments.create(sub.name, { parent_id: dept.id, leader: sub.leader, sort_order: subIndex });
      deptIds.set(sub.name, created.id);
    });
  });

  // Branding følger eksempelorganisationen, så en ny installation ser
  // færdig ud. Den ændres i admin, når den rigtige organisation sættes op.
  setBranding({ orgName: ORG.name, unitName: 'Eksempelafdelingen' });

  for (const demo of DEMO_MEMBERS) {
    const last = demo.path[demo.path.length - 1];
    const parentName = demo.path.length > 1 ? demo.path[demo.path.length - 2] : ORG.name;
    const teamKey = `${parentName}|${last}`;
    const teamId = teamIds.get(teamKey) ?? null;
    const deptId = teamId ? deptIds.get(parentName) : deptIds.get(last) ?? root.id;

    const member = members.create({
      email: demo.email,
      name: demo.name,
      department_id: deptId,
      team_id: teamId,
      role: demo.role,
    });

    const plan = PRESENT[demo.email];
    if (!plan) {
      entries.add({ member_id: member.id, action: 'out', status_id: null, note: null });
      continue;
    }
    const status = statusByLabel.get(plan.status) || null;
    const at = new Date(Date.now() - plan.minutes * 60000).toISOString();
    db.prepare('INSERT INTO entries (member_id, action, at, status_id, note, source) VALUES (?, ?, ?, ?, ?, ?)').run(
      member.id,
      'in',
      at,
      status?.id ?? null,
      plan.note ?? null,
      'seed',
    );
  }

  console.log('Seed gennemført:');
  console.log(`  Organisation: ${ORG.name}`);
  console.log(`  Hovedområder: ${ORG.areas.length}`);
  console.log(`  Teams:        ${teams.all().length}`);
  console.log(`  Medarbejdere: ${members.count()} (demokonti)`);
  console.log(`  Statusser:    ${statuses.activeCount()} / 20`);
  console.log('\nFørste medarbejder der sætter en adgangskode bliver administrator.');
}

main();
