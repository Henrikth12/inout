// In/Out — de nye moduler: status board, min status, ressourcer, kalender,
// beskeder og rapporter. Navigationen bor her, så alle sider hænger sammen.
import { S, $, $$, h, api, toast, showError, avatarNode, initials, refreshMe, loadTeams, loadAdmin, downloadFile, textColorOn, applyModules, moduleKeyForView } from './app.js';

/* ────────────────────────────── hjælpere ────────────────────────────── */

const SVG_NS = 'http://www.w3.org/2000/svg';

const ICONS = {
  mail: ['M3 7h18v10H3z', 'm3 7 9 6 9-6'],
  send: ['M21 3 3 10.5l7 2.5 2.5 7z', 'M10 13l4-4'],
  trash: ['M5 7h14', 'M9 7V5h6v2', 'M7 7l1 12h8l1-12'],
};

function svgIcon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '1.9');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const d of ICONS[name] || []) {
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}

/** Kun hex-farver slipper igennem til inline-stil. */
function safeColor(value) {
  const text = String(value || '');
  return /^#[0-9a-fA-F]{3,8}$/.test(text) ? text : '';
}

function clockTime(iso) {
  return new Date(iso).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' });
}

function dateTimeLabel(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  const today = new Date();
  const time = clockTime(iso);
  if (date.toDateString() === today.toDateString()) return `kl. ${time}`;
  return `${date.toLocaleDateString('da-DK', { day: 'numeric', month: 'numeric' })} kl. ${time}`;
}

function dayLabel(iso) {
  if (!iso) return '—';
  return new Date(iso).toLocaleDateString('da-DK', { day: 'numeric', month: 'short' });
}

function sinceLabel(iso) {
  if (!iso) return 'aldrig';
  const diff = Date.now() - new Date(iso).getTime();
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'lige nu';
  if (minutes < 60) return `for ${minutes} min siden`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `for ${hours} time siden`;
  const days = Math.floor(hours / 24);
  return days === 1 ? 'i går' : `for ${days} dage siden`;
}

/** Til datetime-local-feltet skal tiden være lokal, ikke UTC. */
function toLocalInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  const shifted = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return shifted.toISOString().slice(0, 16);
}

function fromLocalInput(value) {
  return value ? new Date(value).toISOString() : null;
}

function sameDay(a, b) {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/* ─────────────────────────── tilstand ─────────────────────────── */

const DEFAULT_COLUMNS = {
  job_title: true,
  return_at: true,
  comments: true,
  full_comments: false,
  email: true,
  message: true,
  last_update: true,
};

function storedColumns() {
  try {
    const saved = JSON.parse(localStorage.getItem('inout.board.columns') || 'null');
    return { ...DEFAULT_COLUMNS, ...(saved && typeof saved === 'object' ? saved : {}) };
  } catch {
    return { ...DEFAULT_COLUMNS };
  }
}

S.isAdmin = Boolean(S.isAdmin);
S.board = {
  people: [],
  total: 0,
  statuses: [],
  departments: [],
  teams: [],
  mode: 'list',
  columns: storedColumns(),
  filters: { q: '', department: '', team: '', status: '' },
};
S.messages = { inbox: [], sent: [], unread: 0, box: 'inbox' };
S.calendar = { month: new Date(), scope: 'mine', events: [] };
S.resources = [];
S.reports = null;

const COLUMN_OPTIONS = [
  { key: 'job_title', label: 'Stilling' },
  { key: 'return_at', label: 'Tilbage-tidspunkt' },
  { key: 'comments', label: 'Bemærkning' },
  { key: 'full_comments', label: 'Fulde bemærkninger' },
  { key: 'email', label: 'Send mail' },
  { key: 'message', label: 'Send besked' },
  { key: 'last_update', label: 'Sidst opdateret' },
];

/* ────────────────────────── status boardet ────────────────────────── */

function visibleColumns() {
  const on = S.board.columns;
  const cols = [
    { key: 'status', label: 'Status', width: 'minmax(120px, 0.8fr)' },
    { key: 'name', label: 'Navn', width: 'minmax(170px, 1.4fr)' },
  ];
  if (on.job_title) cols.push({ key: 'job_title', label: 'Stilling', width: 'minmax(120px, 1fr)' });
  if (on.return_at) cols.push({ key: 'return_at', label: 'Tilbage-tidspunkt', width: 'minmax(140px, 0.9fr)' });
  if (on.comments) cols.push({ key: 'comments', label: 'Bemærkning', width: 'minmax(140px, 1.2fr)' });
  if (on.email || on.message) {
    cols.push({ key: 'actions', label: 'Handling', width: 'minmax(84px, auto)' });
  }
  if (on.last_update) cols.push({ key: 'last_update', label: 'Sidst opdateret', width: 'minmax(120px, 0.8fr)' });
  return cols;
}

/**
 * Statusknappen.
 * Den er et knap-element, fordi et klik skal åbne pop-up'en, hvor status
 * og tilbage-tidspunkt kan sættes.
 */
function statusBadge(person) {
  const color = safeColor(person.status_color);
  const label = person.status_label || (person.action === 'in' ? 'Ingen status' : 'Uden registrering');
  return h(
    'button',
    {
      class: `statusbadge${color ? '' : ' statusbadge--none'}`,
      type: 'button',
      // Tekstfarven følger kontrasten, så knappen kan læses uanset statusfarve.
      style: color ? `background:${color};color:${textColorOn(color)}` : '',
      title: 'Sæt status og tilbage-tidspunkt',
      onclick: () => openStatusDialog(person),
    },
    h('span', { text: label }),
  );
}

function boardPersonCell(person) {
  return h(
    'div',
    { class: 'personcell' },
    avatarNode(person, { size: 30 }),
    h('button', {
      class: 'personname',
      type: 'button',
      text: person.name,
      title: 'Vis oplysninger',
      onclick: () => openPerson(person),
    }),
  );
}

function returnTimeCell(person) {
  if (!person.return_at) return h('div', { class: 'returntime', text: '—' });
  const overdue = new Date(person.return_at).getTime() < Date.now();
  return h('div', {
    class: `returntime${overdue ? ' returntime--over' : ''}`,
    text: dateTimeLabel(person.return_at),
    title: overdue ? 'For længe siden' : '',
  });
}

function commentCell(person) {
  const note = person.note || '';
  const full = S.board.columns.full_comments;
  return h('div', {
    class: `comment${full ? ' comment--full' : ''}`,
    text: note || '—',
    title: note,
  });
}

/**
 * Knapperne i højre side af en række.
 * Papirflyet vender om og farves, når personen har sendt mig en ulæst besked.
 */
function actionButtons(person) {
  const buttons = [];
  if (S.board.columns.email) {
    buttons.push(
      h(
        'a',
        { class: 'iconbtn', href: `mailto:${person.email}`, title: `Send mail til ${person.name}` },
        svgIcon('mail'),
      ),
    );
  }
  if (S.board.columns.message) {
    const unread = Boolean(person.has_unread);
    buttons.push(
      h(
        'button',
        {
          class: `iconbtn${unread ? ' iconbtn--unread' : ''}`,
          type: 'button',
          title: unread
            ? `Du har en ulæst besked fra ${person.name} — klik for at læse den`
            : `Send besked til ${person.name}`,
          onclick: () => (unread ? openSenderMessages(person) : openCompose(person)),
        },
        svgIcon('send'),
        unread ? h('span', { class: 'msgdot' }) : null,
      ),
    );
  }
  return buttons;
}

function actionCell(person) {
  return h('div', { class: 'actioncell' }, ...actionButtons(person));
}

function boardRow(person, template) {
  const cells = [];
  cells.push(statusBadge(person));
  cells.push(boardPersonCell(person));
  if (S.board.columns.job_title) {
    cells.push(h('div', { class: 'persontitle', text: person.job_title || '—' }));
  }
  if (S.board.columns.return_at) cells.push(returnTimeCell(person));
  if (S.board.columns.comments) cells.push(commentCell(person));
  if (S.board.columns.email || S.board.columns.message) cells.push(actionCell(person));
  if (S.board.columns.last_update) {
    cells.push(h('div', { class: 'lastupdate', text: person.at ? sinceLabel(person.at) : '—' }));
  }
  return h('div', { class: 'boardrow', style: `grid-template-columns:${template}` }, ...cells);
}

function personTile(person) {
  return h(
    'div',
    { class: 'peopletile' },
    avatarNode(person, { size: 58 }),
    h('span', { class: 'tilename', text: person.name }),
    person.job_title ? h('span', { class: 'tiletitle', text: person.job_title }) : null,
    statusBadge(person),
    h('div', { class: 'actioncell' }, ...actionButtons(person)),
  );
}

function personCard(person) {
  return h(
    'div',
    { class: 'personcard' },
    h(
      'div',
      { class: 'cardtop' },
      avatarNode(person, { size: 46 }),
      h(
        'div',
        {},
        h('div', { class: 'cardname', text: person.name }),
        h('div', { class: 'cardtitle', text: person.job_title || person.team_name || '—' }),
      ),
    ),
    statusBadge(person),
    person.return_at ? h('div', { class: 'cardmeta', text: `Tilbage ${dateTimeLabel(person.return_at)}` }) : null,
    person.note ? h('div', { class: 'cardmeta', text: person.note }) : null,
    h('div', { class: 'cardmeta', text: person.at ? `Sidst opdateret ${sinceLabel(person.at)}` : 'Ingen registrering' }),
    h('div', { class: 'actioncell' }, ...actionButtons(person)),
  );
}

function renderBoard() {
  const table = $('#board-table');
  const cards = $('#board-cards');
  const mode = S.board.mode;
  const people = S.board.people;

  const isList = mode === 'list';
  cards.classList.toggle('peopletiles', mode === 'people');
  cards.classList.toggle('cardgrid', mode !== 'people');
  table.classList.toggle('hidden', !isList);
  cards.classList.toggle('hidden', isList);

  if (isList) {
    const cols = visibleColumns();
    const template = cols.map((c) => c.width).join(' ');
    const head = h(
      'div',
      { class: 'boardrow boardrow--head', style: `grid-template-columns:${template}` },
      ...cols.map((c) => h('span', { text: c.label })),
    );
    const rows = people.map((person) => boardRow(person, template));
    if (!people.length) {
      rows.push(h('p', { class: 'calempty', text: 'Ingen medarbejdere matcher filteret.' }));
    }
    table.replaceChildren(head, ...rows);
    return;
  }

  const nodes = people.map((mode === 'people' ? personTile : personCard));
  if (!people.length) nodes.push(h('p', { class: 'calempty', text: 'Ingen medarbejdere matcher filteret.' }));
  cards.replaceChildren(...nodes);
}

function fillBoardFilters() {
  const dept = $('#board-dept');
  const team = $('#board-team');
  const status = $('#board-status');

  const deptValue = S.board.filters.department;
  const teamValue = S.board.filters.team;
  const statusValue = S.board.filters.status;

  dept.replaceChildren(h('option', { value: '', text: 'Alle områder' }));
  for (const d of S.board.departments) dept.append(h('option', { value: d.id, text: d.name }));
  dept.value = deptValue;

  const teamList = S.board.teams.filter((t) => !deptValue || String(t.department_id) === String(deptValue));
  team.replaceChildren(h('option', { value: '', text: 'Alle teams' }));
  for (const t of teamList) team.append(h('option', { value: t.id, text: t.name }));
  team.value = teamValue;

  status.replaceChildren(h('option', { value: '', text: 'Alle statusser' }));
  for (const s of S.board.statuses) status.append(h('option', { value: s.label, text: s.label }));
  status.value = statusValue;
}

async function loadBoard() {
  const params = new URLSearchParams();
  const f = S.board.filters;
  if (f.q) params.set('q', f.q);
  if (f.department) params.set('department', f.department);
  if (f.team) params.set('team', f.team);
  if (f.status) params.set('status', f.status);
  try {
    const data = await api(`/api/status-board?${params.toString()}`);
    S.board.people = data.people;
    S.board.total = data.total;
    S.board.statuses = data.statuses;
    S.board.departments = data.departments;
    S.board.teams = data.teams;
    fillBoardFilters();
    renderBoard();
  } catch (err) {
    toast(err.message);
  }
}

/* ───────────────────── profil af en kollega ───────────────────── */

function profileRow(label, value) {
  return h('div', { class: 'profilerow' }, h('dt', { text: label }), h('dd', { text: value }));
}

function openPerson(person) {
  $('#person-title').textContent = person.name;
  $('#person-title').dataset.memberId = String(person.id);
  const body = $('#person-body');
  body.replaceChildren(
    h(
      'div',
      { class: 'profilelist' },
      profileRow('Mailadresse', person.email),
      profileRow('Stilling', person.job_title || 'Ikke sat'),
      profileRow('Team', person.team_name || '—'),
      profileRow('Afdeling', person.department_name || '—'),
      profileRow('Status', person.status_label || (person.action === 'in' ? 'Ingen status' : 'Uden registrering')),
      profileRow('Tilbage', person.return_at ? dateTimeLabel(person.return_at) : 'Ikke angivet'),
      profileRow('Bemærkning', person.note || '—'),
      profileRow('Sidst opdateret', person.at ? sinceLabel(person.at) : 'Aldrig'),
    ),
  );
  const admin = $('#person-admin');
  admin.classList.toggle('hidden', !S.isAdmin);
  $('#person-jobtitle').value = person.job_title || '';
  $('#person-dialog').showModal();
}

$('#person-close').addEventListener('click', () => $('#person-dialog').close());

$('#person-jobtitle-save').addEventListener('click', async () => {
  const id = Number($('#person-title').dataset.memberId || 0);
  if (!id) return;
  try {
    await api(`/api/admin/members/${id}`, { method: 'PATCH', body: { job_title: $('#person-jobtitle').value.trim() } });
    toast('Stillingen er gemt');
    $('#person-dialog').close();
    await loadBoard();
  } catch (err) {
    toast(err.message);
  }
});

/* ─────────────────────────── kolonner ─────────────────────────── */

function openColumns() {
  const list = $('#columns-list');
  list.replaceChildren();
  for (const option of COLUMN_OPTIONS) {
    const box = h('input', { type: 'checkbox' });
    box.checked = Boolean(S.board.columns[option.key]);
    box.addEventListener('change', () => {
      S.board.columns[option.key] = box.checked;
      localStorage.setItem('inout.board.columns', JSON.stringify(S.board.columns));
      renderBoard();
    });
    list.append(
      h('label', { class: 'switch' }, box, h('span', { text: option.label })),
    );
  }
  $('#columns-dialog').showModal();
}

$('#columns-close').addEventListener('click', () => $('#columns-dialog').close());
$('#columns-reset').addEventListener('click', () => {
  S.board.columns = { ...DEFAULT_COLUMNS };
  localStorage.removeItem('inout.board.columns');
  openColumns();
  renderBoard();
});
$('#board-columns').addEventListener('click', openColumns);

/* ─────────────────────────── min status ─────────────────────────── */

const QUICK_SETS = [
  { label: '15 min', minutes: 15 },
  { label: '30 min', minutes: 30 },
  { label: '45 min', minutes: 45 },
  { label: '1 time', minutes: 60 },
  { label: '1,5 time', minutes: 90 },
  { label: '2 timer', minutes: 120 },
  { label: '3 timer', minutes: 180 },
];

function renderMyStatus() {
  const state = S.state;
  const pill = $('#ms-pill');
  const inside = state.action === 'in';
  pill.textContent = inside ? 'Tjekket ind' : 'Tjekket ud';
  pill.className = `pill ${inside ? 'pill--in' : 'pill--out'}`;

  $('#ms-summary').textContent = state.at
    ? `Du er ${inside ? 'inde' : 'ude'}${state.status_label ? ` med statusen "${state.status_label}"` : ''} — ${sinceLabel(state.at)}.`
    : 'Du har ingen registrering endnu. Vælg en status, så dine kolleger ved, hvor du er.';

  const chips = $('#ms-chips');
  chips.replaceChildren();
  for (const status of S.statuses) {
    const on = state.status_id === status.id;
    chips.append(
      h(
        'button',
        {
          class: `chip${on ? ' is-on' : ''}`,
          type: 'button',
          title: 'Sæt din status',
          onclick: () => setMyStatus(status),
        },
        h('span', { class: 'dot', style: `background:${safeColor(status.color) || '#58B6F0'}` }),
        status.label,
      ),
    );
  }
  if (!S.statuses.length) chips.append(h('p', { class: 'empty', text: 'Der er endnu ikke oprettet nogen statusser.' }));

  $('#ms-return').value = toLocalInput(state.return_at);
  $('#ms-note').value = state.note || '';
  $('#ms-return-hint').textContent = state.return_at
    ? `Du er forventet tilbage ${dateTimeLabel(state.return_at)}.`
    : 'Går du i møde, på kursus eller ude hos en kunde, er det her dine kolleger finder ud.';

  const quick = $('#ms-quicksets');
  quick.replaceChildren();
  for (const set of QUICK_SETS) {
    quick.append(
      h('button', {
        class: 'btn btn--sm btn--ghost',
        type: 'button',
        text: set.label,
        onclick: () => {
          const when = new Date(Date.now() + set.minutes * 60000);
          $('#ms-return').value = toLocalInput(when.toISOString());
        },
      }),
    );
  }
  quick.append(
    h('button', {
      class: 'btn btn--sm btn--ghost',
      type: 'button',
      text: 'I morgen kl. 8',
      onclick: () => {
        const when = new Date();
        when.setDate(when.getDate() + 1);
        when.setHours(8, 0, 0, 0);
        $('#ms-return').value = toLocalInput(when.toISOString());
      },
    }),
  );

  const profile = $('#ms-profile');
  profile.replaceChildren(
    h(
      'div',
      { class: 'profilelist' },
      profileRow('Navn', S.me?.name || '—'),
      profileRow('Mailadresse', S.me?.email || '—'),
      profileRow('Stilling', S.me?.job_title || 'Ikke sat'),
      profileRow('Team', $('#me-team').textContent || '—'),
      profileRow('Status', state.status_label || 'Ingen status'),
      profileRow('Tilbage', state.return_at ? dateTimeLabel(state.return_at) : 'Ikke angivet'),
    ),
  );
}

async function setMyStatus(status) {
  try {
    await api('/api/state', { method: 'POST', body: { status_id: status.id } });
    await refreshMe();
    renderMyStatus();
    toast(`Status er sat til "${status.label}"`);
  } catch (err) {
    toast(err.message);
  }
}

$('#ms-save').addEventListener('click', async () => {
  try {
    await api('/api/state', {
      method: 'POST',
      body: {
        status_id: S.state.status_id ?? null,
        note: $('#ms-note').value.trim(),
        return_at: fromLocalInput($('#ms-return').value),
      },
    });
    await refreshMe();
    renderMyStatus();
    toast('Din status er gemt');
  } catch (err) {
    showError('#ms-error', err.message);
  }
});

$('#ms-return').addEventListener('change', () => $('#ms-save').click());

/* ────────────────────── popup: sæt status ────────────────────── */

let statusTarget = null;
let statusChoice = null;
let statusAction = 'in';

/** Din egen status må du altid ændre; andres kræver administrator. */
function canEditStatus(person) {
  if (!person) return false;
  if (S.me && Number(S.me.id) === Number(person.id)) return true;
  return Boolean(S.isAdmin);
}

/** Alt, der viser status, opdateres efter en ændring. */
async function refreshEverything() {
  await refreshMe();
  await loadBoard();
  if (S.view === 'teams') await loadTeams();
  if (S.view === 'mystatus') renderMyStatus();
}

function openStatusDialog(person) {
  statusTarget = person;
  statusChoice = person.status_id ?? null;
  statusAction = person.action === 'in' ? 'in' : 'out';

  const isSelf = S.me && Number(S.me.id) === Number(person.id);
  $('#status-dialog-title').textContent = isSelf ? 'Min status' : `Status for ${person.name}`;

  $('#status-person').replaceChildren(
    avatarNode(person, { size: 42 }),
    h(
      'div',
      {},
      h('div', { class: 'cardname', text: person.name }),
      h('div', { class: 'cardtitle', text: person.job_title || person.team_name || person.email }),
    ),
  );

  $$('#status-action .seg').forEach((btn) => {
    btn.classList.toggle('is-active', btn.dataset.action === statusAction);
  });

  const pick = $('#status-pick');
  pick.replaceChildren();
  for (const status of S.board.statuses) {
    const chip = h(
      'button',
      {
        class: `chip${statusChoice === status.id ? ' is-on' : ''}`,
        type: 'button',
        title: `Sæt statusen "${status.label}"`,
        onclick: () => {
          statusChoice = status.id;
          $$('#status-pick .chip').forEach((other, index) => {
            chip.classList.toggle('is-on', S.board.statuses[index].id === statusChoice);
          });
        },
      },
      h('span', { class: 'dot', style: `background:${safeColor(status.color) || '#58B6F0'}` }),
      status.label,
    );
    pick.append(chip);
  }
  if (!S.board.statuses.length) {
    pick.append(h('p', { class: 'empty', text: 'Der er endnu ikke oprettet nogen statusser.' }));
  }

  $('#status-return').value = toLocalInput(person.return_at);
  $('#status-note').value = person.note || '';

  const quick = $('#status-quicksets');
  quick.replaceChildren();
  for (const set of QUICK_SETS) {
    quick.append(
      h('button', {
        class: 'btn btn--sm btn--ghost',
        type: 'button',
        text: set.label,
        onclick: () => {
          const when = new Date(Date.now() + set.minutes * 60000);
          $('#status-return').value = toLocalInput(when.toISOString());
        },
      }),
    );
  }
  quick.append(
    h('button', {
      class: 'btn btn--sm btn--ghost',
      type: 'button',
      text: 'I morgen kl. 8',
      onclick: () => {
        const when = new Date();
        when.setDate(when.getDate() + 1);
        when.setHours(8, 0, 0, 0);
        $('#status-return').value = toLocalInput(when.toISOString());
      },
    }),
  );

  const allowed = canEditStatus(person);
  const hint = $('#status-permission');
  hint.classList.toggle('hidden', allowed);
  hint.textContent = 'Du kan kun ændre din egen status. En administrator kan sætte status for andre.';
  $('#status-save').disabled = !allowed;
  showError('#status-error', '');

  $('#status-dialog').showModal();
}

$('#status-dialog-close').addEventListener('click', () => $('#status-dialog').close());

$('#status-action').addEventListener('click', (event) => {
  const btn = event.target.closest('.seg');
  if (!btn) return;
  statusAction = btn.dataset.action;
  $$('#status-action .seg').forEach((other) => other.classList.toggle('is-active', other === btn));
});

$('#status-save').addEventListener('click', async () => {
  const person = statusTarget;
  if (!person) return;
  try {
    await api(`/api/state/${person.id}`, {
      method: 'POST',
      body: {
        action: statusAction,
        status_id: statusAction === 'out' ? null : statusChoice,
        note: $('#status-note').value.trim(),
        return_at: fromLocalInput($('#status-return').value),
      },
    });
    $('#status-dialog').close();
    toast(statusAction === 'out' ? `${person.name} er markeret som ude` : `Status for ${person.name} er gemt`);
    await refreshEverything();
  } catch (err) {
    showError('#status-error', err.message);
  }
});

/** Åbner indbakken og markerer beskeden fra afsenderen som læst. */
async function openSenderMessages(person) {
  try {
    await api('/api/messages/read-from', { method: 'POST', body: { sender_id: person.id } });
  } catch (err) {
    toast(err.message);
  }
  S.messages.box = 'inbox';
  $$('#msg-tabs .seg').forEach((btn) => btn.classList.toggle('is-active', btn.dataset.box === 'inbox'));
  await showView('messages');
  await loadBoard();
}

/* ────────────────────────── ressourcer ────────────────────────── */

async function loadResources() {
  const date = $('#res-date').value || new Date().toISOString().slice(0, 10);
  const from = new Date(`${date}T00:00:00`);
  const to = new Date(`${date}T23:59:59`);
  try {
    const data = await api(`/api/resources?from=${from.toISOString()}&to=${to.toISOString()}`);
    S.resources = data.resources;
    renderResources();
  } catch (err) {
    toast(err.message);
  }
}

function renderResources() {
  const board = $('#resources-board');
  board.replaceChildren();
  if (!S.resources.length) {
    board.append(h('p', { class: 'calempty', text: 'Der er endnu ikke oprettet nogen ressourcer.' }));
    return;
  }
  for (const resource of S.resources) {
    const bookings = h('div', {});
    if (!resource.bookings.length) {
      bookings.append(h('p', { class: 'hint', text: 'Ingen bestillinger denne dag.' }));
    } else {
      for (const booking of resource.bookings) {
        bookings.append(
          h(
            'div',
            { class: 'booking' },
            h('span', { text: `${clockTime(booking.starts_at)}–${clockTime(booking.ends_at)} ${booking.title || 'Bestilling'}` }),
            h('span', { class: 'bookingtime', text: booking.member_name }),
          ),
        );
      }
    }
    board.append(
      h(
        'article',
        { class: 'resource' },
        h(
          'header',
          { class: 'resourcetitle' },
          h('span', { text: resource.name }),
          h('span', { class: 'pill pill--muted', text: resource.kind === 'udstyr' ? 'Udstyr' : 'Lokale' }),
        ),
        resource.location ? h('p', { class: 'resourcelocation', text: resource.location }) : null,
        bookings,
        h(
          'div',
          { class: 'btn-row', style: 'margin-top:10px' },
          h('button', {
            class: 'btn btn--sm btn--ghost',
            type: 'button',
            text: 'Bestil',
            onclick: () => openBooking(resource),
          }),
        ),
      ),
    );
  }
}

function openBooking(resource) {
  const date = $('#res-date').value || new Date().toISOString().slice(0, 10);
  $('#booking-title').textContent = `Bestil ${resource.name}`;
  $('#booking-title-input').value = '';
  $('#booking-start').value = `${date}T09:00`;
  $('#booking-end').value = `${date}T10:00`;
  showError('#booking-error', '');
  $('#booking-dialog').dataset.resource = resource.id;
  $('#booking-dialog').showModal();
}

$('#booking-close').addEventListener('click', () => $('#booking-dialog').close());
$('#booking-save').addEventListener('click', async () => {
  const resourceId = Number($('#booking-dialog').dataset.resource || 0);
  if (!resourceId) return;
  try {
    await api(`/api/resources/${resourceId}/book`, {
      method: 'POST',
      body: {
        title: $('#booking-title-input').value.trim(),
        starts_at: fromLocalInput($('#booking-start').value),
        ends_at: fromLocalInput($('#booking-end').value),
      },
    });
    $('#booking-dialog').close();
    toast('Ressourcen er bestilt');
    await loadResources();
  } catch (err) {
    showError('#booking-error', err.message);
  }
});

$('#res-new').addEventListener('click', () => {
  $('#resource-name').value = '';
  $('#resource-location').value = '';
  showError('#resource-error', '');
  $('#resource-dialog').showModal();
});
$('#resource-close').addEventListener('click', () => $('#resource-dialog').close());
$('#resource-save').addEventListener('click', async () => {
  try {
    await api('/api/resources', {
      method: 'POST',
      body: {
        name: $('#resource-name').value.trim(),
        kind: $('#resource-kind').value,
        location: $('#resource-location').value.trim(),
      },
    });
    $('#resource-dialog').close();
    toast('Ressourcen er oprettet');
    await loadResources();
  } catch (err) {
    showError('#resource-error', err.message);
  }
});
$('#res-date').addEventListener('change', loadResources);

/* ─────────────────────────── kalender ─────────────────────────── */

const WEEKDAYS = ['Man', 'Tir', 'Ons', 'Tor', 'Fre', 'Lør', 'Søn'];

function calendarDays() {
  const month = S.calendar.month;
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  const days = [];
  for (let i = 0; i < 42; i += 1) {
    days.push(new Date(month.getFullYear(), month.getMonth(), 1 - offset + i));
  }
  return days;
}

async function loadCalendar() {
  const month = S.calendar.month;
  const from = new Date(month.getFullYear(), month.getMonth(), 1);
  const to = new Date(month.getFullYear(), month.getMonth() + 1, 1);
  try {
    const data = await api(`/api/events?from=${from.toISOString()}&to=${to.toISOString()}&scope=${S.calendar.scope}`);
    S.calendar.events = data.events;
    renderCalendar();
  } catch (err) {
    toast(err.message);
  }
}

function renderCalendar() {
  const box = $('#calendar');
  const month = S.calendar.month;
  $('#cal-title').textContent = month.toLocaleDateString('da-DK', { month: 'long', year: 'numeric' });

  const head = h('div', { class: 'calheadrow' }, ...WEEKDAYS.map((day) => h('span', { text: day })));
  const days = calendarDays();
  const today = new Date();

  const cells = days.map((day) => {
    const inMonth = day.getMonth() === month.getMonth();
    const dayEvents = S.calendar.events.filter((event) => sameDay(event.starts_at, day));
    const cell = h(
      'div',
      {
        class: `calday${inMonth ? '' : ' calday--out'}${sameDay(day, today) ? ' calday--today' : ''}`,
      },
      h('div', { class: 'caldaynum', text: day.getDate() }),
    );
    for (const event of dayEvents) {
      cell.append(
        h(
          'div',
          {
            class: 'calevent',
            title: `${event.title}${event.member_name ? ` · ${event.member_name}` : ''}`,
            onclick: () => openEvent(event),
          },
          event.title,
        ),
      );
    }
    return cell;
  });

  box.replaceChildren(head, h('div', { class: 'calgrid' }, ...cells));
}

function openEvent(event) {
  const mine = S.me && event.member_id === S.me.id;
  const lines = [
    `Titel: ${event.title}`,
    event.location ? `Sted: ${event.location}` : '',
    `Fra: ${dateTimeLabel(event.starts_at)}`,
    event.ends_at ? `Til: ${dateTimeLabel(event.ends_at)}` : '',
    `Hvem: ${event.member_name}`,
  ].filter(Boolean);
  if (!mine) {
    toast(lines.join(' · '));
    return;
  }
  if (confirm(`${lines.join('\n')}\n\nVil du slette begivenheden?`)) {
    api(`/api/events/${event.id}`, { method: 'DELETE' })
      .then(async () => {
        toast('Begivenheden er slettet');
        await loadCalendar();
      })
      .catch((err) => toast(err.message));
  }
}

$('#cal-prev').addEventListener('click', () => {
  S.calendar.month = new Date(S.calendar.month.getFullYear(), S.calendar.month.getMonth() - 1, 1);
  loadCalendar();
});
$('#cal-next').addEventListener('click', () => {
  S.calendar.month = new Date(S.calendar.month.getFullYear(), S.calendar.month.getMonth() + 1, 1);
  loadCalendar();
});
$('#cal-scope').addEventListener('click', (event) => {
  const btn = event.target.closest('.seg');
  if (!btn) return;
  S.calendar.scope = btn.dataset.scope;
  $$('#cal-scope .seg').forEach((b) => b.classList.toggle('is-active', b === btn));
  loadCalendar();
});
$('#cal-new').addEventListener('click', () => {
  const now = new Date();
  $('#event-title').value = '';
  $('#event-location').value = '';
  $('#event-start').value = toLocalInput(now.toISOString());
  $('#event-end').value = toLocalInput(new Date(now.getTime() + 3600000).toISOString());
  showError('#event-error', '');
  $('#event-dialog').showModal();
});
$('#event-close').addEventListener('click', () => $('#event-dialog').close());
$('#event-save').addEventListener('click', async () => {
  try {
    await api('/api/events', {
      method: 'POST',
      body: {
        title: $('#event-title').value.trim(),
        location: $('#event-location').value.trim(),
        starts_at: fromLocalInput($('#event-start').value),
        ends_at: fromLocalInput($('#event-end').value),
      },
    });
    $('#event-dialog').close();
    toast('Begivenheden er gemt');
    await loadCalendar();
  } catch (err) {
    showError('#event-error', err.message);
  }
});

/* ─────────────────────────── beskeder ─────────────────────────── */

async function loadMessages() {
  try {
    const data = await api('/api/messages');
    S.messages.inbox = data.inbox;
    S.messages.sent = data.sent;
    S.messages.unread = data.unread;
    renderMessages();
  } catch (err) {
    toast(err.message);
  }
}

function renderMessages() {
  const board = $('#messages-board');
  board.replaceChildren();
  const badge = $('#msg-badge');
  badge.hidden = !S.messages.unread;
  badge.textContent = String(S.messages.unread);

  const list = S.messages.box === 'inbox' ? S.messages.inbox : S.messages.sent;
  if (!list.length) {
    board.append(
      h('p', {
        class: 'calempty',
        text: S.messages.box === 'inbox' ? 'Din indbakke er tom.' : 'Du har ikke sendt nogen beskeder endnu.',
      }),
    );
    return;
  }

  for (const message of list) {
    const other = S.messages.box === 'inbox' ? message.sender_name : message.recipient_name;
    const avatar =
      S.messages.box === 'inbox'
        ? avatarNode({ name: message.sender_name, avatar: message.sender_avatar, avatar_color: message.sender_avatar_color }, { size: 34 })
        : avatarNode({ name: message.recipient_name }, { size: 34 });

    board.append(
      h(
        'article',
        { class: `message${message.read_at ? '' : ' message--unread'}` },
        avatar,
        h(
          'div',
          { style: 'flex:1;min-width:0' },
          h(
            'div',
            { class: 'messagehead' },
            h('span', { class: 'messagename', text: other }),
            h('span', { class: 'messagetime', text: `${dayLabel(message.created_at)} kl. ${clockTime(message.created_at)}` }),
            message.read_at || S.messages.box !== 'inbox' ? null : h('span', { class: 'pill pill--in', text: 'Ny' }),
          ),
          h('p', { class: 'messagebody', text: message.body }),
        ),
        h(
          'div',
          { class: 'messageactions' },
          S.messages.box === 'inbox' && !message.read_at
            ? h('button', {
                class: 'btn btn--sm btn--ghost',
                type: 'button',
                text: 'Læs',
                onclick: async () => {
                  try {
                    await api(`/api/messages/${message.id}/read`, { method: 'POST' });
                    await loadMessages();
                  } catch (err) {
                    toast(err.message);
                  }
                },
              })
            : null,
          S.messages.box === 'inbox'
            ? h('button', {
                class: 'iconbtn',
                type: 'button',
                title: 'Svar',
                onclick: () => openCompose({ id: message.sender_id, name: message.sender_name }),
              }, svgIcon('send'))
            : null,
          h('button', {
            class: 'iconbtn',
            type: 'button',
            title: 'Slet',
            onclick: async () => {
              try {
                await api(`/api/messages/${message.id}`, { method: 'DELETE' });
                await loadMessages();
              } catch (err) {
                toast(err.message);
              }
            },
          }, svgIcon('trash')),
        ),
      ),
    );
  }
}

async function openCompose(person) {
  if (!S.board.people.length) {
    try {
      const data = await api('/api/status-board');
      S.board.people = data.people;
    } catch {
      /* modtagerlisten bliver tom */
    }
  }
  const select = $('#compose-to');
  select.replaceChildren();
  for (const other of S.board.people.filter((p) => !S.me || p.id !== S.me.id)) {
    select.append(h('option', { value: other.id, text: `${other.name} · ${other.job_title || other.team_name || ''}`.trim() }));
  }
  if (person?.id) select.value = String(person.id);
  $('#compose-body').value = '';
  showError('#compose-error', '');
  $('#compose-dialog').showModal();
}

$('#compose-close').addEventListener('click', () => $('#compose-dialog').close());
$('#compose-send').addEventListener('click', async () => {
  try {
    await api('/api/messages', {
      method: 'POST',
      body: { recipient_id: Number($('#compose-to').value), body: $('#compose-body').value.trim() },
    });
    $('#compose-dialog').close();
    toast('Beskeden er sendt');
    await loadMessages();
  } catch (err) {
    showError('#compose-error', err.message);
  }
});

$('#msg-tabs').addEventListener('click', (event) => {
  const btn = event.target.closest('.seg');
  if (!btn) return;
  S.messages.box = btn.dataset.box;
  $$('#msg-tabs .seg').forEach((b) => b.classList.toggle('is-active', b === btn));
  renderMessages();
});
$('#msg-new').addEventListener('click', () => openCompose(null));

/* ───────────────────── import / eksport af CSV ───────────────────── */

function showCsvResult(result) {
  const box = $('#csv-result');
  box.classList.remove('hidden');
  const parts = [
    h('strong', { text: `Import færdig: ${result.created} oprettet, ${result.updated} opdateret.` }),
    h('p', { text: `Nye afdelinger: ${result.departmentsCreated}. Nye teams: ${result.teamsCreated}.` }),
  ];
  if (result.errors?.length) {
    parts.push(h('p', { text: `Rækker, der ikke blev importeret: ${result.errors.length}` }));
    parts.push(h('ul', {}, ...result.errors.map((text) => h('li', { text }))));
  }
  box.replaceChildren(...parts);
}

$('#csv-template').addEventListener('click', async () => {
  try {
    await downloadFile('/api/admin/members-template.csv', 'inout-skabelon.csv');
    toast('Skabelonen er hentet');
  } catch (err) {
    toast(err.message);
  }
});

$('#csv-export').addEventListener('click', async () => {
  try {
    await downloadFile('/api/admin/members.csv', 'inout-medarbejdere.csv');
    toast('Medarbejderlisten er eksporteret');
  } catch (err) {
    toast(err.message);
  }
});

$('#csv-import').addEventListener('click', () => $('#csv-file').click());

$('#csv-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  const box = $('#csv-result');
  try {
    const text = await file.text();
    const result = await api('/api/admin/import', { method: 'POST', body: { csv: text } });
    showCsvResult(result);
    await loadAdmin();
    await loadBoard();
    toast('CSV-filen er importeret');
  } catch (err) {
    box.classList.remove('hidden');
    box.replaceChildren(
      h('strong', { text: 'Importen kunne ikke gennemføres' }),
      h('p', { text: err.message }),
    );
  } finally {
    event.target.value = '';
  }
});

/* ─────────────────────────── rapporter ─────────────────────────── */

async function loadReports() {
  if (!S.isAdmin) {
    $('#reports-board').replaceChildren(
      h('p', { class: 'calempty', text: 'Rapporter er kun for administratorer.' }),
    );
    return;
  }
  const from = $('#rep-from').value || new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
  const to = $('#rep-to').value || new Date().toISOString().slice(0, 10);
  $('#rep-from').value = from;
  $('#rep-to').value = to;
  try {
    S.reports = await api(`/api/reports/attendance?from=${from}T00:00:00&to=${to}T23:59:59`);
    renderReports();
  } catch (err) {
    toast(err.message);
  }
}

function renderReports() {
  const report = S.reports;
  const board = $('#reports-board');
  board.replaceChildren();
  if (!report) return;

  const total = report.totals || {};
  board.append(
    h(
      'article',
      { class: 'card' },
      h('header', { class: 'card-head' }, h('h2', { text: 'Overblik' })),
      h(
        'div',
        { class: 'profilelist' },
        profileRow('Registreringer', String(total.entries ?? 0)),
        profileRow('Tjekket ind', String(total.ins ?? 0)),
        profileRow('Tjekket ud', String(total.outs ?? 0)),
        profileRow('Periode', `${dayLabel(report.from)} – ${dayLabel(report.to)}`),
      ),
    ),
  );

  const rows = report.byStatus || [];
  const sum = rows.reduce((acc, row) => acc + row.n, 0) || 1;
  const bar = h('div', { class: 'statbar' });
  for (const row of rows) {
    bar.append(h('span', { style: `width:${(row.n / sum) * 100}%;background:${safeColor(row.color) || '#58B6F0'}` }));
  }
  const legend = h('div', { class: 'statlegend' });
  for (const row of rows) {
    legend.append(
      h('span', {}, h('i', { style: `background:${safeColor(row.color) || '#58B6F0'}` }), `${row.label} (${row.n})`),
    );
  }
  board.append(
    h(
      'article',
      { class: 'card' },
      h('header', { class: 'card-head' }, h('h2', { text: 'Tid fordelt på statusser' })),
      bar,
      legend,
    ),
  );

  const table = h(
    'table',
    { class: 'reporttable' },
    h(
      'thead',
      {},
      h('tr', {}, h('th', { text: 'Medarbejder' }), h('th', { text: 'Inde' }), h('th', { text: 'Ude' }), h('th', { text: 'Registreringer' })),
    ),
  );
  const tbody = h('tbody', {});
  for (const person of report.people || []) {
    tbody.append(
      h(
        'tr',
        {},
        h('td', { text: person.name }),
        h('td', { text: String(person.ins ?? 0) }),
        h('td', { text: String(person.outs ?? 0) }),
        h('td', { text: String(person.entries ?? 0) }),
      ),
    );
  }
  table.append(tbody);
  board.append(
    h(
      'article',
      { class: 'card card--wide' },
      h('header', { class: 'card-head' }, h('h2', { text: 'Pr. medarbejder' })),
      table,
    ),
  );
}

$('#rep-load').addEventListener('click', loadReports);

/* ─────────────────────────── navigation ─────────────────────────── */

const VIEWS = ['me', 'status', 'mystatus', 'teams', 'resources', 'calendar', 'messages', 'reports', 'admin', 'help'];

async function showView(name) {
  // Et modul, der er slået fra i admin, kan ikke vises — så går vi til Mit board.
  const mod = moduleKeyForView(name);
  if (mod && S.modules && S.modules[mod] === false) name = 'me';
  S.view = name;
  applyModules(S.modules);
  $$('.tab').forEach((tab) => tab.classList.toggle('is-active', tab.dataset.view === name));
  for (const view of VIEWS) {
    const node = $(`#view-${view}`);
    if (node) node.classList.toggle('hidden', view !== name);
  }
  $('#reports-tab').classList.toggle('hidden', !S.isAdmin);

  if (name === 'teams') await loadTeams();
  if (name === 'admin') await loadAdmin();
  if (name === 'status') await loadBoard();
  if (name === 'mystatus') renderMyStatus();
  if (name === 'resources') {
    $('#res-new').classList.toggle('hidden', !S.isAdmin);
    await loadResources();
  }
  if (name === 'calendar') await loadCalendar();
  if (name === 'messages') await loadMessages();
  if (name === 'reports') await loadReports();
}

$$('.tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    showView(tab.dataset.view).catch((err) => toast(err.message));
  });
});

// Administratoren kan slå et modul fra, mens man er inde i det.
// Så hoppes vi videre, i stedet for at vise en tom side.
document.addEventListener('inout:modules', (event) => {
  applyModules(event.detail);
  const mod = moduleKeyForView(S.view);
  if (mod && S.modules[mod] === false) showView('me').catch(() => {});
});

/* filtre på status boardet */
let searchTimer;
$('#board-q').addEventListener('input', (event) => {
  clearTimeout(searchTimer);
  const value = event.target.value;
  searchTimer = setTimeout(() => {
    S.board.filters.q = value.trim();
    loadBoard();
  }, 250);
});
$('#board-dept').addEventListener('change', (event) => {
  S.board.filters.department = event.target.value;
  S.board.filters.team = '';
  loadBoard();
});
$('#board-team').addEventListener('change', (event) => {
  S.board.filters.team = event.target.value;
  loadBoard();
});
$('#board-status').addEventListener('change', (event) => {
  S.board.filters.status = event.target.value;
  loadBoard();
});
$('#board-mode').addEventListener('click', (event) => {
  const btn = event.target.closest('.seg');
  if (!btn) return;
  S.board.mode = btn.dataset.mode;
  $$('#board-mode .seg').forEach((b) => b.classList.toggle('is-active', b === btn));
  renderBoard();
});

/* start: dagens dato i kalenderen og ressourcerne */
$('#res-date').value = new Date().toISOString().slice(0, 10);
$('#rep-from').value = new Date(Date.now() - 30 * 86400000).toISOString().slice(0, 10);
$('#rep-to').value = new Date().toISOString().slice(0, 10);
