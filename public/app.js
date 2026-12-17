// In/Out — klient
const S = {
  me: null,
  setupEmail: null,
  expanded: new Set(),
  openAdmin: new Set(),
  adminTreeTouched: false,
  openMembers: new Set(),
  memberDraft: {},
  myTeamId: null,
  state: { action: 'out', at: null, note: null, status_id: null, status_label: null, status_color: null },
  statuses: [],
  pendingStatus: null,
  shortcuts: [], // de genveje, der gælder for mig
  shortcutOwn: null, // mine egne (null = jeg bruger appens standard)
  shortcutGlobal: [], // appens standard
  shortcutDraft: [], // det, jeg redigerer lige nu
  teams: null,
  teamMembers: new Map(), // team-id -> medlemmer (hentes kun for det, der vises)
  loadingMembers: new Set(), // noder, der lige henter medarbejdere
  myMembers: [],
  admin: null,
  palette: [], // de 20 faste statusfarver
  statusColor: '#1d4ed8', // farven på den status, man er ved at oprette
  drag: null, // det der trækkes i organisationstræet
  resetToken: '', // token fra nulstillingskoden i mailen
  resetCode: '', // den indtastede 6-cifrede kode
  resetEmail: '', // mailadressen i nulstillingsvejen
  adminMembers: [],
  adminMemberTotal: 0,
  adminMemberLoaded: 0,
  adminMemberQuery: '',
  scope: 'all',
  dept: 'all',
  view: 'me',
  branding: null, // organisationens navne, accentfarve og logo
  modules: { kalender: true, ressourcer: true, beskeder: true }, // hvilke moduler der er slået til
};

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

/** Sikker DOM-builder — navne og noter indsættes aldrig som rå HTML. */
function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value == null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'style') node.setAttribute('style', value);
    else if (key.startsWith('on') && typeof value === 'function') node.addEventListener(key.slice(2), value);
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else node.setAttribute(key, value);
  }
  for (const child of children.flat()) {
    if (child == null || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

const initials = (name) =>
  String(name || '?')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('');

/**
 * Tekstfarve der passer til en baggrundsfarve.
 * En medarbejder kan vælge sin egen avatarfarve — initialerne skal
 * stadig kunne læses, uanset om farven er lys eller mørk.
 */
function inkOn(hex) {
  const match = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i.exec(String(hex || ''));
  if (!match) return 'var(--text)';
  let digits = match[1];
  if (digits.length === 3) digits = digits.split('').map((c) => c + c).join('');
  const r = parseInt(digits.slice(0, 2), 16);
  const g = parseInt(digits.slice(2, 4), 16);
  const b = parseInt(digits.slice(4, 6), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.58 ? '#10263c' : '#ffffff';
}

/**
 * Avataren: brugerens eget billede, en valgt emoji eller initialer på en
 * farve. Hver medarbejder vælger selv, hvordan de vil se ud i holdet.
 */
function avatarNode(member, { size = 34, title = '' } = {}) {
  const name = member?.name || '?';
  const avatar = member?.avatar || '';
  const style = `--size:${size}px`;
  const tip = title || name;

  if (avatar.startsWith('avatars/')) {
    return h('img', {
      class: 'avatar avatar--img',
      style,
      src: `/api/${avatar}`,
      alt: name,
      title: tip,
      loading: 'lazy',
    });
  }
  if (avatar.startsWith('emoji:')) {
    return h('span', { class: 'avatar avatar--emoji', style, text: avatar.slice(6), title: tip });
  }
  const own = member?.avatar_color || '';
  const background = own || 'var(--surface-3)';
  return h('span', {
    class: 'avatar',
    style: `${style};background:${background};color:${own ? inkOn(own) : 'var(--text)'}`,
    text: initials(name),
    title: tip,
  });
}

/** Avatarvæg: hele holdet som billeder — kompakt, selv med hundrede kolleger. */
function avatarWall(members, { size = 30 } = {}) {
  const wall = h('div', { class: 'avatarwall' });
  for (const member of members) {
    const label =
      member.action === 'in'
        ? `${member.name} · ${member.status_label || 'inde'}`
        : member.action === 'out'
          ? `${member.name} · ude`
          : `${member.name} · ingen registrering`;
    wall.append(avatarNode(member, { size, title: label }));
  }
  if (!members.length) wall.append(h('p', { class: 'empty', text: 'Ingen medarbejdere her.' }));
  return wall;
}

const clockTime = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('da-DK', { hour: '2-digit', minute: '2-digit' }) : '';

function sinceLabel(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const days = Math.floor((Date.now() - d.getTime()) / 86400000);
  if (days === 0) return `siden ${clockTime(iso)}`;
  if (days === 1) return `i går ${clockTime(iso)}`;
  return `for ${days} dage siden`;
}

let toastTimer;
function toast(message) {
  const node = $('#toast');
  node.textContent = message;
  node.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.classList.add('hidden'), 2600);
}

function showError(selector, message) {
  const node = $(selector);
  node.textContent = message;
  node.classList.toggle('hidden', !message);
}

/* ───────────────────────────── api ───────────────────────────── */

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
    ...options,
    body: options.body ? JSON.stringify(options.body) : undefined,
  });
  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  if (res.status === 401 && !path.startsWith('/api/login')) {
    // Sessionen er død — enten skal kodeordet sættes, eller der skal logges ind igen.
    if (data.needsPassword) showPasswordSetup(data.email || S.me?.email, data.needsCode);
    else {
      showLogin();
      toast('Din session er udløbet. Log ind igen.');
    }
  }
  if (!res.ok) {
    const err = new Error(data.error || 'Noget gik galt.');
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

/* ───────────────────────────── tema ───────────────────────────── */

/** Lyst eller mørkt tema — valget gemmes på maskinen. */
const THEME_KEY = 'inout.theme';

function currentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function applyTheme(theme) {
  const value = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', value);
  try {
    localStorage.setItem(THEME_KEY, value);
  } catch {
    /* privat browsertilstand — temaet gælder så bare denne sidevisning */
  }
  const btn = $('#theme-toggle');
  if (btn) {
    btn.title = value === 'light' ? 'Skift til mørkt tema' : 'Skift til lyst tema';
    btn.setAttribute('aria-label', btn.title);
  }
}

function toggleTheme() {
  applyTheme(currentTheme() === 'light' ? 'dark' : 'light');
}

/* Knappen i topbaren skifter mellem lyst og mørkt. */
const themeButton = $('#theme-toggle');
if (themeButton) {
  themeButton.addEventListener('click', toggleTheme);
  applyTheme(currentTheme());
}

/* ─────────────────────────── download ─────────────────────────── */

/** Henter en fil fra serveren og gemmer den — fx CSV-eksporten. */
async function downloadFile(url, fallbackName) {
  const res = await fetch(url);
  if (!res.ok) {
    let message = 'Filen kunne ikke hentes.';
    try {
      const data = await res.json();
      message = data.error || message;
    } catch {
      /* svar uden JSON */
    }
    throw new Error(message);
  }
  const blob = await res.blob();
  const header = res.headers.get('content-disposition') || '';
  const match = header.match(/filename="([^"]+)"/);
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = match ? match[1] : fallbackName;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 4000);
}

/* ───────────────────────────── login ───────────────────────────── */

/**
 * Login går i to trin: mailadressen først, derefter adgangskoden.
 * Kodeordet skrives dermed kun én gang — og når det sættes,
 * bliver der ikke spurgt igen.
 */
function showLogin() {
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
  $('#login-pane').classList.remove('hidden');
  $('#login-password-pane').classList.add('hidden');
  $('#password-pane').classList.add('hidden');
  $('#reset-pane').classList.add('hidden');
  $('#login-email').focus();
}

/**
 * Beskeden fra administratoren vises over login-feltet. Den hentes, hver
 * gang login-siden vises, så en ny besked straks er med.
 */
async function loadLoginNotice() {
  const box = $('#login-notice');
  if (!box) return;
  try {
    const data = await api('/api/login-notice');
    const message = String(data?.message || '').trim();
    box.textContent = message;
    box.classList.toggle('hidden', !message);
  } catch {
    box.classList.add('hidden');
  }
}

/* ──────────────────────── branding & moduler ──────────────────────── */

/** Standardmærket, der bruges, når organisationen ikke har uploadet sit eget logo. */
const DEFAULT_MARK = '/img/inout-mark.svg';

/** Modulnavnene — samme ord som i backend, så teksten er ens begge steder. */
const MODULE_LABELS = {
  kalender: 'Kalender',
  ressourcer: 'Ressourcer',
  beskeder: 'Beskeder',
};

/** Hvilken side hvert modul hører til. Modulnavnene er danske, siderne engelske. */
export const MODULE_VIEWS = {
  kalender: 'calendar',
  ressourcer: 'resources',
  beskeder: 'messages',
};

/** Det modul, en side hører til — eller null. */
export function moduleKeyForView(view) {
  return Object.keys(MODULE_VIEWS).find((key) => MODULE_VIEWS[key] === view) || null;
}

/** En hex-farve som de rgb-tal, css-variablerne bruges i. */
function rgbParts(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (!Number.isFinite(n)) return '119 184 216';
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].join(' ');
}

/** Samme farve blandet med hvid. amount 0 = uændret, 1 = hel hvid. */
function mixWhite(hex, amount) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (!Number.isFinite(n)) return rgbParts(hex);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
    .map((c) => Math.round(c + (255 - c) * amount))
    .join(' ');
}

/** Samme farve gjort mørkere. */
function darken(hex, factor) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  if (!Number.isFinite(n)) return rgbParts(hex);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.round(c * factor)).join(' ');
}

/**
 * Sætter organisationens branding i brugerfladen: navne, logo og accentfarve.
 *
 * Farven lægges på css-variabler, så hele appen — også de lysende effekter —
 * følger organisationens brand.
 */
export function applyBranding(branding) {
  const b = branding || {};
  S.branding = b;
  const org = String(b.orgName || '').trim() || 'Min Organisation';
  const unit = String(b.unitName || '').trim() || 'Min Afdeling';
  const accent = /^#[0-9a-fA-F]{6}$/.test(String(b.accent || '')) ? String(b.accent) : '#77b8d8';
  const logo = b.logoUrl || DEFAULT_MARK;

  document.title = `${org} — In/Out`;

  const text = (sel, value) => {
    const node = $(sel);
    if (node) node.textContent = value;
  };
  const image = (sel, src) => {
    const node = $(sel);
    if (!node) return;
    node.src = src;
    node.classList.toggle('is-default', src === DEFAULT_MARK);
  };

  image('#brand-logo', logo);
  image('#brand-mark', logo);
  text('#brand-unit', unit);
  text('#brand-subtitle', unit);
  text('#foot-org', org);

  // Lysere og mørkere nuancer laves her, så hvert tema stadig har sin egen
  // kontrast — farven bærer bare organisationens hue.
  const root = document.documentElement;
  root.style.setProperty('--brand-accent-rgb', rgbParts(accent));
  root.style.setProperty('--brand-accent-bright-rgb', mixWhite(accent, 0.28));
  root.style.setProperty('--brand-accent-deep-rgb', darken(accent, 0.72));
  root.style.setProperty('--brand-accent-ink-rgb', darken(accent, 0.45));
  root.style.setProperty('--brand-accent-border-rgb', mixWhite(accent, 0.45));

  if (b.modules) applyModules(b.modules);
}

/**
 * Slår moduler til og fra i brugerfladen.
 *
 * Et slået-fra modul skjules i menuen, og serveren svarer 403 på dets ruter —
 * data er altså ikke bare skjult, de er utilgængelige.
 */
export function applyModules(modules) {
  S.modules = { kalender: true, ressourcer: true, beskeder: true, ...(modules || {}) };
  for (const key of Object.keys(S.modules)) {
    const on = S.modules[key] !== false;
    const view = MODULE_VIEWS[key];
    if (!view) continue;
    const tab = $(`.tab[data-view="${view}"]`);
    if (tab) tab.classList.toggle('hidden', !on);
    const node = $(`#view-${view}`);
    if (node) node.classList.toggle('hidden', !on);
  }
}

/** Henter branding og moduler fra serveren og sætter dem i brugerfladen. */
export async function loadBranding() {
  try {
    applyBranding(await api('/api/branding'));
  } catch {
    // Uden svar vises standardnavnet og standardmærket.
    applyBranding({});
  }
}

/* ──────────────── admin: branding, logo og modulvalg ──────────────── */

/** Fylder admin-formularen med det, der er gemt nu. */
function fillBrandingForm(branding) {
  const b = branding || {};
  const orgBox = $('#brand-org-name');
  const unitBox = $('#brand-unit-name');
  const accentBox = $('#brand-accent');
  if (orgBox) orgBox.value = b.orgName || '';
  if (unitBox) unitBox.value = b.unitName || '';
  if (accentBox && b.accent) accentBox.value = b.accent;

  const preview = $('#brand-logo-preview');
  const remove = $('#brand-logo-remove');
  const logo = b.logoUrl || DEFAULT_MARK;
  if (preview) {
    preview.src = logo;
    preview.classList.toggle('is-default', logo === DEFAULT_MARK);
  }
  if (remove) remove.classList.toggle('hidden', !b.logoUrl);
}

$('#brand-save').addEventListener('click', async () => {
  showError('#brand-error', '');
  try {
    const data = await api('/api/admin/branding', {
      method: 'PATCH',
      body: {
        orgName: $('#brand-org-name').value.trim(),
        unitName: $('#brand-unit-name').value.trim(),
        accent: $('#brand-accent').value,
      },
    });
    applyBranding(data.branding);
    fillBrandingForm(data.branding);
    toast('Branding er gemt');
  } catch (err) {
    showError('#brand-error', err.message);
  }
});

/** Læser en fil som data-URL, så den kan sendes til serveren. */
function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Billedet kunne ikke læses.'));
    reader.readAsDataURL(file);
  });
}

$('#brand-logo-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  showError('#brand-error', '');
  if (file.size > 1024 * 1024) {
    showError('#brand-error', 'Logoet må højst være 1 MB.');
    event.target.value = '';
    return;
  }
  try {
    const dataUrl = await readAsDataUrl(file);
    const data = await api('/api/admin/branding/logo', { method: 'POST', body: { dataUrl } });
    applyBranding(data.branding);
    fillBrandingForm(data.branding);
    toast('Logoet er gemt');
  } catch (err) {
    showError('#brand-error', err.message);
  }
  event.target.value = '';
});

$('#brand-logo-remove').addEventListener('click', async () => {
  showError('#brand-error', '');
  try {
    const data = await api('/api/admin/branding/logo', { method: 'DELETE' });
    applyBranding(data.branding);
    fillBrandingForm(data.branding);
    toast('Logoet er fjernet');
  } catch (err) {
    showError('#brand-error', err.message);
  }
});

for (const key of Object.keys(MODULE_LABELS)) {
  $(`#module-${key}`).addEventListener('change', async (event) => {
    showError('#module-error', '');
    const enabled = event.target.checked;
    try {
      const data = await api('/api/admin/modules', { method: 'PATCH', body: { [key]: enabled } });
      applyModules(data.modules);
      document.dispatchEvent(new CustomEvent('inout:modules', { detail: data.modules }));
      toast(`${data.labels?.[key] || MODULE_LABELS[key]} er ${enabled ? 'slået til' : 'slået fra'}`);
    } catch (err) {
      showError('#module-error', err.message);
      event.target.checked = !enabled;
    }
  });
}

function showPasswordStep(email) {
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
  $('#login-pane').classList.add('hidden');
  $('#password-pane').classList.add('hidden');
  $('#login-password-pane').classList.remove('hidden');
  $('#login-password-mail').textContent = email;
  $('#login-password').value = '';
  $('#login-password').focus();
}

function showPasswordSetup(email, needsCode = false) {
  S.setupEmail = String(email || '').trim().toLowerCase();
  $('#app-view').classList.add('hidden');
  $('#login-view').classList.remove('hidden');
  $('#login-pane').classList.add('hidden');
  $('#login-password-pane').classList.add('hidden');
  $('#password-pane').classList.remove('hidden');
  $('#password-mail').textContent = `Sæt en adgangskode til ${S.setupEmail}.`;
  // Opsættelseskoden vises kun for den konto, der blev oprettet ved opstart.
  $('#setup-code-block').classList.toggle('hidden', !needsCode);
  $('#setup-code').value = '';
  $('#new-password').value = '';
  (needsCode ? $('#setup-code') : $('#new-password')).focus();
}

/** "Vis"/"Skjul"-knap ved kodeordfelterne. */
function bindPasswordToggle(buttonId, inputId) {
  const button = $(buttonId);
  const input = $(inputId);
  button.addEventListener('click', () => {
    const visible = input.type === 'password';
    input.type = visible ? 'text' : 'password';
    button.textContent = visible ? 'Skjul' : 'Vis';
    input.focus();
  });
}

$('#login-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('#login-error', '');
  const email = $('#login-email').value.trim().toLowerCase();
  try {
    const data = await api('/api/login', { method: 'POST', body: { email } });
    if (data.needsPassword) return showPasswordSetup(data.email || email, data.needsCode);
    if (data.needsPasswordOnly) return showPasswordStep(data.email || email);
    await enterApp();
  } catch (err) {
    if (err.data?.needsPassword) return showPasswordSetup(err.data.email || email, err.data.needsCode);
    showError('#login-error', err.message);
  }
});

$('#login-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('#login-password-error', '');
  const email = $('#login-password-mail').textContent.trim().toLowerCase();
  try {
    const data = await api('/api/login', { method: 'POST', body: { email, password: $('#login-password').value } });
    if (data.needsPassword) return showPasswordSetup(data.email || email, data.needsCode);
    await enterApp();
  } catch (err) {
    if (err.data?.needsPassword) return showPasswordSetup(err.data.email || email, err.data.needsCode);
    showError('#login-password-error', err.message);
    $('#login-password').value = '';
    $('#login-password').focus();
  }
});

$('#password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('#password-error', '');
  const email = S.setupEmail || $('#login-email').value.trim().toLowerCase();
  const body = { email, password: $('#new-password').value };
  if (!$('#setup-code-block').classList.contains('hidden')) {
    body.code = $('#setup-code').value.trim().toUpperCase();
  }
  try {
    await api('/api/password', { method: 'POST', body });
    $('#new-password').value = '';
    $('#setup-code').value = '';
    await enterApp();
  } catch (err) {
    showError('#password-error', err.message);
    $('#new-password').value = '';
    $('#new-password').focus();
  }
});

$('#login-back').addEventListener('click', () => {
  $('#login-password-pane').classList.add('hidden');
  $('#login-pane').classList.remove('hidden');
  $('#login-password').value = '';
  $('#login-email').focus();
});

$('#password-cancel').addEventListener('click', () => {
  $('#password-pane').classList.add('hidden');
  $('#login-pane').classList.remove('hidden');
  $('#new-password').value = '';
  $('#login-email').focus();
});

bindPasswordToggle('#password-toggle', '#new-password');
bindPasswordToggle('#login-password-toggle', '#login-password');
bindPasswordToggle('#reset-password-toggle', '#reset-password');

/* ───────────────── nulstilling af adgangskode: mail → kode → ny kode ───────────────── */

/** Vises ét trin ad gangen i nulstillingsvejen. */
function showResetStep(step) {
  $('#reset-step-mail').classList.toggle('hidden', step !== 'mail');
  $('#reset-step-code').classList.toggle('hidden', step !== 'code');
  $('#reset-step-password').classList.toggle('hidden', step !== 'password');
  for (const pane of ['#login-pane', '#login-password-pane', '#password-pane']) {
    $(pane).classList.add('hidden');
  }
  $('#reset-pane').classList.remove('hidden');
  if (step === 'mail') $('#reset-email').focus();
  if (step === 'code') $('#reset-code').focus();
  if (step === 'password') $('#reset-password').focus();
}

/**
 * Åbner nulstillingsvejen.
 *
 * Med et token (fra linket i mailen) springer den direkte til kodefeltet —
 * uden token begynder den ved mailadressen.
 */
function openReset(token = '') {
  S.resetToken = token || '';
  S.resetCode = '';
  showError('#reset-request-error', '');
  showError('#reset-code-error', '');
  showError('#reset-password-error', '');
  $('#reset-request-note').classList.add('hidden');
  $('#reset-code').value = '';
  $('#reset-password').value = '';
  $('#reset-confirm').value = '';
  if (token) {
    showResetStep('code');
  } else {
    $('#reset-email').value = $('#login-email').value.trim();
    showResetStep('mail');
  }
}

$('#reset-open').addEventListener('click', () => openReset());

$('#reset-back').addEventListener('click', () => {
  $('#reset-pane').classList.add('hidden');
  $('#login-pane').classList.remove('hidden');
  $('#login-email').focus();
});

$('#reset-request-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('#reset-request-error', '');
  const email = $('#reset-email').value.trim().toLowerCase();
  try {
    const data = await api('/api/password-reset/request', { method: 'POST', body: { email } });
    const note = $('#reset-request-note');
    note.textContent = data.message || 'Hvis mailadressen findes, har du fået en kode.';
    note.classList.remove('hidden');
    // Tokenet identificerer anmodningen — koden er stadig det, der skal indtastes.
    S.resetToken = data.token || '';
    S.resetEmail = email;
    showResetStep('code');
  } catch (err) {
    showError('#reset-request-error', err.message);
  }
});

$('#reset-code-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('#reset-code-error', '');
  const code = $('#reset-code').value.trim();
  try {
    await api('/api/password-reset/verify', {
      method: 'POST',
      body: { token: S.resetToken, email: S.resetEmail, code },
    });
    S.resetCode = code;
    showResetStep('password');
  } catch (err) {
    showError('#reset-code-error', err.message);
  }
});

$('#reset-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  showError('#reset-password-error', '');
  try {
    const data = await api('/api/password-reset/complete', {
      method: 'POST',
      body: {
        token: S.resetToken,
        email: S.resetEmail,
        code: S.resetCode,
        password: $('#reset-password').value,
        confirm: $('#reset-confirm').value,
      },
    });
    $('#reset-pane').classList.add('hidden');
    $('#reset-password').value = '';
    $('#reset-confirm').value = '';
    toast('Din nye adgangskode er gemt');
    await enterApp();
    if (data.member) toast(`Velkommen, ${data.member.name}`);
  } catch (err) {
    showError('#reset-password-error', err.message);
  }
});

$('#logout').addEventListener('click', async () => {
  await api('/api/logout', { method: 'POST' });
  S.me = null;
  S.pendingStatus = null;
  showLogin();
});

/* ─────────────────────────── profil ─────────────────────────── */

const PROFILE_EMOJIS = ['😀', '🚀', '🌿', '⚡', '🎧', '☕', '🧭', '🛠️', '📊', '🧊', '🌊', '🔧', '🏥', '💡', '🧩', '🛎️'];

/** Mine oplysninger — åbnes ved et klik på navnet i topbaren. */
function openProfile() {
  if (!S.me) return;
  $('#profile-name').value = S.me.name || '';
  $('#profile-email').value = S.me.email || '';
  $('#profile-color').value = S.me.avatar_color || '#77b8d8';
  showError('#profile-error', '');

  // Standardstatus: den kan tømmes, så genvejen gør ingenting.
  const statusSelect = $('#profile-default-status');
  statusSelect.replaceChildren();
  statusSelect.append(h('option', { value: '', text: 'Ingen standardstatus' }));
  for (const status of S.statuses) {
    statusSelect.append(h('option', { value: String(status.id), text: status.label }));
  }
  statusSelect.value = S.me.default_status_id ? String(S.me.default_status_id) : '';

  const emojiBox = $('#profile-emojis');
  emojiBox.replaceChildren();
  for (const emoji of PROFILE_EMOJIS) {
    emojiBox.append(
      h('button', {
        class: 'emojibtn',
        type: 'button',
        text: emoji,
        title: 'Brug denne emoji',
        onclick: () => saveAvatar({ emoji }),
      }),
    );
  }
  renderProfilePreview();
  $('#profile-dialog').showModal();
}

function renderProfilePreview() {
  const box = $('#profile-preview');
  box.replaceChildren(avatarNode(S.me || {}, { size: 72 }));
}

async function saveAvatar(body) {
  try {
    const data = await api('/api/me/avatar', { method: 'POST', body });
    S.me = data.member;
    renderProfilePreview();
    await refreshMe();
    toast('Avataren er gemt');
  } catch (err) {
    showError('#profile-error', err.message);
  }
}

/** Billedet skæres ned til et kvadrat på 256 px, inden det sendes. */
async function shrinkImage(file) {
  const dataUrl = await new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Billedet kunne ikke læses.'));
    reader.readAsDataURL(file);
  });
  const img = await new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('Billedet kunne ikke læses.'));
    image.src = dataUrl;
  });
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const side = Math.min(img.width, img.height);
  ctx.drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, size, size);
  return canvas.toDataURL('image/jpeg', 0.85);
}

$('#profile-file').addEventListener('change', async (event) => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const dataUrl = await shrinkImage(file);
    await saveAvatar({ dataUrl });
  } catch (err) {
    showError('#profile-error', err.message);
  }
  event.target.value = '';
});

$('#profile-color').addEventListener('change', (event) => {
  saveAvatar({ avatar_color: event.target.value });
});

$('#profile-save').addEventListener('click', async () => {
  showError('#profile-error', '');
  try {
    const defaultStatusId = $('#profile-default-status').value;
    const data = await api('/api/me', {
      method: 'PATCH',
      body: {
        name: $('#profile-name').value.trim(),
        email: $('#profile-email').value.trim(),
        default_status_id: defaultStatusId ? Number(defaultStatusId) : null,
      },
    });
    S.me = data.member;
    await refreshMe();
    toast('Dine oplysninger er gemt');
    $('#profile-dialog').close();
  } catch (err) {
    showError('#profile-error', err.message);
  }
});

$('#who-name').addEventListener('click', openProfile);

$('#profile-password').addEventListener('click', () => {
  showError('#password-change-error', '');
  $('#current-password').value = '';
  $('#next-password').value = '';
  $('#profile-dialog').close();
  $('#password-dialog').showModal();
});

$('#password-save').addEventListener('click', async () => {
  showError('#password-change-error', '');
  try {
    await api('/api/me/password', {
      method: 'POST',
      body: { current: $('#current-password').value, password: $('#next-password').value },
    });
    toast('Adgangskoden er skiftet');
    $('#password-dialog').close();
  } catch (err) {
    showError('#password-change-error', err.message);
  }
});

/* ───────────────────── genveje: editor, dialog og admin ───────────────────── */

const SHORTCUT_ACTIONS = [
  { value: 'none', label: 'Ikke sat' },
  { value: 'toggle', label: 'Tjek ind / ud' },
  { value: 'default-status', label: 'Min standardstatus' },
];

/** Værdien i rækken: enten handlingen eller status:<id>. */
function slotActionValue(slot) {
  if (!slot || !slot.key) return 'none';
  if (slot.action === 'status') return `status:${slot.status_id}`;
  return slot.action || 'none';
}

function slotFromActionValue(value) {
  if (String(value).startsWith('status:')) {
    return { action: 'status', status_id: Number(String(value).slice(7)) || null };
  }
  return { action: value, status_id: null };
}

/**
 * Er kombinationen brugbar? Bogstaver kræver en modificer, så en genvej
 * aldrig forstyrrer, når man skriver i felterne.
 */
function comboProblem(combo, slots, index) {
  if (!combo) return 'Ingen tast.';
  const token = combo.split('+').pop();
  const isFunctionKey = /^F\d{1,2}$/.test(token);
  if (!isFunctionKey && !combo.includes('+')) {
    return 'Brug en funktionstast (F1–F12) eller en kombination med Ctrl, Alt eller Shift.';
  }
  if (slots.some((slot, i) => i !== index && slot.key === combo)) {
    return `Tasten ${combo} er allerede brugt.`;
  }
  return null;
}

/** Hvilken pladser er i gang med at få en tast. */

function startCapture(index, button, draft, errorSel) {
  capturing = { index, button, draft, errorSel };
  button.classList.add('is-capturing');
  button.textContent = 'Tryk en tast…';
}

document.addEventListener(
  'keydown',
  (event) => {
    if (!capturing) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === 'Escape') {
      const { draft } = capturing;
      capturing = null;
      draft.repaint();
      return;
    }
    const combo = keyCombo(event);
    const problem = comboProblem(combo, capturing.draft, capturing.index);
    if (problem) {
      showError(capturing.errorSel, problem);
      return;
    }
    showError(capturing.errorSel, '');
    capturing.draft[capturing.index].key = combo;
    const { draft } = capturing;
    capturing = null;
    draft.repaint();
  },
  { capture: true },
);

/**
 * Tegner genvejspladserne. Samme kode bruges til din egen dialog og til
 * appens standard i admin — så de altid ser ens ud.
 */
function renderShortcutEditor(container, slots, { errorSel } = {}) {
  const draft = slots.map((slot) => ({ ...slot }));

  const paint = () => {
    const list = h('div', { class: 'shortcut-list' });
    draft.forEach((slot, index) => {
      const select = h('select', { class: 'select shortcut-action', 'aria-label': 'Handling' });
      for (const action of SHORTCUT_ACTIONS) {
        select.append(h('option', { value: action.value, text: action.label }));
      }
      for (const status of S.statuses) {
        select.append(h('option', { value: `status:${status.id}`, text: `Status: ${status.label}` }));
      }
      select.value = slotActionValue(slot);
      select.addEventListener('change', () => {
        Object.assign(slot, slotFromActionValue(select.value));
        if (select.value === 'none') slot.key = '';
        paint();
      });

      const keyButton = h('button', {
        class: 'shortcut-key',
        type: 'button',
        text: slot.key || 'Ikke sat',
        title: 'Klik, og tryk den kombination du vil bruge',
        onclick: () => startCapture(index, keyButton, draft, errorSel),
      });

      const clear = h('button', {
        class: 'shortcut-clear',
        type: 'button',
        text: '×',
        title: 'Fjern genvejen',
        onclick: () => {
          slot.key = '';
          slot.action = 'none';
          slot.status_id = null;
          paint();
        },
      });

      list.append(h('div', { class: 'shortcut-row' }, select, keyButton, clear));
    });
    container.replaceChildren(list);
  };

  paint();
  // Genvejen skal tegnes igen, når der optages en tast.
  draft.repaint = paint;
  return draft;
}

/** Din egen dialog med genveje. */
async function openShortcuts() {
  showError('#shortcuts-error', '');
  const data = await api('/api/shortcuts');
  S.shortcutGlobal = data.global || [];
  S.shortcutOwn = data.own || null;
  S.shortcuts = data.slots || [];
  S.shortcutDraft = renderShortcutEditor($('#shortcut-list'), S.shortcuts, { errorSel: '#shortcuts-error' });
  $('#profile-dialog').close();
  $('#shortcuts-dialog').showModal();
}

$('#profile-shortcuts').addEventListener('click', () => {
  openShortcuts().catch((err) => toast(err.message));
});

$('#shortcuts-save').addEventListener('click', async () => {
  showError('#shortcuts-error', '');
  try {
    const data = await api('/api/me/shortcuts', { method: 'PUT', body: { slots: S.shortcutDraft } });
    S.shortcuts = data.slots;
    S.shortcutOwn = data.slots;
    toast('Dine genveje er gemt');
    $('#shortcuts-dialog').close();
  } catch (err) {
    showError('#shortcuts-error', err.message);
  }
});

$('#shortcuts-reset').addEventListener('click', async () => {
  showError('#shortcuts-error', '');
  try {
    const data = await api('/api/me/shortcuts', { method: 'DELETE' });
    S.shortcuts = data.slots;
    S.shortcutOwn = null;
    S.shortcutDraft = renderShortcutEditor($('#shortcut-list'), data.slots, { errorSel: '#shortcuts-error' });
    toast('Du bruger nu appens standardgenveje');
  } catch (err) {
    showError('#shortcuts-error', err.message);
  }
});

/** Admin-kortet: standarden for hele appen. */
async function loadAdminShortcuts() {
  const box = $('#admin-shortcuts');
  if (!box) return;
  const data = await api('/api/shortcuts');
  S.shortcutGlobal = data.global || [];
  S.adminShortcutDraft = renderShortcutEditor(box, S.shortcutGlobal, { errorSel: '#admin-shortcuts-error' });
}

$('#admin-shortcuts-save').addEventListener('click', async () => {
  showError('#admin-shortcuts-error', '');
  try {
    const data = await api('/api/admin/shortcuts', { method: 'PUT', body: { slots: S.adminShortcutDraft } });
    S.shortcutGlobal = data.slots;
    // Administratoren har måske ikke sine egne genveje — så rykker standarden
    // med det samme.
    const mine = await api('/api/shortcuts');
    S.shortcuts = mine.slots || S.shortcuts;
    toast('Standarden for alle er gemt');
  } catch (err) {
    showError('#admin-shortcuts-error', err.message);
  }
});

/**
 * Hvid eller sort tekst oven på en farve. Statusknappen er fyldt med
 * statusfarven, så teksten skal kunne læses uanset hvilken farve den har —
 * også for de statusser, der blev lavet med en lys farve før paletten.
 */
export function textColorOn(hex) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!match) return '#ffffff';
  const digits = match[1];
  const r = parseInt(digits.slice(0, 2), 16);
  const g = parseInt(digits.slice(2, 4), 16);
  const b = parseInt(digits.slice(4, 6), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.55 ? '#0b1220' : '#ffffff';
}

/**
 * De 20 faste statusfarver. Alle er mørke nok til, at hvid tekst kan stå på
 * dem — så en statusknap aldrig bliver ulæselig.
 *
 * Funktionen returnerer knapperne, ikke en beholder — så den kan lægges
 * direkte ind i et gitter uden at få en ekstra niveau oveni.
 */
function renderPalette(selected, onPick) {
  const buttons = [];
  const current = String(selected || '').toLowerCase();
  for (const color of S.palette || []) {
    buttons.push(
      h('button', {
        class: `palette-dot${color.value.toLowerCase() === current ? ' is-on' : ''}`,
        type: 'button',
        title: color.label,
        'aria-label': color.label,
        style: `background:${color.value}`,
        onclick: () => onPick(color.value),
      }),
    );
  }
  if (!S.palette?.length) buttons.push(h('p', { class: 'empty', text: 'Ingen farver fundet.' }));
  return buttons;
}

/** Farvevælgeren i en dialog — bruges til at ændre farven på en status. */
function openColorPicker(status) {
  const box = $('#color-palette');
  box.replaceChildren(
    ...renderPalette(status.color, async (color) => {
      $('#color-dialog').close();
      if (color.toLowerCase() === String(status.color).toLowerCase()) return;
      try {
        await api(`/api/admin/statuses/${status.id}`, { method: 'PATCH', body: { color } });
        toast('Farven er opdateret');
        await loadAdmin();
      } catch (err) {
        toast(err.message);
      }
    }),
  );
  $('#color-dialog').showModal();
}

/**
 * Tekstfarve der kan læses på det mørke panel. Bruges, når statusfarven
 * bruges som tekstfarve (fx i opsummeringen over holdet).
 */
export function accentOn(hex) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!match) return 'var(--sky)';
  const digits = match[1];
  let r = parseInt(digits.slice(0, 2), 16);
  let g = parseInt(digits.slice(2, 4), 16);
  let b = parseInt(digits.slice(4, 6), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  if (lum <= 0.55) {
    // En mørk farve lysnes op, så den kan bruges som tekst på det mørke panel.
    const lift = 0.55 - lum;
    r = Math.min(255, Math.round(r + 255 * lift * 0.55));
    g = Math.min(255, Math.round(g + 255 * lift * 0.55));
    b = Math.min(255, Math.round(b + 255 * lift * 0.55));
  }
  return `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

/* ─────────────────────────── mit board ─────────────────────────── */

function renderMe() {
  const st = S.state;
  const pill = $('#me-state-pill');
  const inOrOut = st.action === 'in';
  pill.textContent = inOrOut ? 'Tjekket ind' : 'Tjekket ud';
  pill.className = `pill ${inOrOut ? 'pill--in' : 'pill--out'}`;

  const toggle = $('#toggle');
  toggle.classList.toggle('is-in', inOrOut);
  toggle.setAttribute('aria-label', inOrOut ? 'Tjek ud' : 'Tjek ind');
  $('#toggle-hint').textContent = inOrOut ? 'Tryk på F12 for at tjekke ud' : 'Tryk på F12 for at tjekke ind';
  $('#me-since').textContent = st.at ? `${inOrOut ? 'Tjekket ind' : 'Tjekket ud'} ${sinceLabel(st.at)}` : 'Ingen registrering endnu';

  const chips = $('#status-chips');
  chips.replaceChildren();
  for (const status of S.statuses) {
    const on = st.status_id === status.id || (S.pendingStatus === status.id && !inOrOut);
    const chip = h(
      'button',
      {
        class: `chip${on ? ' is-on' : ''}`,
        type: 'button',
        title: inOrOut ? 'Sæt din status' : 'Vælg status ved næste tjek ind',
        onclick: () => pickStatus(status),
      },
      h('span', { class: 'dot', style: `background:${status.color}` }),
      status.label,
    );
    chips.append(chip);
  }
  if (!S.statuses.length) chips.append(h('p', { class: 'empty', text: 'Der er endnu ikke oprettet nogen statusser.' }));

  const note = $('#note');
  if (document.activeElement !== note) note.value = st.note || '';
  $('#note-hint').textContent = st.note ? `Bemærkning: ${st.note}` : 'Bemærkningen vises for dit team.';
}

async function pickStatus(status) {
  if (S.state.action === 'in') {
    const data = await api('/api/state', { method: 'POST', body: { status_id: status.id, note: $('#note').value || null } });
    S.state = data.state;
    S.pendingStatus = null;
    toast(`Status: ${status.label}`);
  } else {
    S.pendingStatus = status.id;
    toast(`Status: ${status.label} — gælder når du tjekker ind`);
  }
  renderMe();
  await loadTeams();
}

/** Tjekker ind/ud — bruges af knappen og af F12-tasten. */
async function toggleCheckin() {
  if (!S.me) return;
  const action = S.state.action === 'in' ? 'out' : 'in';
  const body = { action };
  if (action === 'in') body.status_id = S.pendingStatus ?? S.state.status_id ?? (S.statuses[0]?.id ?? null);
  if (action === 'out') body.note = $('#note').value || null;
  const data = await api('/api/checkin', { method: 'POST', body });
  S.state = data.state;
  if (action === 'in') S.pendingStatus = null;
  toast(action === 'in' ? 'Du er tjekket ind' : 'Du er tjekket ud');
  renderMe();
  await loadTeams();
}

$('#toggle').addEventListener('click', () => toggleCheckin());

/* ──────────────────────────── tastaturgenveje ──────────────────────────── */

/**
 * Gør en tastetræk om til en tekst, der kan sammenlignes.
 *
 * Bogstaver tages fra den fysiske tast (event.code), så genvejen er den
 * samme uanset om brugeren har dansk eller engelsk layout. Modificererne er
 * altid med — så en genvej aldrig fyrer ved almindelig skrivning.
 */
function keyCombo(event) {
  const parts = [];
  if (event.ctrlKey) parts.push('Ctrl');
  if (event.altKey) parts.push('Alt');
  if (event.shiftKey) parts.push('Shift');
  const code = event.code || '';
  const key = event.key || '';
  let token = '';
  if (/^F\d{1,2}$/.test(key)) token = key.toUpperCase();
  else if (/^Key[A-Z]$/.test(code)) token = code.slice(3);
  else if (/^Digit\d$/.test(code)) token = code.slice(5);
  else if (/^Numpad\d$/.test(code)) token = `Num${code.slice(6)}`;
  else if (key) token = key.toUpperCase();
  if (!token) return '';
  parts.push(token);
  return parts.join('+');
}

/** Den pladser, der passer til tastetrykket — eller null. */
function slotFor(combo) {
  if (!combo) return null;
  return (S.shortcuts || []).find((slot) => slot.key && slot.key === combo) || null;
}

/**
 * Sætter en status med det samme. Er man tjekket ud, tjekker den også ind —
 * ellers ville genvejen bare være en note, ingen ville se.
 */
async function applyStatusNow(statusId, label) {
  if (S.state.action === 'in') {
    const data = await api('/api/state', { method: 'POST', body: { status_id: statusId, note: $('#note').value || null } });
    S.state = data.state;
    toast(`Status: ${label}`);
  } else {
    const data = await api('/api/checkin', { method: 'POST', body: { action: 'in', status_id: statusId } });
    S.state = data.state;
    toast(`Tjekket ind som ${label}`);
  }
  renderMe();
  await loadTeams();
}

/** Min egen standardstatus. */
async function applyDefaultStatus() {
  const statusId = S.me?.default_status_id;
  if (!statusId) {
    toast('Du har ingen standardstatus. Sæt den under Mine oplysninger.');
    return;
  }
  const status = S.statuses.find((s) => s.id === statusId);
  if (!status) {
    toast('Din standardstatus findes ikke længere.');
    return;
  }
  await applyStatusNow(statusId, status.label);
}

/** En bestemt status, bundet til en genvej. */
async function applyStatusShortcut(statusId) {
  const status = S.statuses.find((s) => s.id === statusId);
  if (!status) return;
  await applyStatusNow(statusId, status.label);
}

async function runShortcut(slot) {
  if (!S.me) {
    toast('Log ind for at bruge genveje.');
    return;
  }
  try {
    if (slot.action === 'toggle') return await toggleCheckin();
    if (slot.action === 'default-status') return await applyDefaultStatus();
    if (slot.action === 'status') return await applyStatusShortcut(slot.status_id);
  } catch (err) {
    if (err.status === 401) return; // sessionen er håndteret i api()
    toast(err.message || 'Kunne ikke udføre genvejen.');
  }
}

let lastShortcutKeydown = 0;

/** Hvilken pladser er i gang med at få en tast — se editoren nedenfor. */
let capturing = null;

window.addEventListener(
  'keydown',
  (event) => {
    if (event.repeat) return;
    if (capturing) return; // tasten optages i editoren, ikke som genvej
    const slot = slotFor(keyCombo(event));
    if (!slot) return;
    lastShortcutKeydown = Date.now();
    event.preventDefault();
    runShortcut(slot);
  },
  { capture: true },
);

// Fallback: hvis browseren slugt keydown (f.eks. fordi den åbner
// udviklerværktøjet), fanger keyup i stedet.
window.addEventListener('keyup', (event) => {
  const slot = slotFor(keyCombo(event));
  if (!slot || slot.action !== 'toggle') return;
  if (Date.now() - lastShortcutKeydown < 400) return;
  runShortcut(slot);
});

$('#save-note').addEventListener('click', async () => {
  const data = await api('/api/state', {
    method: 'POST',
    body: { status_id: S.state.status_id, note: $('#note').value || null },
  });
  S.state = data.state;
  toast('Bemærkning gemt');
  renderMe();
  await loadTeams();
});

$('#note').addEventListener('keydown', (event) => {
  if (event.key === 'Enter') $('#save-note').click();
});

/* ──────────────────────────── teams ──────────────────────────── */

/** Finder en node (afdeling eller team) i træet. */
function findNode(nodes, id) {
  for (const node of nodes) {
    if (node.id === id) return node;
    const hit = findNode(node.departments || [], id);
    if (hit) return hit;
  }
  return null;
}

function findTeam(nodes, teamId) {
  for (const node of nodes) {
    const team = (node.teams || []).find((t) => t.id === teamId);
    if (team) return { node, team };
    const hit = findTeam(node.departments || [], teamId);
    if (hit) return hit;
  }
  return null;
}

/**
 * Nøgle til en node i træet. Teams og afdelinger har hver sit eget
 * id-nummer, så nøglerne skal have hver sit navrum — ellers kolliderer de.
 */
function nodeKey(node) {
  if (node.type === 'team') return `team:${node.id}`;
  if (node.id == null) return 'loose';
  return `dept:${node.id}`;
}

/** Henter medlemmerne i en node — kun for det hold, der foldes ud. */
async function loadNodeMembers(node) {
  const key = nodeKey(node);
  if (S.teamMembers.has(key)) return S.teamMembers.get(key);
  const params =
    node.type === 'team'
      ? `team=${node.id}`
      : node.id == null
        ? 'loose=1'
        : `department=${node.id}`;
  const data = await api(`/api/members?${params}&limit=300`);
  S.teamMembers.set(key, data.members);
  return data.members;
}

/**
 * Sørger for, at en foldet ud node har sine medarbejdere — også når
 * træet foldes ud med "Udvid alle". Én anmodning pr. node, aldrig flere.
 */
async function ensureMembers(node) {
  const key = nodeKey(node);
  if (S.teamMembers.has(key) || S.loadingMembers.has(key)) return;
  S.loadingMembers.add(key);
  try {
    await loadNodeMembers(node);
  } catch {
    S.teamMembers.set(key, []);
  } finally {
    S.loadingMembers.delete(key);
    renderTree();
  }
}

/** Noder der er foldet ud, men endnu ikke har hentet deres medarbejdere. */
let pendingLoads = [];

/** En node i træet: afdeling (med underafdelinger og teams) eller team (med medarbejdere). */
function treeNode(node, depth) {
  const children = [...(node.departments || []), ...(node.teams || [])];
  const hasChildren = children.length > 0 || (node.counts?.total || 0) > 0;
  const isOpen = S.expanded.has(nodeKey(node));
  const key = `node-${node.type}-${node.id}`;

  const toggle = h(
    'button',
    {
      class: `treetoggle${isOpen ? ' is-open' : ''}`,
      type: 'button',
      'aria-expanded': String(isOpen),
      'aria-label': isOpen ? 'Fold sammen' : 'Udvid',
      onclick: async (event) => {
        event.stopPropagation();
        const wasOpen = S.expanded.has(nodeKey(node));
        if (wasOpen) S.expanded.delete(nodeKey(node));
        else {
          S.expanded.add(nodeKey(node));
          ensureMembers(node);
        }
        renderTree();
      },
    },
    hasChildren ? (isOpen ? '▾' : '▸') : '·',
  );

  const head = h(
    'div',
    { class: `treerow${node.type === 'department' ? ' treerow--dept' : ' treerow--team'}`, style: `--depth:${depth}` },
    toggle,
    h('span', { class: 'treename', text: node.name }),
    node.leader ? h('span', { class: 'treeleader', text: node.leader }) : null,
    node.id === S.myTeamId ? h('span', { class: 'pill', text: 'Dit team' }) : null,
    h(
      'span',
      { class: 'counts' },
      h('span', { class: 'count count--in', text: `${node.counts.in} inde` }),
      node.counts.total ? h('span', { class: 'count', text: `${node.counts.total} i alt` }) : null,
    ),
  );

  const body = h('div', { class: 'treebody', id: key });
  if (isOpen) {
    for (const child of children) body.append(treeNode(child, depth + 1));
    const loaded = S.teamMembers.get(nodeKey(node));
    if (loaded?.length) {
      body.append(avatarWall(loaded, { size: 28 }));
    } else if (!loaded && node.counts?.total) {
      body.append(h('p', { class: 'empty', text: 'Indlæser medarbejdere…' }));
      pendingLoads.push(node);
    }
    if (!children.length && !loaded?.length) {
      body.append(
        h('p', {
          class: 'empty',
          text: node.type === 'team' ? 'Ingen medarbejdere i teamet.' : 'Ingen medarbejdere her.',
        }),
      );
    }
  }

  return h('div', { class: `treenode treenode--${node.type}` }, head, body);
}

function renderTree() {
  const board = $('#teams-board');
  board.replaceChildren();
  pendingLoads = [];
  if (!S.teams) {
    board.append(h('p', { class: 'empty', text: 'Indlæser…' }));
    return;
  }

  const { tree, loose } = S.teams;
  let nodes = tree;

  if (S.scope === 'mine') {
    const hit = findTeam(tree, S.myTeamId);
    if (!hit) {
      board.append(h('p', { class: 'empty', text: 'Du er ikke tildelt et team endnu. En administrator kan tilknytte dig.' }));
      return;
    }
    nodes = [hit.node];
  } else if (S.dept !== 'all') {
    const hit = findNode(tree, Number(S.dept));
    nodes = hit ? [hit] : [];
  }

  if (!nodes.length) {
    board.append(h('p', { class: 'empty', text: 'Ingen matcher filteret.' }));
    return;
  }

  for (const node of nodes) board.append(treeNode(node, 0));

  if (S.scope === 'all' && S.dept === 'all' && loose.counts.total) {
    const wrapper = h('div', { class: 'treenode treenode--team' });
    wrapper.append(
      h(
        'div',
        { class: 'treerow treerow--team' },
        h('span', { class: 'treetoggle', text: '·' }),
        h('span', { class: 'treename', text: loose.name }),
        h('span', { class: 'counts' }, h('span', { class: 'count', text: `${loose.counts.total} medarbejdere` })),
      ),
    );
    const loaded = S.teamMembers.get('loose');
    if (loaded?.length) {
      wrapper.append(avatarWall(loaded, { size: 28 }));
    } else if (!loaded && loose.counts.total) {
      wrapper.append(h('p', { class: 'empty', text: 'Indlæser medarbejdere…' }));
      pendingLoads.push({ id: null, type: 'loose' });
    }
    board.append(wrapper);
  }

  // Foldede noder henter nu deres medarbejdere — også efter "Udvid alle".
  for (const node of pendingLoads) ensureMembers(node);
}

/** Mit teams medarbejdere — hentes fra serveren, ikke med i træet. */
function myTeamMembers() {
  return S.myMembers || [];
}

/**
 * Grupperer medarbejdere efter status. Statusser med en fast plads
 * (På arbejde, I møde …) kommer i den rækkefølge, de er oprettet i,
 * og 'Ude' og 'Ingen registrering' kommer sidst.
 */
function groupByStatus(members) {
  const groups = new Map();
  for (const member of members) {
    const label =
      member.action === 'in'
        ? member.status_label || 'Inde'
        : member.action === 'out'
          ? 'Ude'
          : 'Ingen registrering';
    const color =
      member.status_color ||
      (member.action === 'in' ? '#34d399' : member.action === 'out' ? '#4a5f7d' : '#35485f');
    if (!groups.has(label)) groups.set(label, { label, color, members: [] });
    groups.get(label).members.push(member);
  }
  const order = S.statuses.map((s) => s.label);
  const rank = (label) => {
    const i = order.indexOf(label);
    if (i !== -1) return i;
    return label === 'Ude' ? 900 : 901;
  };
  return [...groups.values()].sort((a, b) => rank(a.label) - rank(b.label));
}

/** Overblikket: teamets statusser samlet i én samling. */
function renderTeamOverview() {
  const summary = $('#team-status-summary');
  const bar = $('#team-status-bar');
  const groups = $('#team-status-groups');
  summary.replaceChildren();
  bar.replaceChildren();
  groups.replaceChildren();

  const members = myTeamMembers();
  const inCount = members.filter((m) => m.action === 'in').length;
  $('#team-status-count').textContent = members.length ? `${inCount} af ${members.length} inde` : '—';

  if (!members.length) {
    groups.append(
      h('p', {
        class: 'empty',
        text: 'Du er ikke tildelt et team endnu. En administrator kan tilknytte dig under Admin → Medarbejdere.',
      }),
    );
    return;
  }

  const byStatus = groupByStatus(members);
  for (const group of byStatus) {
    summary.append(
      h(
        'span',
        {
          class: 'pill',
          style: `border-color:${accentOn(group.color)}55;background:${accentOn(group.color)}1f;color:${accentOn(group.color)}`,
        },
        `${group.label} · ${group.members.length}`,
      ),
    );
  }

  for (const group of byStatus) {
    bar.append(
      h('span', {
        class: 'statusbar-seg',
        style: `flex:${group.members.length};background:${group.color};box-shadow:0 0 12px ${group.color}66`,
        title: `${group.label}: ${group.members.length}`,
      }),
    );
  }

  for (const group of byStatus) {
    groups.append(
      h(
        'div',
        { class: 'statusgroup' },
        h(
          'div',
          { class: 'statusgroup-head' },
          h('span', { class: 'dot', style: `background:${group.color};box-shadow:0 0 10px ${group.color}55` }),
          h('strong', { text: group.label }),
          h('span', { class: 'statusgroup-count', text: `${group.members.length}` }),
        ),
        h('div', { class: 'statusgroup-names', text: group.members.map((m) => m.name).join(', ') }),
      ),
    );
  }
}

function renderMyTeam() {
  const box = $('#my-team');
  box.replaceChildren();
  const members = myTeamMembers();
  if (!members.length) {
    $('#myteam-count').textContent = '—';
    box.append(h('p', { class: 'empty', text: 'Du er ikke tildelt et team endnu. En administrator kan tilknytte dig.' }));
    return;
  }
  const inCount = members.filter((m) => m.action === 'in').length;
  $('#myteam-count').textContent = `${inCount} af ${members.length} inde`;
  for (const group of groupByStatus(members)) {
    box.append(
      h(
        'div',
        { class: 'teamgroup' },
        h(
          'div',
          { class: 'teamgroup-head' },
          h('span', { class: 'dot', style: `background:${group.color}` }),
          h('span', { text: group.label }),
          h('span', { class: 'count', text: `${group.members.length}` }),
        ),
        avatarWall(group.members, { size: 28 }),
      ),
    );
  }
}

function renderActivity() {
  const box = $('#my-activity');
  box.replaceChildren();
  const activity = S.teams?.activity || [];
  if (!activity.length) {
    box.append(h('p', { class: 'empty', text: 'Ingen aktivitet endnu.' }));
    return;
  }
  for (const item of activity) {
    box.append(
      h(
        'div',
        { class: 'timeline-row' },
        h('time', { text: clockTime(item.at) }),
        h('span', { class: 'tname', text: item.member_name }),
        h('span', { class: item.action === 'in' ? 't-in' : 't-out', text: item.action === 'in' ? 'tjekket ind' : 'tjekket ud' }),
        item.note ? h('span', { class: 'twhat', text: `“${item.note}”` }) : null,
      ),
    );
  }
}

async function loadTeams() {
  try {
    S.teams = await api('/api/teams');
    S.myTeamId = S.teams.myTeamId ?? null;
  } catch {
    return;
  }

  // Roden og første niveau er foldet ud som standard.
  for (const root of S.teams.tree || []) {
    if (!S.expanded.has(nodeKey(root))) S.expanded.add(nodeKey(root));
  }

  // Mit eget hold hentes særskilt — træet bærer kun tællinger.
  if (S.myTeamId) {
    try {
      const data = await api(`/api/members?team=${S.myTeamId}&limit=300`);
      S.myMembers = data.members;
      S.teamMembers.set(nodeKey({ type: 'team', id: S.myTeamId }), data.members);
    } catch {
      S.myMembers = [];
    }
  } else {
    S.myMembers = [];
  }

  const areas = [];
  for (const root of S.teams.tree || []) {
    for (const dept of root.departments || []) areas.push(dept);
  }
  const filter = $('#dept-filter');
  const options = ['<option value="all">Alle områder</option>']
    .concat(areas.map((d) => `<option value="${d.id}">${d.name}</option>`))
    .join('');
  if (filter.dataset.sig !== options) {
    filter.innerHTML = options;
    filter.dataset.sig = options;
    filter.value = S.dept;
  }
  renderTree();
  renderMyTeam();
  renderTeamOverview();
  renderActivity();
}

$('#scope-toggle').addEventListener('click', (event) => {
  const btn = event.target.closest('.seg');
  if (!btn) return;
  S.scope = btn.dataset.scope;
  $$('#scope-toggle .seg').forEach((b) => b.classList.toggle('is-active', b === btn));
  renderTree();
});

$('#dept-filter').addEventListener('change', (event) => {
  S.dept = event.target.value;
  renderTree();
});

$('#expand-all').addEventListener('click', () => {
  S.expanded.clear();
  const walk = (nodes) => {
    for (const node of nodes) {
      S.expanded.add(nodeKey(node));
      walk(node.departments || []);
      walk(node.teams || []);
    }
  };
  walk(S.teams?.tree || []);
  renderTree();
});

$('#collapse-all').addEventListener('click', () => {
  S.expanded.clear();
  renderTree();
});

/* ──────────────────────────── admin ──────────────────────────── */

function adminRow(main, ...actions) {
  return h('div', { class: 'adminrow' }, h('div', { class: 'adminrow-main' }, main), ...actions);
}

/** Sæt eller ret lederen på en afdeling eller et team. */
function startLeaderEdit(kind, node, leaderNode) {
  const input = h('input', { type: 'text', class: 'mail-input', value: node.leader || '', placeholder: 'Navn på leder' });
  const save = async () => {
    try {
      await api(`/api/admin/${kind}/${node.id}`, { method: 'PATCH', body: { leader: input.value.trim() } });
      toast('Lederen er gemt');
      await loadAdmin();
    } catch (err) {
      toast(err.message);
    }
  };
  const wrap = h(
    'div',
    { class: 'mail-editrow' },
    input,
    h('button', { class: 'btn btn--sm', text: 'Gem', onclick: save }),
    h('button', { class: 'btn btn--sm btn--ghost', text: 'Annuller', onclick: () => loadAdmin() }),
  );
  leaderNode.replaceWith(wrap);
  input.focus();
}

/* ──────────────────────────── admin ──────────────────────────── */

/** Stien til en afdeling: "Organisation › Support". */
function deptPathOf(dept) {
  if (!dept) return '';
  const chain = [];
  let current = dept;
  const byId = new Map(S.admin.departments.map((d) => [d.id, d]));
  while (current) {
    chain.unshift(current.name);
    current = current.parent_id ? byId.get(current.parent_id) : null;
  }
  return chain.join(' › ');
}

/* ── Afdelinger og teams som foldeligt træ ── */

function adminTreeNode(node, depth) {
  const isDept = node.type === 'department';
  const childDepts = node.departments || [];
  const childTeams = node.teams || [];
  // En afdeling kan altid foldes ud — også når den er tom — fordi man
  // skal kunne oprette et team eller en underafdeling i den.
  const hasChildren = isDept || childDepts.length + childTeams.length > 0;
  const open = S.openAdmin.has(node.id);
  const leaderNode = h('span', { class: 'leader-edit', text: node.leader ? node.leader : 'Ingen leder' });

  const toggle = h(
    'button',
    {
      class: `treetoggle${open ? ' is-open' : ''}`,
      type: 'button',
      'aria-expanded': String(open),
      title: open ? 'Fold sammen' : 'Udvid',
      onclick: () => {
        S.adminTreeTouched = true;
        if (S.openAdmin.has(node.id)) S.openAdmin.delete(node.id);
        else S.openAdmin.add(node.id);
        renderAdminTree();
      },
    },
    hasChildren ? (open ? '▾' : '▸') : '·',
  );

  const head = h(
    'div',
    { class: `treerow adminrow${isDept ? ' treerow--dept' : ' treerow--team'}`, style: `--depth:${depth}` },
    toggle,
    h(
      'div',
      { class: 'adminrow-main' },
      h('strong', { text: node.name }),
      leaderNode,
      h('small', {
        text: isDept
          ? `${childTeams.length} teams · ${childDepts.length} underafdelinger`
          : `${node.counts?.total ?? 0} medarbejdere`,
      }),
    ),
    h(
      'div',
      { class: 'adminrow-actions' },
      h('button', {
        class: 'btn btn--sm btn--ghost',
        text: 'Leder',
        onclick: () => startLeaderEdit(isDept ? 'departments' : 'teams', node, leaderNode),
      }),
      h('button', {
        class: 'btn btn--sm btn--danger',
        text: 'Slet',
        onclick: async () => {
          if (!window.confirm(`Slet "${node.name}"?`)) return;
          await api(`/api/admin/${isDept ? 'departments' : 'teams'}/${node.id}`, { method: 'DELETE' });
          await loadAdmin();
        },
      }),
    ),
  );

  const body = h('div', { class: 'treebody' });
  if (open) {
    for (const child of childDepts) body.append(adminTreeNode(child, depth + 1));
    for (const child of childTeams) body.append(adminTreeNode(child, depth + 1));

    if (isDept) {
      body.append(addNodeForms(node));
    } else {
      const list = h('div', { class: 'teamlist treemembers' });
      const members = node.members || [];
      if (!members.length) list.append(h('p', { class: 'empty', text: 'Ingen medarbejdere i teamet.' }));
      for (const m of members) {
        list.append(
          h(
            'div',
            { class: 'teamrow' },
            h('span', { class: 'avatar', text: initials(m.name) }),
            h(
              'div',
              { class: 'teamrow-main' },
              h('div', { class: 'teamrow-name', text: m.name }),
              h('div', { class: 'teamrow-sub', text: m.email }),
            ),
          ),
        );
      }
      body.append(list);
    }
  }

  // ── Træk og slip: afdelinger og teams kan flyttes i træet ──
  head.draggable = true;
  head.addEventListener('dragstart', (event) => {
    S.drag = { type: node.type, id: node.id, name: node.name };
    head.classList.add('is-dragging');
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', String(node.id));
    }
  });
  head.addEventListener('dragend', () => {
    S.drag = null;
    head.classList.remove('is-dragging');
    for (const el of $$('.is-drop')) el.classList.remove('is-drop');
  });
  head.addEventListener('dragover', (event) => {
    if (!S.drag) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    head.classList.add('is-drop');
  });
  head.addEventListener('dragleave', () => head.classList.remove('is-drop'));
  head.addEventListener('drop', async (event) => {
    event.preventDefault();
    event.stopPropagation();
    head.classList.remove('is-drop');
    const drag = S.drag;
    S.drag = null;
    if (!drag || drag.id === node.id) return;
    await moveNode(drag, node);
  });

  return h('div', { class: 'treenode' }, head, body);
}

/**
 * Flytter en afdeling eller et team i træet.
 *
 * En afdeling bliver en underafdeling i den afdeling, den slippes på, og et
 * team flytter ind i den afdeling. Slipper man et team på et andet team,
 * flytter det ind i det teams afdeling.
 *
 * En afdeling må ikke flyttes under sit eget barn — det ville give en
 * cyklus i træet, og serveren afviser det med en tydelig besked.
 */
async function moveNode(drag, target) {
  const targetDepartment = target.type === 'department' ? target.id : target.department_id;
  try {
    if (drag.type === 'department') {
      await api(`/api/admin/departments/${drag.id}`, { method: 'PATCH', body: { parent_id: targetDepartment } });
      toast(`"${drag.name}" er flyttet under "${target.name}"`);
    } else {
      await api(`/api/admin/teams/${drag.id}`, { method: 'PATCH', body: { department_id: targetDepartment } });
      toast(`"${drag.name}" er flyttet til "${target.name}"`);
    }
    await loadAdmin();
  } catch (err) {
    toast(err.message);
  }
}

/** Formularer til at tilføje team eller underafdeling under en afdeling. */
function addNodeForms(dept) {
  const wrap = h('div', { class: 'addrow' });
  wrap.append(
    h('p', {
      class: 'addrow-where',
      text: `Tilføjes under ${deptPathOf(dept) || 'Øverste niveau'}`,
    }),
  );

  const teamName = h('input', { type: 'text', class: 'mail-input', placeholder: 'Nyt team' });
  const teamLeader = h('input', { type: 'text', class: 'mail-input', placeholder: 'Leder' });
  wrap.append(
    h(
      'div',
      { class: 'mail-editrow' },
      teamName,
      teamLeader,
      h('button', {
        class: 'btn btn--sm',
        text: 'Tilføj team',
        onclick: async () => {
          const name = teamName.value.trim();
          if (!name) return toast('Skriv et navn på teamet.');
          try {
            await api('/api/admin/teams', {
              method: 'POST',
              body: { name, department_id: dept.id, leader: teamLeader.value.trim() || null },
            });
            toast('Teamet er oprettet');
            await loadAdmin();
          } catch (err) {
            toast(err.message);
          }
        },
      }),
    ),
  );

  const subName = h('input', { type: 'text', class: 'mail-input', placeholder: 'Ny underafdeling' });
  const subLeader = h('input', { type: 'text', class: 'mail-input', placeholder: 'Leder' });
  wrap.append(
    h(
      'div',
      { class: 'mail-editrow' },
      subName,
      subLeader,
      h('button', {
        class: 'btn btn--sm',
        text: 'Tilføj underafdeling',
        onclick: async () => {
          const name = subName.value.trim();
          if (!name) return toast('Skriv et navn på afdelingen.');
          try {
            await api('/api/admin/departments', {
              method: 'POST',
              body: { name, parent_id: dept.id, leader: subLeader.value.trim() || null },
            });
            toast('Afdelingen er oprettet');
            await loadAdmin();
          } catch (err) {
            toast(err.message);
          }
        },
      }),
    ),
  );

  return wrap;
}

function renderAdminTree() {
  const box = $('#admin-structure');
  box.replaceChildren();

  // Rodniveau — her kan en afdeling trækkes hen for at blive en hovedafdeling.
  const rootZone = h('div', { class: 'dropzone', text: 'Slip her for at gøre den til en hovedafdeling' });
  rootZone.addEventListener('dragover', (event) => {
    if (!S.drag) return;
    event.preventDefault();
    rootZone.classList.add('is-drop');
  });
  rootZone.addEventListener('dragleave', () => rootZone.classList.remove('is-drop'));
  rootZone.addEventListener('drop', async (event) => {
    event.preventDefault();
    rootZone.classList.remove('is-drop');
    const drag = S.drag;
    S.drag = null;
    if (!drag || drag.type !== 'department') return;
    try {
      await api(`/api/admin/departments/${drag.id}`, { method: 'PATCH', body: { parent_id: null } });
      toast(`"${drag.name}" er nu en hovedafdeling`);
      await loadAdmin();
    } catch (err) {
      toast(err.message);
    }
  });
  box.append(rootZone);

  const tree = S.admin.tree || [];
  for (const root of tree) box.append(adminTreeNode(root, 0));
  if (!tree.length) box.append(h('p', { class: 'empty', text: 'Ingen afdelinger endnu.' }));
}

/* ── Medarbejdere med fuld redigering ── */

function memberCard(member) {
  const team = S.admin.teams.find((t) => t.id === member.team_id);
  const dept = S.admin.departments.find((d) => d.id === member.department_id);
  const tags = [];
  if (member.role === 'admin') tags.push('admin');
  if (!member.has_password) tags.push('kode mangler');
  if (!member.active) tags.push('deaktiveret');
  const where = [
    team ? `${dept ? dept.name : '—'} · ${team.name}` : dept ? dept.name : 'Uten tilknytning',
    member.job_title || null,
    ...tags,
  ]
    .filter(Boolean)
    .join(' · ');

  const open = S.openMembers.has(member.id);

  const toggle = h(
    'button',
    {
      class: `treetoggle${open ? ' is-open' : ''}`,
      type: 'button',
      'aria-expanded': String(open),
      title: open ? 'Luk' : 'Rediger',
      onclick: () => {
        if (S.openMembers.has(member.id)) {
          S.openMembers.delete(member.id);
          delete S.memberDraft[member.id];
        } else {
          S.openMembers.add(member.id);
        }
        renderAdminMembers();
      },
    },
    open ? '▾' : '▸',
  );

  const head = h(
    'div',
    { class: 'membercard-head' },
    avatarNode(member, { size: 34 }),
    h(
      'div',
      { class: 'teamrow-main' },
      h(
        'div',
        { class: 'teamrow-name' },
        member.name,
        member.role === 'admin' ? h('span', { class: 'pill', style: 'margin-left:8px', text: 'admin' }) : null,
        !member.active ? h('span', { class: 'pill pill--muted', style: 'margin-left:6px', text: 'deaktiveret' }) : null,
      ),
      h('div', { class: 'teamrow-sub', text: member.email }),
      h('div', { class: 'teamrow-sub', text: where }),
    ),
    toggle,
  );

  return h('div', { class: 'membercard' }, head, open ? memberForm(member) : null);
}

function memberForm(member) {
  const draft = S.memberDraft[member.id] || { department_id: member.department_id, team_id: member.team_id };
  S.memberDraft[member.id] = draft;

  const nameInput = h('input', { type: 'text', value: member.name, placeholder: 'Navn' });
  const emailInput = h('input', { type: 'email', value: member.email, placeholder: 'navn@organisation.dk' });
  const titleInput = h('input', { type: 'text', value: member.job_title || '', placeholder: 'Fx. Systemkonsulent' });

  const deptSelect = h('select', { class: 'select' });
  deptSelect.append(h('option', { value: '', text: 'Ingen afdeling' }));
  for (const d of S.admin.departments) deptSelect.append(h('option', { value: d.id, text: deptPathOf(d) }));
  deptSelect.value = draft.department_id ? String(draft.department_id) : '';

  const teamSelect = h('select', { class: 'select' });
  const rebuildTeams = () => {
    teamSelect.replaceChildren(h('option', { value: '', text: 'Uden team' }));
    for (const t of S.admin.teams.filter((t) => t.department_id === draft.department_id)) {
      teamSelect.append(h('option', { value: t.id, text: t.name }));
    }
    teamSelect.value = draft.team_id ? String(draft.team_id) : '';
  };
  rebuildTeams();

  deptSelect.addEventListener('change', (event) => {
    draft.department_id = event.target.value ? Number(event.target.value) : null;
    draft.team_id = null;
    rebuildTeams();
  });
  teamSelect.addEventListener('change', (event) => {
    draft.team_id = event.target.value ? Number(event.target.value) : null;
  });

  const roleSelect = h(
    'select',
    { class: 'select' },
    h('option', { value: 'member', text: 'Medlem' }),
    h('option', { value: 'admin', text: 'Administrator' }),
  );
  roleSelect.value = member.role;

  const activeBox = h('input', { type: 'checkbox' });
  activeBox.checked = Boolean(member.active);

  const save = async () => {
    const body = {
      name: nameInput.value.trim(),
      email: emailInput.value.trim(),
      job_title: titleInput.value.trim(),
      role: roleSelect.value,
      active: activeBox.checked,
      team_id: draft.team_id ?? null,
      department_id: draft.team_id
        ? S.admin.teams.find((t) => t.id === draft.team_id)?.department_id ?? null
        : draft.department_id ?? null,
    };
    try {
      await api(`/api/admin/members/${member.id}`, { method: 'PATCH', body });
      toast('Medarbejderen er gemt');
      delete S.memberDraft[member.id];
      S.openMembers.delete(member.id);
      await loadAdmin();
    } catch (err) {
      toast(err.message);
    }
  };

  return h(
    'div',
    { class: 'memberform' },
    h('div', { class: 'formgrid' },
      h('label', {}, 'Navn', nameInput),
      h('label', {}, 'Mailadresse', emailInput),
      h('label', {}, 'Stilling', titleInput),
      h('label', {}, 'Afdeling', deptSelect),
      h('label', {}, 'Team', teamSelect),
      h('label', {}, 'Rolle', roleSelect),
      h('label', { class: 'checkline' }, activeBox, h('span', { text: 'Aktiv' })),
    ),
    h(
      'div',
      { class: 'adminrow-actions' },
      h('button', { class: 'btn btn--sm', text: 'Gem', onclick: save }),
      h('button', {
        class: 'btn btn--sm btn--ghost',
        text: 'Nyt kodeord',
        onclick: async () => {
          await api(`/api/admin/members/${member.id}/reset-password`, { method: 'POST' });
          toast(`${member.name} skal sætte en ny adgangskode`);
          await loadAdmin();
        },
      }),
      h('button', {
        class: 'btn btn--sm btn--ghost',
        text: 'Annuller',
        onclick: () => {
          delete S.memberDraft[member.id];
          S.openMembers.delete(member.id);
          renderAdminMembers();
        },
      }),
    ),
  );
}

/**
 * Medarbejderlisten hentes i sider — den kan derfor rumme 1600
 * medarbejdere uden at siden bliver uoverskuelig.
 */
function renderAdminMembers() {
  const box = $('#admin-members');
  box.replaceChildren();
  for (const member of S.adminMembers) box.append(memberCard(member));

  if (!S.adminMembers.length) {
    box.append(
      h('p', {
        class: 'empty',
        text: S.adminMemberQuery ? 'Ingen medarbejdere matcher søgningen.' : 'Ingen medarbejdere endnu.',
      }),
    );
  }

  const rest = S.adminMemberTotal - S.adminMembers.length;
  if (rest > 0) {
    box.append(
      h('button', {
        class: 'btn btn--sm btn--ghost btn--block',
        type: 'button',
        text: `Vis flere (${rest} tilbage)`,
        onclick: () => loadAdminMembers(true),
      }),
    );
  }

  $('#member-count').textContent = S.adminMemberTotal ? `${S.adminMemberTotal} medarbejdere` : '0 medarbejdere';
}

async function loadAdminMembers(append = false) {
  const limit = 50;
  const offset = append ? S.adminMembers.length : 0;
  const data = await api(
    `/api/admin/members?limit=${limit}&offset=${offset}&q=${encodeURIComponent(S.adminMemberQuery)}`,
  );
  S.adminMembers = append ? [...S.adminMembers, ...data.members] : data.members;
  S.adminMemberTotal = data.total;
  renderAdminMembers();
}

/** Active Directory: status og knap til at hente brugere ind. */
function renderAdminAd() {
  const box = $('#admin-ad');
  if (!box) return;
  box.replaceChildren();
  const ad = S.admin?.ad || {};

  if (!ad.configured) {
    box.append(
      h('p', {
        class: 'hint',
        text: `AD er ikke konfigureret endnu. Sæt AD_TENANT_ID, AD_CLIENT_ID og AD_CLIENT_SECRET på maskinen, der kører appen. Mangler: ${(ad.missing || []).join(', ')}.`,
      }),
    );
    return;
  }

  const last = ad.last;
  box.append(
    h('p', {
      class: 'hint',
      text: last
        ? `Seneste import: ${last.total} brugere — ${last.created} nye, ${last.updated} opdateret, ${last.deactivated} deaktiveret.`
        : 'Tilsluttet til Azure AD. Endnu ingen import kørt.',
    }),
  );

  const button = h('button', {
    class: 'btn btn--sm btn--primary',
    type: 'button',
    text: 'Hent brugere fra AD',
    onclick: async () => {
      button.disabled = true;
      button.textContent = 'Henter…';
      try {
        const data = await api('/api/admin/ad-sync', { method: 'POST' });
        toast(`AD: ${data.summary.created} nye, ${data.summary.updated} opdateret`);
        await loadAdmin();
      } catch (err) {
        toast(err.message);
        button.disabled = false;
        button.textContent = 'Hent brugere fra AD';
      }
    },
  });
  box.append(button);
}

let searchTimer;
$('#member-search').addEventListener('input', (event) => {
  S.adminMemberQuery = event.target.value.trim();
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => loadAdminMembers(false), 250);
});

async function loadAdmin() {
  S.admin = await api('/api/admin/overview');
  S.palette = S.admin.palette || [];

  // Første gang træet vises, foldes rodafdelingerne ud — så hele strukturen
  // er med, og man kan se præcis hvor et nyt team eller en ny underafdeling
  // lander. Efter første klik følger træet din egen foldning.
  if (!S.adminTreeTouched) {
    for (const dept of S.admin.departments || []) {
      if (!dept.parent_id) S.openAdmin.add(dept.id);
    }
  }

  const messageBox = $('#setting-login-message');
  if (messageBox) messageBox.value = S.admin.settings?.login_message || '';

  // Branding og modulvalg — de skal vise det, der er gemt nu.
  fillBrandingForm(S.admin.branding);
  const modules = S.admin.modules || {};
  for (const key of Object.keys(MODULE_LABELS)) {
    const box = $(`#module-${key}`);
    if (box) box.checked = modules[key] !== false;
  }

  // Er mailen sat op? Det afgør, om medarbejdere kan nulstille adgangskode.
  const mailBox = $('#setting-mail-status');
  if (mailBox) {
    const mail = S.admin.mail || {};
    mailBox.textContent = mail.configured
      ? `Nulstilling via mail er klar (${mail.transport}). Afsender: ${mail.from}.`
      : `Nulstilling via mail er ikke sat op endnu. Mangler: ${(mail.missing || []).join(', ')}.`;
    mailBox.classList.toggle('mailstatus--warn', !mail.configured);
  }

  // Ligger databasen uden for document root? Det skal den — ellers kan
  // webserveren hente den direkte.
  const dataBox = $('#setting-data-status');
  if (dataBox) {
    const outside = Boolean(S.admin.data?.outsideRoot);
    dataBox.textContent = outside
      ? 'Databasen ligger uden for document root — den kan ikke hentes direkte fra webserveren.'
      : 'Databasen ligger i application root. Hvis den også er document root, kan den hentes direkte — sæt INOUT_DATA_DIR til en mappe uden for.';
    dataBox.classList.toggle('mailstatus--warn', !outside);
  }

  // Hvilke opsætningsvariabler ser appen? En cPanel kan springe en over.
  const configBox = $('#setting-config');
  if (configBox) {
    const config = String(S.admin.config || '');
    const mangler = config
      .split(', ')
      .filter((del) => del.includes('MANGLER'))
      .map((del) => del.split('=')[0]);
    configBox.textContent = mangler.length
      ? `Mangler i opsætningen: ${mangler.join(', ')}.`
      : 'Opsætningen ser komplet ud.';
    configBox.classList.toggle('mailstatus--warn', mangler.length > 0);
  }

  const list = $('#admin-statuses');
  list.replaceChildren();
  $('#status-count').textContent = `${S.admin.statuses.filter((s) => s.active).length} / ${S.admin.maxStatuses}`;
  for (const status of S.admin.statuses) {
    list.append(
      adminRow(
        h('span', {}, h('strong', { text: status.label }), h('small', { text: status.active ? 'Aktiv' : 'Skjult' })),
        h('button', {
          class: 'swatch swatch--btn',
          type: 'button',
          style: `background:${status.color}`,
          title: 'Skift farve',
          onclick: () => openColorPicker(status),
        }),
        h('button', {
          class: 'btn btn--sm btn--ghost',
          text: status.active ? 'Skjul' : 'Aktivér',
          onclick: async () => {
            await api(`/api/admin/statuses/${status.id}`, { method: 'PATCH', body: { active: !status.active } });
            await loadAdmin();
          },
        }),
        h('button', {
          class: 'btn btn--sm btn--danger',
          text: 'Slet',
          onclick: async () => {
            await api(`/api/admin/statuses/${status.id}`, { method: 'DELETE' });
            await loadAdmin();
            await refreshMe();
          },
        }),
      ),
    );
  }
  if (!S.admin.statuses.length) list.append(h('p', { class: 'empty', text: 'Ingen statusser endnu.' }));

  // Paletten til den nye status — den valgte farve huskes, til næste gang.
  const paletteBox = $('#status-palette');
  if (paletteBox) {
    const paintPalette = () => {
      paletteBox.replaceChildren(
        ...renderPalette(S.statusColor, (color) => {
          S.statusColor = color;
          paintPalette();
        }),
      );
    };
    paintPalette();
  }

  renderAdminTree();
  renderAdminAd();

  const memberTeamSelect = $('#member-team');
  memberTeamSelect.replaceChildren(
    h('option', { value: '', text: 'Uden team' }),
    ...S.admin.departments.flatMap((d) =>
      S.admin.teams
        .filter((t) => t.department_id === d.id)
        .map((t) => h('option', { value: t.id, text: `${d.name} › ${t.name}` })),
    ),
  );

  await loadAdminMembers(false);
  await loadAdminShortcuts();
}

/** Administratorens besked på login-siden. */
$('#setting-login-message-save').addEventListener('click', async () => {
  showError('#setting-login-message-error', '');
  try {
    await api('/api/admin/settings', {
      method: 'PATCH',
      body: { login_message: $('#setting-login-message').value },
    });
    toast('Beskeden er gemt');
    await loadLoginNotice();
  } catch (err) {
    showError('#setting-login-message-error', err.message);
  }
});

$('#status-form').addEventListener('submit', async (event) => {  event.preventDefault();
  try {
    await api('/api/admin/statuses', {
      method: 'POST',
      body: { label: $('#status-label').value.trim(), color: S.statusColor },
    });
    $('#status-label').value = '';
    await loadAdmin();
    await refreshMe();
  } catch (err) {
    toast(err.message);
  }
});

$('#dept-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    await api('/api/admin/departments', {
      method: 'POST',
      body: {
        name: $('#dept-name').value.trim(),
        leader: $('#dept-leader').value.trim() || null,
        parent_id: null,
      },
    });
    $('#dept-name').value = '';
    $('#dept-leader').value = '';
    await loadAdmin();
  } catch (err) {
    toast(err.message);
  }
});

$('#member-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  try {
    const teamValue = $('#member-team').value;
    const team = S.admin.teams.find((t) => String(t.id) === String(teamValue));
    await api('/api/admin/members', {
      method: 'POST',
      body: {
        email: $('#member-email').value.trim(),
        name: $('#member-name').value.trim(),
        team_id: team ? team.id : null,
        department_id: team ? team.department_id : null,
      },
    });
    $('#member-email').value = '';
    $('#member-name').value = '';
    await loadAdmin();
  } catch (err) {
    toast(err.message);
  }
});

/* ──────────────────────────── navigation ──────────────────────────── */
/* Navigationen ligger i modules.js — den håndterer alle modulernes visninger. */

/* ──────────────────────────── dataflow ──────────────────────────── */

async function refreshMe() {
  const data = await api('/api/me');
  S.me = data.member;
  S.state = data.state;
  S.statuses = data.statuses;
  if (data.shortcuts) S.shortcuts = data.shortcuts;
  $('#who-name-text').textContent = data.member.name;
  $('#who-avatar').replaceChildren(avatarNode(data.member, { size: 28 }));
  $('#who-email').textContent = data.member.email;
  $('#me-email').textContent = data.member.email;
  const team = data.team;
  $('#who-team').textContent = team ? team.name : 'Uden team';
  $('#me-team').textContent = team ? team.name : 'Uden team';
  if (typeof data.unread === 'number') {
    S.messages = S.messages || { inbox: [], sent: [], unread: 0, box: 'inbox' };
    S.messages.unread = data.unread;
    const badge = $('#msg-badge');
    badge.hidden = !data.unread;
    badge.textContent = String(data.unread);
  }
  renderMe();
}

async function enterApp() {
  $('#login-view').classList.add('hidden');
  $('#app-view').classList.remove('hidden');
  await refreshMe();
  await loadTeams();
  const session = await api('/api/session');
  S.isAdmin = Boolean(session.isAdmin);
  $('#admin-tab').classList.toggle('hidden', !session.isAdmin);
  if (session.isAdmin) await loadAdmin();
}

async function boot() {
  loadLoginNotice();
  loadBranding();
  // Linket i mailen sender direkte til nulstillingssiden med kodefeltet.
  const nulstil = new URLSearchParams(window.location.search).get('nulstil');
  try {
    const session = await api('/api/session');
    if (session.needsPassword) return showPasswordSetup(session.email, session.needsCode);
    if (session.authenticated) return await enterApp();
    showLogin();
  } catch {
    showLogin();
  }
  if (nulstil) {
    openReset(nulstil);
    window.history.replaceState({}, '', window.location.pathname);
  }
}

function tickClock() {
  $('#foot-clock').textContent = new Date().toLocaleString('da-DK', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/**
 * Versionen står i bunden, så man altid kan se hvilken udgivelse der
 * kører — på localhost såvel som på webhosten. Det er samme tal, som
 * /health og zip-filen melder.
 */
async function showVersion() {
  const node = $('#foot-version');
  if (!node) return;
  try {
    const res = await fetch('/health', { cache: 'no-store' });
    if (!res.ok) return;
    const data = await res.json();
    if (data.version) node.textContent = `v${data.version}`;
  } catch {
    /* offline — skjul versionen */
  }
}

/* De nye moduler (modules.js) har brug for disse hjælpere. */
export {
  S,
  $,
  $$,
  h,
  api,
  toast,
  showError,
  avatarNode,
  initials,
  refreshMe,
  loadTeams,
  loadAdmin,
  applyTheme,
  toggleTheme,
  currentTheme,
  downloadFile,
};

boot();
tickClock();
showVersion();
setInterval(tickClock, 30000);
setInterval(async () => {
  if (!S.me) return;
  try {
    await refreshMe();
    await loadTeams();
  } catch {
    /* offline — spring over */
  }
}, 30000);
