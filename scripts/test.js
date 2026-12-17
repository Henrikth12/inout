// Selvtest af In/Out: login, cookie, check in/out, status, tværs-team-synkronisering, admin.
const BASE = process.env.BASE || 'http://127.0.0.1:8090';

let passed = 0;
let failed = 0;

function check(label, condition, detail = '') {
  if (condition) {
    passed += 1;
    console.log(`  OK   ${label}`);
  } else {
    failed += 1;
    console.log(`  FEJL ${label}${detail ? ` — ${detail}` : ''}`);
  }
}

async function call(path, { method = 'GET', body, cookie } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      ...(body ? { 'Content-Type': 'application/json' } : {}),
      ...(cookie ? { Cookie: cookie } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return { status: res.status, data, setCookie };
}

const sessionCookie = (res) => (res.setCookie || '').split(';')[0];

/** Til CSV- og andre filer, der ikke er JSON. */
async function callText(path, { method = 'GET', cookie } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: cookie ? { Cookie: cookie } : {},
  });
  return { status: res.status, text: await res.text() };
}

/** Alle teams i et afdelingstræ. */
function flattenTeams(nodes) {
  const out = [];
  for (const node of nodes || []) {
    out.push(...(node.teams || []));
    out.push(...flattenTeams(node.departments));
  }
  return out;
}

/** Alle afdelinger (inkl. underafdelinger) i et træ. */
function flattenDepartments(nodes) {
  const out = [];
  for (const node of nodes || []) {
    out.push(node);
    out.push(...flattenDepartments(node.departments));
  }
  return out;
}

async function main() {
  console.log(`In/Out — selvtest mod ${BASE}\n`);

  /* 1 — Ikke logget ind */
  const anon = await call('/api/session');
  check('Ukendt bruger er ikke logget ind', anon.status === 200 && anon.data.authenticated === false);
  const guarded = await call('/api/teams');
  check('Uden cookie er /api/teams lukket', guarded.status === 401);

  /* 2 — Sæt adgangskode */
  const email = 'aline@example.com';
  const password = 'Eksempel2026';
  let setup = await call('/api/password', { method: 'POST', body: { email, password, confirm: password } });
  if (setup.status === 409) {
    // Adgangskoden er allerede sat — log ind i stedet, så testen kan køres igen.
    setup = await call('/api/login', { method: 'POST', body: { email, password } });
  }
  check('Førstegangs adgangskode sættes (eller login virker)', setup.status === 200 && setup.data.ok === true, JSON.stringify(setup.data));
  check('Brugeren er administrator', setup.data.member?.role === 'admin');
  const cookie1 = sessionCookie(setup);
  check('Cookie udstedes ved login', cookie1.startsWith('inout_session='));

  /* 3 — Cookie gemmer mailadressen */
  const decoded = decodeURIComponent(cookie1.split('=')[1]);
  const payload = JSON.parse(Buffer.from(decoded.split('.')[0], 'base64url').toString('utf8'));
  check('Cookie indeholder mailadressen', payload.email === email, JSON.stringify(payload));

  /* 4 — Forkert adgangskode */
  const wrong = await call('/api/login', { method: 'POST', body: { email, password: 'forkert' } });
  check('Forkert adgangskode afvises', wrong.status === 401);

  /* 4b — Login i to trin: mailadressen først, så kodeordet */
  const stepOne = await call('/api/login', { method: 'POST', body: { email } });
  check(
    'Mailadresse alene svarer med "indtast dit kodeord"',
    stepOne.status === 200 && stepOne.data.needsPasswordOnly === true,
    JSON.stringify(stepOne.data),
  );
  const unknown = await call('/api/login', { method: 'POST', body: { email: 'findesikke@example.com' } });
  check('Ukendt mailadresse afvises tydeligt', unknown.status === 404, JSON.stringify(unknown.data));
  const noCode = await call('/api/login', { method: 'POST', body: { email: 'hanne@example.com' } });
  check(
    'Konto uden kodeord beder om at sætte et',
    noCode.status === 409 && noCode.data.needsPassword === true,
    JSON.stringify(noCode.data),
  );
  const twice = await call('/api/password', { method: 'POST', body: { email, password } });
  check('Adgangskoden kan kun sættes én gang', twice.status === 409, JSON.stringify(twice.data));

  /* 5 — Korrekt adgangskode */
  const login = await call('/api/login', { method: 'POST', body: { email, password } });
  check('Login med e-mail og adgangskode virker', login.status === 200 && login.data.ok === true);
  const cookie2 = sessionCookie(login);

  /* 6 — Tjek ud / ind via ½-knappen */
  const out = await call('/api/checkin', { method: 'POST', body: { action: 'out' }, cookie: cookie2 });
  check('Tjek ud registreres', out.status === 200 && out.data.state.action === 'out');
  const pin = await call('/api/checkin', { method: 'POST', body: { action: 'in' }, cookie: cookie2 });
  check('Tjek ind registreres', pin.status === 200 && pin.data.state.action === 'in');
  check('Tjek ind får en standardstatus', Boolean(pin.data.state.status_id));

  /* 7 — Status kan ændres undervejs */
  const statuses = await call('/api/statuses', { cookie: cookie2 });
  const statusList = statuses.data.statuses || [];
  check('Statusser leveres', statusList.length > 0 && statusList.length <= 20, `antal=${statusList.length}`);
  const target = statusList.find((s) => s.label === 'I møde') || statusList[0];
  const setStatus = await call('/api/state', { method: 'POST', body: { status_id: target.id, note: 'Test' }, cookie: cookie2 });
  check('Status kan sættes undervejs', setStatus.data.state.status_id === target.id && setStatus.data.state.action === 'in');
  check('Bemærkning gemmes', setStatus.data.state.note === 'Test');

  /* 8 — Andet team ser status */
  const teamsHenrik = await call('/api/teams', { cookie: cookie2 });
  check('Teams leveres med medarbejdere', teamsHenrik.status === 200 && teamsHenrik.data.tree.length > 0);

  const allTeams = flattenTeams(teamsHenrik.data.tree);
  const allDepartments = flattenDepartments(teamsHenrik.data.tree);
  check('Der er afdelinger i træet', allDepartments.length > 0, `antal=${allDepartments.length}`);
  check('Der er teams i træet', allTeams.length > 0, `antal=${allTeams.length}`);

  const root = teamsHenrik.data.tree[0];
  check('Træet har ét rodnavn', teamsHenrik.data.tree.length === 1, root?.name);
  check('Roden har underafdelinger', (root?.departments || []).length > 0, `${root?.departments?.length} områder`);
  check('Roden summerer medarbejdere', root?.counts?.total > 0, `total=${root?.counts?.total}`);

  const otherTeams = allTeams.filter((t) => t.id !== teamsHenrik.data.myTeamId && t.counts?.total > 0);
  check('Der er andre teams synlige', otherTeams.length > 0, `antal=${otherTeams.length}`);
  // Vi kigger efter den medarbejder, der faktisk sidder i et andet team.
  let otherMember = null;
  let otherTeamName = '';
  for (const team of otherTeams) {
    const members = await call(`/api/members?team=${team.id}`, { cookie: cookie2 });
    const hit = (members.data.members || []).find((m) => m.email === 'camilla@example.com');
    if (hit) {
      otherMember = hit;
      otherTeamName = team.name;
      break;
    }
  }
  check('Medarbejdere i andre teams er synlige', Boolean(otherMember), otherTeamName);
  check('Mit eget team er markeret', teamsHenrik.data.myTeamId === allTeams.find((t) => t.id === teamsHenrik.data.myTeamId)?.id);

  /* 9 — En anden bruger ser den tjekkede ind */
  const mbechEmail = 'freja@example.com';
  let mbechSetup = await call('/api/password', { method: 'POST', body: { email: mbechEmail, password: 'Test12345', confirm: 'Test12345' } });
  if (mbechSetup.status === 409) {
    mbechSetup = await call('/api/login', { method: 'POST', body: { email: mbechEmail, password: 'Test12345' } });
  }
  check('Anden medarbejder kan sætte egen adgangskode', mbechSetup.status === 200);
  const cookie3 = sessionCookie(mbechSetup);
  const teamsMbech = await call('/api/teams', { cookie: cookie3 });
  check('Træet leveres uden medarbejderdata', !flattenTeams(teamsMbech.data.tree).some((t) => t.members?.length));
  const henrikTeam = flattenTeams(teamsMbech.data.tree).find((t) => t.counts?.total > 0 && t.id !== teamsHenrik.data.myTeamId);
  const henrikSeen = (
    (await call(`/api/members?team=${teamsHenrik.data.myTeamId}`, { cookie: cookie3 })).data.members || []
  ).find((m) => m.email === email);
  check('Tjekket ind-status er synlig for et andet team', henrikSeen?.action === 'in', JSON.stringify(henrikSeen));
  check('Status er synlig for et andet team', henrikSeen?.status_label === target.label, henrikSeen?.status_label);
  check('Andet team kan hentes særskilt', Boolean(henrikTeam), henrikTeam?.name);

  /* 10 — Ikke-admins kan ikke administrere */
  const forbidden = await call('/api/admin/overview', { cookie: cookie3 });
  check('Ikke-admin bliver afvist i admin', forbidden.status === 403);

  /* 11 — Admin kan oprette status, med grænse på 20 */
  const admin = await call('/api/admin/overview', { cookie: cookie2 });
  check('Admin har adgang til admin-oversigten', admin.status === 200);
  const current = admin.data.statuses.filter((s) => s.active).length;
  let lastError = '';
  for (let i = current; i < 21; i += 1) {
    const res = await call('/api/admin/statuses', { method: 'POST', body: { label: `Teststatus ${i}` }, cookie: cookie2 });
    if (res.status >= 400) {
      lastError = res.data.error;
      break;
    }
  }
  const after = await call('/api/admin/overview', { cookie: cookie2 });
  const activeNow = after.data.statuses.filter((s) => s.active).length;
  check('Maksimalt 20 statusser', activeNow === 20, `antal=${activeNow}`);
  check('Fejlmelding ved flere end 20', Boolean(lastError), lastError);

  /* 12 — Log ud rydder cookien */
  const logout = await call('/api/logout', { method: 'POST', cookie: cookie2 });
  check('Logout svarer med slettet cookie', logout.status === 200 && (logout.setCookie || '').includes('Max-Age=0'));

  /* 13 — Der findes intet offentligt medarbejderopslag */
  const directory = await call('/api/directory');
  check('Opslag på login-siden findes ikke', directory.status === 404, `status=${directory.status}`);
  const directoryAdmin = await call('/api/directory', { cookie: cookie2 });
  check('Opslag findes heller ikke for administrator', directoryAdmin.status === 404, `status=${directoryAdmin.status}`);
  const oversigtSettings = await call('/api/admin/overview', { cookie: cookie2 });
  check(
    'Opslags-indstillingen er væk fra oversigten',
    oversigtSettings.status === 200 && oversigtSettings.data.settings?.show_emails_on_login === undefined,
    JSON.stringify(oversigtSettings.data.settings),
  );

  /* 14 — Egen mailadresse er synlig for den indloggede */
  const me = await call('/api/me', { cookie: cookie2 });
  check('Egen mailadresse følger med i /api/me', me.data.member?.email === email, me.data.member?.email);

  /* 15 — Administrator kan rette en mailadresse */
  const target2 = await call('/api/admin/members?q=hanne', { cookie: cookie2 });
  const mover = (target2.data.members || []).find((m) => m.email === 'hanne@example.com');
  check('Medarbejderen kan findes i den sideinddelte liste', Boolean(mover));
  const renamed = await call(`/api/admin/members/${mover.id}`, {
    method: 'PATCH',
    body: { email: 'hanne.ny@example.com' },
    cookie: cookie2,
  });
  check('Mailadresse kan redigeres', renamed.status === 200 && renamed.data.member?.email === 'hanne.ny@example.com');
  const conflict = await call(`/api/admin/members/${mover.id}`, {
    method: 'PATCH',
    body: { email: 'bo@example.com' },
    cookie: cookie2,
  });
  check('Dublet af mailadresse afvises', conflict.status === 409);
  // Tilbage til den oprindelige adresse, så testen kan køres igen.
  await call(`/api/admin/members/${mover.id}`, {
    method: 'PATCH',
    body: { email: 'hanne@example.com' },
    cookie: cookie2,
  });

  /* 16 — Ikke-admin kan ikke rette mailadresser */
  const forbiddenEdit = await call(`/api/admin/members/${mover.id}`, {
    method: 'PATCH',
    body: { email: 'tyv@example.com' },
    cookie: cookie3,
  });
  check('Ikke-admin kan ikke rette mailadresse', forbiddenEdit.status === 403);

  /* 17 — Underafdelinger og ledere i organisationen */
  const overview = await call('/api/admin/overview', { cookie: cookie2 });
  const rootDept = overview.data.departments.find((d) => !d.parent_id);
  check('Øverste afdeling findes', Boolean(rootDept), rootDept?.name);
  const child = await call('/api/admin/departments', {
    method: 'POST',
    body: { name: 'Testområde', parent_id: rootDept?.id, leader: 'Test Leder' },
    cookie: cookie2,
  });
  check('Underafdeling kan oprettes', child.status === 201 && child.data.department?.parent_id === rootDept?.id);
  const withLeader = await call(`/api/admin/departments/${child.data.department?.id}`, {
    method: 'PATCH',
    body: { leader: 'Nyt Leder' },
    cookie: cookie2,
  });
  check('Leder kan sættes og ændres', withLeader.data.department?.leader === 'Nyt Leder');
  const tree2 = await call('/api/teams', { cookie: cookie2 });
  const found = flattenDepartments(tree2.data.tree).find((d) => d.id === child.data.department?.id);
  check('Underafdelingen vises i træet', Boolean(found), found?.name);
  await call(`/api/admin/departments/${child.data.department?.id}`, { method: 'DELETE', cookie: cookie2 });
  const tree3 = await call('/api/teams', { cookie: cookie2 });
  check('Underafdelingen kan slettes igen', !flattenDepartments(tree3.data.tree).some((d) => d.id === child.data.department?.id));

  /* 18 — Profil, avatarer og AD */
  const profile = await call('/api/me', { method: 'PATCH', body: { name: 'Aline Sørensen' }, cookie: cookie2 });
  check('Brugeren kan redigere sit eget navn', profile.status === 200 && profile.data.member?.name === 'Aline Sørensen');

  const avatar = await call('/api/me/avatar', { method: 'POST', body: { emoji: '🧭', avatar_color: '#77b8d8' }, cookie: cookie2 });
  check('Avatar kan vælges', avatar.status === 200 && avatar.data.member?.avatar === 'emoji:🧭', JSON.stringify(avatar.data));

  const myMembers = await call(`/api/members?team=${teamsHenrik.data.myTeamId}`, { cookie: cookie2 });
  check('Mit eget hold kan hentes', myMembers.status === 200 && myMembers.data.members.length > 0);
  check('Avatar følger med i holdet', myMembers.data.members.every((m) => 'avatar' in m));

  const page = await call('/api/admin/members?limit=5&offset=0', { cookie: cookie2 });
  check('Medarbejderlisten er sideinddelt', page.status === 200 && page.data.members.length <= 5 && page.data.total >= page.data.members.length);
  const searched = await call('/api/admin/members?q=Gustav', { cookie: cookie2 });
  check('Medarbejderlisten kan søges', searched.status === 200 && searched.data.members.every((m) => `${m.name} ${m.email}`.toLowerCase().includes('gustav')));

  const adState = await call('/api/admin/ad-status', { cookie: cookie2 });
  check('AD-status kan læses', adState.status === 200 && typeof adState.data.ad?.configured === 'boolean');

  /* 19 — Status boardet, beskeder, kalender, ressourcer og rapporter */
  const board = await call('/api/status-board', { cookie: cookie2 });
  check(
    'Status boardet leverer alle medarbejdere',
    board.status === 200 && board.data.people.length > 0,
    `antal=${board.data.people?.length}`,
  );
  check(
    'Status boardet leverer statusser og struktur',
    board.data.statuses?.length > 0 && board.data.teams?.length > 0,
  );
  const boardSearch = await call('/api/status-board?q=Gustav', { cookie: cookie2 });
  check(
    'Status boardet kan søges',
    boardSearch.status === 200 &&
      boardSearch.data.people.every((p) => `${p.name} ${p.email}`.toLowerCase().includes('gustav')),
  );
  const boardAnon = await call('/api/status-board');
  check('Status boardet kræver login', boardAnon.status === 401);

  const withReturn = await call('/api/state', {
    method: 'POST',
    body: {
      status_id: target.id,
      return_at: new Date(Date.now() + 3600000).toISOString(),
      note: 'Test',
    },
    cookie: cookie2,
  });
  check('Tilbage-tidspunkt gemmes', withReturn.status === 200 && Boolean(withReturn.data.state?.return_at));
  check('Bemærkning gemmes sammen med tilbage-tidspunkt', withReturn.data.state?.note === 'Test');
  const badReturn = await call('/api/state', {
    method: 'POST',
    body: { return_at: 'ikke-et-tidspunkt' },
    cookie: cookie2,
  });
  check('Ugyldigt tilbage-tidspunkt afvises', badReturn.status === 400);

  const titleSet = await call(`/api/admin/members/${mover.id}`, {
    method: 'PATCH',
    body: { job_title: 'Systemkonsulent' },
    cookie: cookie2,
  });
  check('Stilling kan sættes', titleSet.status === 200 && titleSet.data.member?.job_title === 'Systemkonsulent');
  const boardTitles = await call('/api/status-board?q=Konsulent', { cookie: cookie2 });
  check('Stillingen vises på status boardet', boardTitles.data.people.some((p) => p.job_title === 'Systemkonsulent'));

  const fmoller = (board.data.people || []).find((p) => p.email === 'freja@example.com');
  const sentMessage = await call('/api/messages', {
    method: 'POST',
    body: { recipient_id: fmoller?.id, body: 'Testbesked' },
    cookie: cookie2,
  });
  check('Besked kan sendes', sentMessage.status === 201, JSON.stringify(sentMessage.data));
  const selfMessage = await call('/api/messages', {
    method: 'POST',
    body: { recipient_id: me.data.member?.id, body: 'Testbesked' },
    cookie: cookie2,
  });
  check('Besked til sig selv afvises', selfMessage.status === 400);
  const inbox = await call('/api/messages', { cookie: cookie3 });
  check('Beskeden lander i modtagerens indbakke', (inbox.data.inbox || []).some((m) => m.body === 'Testbesked'));
  const markRead = await call(`/api/messages/${sentMessage.data.id}/read`, { method: 'POST', cookie: cookie3 });
  check('Besked kan markeres som læst', markRead.status === 200);

  const newEvent = await call('/api/events', {
    method: 'POST',
    body: {
      title: 'Testmøde',
      starts_at: new Date().toISOString(),
      ends_at: new Date(Date.now() + 3600000).toISOString(),
    },
    cookie: cookie2,
  });
  check('Begivenhed kan oprettes', newEvent.status === 201, JSON.stringify(newEvent.data));
  const calendar = await call('/api/events?scope=mine', { cookie: cookie2 });
  check('Kalenderen leverer begivenheder', (calendar.data.events || []).some((e) => e.title === 'Testmøde'));
  await call(`/api/events/${newEvent.data.event?.id}`, { method: 'DELETE', cookie: cookie2 });

  const newResource = await call('/api/resources', {
    method: 'POST',
    body: { name: 'Testlokale', kind: 'rum', location: 'Bygning 1' },
    cookie: cookie2,
  });
  check('Ressource kan oprettes', newResource.status === 201, JSON.stringify(newResource.data));
  const booking = await call(`/api/resources/${newResource.data.resource?.id}/book`, {
    method: 'POST',
    body: {
      title: 'Testbestilling',
      starts_at: new Date().toISOString(),
      ends_at: new Date(Date.now() + 3600000).toISOString(),
    },
    cookie: cookie2,
  });
  check('Ressource kan bestilles', booking.status === 201, JSON.stringify(booking.data));
  const doubleBooking = await call(`/api/resources/${newResource.data.resource?.id}/book`, {
    method: 'POST',
    body: {
      starts_at: new Date(Date.now() + 600000).toISOString(),
      ends_at: new Date(Date.now() + 1800000).toISOString(),
    },
    cookie: cookie3,
  });
  check('Dobbeltbestilling afvises', doubleBooking.status === 409);
  const resourceList = await call('/api/resources', { cookie: cookie2 });
  check(
    'Ressourcer leveres med bestillinger',
    (resourceList.data.resources || []).some((r) => (r.bookings || []).length > 0),
  );
  const resourceForbidden = await call('/api/resources', { method: 'POST', body: { name: 'Ulovlig' }, cookie: cookie3 });
  check('Ikke-admin kan ikke oprette ressourcer', resourceForbidden.status === 403);

  const report = await call('/api/reports/attendance', { cookie: cookie2 });
  check('Rapporter leveres for administrator', report.status === 200 && Array.isArray(report.data.people));
  const reportForbidden = await call('/api/reports/attendance', { cookie: cookie3 });
  check('Ikke-admin kan ikke se rapporter', reportForbidden.status === 403);

  const newPassword = await call('/api/me/password', {
    method: 'POST',
    body: { current: password, password: 'NyttKodeord2026' },
    cookie: cookie2,
  });
  check('Adgangskode kan skiftes', newPassword.status === 200, JSON.stringify(newPassword.data));
  const loginNew = await call('/api/login', { method: 'POST', body: { email, password: 'NyttKodeord2026' } });
  check('Login med det nye kodeord virker', loginNew.status === 200 && loginNew.data.ok === true);

  /* 20 — CSV: skabelon, eksport og import */
  const csvHeaders = ['Navn', 'Mailadresse', 'Stilling', 'Afdeling', 'Team', 'Rolle', 'Aktiv'];
  const template = await callText('/api/admin/members-template.csv', { cookie: cookie2 });
  check('CSV-skabelon kan hentes', template.status === 200, `status=${template.status}`);
  check(
    'Skabelonen har de aftalte kolonner',
    csvHeaders.every((col) => (template.text || '').includes(col)),
    (template.text || '').slice(0, 160),
  );
  const templateForbidden = await callText('/api/admin/members-template.csv', { cookie: cookie3 });
  check('Ikke-admin kan ikke hente skabelonen', templateForbidden.status === 403);

  const exported = await callText('/api/admin/members.csv', { cookie: cookie2 });
  check('Medarbejderlisten kan eksporteres', exported.status === 200 && (exported.text || '').includes(email));
  check(
    'Eksporten har alle kolonner i rækkefølge',
    csvHeaders.every((col, index) => (exported.text || '').split('\r\n')[0].split(';')[index]?.replace(/^\uFEFF/, '') === col),
    (exported.text || '').split('\r\n')[0],
  );
  const exportForbidden = await callText('/api/admin/members.csv', { cookie: cookie3 });
  check('Ikke-admin kan ikke eksportere medarbejderlisten', exportForbidden.status === 403);

  const importCsv = [
    'Navn;Mailadresse;Stilling;Afdeling;Team;Rolle;Aktiv',
    'Testperson Import;testperson@example.com;Testleder;Eksempelorganisationen › Importtest › Underafdeling;Importteamet;Medarbejder;Ja',
    'Testperson Import;testperson@example.com;Ændret stilling;Eksempelorganisationen › Importtest › Underafdeling;Importteamet;Medarbejder;Ja',
    'Uden Mailadresse;;Test;Nej',
  ].join('\r\n');
  const imported = await call('/api/admin/import', { method: 'POST', body: { csv: importCsv }, cookie: cookie2 });
  check('CSV-import gennemføres', imported.status === 200, JSON.stringify(imported.data));
  check(
    'Importen opretter nye og opdaterer kendte medarbejdere',
    imported.data.created === 1 && imported.data.updated === 1,
    JSON.stringify(imported.data),
  );
  check(
    'Manglende afdelinger og teams oprettes',
    imported.data.departmentsCreated === 2 && imported.data.teamsCreated === 1,
    JSON.stringify(imported.data),
  );
  check('Rækker uden mailadresse meldes', (imported.data.errors || []).length === 1, JSON.stringify(imported.data.errors));

  const exportedAfter = await callText('/api/admin/members.csv', { cookie: cookie2 });
  const importRow = (exportedAfter.text || '').split('\r\n').find((line) => line.includes('testperson@example.com')) || '';
  check('Hele afdelingsstien følger med', importRow.includes('Eksempelorganisationen › Importtest › Underafdeling'), importRow);
  check('Teamet følger med', importRow.includes('Importteamet'), importRow);
  check('Stillingen følger med den seneste værdi', importRow.includes('Ændret stilling'), importRow);

  const commaImport = 'Navn,Mailadresse\nKomma Person,komma@example.com\n';
  const commaResult = await call('/api/admin/import', { method: 'POST', body: { csv: commaImport }, cookie: cookie2 });
  check('Komma som skilletegn genkendes', commaResult.status === 200 && commaResult.data.created === 1, JSON.stringify(commaResult.data));
  const badImport = await call('/api/admin/import', { method: 'POST', body: { csv: 'Intet;Andet\n1;2\n' }, cookie: cookie2 });
  check('CSV uden Navn og Mailadresse afvises', badImport.status === 400, JSON.stringify(badImport.data));

  /* 21 — Sæt status for en kollega */
  const colleague = (board.data.people || []).find((p) => p.email === mbechEmail);
  const setColleague = await call(`/api/state/${colleague?.id}`, {
    method: 'POST',
    body: {
      action: 'in',
      status_id: target.id,
      return_at: new Date(Date.now() + 7200000).toISOString(),
      note: 'Satte af admin',
    },
    cookie: cookie2,
  });
  check('Admin kan sætte status for en kollega', setColleague.status === 200, JSON.stringify(setColleague.data));
  check('Kollegens status gemmes', setColleague.data.state?.status_id === target.id, JSON.stringify(setColleague.data.state));
  check('Kollegens returtidspunkt gemmes', Boolean(setColleague.data.state?.return_at));
  const setColleagueForbidden = await call(`/api/state/${me.data.member?.id}`, {
    method: 'POST',
    body: { status_id: target.id },
    cookie: cookie3,
  });
  check('Ikke-admin kan ikke sætte status for andre', setColleagueForbidden.status === 403, JSON.stringify(setColleagueForbidden.data));
  const setSelf = await call(`/api/state/${colleague?.id}`, {
    method: 'POST',
    body: { status_id: target.id },
    cookie: cookie3,
  });
  check('Alle må sætte deres egen status', setSelf.status === 200, JSON.stringify(setSelf.data));
  const markOut = await call(`/api/state/${colleague?.id}`, {
    method: 'POST',
    body: { action: 'out' },
    cookie: cookie2,
  });
  check('En kollega kan markeres som ude', markOut.status === 200 && markOut.data.state?.action === 'out');

  /* 22 — Besked-indikator på boardet */
  await call('/api/messages', {
    method: 'POST',
    body: { recipient_id: me.data.member?.id, body: 'Ulæst besked til admin' },
    cookie: cookie3,
  });
  const boardUnread = await call('/api/status-board', { cookie: cookie2 });
  const senderRow = (boardUnread.data.people || []).find((p) => p.email === mbechEmail);
  check('Ulæst besked markeres på afsenderens række', senderRow?.has_unread === true, JSON.stringify(senderRow?.has_unread));
  const unreadBefore = (await call('/api/messages', { cookie: cookie2 })).data.unread || 0;
  const readFrom = await call('/api/messages/read-from', {
    method: 'POST',
    body: { sender_id: colleague?.id },
    cookie: cookie2,
  });
  check('Beskeder fra én afsender kan markeres som læst', readFrom.status === 200, JSON.stringify(readFrom.data));
  check('Tællingen af ulæste falder', (readFrom.data.unread || 0) < unreadBefore, `${readFrom.data.unread} af ${unreadBefore}`);
  const boardRead = await call('/api/status-board', { cookie: cookie2 });
  const senderAfter = (boardRead.data.people || []).find((p) => p.email === mbechEmail);
  check('Indikatoren forsvinder, når beskeden er læst', senderAfter?.has_unread === false, JSON.stringify(senderAfter?.has_unread));

  /* 23 — Standardstatus for medarbejderen */
  const meNow = await call('/api/me', { cookie: cookie2 });
  const enStatus = (meNow.data.statuses || [])[0];
  const setDefault = await call('/api/me', {
    method: 'PATCH',
    body: { default_status_id: enStatus?.id },
    cookie: cookie2,
  });
  check(
    'Standardstatus kan sættes',
    setDefault.status === 200 && setDefault.data.member?.default_status_id === enStatus?.id,
    JSON.stringify(setDefault.data.member?.default_status_id),
  );
  const withDefault = await call('/api/me', { cookie: cookie2 });
  check('Standardstatus følger med i /api/me', withDefault.data.member?.default_status_id === enStatus?.id);
  const badDefault = await call('/api/me', {
    method: 'PATCH',
    body: { default_status_id: 987654 },
    cookie: cookie2,
  });
  check('En ukendt standardstatus afvises', badDefault.status === 400, JSON.stringify(badDefault.data));
  const clearDefault = await call('/api/me', {
    method: 'PATCH',
    body: { default_status_id: null },
    cookie: cookie2,
  });
  check(
    'Standardstatus kan tømmes igen',
    clearDefault.status === 200 && clearDefault.data.member?.default_status_id === null,
  );

  /* 24 — Tastaturgenveje */
  const shortcuts = await call('/api/shortcuts', { cookie: cookie2 });
  check(
    'Genvejene hentes med 10 pladser',
    shortcuts.status === 200 && shortcuts.data.slots?.length === 10,
    JSON.stringify(shortcuts.data.slots?.length),
  );
  check(
    'Standardgenvejen er F12 til tjek ind/ud',
    shortcuts.data.slots?.[0]?.key === 'F12' && shortcuts.data.slots?.[0]?.action === 'toggle',
    JSON.stringify(shortcuts.data.slots?.[0]),
  );
  check(
    'Standardstatus-genvejen er Skift+F12',
    (shortcuts.data.slots || []).some((s) => s.key === 'Shift+F12' && s.action === 'default-status'),
  );

  const egne = (shortcuts.data.slots || []).map((slot, i) => (i === 0 ? { ...slot, key: 'Ctrl+Alt+T' } : slot));
  const putShortcuts = await call('/api/me/shortcuts', { method: 'PUT', body: { slots: egne }, cookie: cookie2 });
  check(
    'Genveje kan gemmes',
    putShortcuts.status === 200 && putShortcuts.data.slots?.[0]?.key === 'Ctrl+Alt+T',
    JSON.stringify(putShortcuts.data.slots?.[0]),
  );
  const own = await call('/api/shortcuts', { cookie: cookie2 });
  check(
    'Egne genveje overskrider standarden',
    own.data.slots?.[0]?.key === 'Ctrl+Alt+T' && own.data.own?.[0]?.key === 'Ctrl+Alt+T',
    JSON.stringify(own.data.own?.[0]),
  );
  const dublet = egne.map((slot, i) => (i === 1 ? { ...slot, key: 'Ctrl+Alt+T' } : slot));
  const dubletResult = await call('/api/me/shortcuts', { method: 'PUT', body: { slots: dublet }, cookie: cookie2 });
  check('Samme tast i to pladser afvises', dubletResult.status === 400, JSON.stringify(dubletResult.data));
  const resetShortcuts = await call('/api/me/shortcuts', { method: 'DELETE', cookie: cookie2 });
  check(
    'Brugeren kan gå tilbage til standarden',
    resetShortcuts.status === 200 && resetShortcuts.data.slots?.[0]?.key === 'F12',
  );

  const ikkeAdmin = await call('/api/admin/shortcuts', { method: 'PUT', body: { slots: egne }, cookie: cookie3 });
  check('Ikke-admin kan ikke sætte appens standard', ikkeAdmin.status === 403, JSON.stringify(ikkeAdmin.data));
  const adminStandard = await call('/api/admin/shortcuts', {
    method: 'PUT',
    body: { slots: (shortcuts.data.slots || []).map((slot, i) => (i === 0 ? { ...slot, key: 'Ctrl+Alt+U' } : slot)) },
    cookie: cookie2,
  });
  check(
    'Admin kan sætte appens standard',
    adminStandard.status === 200 && adminStandard.data.slots?.[0]?.key === 'Ctrl+Alt+U',
    JSON.stringify(adminStandard.data.slots?.[0]),
  );
  const anden = await call('/api/shortcuts', { cookie: cookie3 });
  check(
    'Standarden gælder for alle andre',
    anden.data.slots?.[0]?.key === 'Ctrl+Alt+U',
    JSON.stringify(anden.data.slots?.[0]),
  );
  await call('/api/admin/shortcuts', { method: 'PUT', body: { slots: shortcuts.data.slots }, cookie: cookie2 });

  /* 25 — Statusfarvepaletten */
  const adminOversigt = await call('/api/admin/overview', { cookie: cookie2 });
  const palette = adminOversigt.data.palette || [];
  check('Paletten indeholder 20 faste farver', palette.length === 20, `antal=${palette.length}`);
  check(
    'Alle paletfarver er gyldige hex-farver',
    palette.every((c) => /^#[0-9a-f]{6}$/i.test(String(c.value || ''))),
  );
  check(
    'Hver paletfarve har et navn',
    palette.every((c) => String(c.label || '').trim().length > 0),
  );
  const luminans = (hex) => {
    const d = String(hex).replace('#', '');
    const r = parseInt(d.slice(0, 2), 16);
    const g = parseInt(d.slice(2, 4), 16);
    const b = parseInt(d.slice(4, 6), 16);
    return (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  };
  const forLyse = palette.filter((c) => luminans(c.value) > 0.55).map((c) => `${c.label} ${c.value}`);
  check('Ingen paletfarve er så lys, at hvid tekst forsvinder', forLyse.length === 0, forLyse.join(', '));

  // Der er allerede 20 aktive statusser i testdatabasen. Vi frigør én plads
  // til farvetesten og gendanner den bagefter.
  const plads = (adminOversigt.data.statuses || []).find(
    (s) => s.active && String(s.label).startsWith('Teststatus'),
  );
  if (plads) await call(`/api/admin/statuses/${plads.id}`, { method: 'DELETE', cookie: cookie2 });

  const nyStatus = await call('/api/admin/statuses', {
    method: 'POST',
    body: { label: 'Palettestatus', color: palette[3].value },
    cookie: cookie2,
  });
  check(
    'Status kan oprettes med en farve fra paletten',
    nyStatus.status === 201 && String(nyStatus.data.status?.color).toLowerCase() === palette[3].value.toLowerCase(),
    JSON.stringify(nyStatus.data),
  );
  const farveSkift = await call(`/api/admin/statuses/${nyStatus.data.status?.id}`, {
    method: 'PATCH',
    body: { color: palette[7].value },
    cookie: cookie2,
  });
  check(
    'Statusfarven kan skiftes mellem palettens farver',
    farveSkift.status === 200 && farveSkift.data.status?.color === palette[7].value,
    JSON.stringify(farveSkift.data),
  );
  const ugyldigFarve = await call(`/api/admin/statuses/${nyStatus.data.status?.id}`, {
    method: 'PATCH',
    body: { color: 'ikke-en-farve' },
    cookie: cookie2,
  });
  check('Ugyldig farve afvises', ugyldigFarve.status === 400, JSON.stringify(ugyldigFarve.data));
  await call(`/api/admin/statuses/${nyStatus.data.status?.id}`, { method: 'DELETE', cookie: cookie2 });
  if (plads) {
    await call('/api/admin/statuses', {
      method: 'POST',
      body: { label: plads.label, color: plads.color },
      cookie: cookie2,
    });
  }

  /* 26 — Besked fra administratoren på login-siden */
  const notice = await call('/api/login-notice');
  check(
    'Login-beskeden kan hentes uden at logge ind',
    notice.status === 200 && typeof notice.data.message === 'string',
    JSON.stringify(notice.data),
  );
  const gemBesked = await call('/api/admin/settings', {
    method: 'PATCH',
    body: { login_message: 'Appen er nede fra kl. 15 i dag.' },
    cookie: cookie2,
  });
  check(
    'Administratoren kan gemme en besked',
    gemBesked.status === 200 && gemBesked.data.settings?.login_message === 'Appen er nede fra kl. 15 i dag.',
    JSON.stringify(gemBesked.data),
  );
  const notice2 = await call('/api/login-notice');
  check('Beskeden vises på login-siden', notice2.data.message === 'Appen er nede fra kl. 15 i dag.', notice2.data.message);
  const beskedForbudt = await call('/api/admin/settings', {
    method: 'PATCH',
    body: { login_message: 'Nej tak' },
    cookie: cookie3,
  });
  check('Ikke-admin kan ikke sætte login-beskeden', beskedForbudt.status === 403, JSON.stringify(beskedForbudt.data));
  const rydBesked = await call('/api/admin/settings', { method: 'PATCH', body: { login_message: '' }, cookie: cookie2 });
  check('Beskeden kan fjernes igen', rydBesked.status === 200 && rydBesked.data.settings?.login_message === '');
  const notice3 = await call('/api/login-notice');
  check('Login-siden er tom for besked igen', notice3.data.message === '');

  /* 27 — Flytning i organisationstræet */
  const oversigt = await call('/api/admin/overview', { cookie: cookie2 });
  const rod = oversigt.data.departments.find((d) => !d.parent_id);
  const alfa = await call('/api/admin/departments', {
    method: 'POST',
    body: { name: 'Træk Alfa', parent_id: rod?.id },
    cookie: cookie2,
  });
  const beta = await call('/api/admin/departments', {
    method: 'POST',
    body: { name: 'Træk Beta', parent_id: rod?.id },
    cookie: cookie2,
  });
  check('To afdelinger er oprettet til flytning', alfa.status === 201 && beta.status === 201);
  const flytBeta = await call(`/api/admin/departments/${beta.data.department?.id}`, {
    method: 'PATCH',
    body: { parent_id: alfa.data.department?.id },
    cookie: cookie2,
  });
  check(
    'En afdeling kan flyttes under en anden',
    flytBeta.status === 200 && flytBeta.data.department?.parent_id === alfa.data.department?.id,
    JSON.stringify(flytBeta.data),
  );
  const trae1 = await call('/api/teams', { cookie: cookie2 });
  const alfaITraet = flattenDepartments(trae1.data.tree).find((d) => d.id === alfa.data.department?.id);
  check(
    'Den flyttede afdeling ligger nu under den nye',
    (alfaITraet?.departments || []).some((d) => d.id === beta.data.department?.id),
    JSON.stringify((alfaITraet?.departments || []).map((d) => d.name)),
  );
  const cyklus = await call(`/api/admin/departments/${alfa.data.department?.id}`, {
    method: 'PATCH',
    body: { parent_id: beta.data.department?.id },
    cookie: cookie2,
  });
  check('En afdeling kan ikke flyttes under sit eget barn', cyklus.status === 400, JSON.stringify(cyklus.data));
  const underSigSelv = await call(`/api/admin/departments/${alfa.data.department?.id}`, {
    method: 'PATCH',
    body: { parent_id: alfa.data.department?.id },
    cookie: cookie2,
  });
  check('En afdeling kan ikke være under sig selv', underSigSelv.status === 400, JSON.stringify(underSigSelv.data));
  const tilRod = await call(`/api/admin/departments/${beta.data.department?.id}`, {
    method: 'PATCH',
    body: { parent_id: null },
    cookie: cookie2,
  });
  check(
    'En afdeling kan flyttes tilbage til rodniveau',
    tilRod.status === 200 && tilRod.data.department?.parent_id === null,
    JSON.stringify(tilRod.data),
  );

  const nytTeam = await call('/api/admin/teams', {
    method: 'POST',
    body: { name: 'Træk Teamet', department_id: alfa.data.department?.id },
    cookie: cookie2,
  });
  check('Et team kan oprettes', nytTeam.status === 201, JSON.stringify(nytTeam.data));
  const flytTeam = await call(`/api/admin/teams/${nytTeam.data.team?.id}`, {
    method: 'PATCH',
    body: { department_id: beta.data.department?.id },
    cookie: cookie2,
  });
  check(
    'Et team kan flyttes til en anden afdeling',
    flytTeam.status === 200 && flytTeam.data.team?.department_id === beta.data.department?.id,
    JSON.stringify(flytTeam.data),
  );
  const trae2 = await call('/api/teams', { cookie: cookie2 });
  const betaITraet = flattenDepartments(trae2.data.tree).find((d) => d.id === beta.data.department?.id);
  check(
    'Teamet ligger nu i den nye afdeling',
    flattenTeams([betaITraet]).some((t) => t.id === nytTeam.data.team?.id),
    JSON.stringify(flattenTeams([betaITraet]).map((t) => t.name)),
  );

  await call(`/api/admin/teams/${nytTeam.data.team?.id}`, { method: 'DELETE', cookie: cookie2 });
  await call(`/api/admin/departments/${beta.data.department?.id}`, { method: 'DELETE', cookie: cookie2 });
  await call(`/api/admin/departments/${alfa.data.department?.id}`, { method: 'DELETE', cookie: cookie2 });
  const trae3 = await call('/api/teams', { cookie: cookie2 });
  check(
    'Testafdelingerne er ryddet væk igen',
    !flattenDepartments(trae3.data.tree).some((d) => String(d.name).startsWith('Træk ')),
  );

  /* 28 — Stilling på medarbejderkortet */
  const medarbejder = await call('/api/admin/members?q=Konsulent', { cookie: cookie2 });
  check(
    'Stillingen vises i medarbejderlisten',
    (medarbejder.data.members || []).some((m) => m.job_title === 'Systemkonsulent'),
    JSON.stringify((medarbejder.data.members || []).map((m) => m.job_title)),
  );

  /* 29 — Branding: navn, accentfarve og logo */
  const brandOffentlig = await call('/api/branding');
  check('Branding kan læses uden login', brandOffentlig.status === 200, `status=${brandOffentlig.status}`);
  check(
    'Branding indeholder navn, farve og moduler',
    Boolean(brandOffentlig.data.orgName) &&
      Boolean(brandOffentlig.data.unitName) &&
      /^#[0-9a-f]{6}$/i.test(brandOffentlig.data.accent || '') &&
      Boolean(brandOffentlig.data.modules),
    JSON.stringify(brandOffentlig.data),
  );

  const brandGem = await call('/api/admin/branding', {
    method: 'PATCH',
    body: { orgName: 'Testorganisationen', unitName: 'Testafdelingen', accent: '#c2410c' },
    cookie: cookie2,
  });
  check(
    'Administrator kan gemme branding',
    brandGem.status === 200 && brandGem.data.branding?.orgName === 'Testorganisationen',
    JSON.stringify(brandGem.data),
  );
  const brandEfter = await call('/api/branding');
  check(
    'Det nye navn og den nye farve leveres ud',
    brandEfter.data.orgName === 'Testorganisationen' &&
      brandEfter.data.unitName === 'Testafdelingen' &&
      brandEfter.data.accent === '#c2410c',
    JSON.stringify(brandEfter.data),
  );
  const brandForbudt = await call('/api/admin/branding', {
    method: 'PATCH',
    body: { orgName: 'Hack' },
    cookie: cookie3,
  });
  check('Ikke-admin kan ikke ændre branding', brandForbudt.status === 403, JSON.stringify(brandForbudt.data));
  const ugyldigAccent = await call('/api/admin/branding', {
    method: 'PATCH',
    body: { accent: 'blå' },
    cookie: cookie2,
  });
  check('En ugyldig farve afvises', ugyldigAccent.status === 400, JSON.stringify(ugyldigAccent.data));

  // Et 1×1 png — nok til at teste uploaden.
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const logoUpload = await call('/api/admin/branding/logo', { method: 'POST', body: { dataUrl: png }, cookie: cookie2 });
  check(
    'Et logo kan uploades',
    logoUpload.status === 200 && Boolean(logoUpload.data.branding?.logoUrl),
    JSON.stringify(logoUpload.data),
  );
  const logoHentet = await fetch(`${BASE}/api/branding/logo`);
  check(
    'Logoet kan hentes bagefter',
    logoHentet.status === 200 && String(logoHentet.headers.get('content-type')).startsWith('image/'),
    `status=${logoHentet.status}`,
  );
  const svgUpload = await call('/api/admin/branding/logo', {
    method: 'POST',
    body: { dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+' },
    cookie: cookie2,
  });
  check('Svg-logoer afvises', svgUpload.status === 400, JSON.stringify(svgUpload.data));
  const logoFjernet = await call('/api/admin/branding/logo', { method: 'DELETE', cookie: cookie2 });
  check(
    'Logoet kan fjernes igen',
    logoFjernet.status === 200 && logoFjernet.data.branding?.logoUrl === null,
    JSON.stringify(logoFjernet.data),
  );

  /* 30 — Moduler kan slås fra i backend */
  const modulerSlåetFra = await call('/api/admin/modules', {
    method: 'PATCH',
    body: { beskeder: false },
    cookie: cookie2,
  });
  check(
    'Et modul kan slås fra',
    modulerSlåetFra.status === 200 && modulerSlåetFra.data.modules?.beskeder === false,
    JSON.stringify(modulerSlåetFra.data),
  );
  const beskederLukket = await call('/api/messages', { cookie: cookie3 });
  check('Et slået-fra modul svarer 403', beskederLukket.status === 403, JSON.stringify(beskederLukket.data));
  const modulForbudt = await call('/api/admin/modules', {
    method: 'PATCH',
    body: { kalender: false },
    cookie: cookie3,
  });
  check('Ikke-admin kan ikke slå moduler fra', modulForbudt.status === 403, JSON.stringify(modulForbudt.data));
  const modulerTilbage = await call('/api/admin/modules', {
    method: 'PATCH',
    body: { beskeder: true },
    cookie: cookie2,
  });
  check(
    'Modulet kan slås til igen',
    modulerTilbage.status === 200 && modulerTilbage.data.modules?.beskeder === true,
    JSON.stringify(modulerTilbage.data),
  );
  const beskederÅben = await call('/api/messages', { cookie: cookie3 });
  check('Beskeder igen svarer normalt', beskederÅben.status === 200, JSON.stringify(beskederÅben.data));

  console.log(`\n${passed} bestået, ${failed} fejlede.`);
  process.exit(failed ? 1 : 0);
}

main().catch((err) => {
  console.error('Selvtesten kørte ikke:', err);
  process.exit(1);
});
