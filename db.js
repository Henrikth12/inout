// In/Out — datalag (SQLite via node:sqlite)
// Tjek ind og ud for teams og afdelinger — bruges af enhver organisation.

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

/**
 * Hvor databasen og session-nøglen ligger.
 *
 * Standard er data/ i application root — men på en delt webhost er
 * application root også document root, og så kan webserveren servere
 * filerne direkte. Sæt INOUT_DATA_DIR til en mappe UDEN FOR application
 * root (fx /home/<brugernavn>/inout-data/), så ligger databasen og
 * session-nøglen uden for webserverens rækkevidde.
 */
export const DATA_DIR = process.env.INOUT_DATA_DIR
  ? resolve(String(process.env.INOUT_DATA_DIR))
  : join(root, 'data');

if (!DATA_DIR.startsWith(root + sep)) {
  console.log(`[inout] Data ligger uden for application root: ${DATA_DIR}`);
} else {
  console.log(
    '[inout] Advarsel: data/ ligger i application root. Er application root ' +
      'også document root, kan databasen hentes direkte fra webserveren. ' +
      'Sæt INOUT_DATA_DIR til en mappe uden for.',
  );
}

/**
 * Mappen skal kunne skrives i, ellers kan appen ikke oprette databasen og
 * session-nøglen. På delt hosting (CageFS) kan mappen undertiden ikke
 * oprettes af appen selv, så her giver vi en besked der faktisk kan
 * bruges: "opret data/ i File Manager og sæt 755".
 */
try {
  mkdirSync(DATA_DIR, { recursive: true });
} catch (error) {
  throw new Error(
    `Kunne ikke oprette datamappen ${DATA_DIR}: ${error.message}. ` +
      'Opret mappen i cPanel File Manager, sæt Permissions til 755, og genstart appen.',
  );
}

const DB_FILE = process.env.INOUT_DB || join(DATA_DIR, 'inout.db');

/**
 * En tydelig fejl er værd mere end en rå kode, når appen ikke kan starte:
 * Passenger svarer "Service Unavailable" uden at vise noget, så det eneste
 * spor er loggen.
 */
function openDatabase(file) {
  try {
    return new DatabaseSync(file);
  } catch (error) {
    throw new Error(
      `Kan ikke åbne databasen ${file}: ${error.message}. ` +
        'Sørg for at mappen data/ findes og kan skrives i (755), ' +
        'eller sæt INOUT_DB til en skrivbar sti.',
    );
  }
}

export const db = openDatabase(DB_FILE);

/**
 * SQLite's WAL-tilstand er hurtig, men kræver delte hukommelse. På nogle
 * delte webhotings (NFS og lignende) fejler den, og så bruges den klassiske
 * journal-tilstand i stedet. Sæt INOUT_SQLITE_JOURNAL=DELETE for det.
 *
 * Uden miljøvariabel prøves WAL først, og falder den, bruges DELETE i stedet
 * — ellers ville appen bare dø ved opstart, og Passenger ville svare
 * "Service Unavailable" uden at sige hvorfor.
 */
const journalEnv = String(process.env.INOUT_SQLITE_JOURNAL || '').toUpperCase();
if (journalEnv === 'DELETE' || journalEnv === 'WAL') {
  db.exec(`PRAGMA journal_mode = ${journalEnv}`);
  console.log(`[inout] SQLite journal-tilstand: ${journalEnv} (sat i miljøvariablen)`);
} else {
  try {
    db.exec('PRAGMA journal_mode = WAL');
    console.log('[inout] SQLite journal-tilstand: WAL');
  } catch {
    db.exec('PRAGMA journal_mode = DELETE');
    console.log('[inout] SQLite journal-tilstand: DELETE (WAL fejlede på dette filsystem)');
  }
}
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS departments (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  parent_id  INTEGER REFERENCES departments(id) ON DELETE CASCADE,
  name       TEXT    NOT NULL,
  slug       TEXT    NOT NULL,
  leader     TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS teams (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  department_id INTEGER NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
  name          TEXT    NOT NULL,
  slug          TEXT    NOT NULL,
  leader        TEXT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT    NOT NULL,
  UNIQUE (department_id, name)
);

CREATE TABLE IF NOT EXISTS members (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT    NOT NULL UNIQUE,
  name          TEXT    NOT NULL,
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  team_id       INTEGER REFERENCES teams(id) ON DELETE SET NULL,
  role          TEXT    NOT NULL DEFAULT 'member',
  password_hash TEXT,
  active        INTEGER NOT NULL DEFAULT 1,
  avatar        TEXT,
  avatar_color  TEXT,
  ad_object_id  TEXT,
  created_at    TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS statuses (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  label      TEXT    NOT NULL,
  color      TEXT    NOT NULL DEFAULT '#58B6F0',
  sort_order INTEGER NOT NULL DEFAULT 0,
  active     INTEGER NOT NULL DEFAULT 1,
  created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS entries (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  action     TEXT    NOT NULL CHECK (action IN ('in', 'out')),
  at         TEXT    NOT NULL,
  status_id  INTEGER REFERENCES statuses(id) ON DELETE SET NULL,
  note       TEXT,
  return_at  TEXT,
  source     TEXT    NOT NULL DEFAULT 'web'
);

CREATE INDEX IF NOT EXISTS idx_entries_member ON entries (member_id, id DESC);
CREATE INDEX IF NOT EXISTS idx_members_team   ON members (team_id);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

/* Beskeder mellem kolleger — teksten lander i modtagerens postkasse. */
CREATE TABLE IF NOT EXISTS messages (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  sender_id    INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  recipient_id INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  body         TEXT    NOT NULL,
  created_at   TEXT    NOT NULL,
  read_at      TEXT
);

CREATE INDEX IF NOT EXISTS idx_messages_inbox ON messages (recipient_id, id DESC);

/* Kalenderbegivenheder — din kalender og teamets fælles kalender. */
CREATE TABLE IF NOT EXISTS events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  title      TEXT    NOT NULL,
  location   TEXT,
  starts_at  TEXT    NOT NULL,
  ends_at    TEXT,
  all_day    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_events_member ON events (member_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_events_start  ON events (starts_at);

/* Ressourcer: lokaler og udstyr, der kan bestilles. */
CREATE TABLE IF NOT EXISTS resources (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT    NOT NULL,
  kind       TEXT    NOT NULL DEFAULT 'rum',
  location   TEXT,
  capacity   INTEGER,
  created_at TEXT    NOT NULL
);

CREATE TABLE IF NOT EXISTS bookings (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  resource_id INTEGER NOT NULL REFERENCES resources(id) ON DELETE CASCADE,
  member_id   INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  title       TEXT,
  starts_at   TEXT    NOT NULL,
  ends_at     TEXT    NOT NULL,
  created_at  TEXT    NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_bookings_resource ON bookings (resource_id, starts_at);

/* Nulstilling af adgangskode: en 6-cifret kode sendt til medarbejderens mail. */
CREATE TABLE IF NOT EXISTS password_resets (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  member_id  INTEGER NOT NULL REFERENCES members(id) ON DELETE CASCADE,
  token      TEXT    NOT NULL UNIQUE,
  code_hash  TEXT    NOT NULL,
  salt       TEXT    NOT NULL,
  attempts   INTEGER NOT NULL DEFAULT 0,
  created_at TEXT    NOT NULL,
  expires_at TEXT    NOT NULL,
  used_at    TEXT
);

CREATE INDEX IF NOT EXISTS idx_password_resets_member ON password_resets (member_id, created_at);
`);

/* Migration: tilføj kolonner, der er kommet til siden første version. */
function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((c) => c.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('members', 'avatar', 'TEXT');
ensureColumn('members', 'avatar_color', 'TEXT');
ensureColumn('members', 'ad_object_id', 'TEXT');
ensureColumn('members', 'job_title', 'TEXT');
ensureColumn('members', 'default_status_id', 'INTEGER');
ensureColumn('entries', 'return_at', 'TEXT');

db.exec('CREATE INDEX IF NOT EXISTS idx_members_ad ON members (ad_object_id)');

export const settings = {
  get(key, fallback = null) {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : fallback;
  },
  getBool(key, fallback = false) {
    const value = this.get(key, null);
    if (value === null) return fallback;
    return value === '1' || value === 'true';
  },
  set(key, value) {
    db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(
      key,
      String(value),
    );
    return value;
  },
  remove(key) {
    db.prepare('DELETE FROM settings WHERE key = ?').run(key);
  },
};

export const MAX_STATUSES = 20;

export const nowIso = () => new Date().toISOString();

/* ───────────────────── nulstilling af adgangskode ───────────────────── */

export const passwordResets = {
  /** Opretter en ny anmodning. Tidligere koder for medarbejderen gøres ugyldige. */
  create({ member_id, token, code_hash, salt, minutes = 15 }) {
    this.invalidateAll(member_id);
    const created_at = nowIso();
    const expires_at = new Date(Date.now() + minutes * 60000).toISOString();
    const info = db
      .prepare(
        `INSERT INTO password_resets (member_id, token, code_hash, salt, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(member_id, token, code_hash, salt, created_at, expires_at);
    return db.prepare('SELECT * FROM password_resets WHERE id = ?').get(Number(info.lastInsertRowid));
  },

  byToken(token) {
    if (!token) return null;
    return db.prepare('SELECT * FROM password_resets WHERE token = ?').get(String(token)) ?? null;
  },

  /** Den nyeste, endnu gyldige anmodning for en medarbejder. */
  activeFor(member_id) {
    return (
      db
        .prepare(
          `SELECT * FROM password_resets
           WHERE member_id = ? AND used_at IS NULL AND expires_at > ?
           ORDER BY id DESC LIMIT 1`,
        )
        .get(member_id, nowIso()) ?? null
    );
  },

  /** Antal anmodninger for en medarbejder siden et tidspunkt — bruges til takloft. */
  countSince(member_id, since) {
    return db
      .prepare('SELECT COUNT(*) AS n FROM password_resets WHERE member_id = ? AND created_at > ?')
      .get(member_id, since).n;
  },

  bumpAttempts(row) {
    db.prepare('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?').run(row.id);
    return row.attempts + 1;
  },

  markUsed(id) {
    db.prepare('UPDATE password_resets SET used_at = ? WHERE id = ?').run(nowIso(), id);
  },

  invalidateAll(member_id) {
    db
      .prepare('UPDATE password_resets SET used_at = ? WHERE member_id = ? AND used_at IS NULL')
      .run(nowIso(), member_id);
  },

  /** Gammel historik ryddes væk, så tabellen ikke vokser. */
  purge(olderThanDays = 30) {
    const cutoff = new Date(Date.now() - olderThanDays * 86400000).toISOString();
    db.prepare('DELETE FROM password_resets WHERE created_at < ?').run(cutoff);
  },
};

export function slugify(value) {
  return String(value)
    .toLowerCase()
    .replace(/æ/g, 'ae')
    .replace(/ø/g, 'oe')
    .replace(/å/g, 'aa')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

/* ---------------------------------------------------------------- medlemmer */

export const members = {
  byEmail(email) {
    return db.prepare('SELECT * FROM members WHERE lower(email) = lower(?)').get(email) ?? null;
  },
  byId(id) {
    return db.prepare('SELECT * FROM members WHERE id = ?').get(id) ?? null;
  },
  all() {
    return db.prepare('SELECT * FROM members ORDER BY name COLLATE NOCASE').all();
  },
  create({ email, name, department_id = null, team_id = null, role = 'member', job_title = null }) {
    const clean = String(email).trim().toLowerCase();
    const info = db
      .prepare(
        `INSERT INTO members (email, name, department_id, team_id, role, job_title, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(clean, String(name).trim(), department_id, team_id, role, job_title || null, nowIso());
    return this.byId(Number(info.lastInsertRowid));
  },
  update(id, patch) {
    const fields = [];
    const values = [];
    const allowed = ['name', 'email', 'department_id', 'team_id', 'role', 'active', 'password_hash', 'avatar', 'avatar_color', 'ad_object_id', 'job_title', 'default_status_id'];
    for (const [key, value] of Object.entries(patch)) {
      if (!allowed.includes(key)) continue;
      fields.push(`${key} = ?`);
      values.push(value);
    }
    if (!fields.length) return this.byId(id);
    values.push(id);
    db.prepare(`UPDATE members SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.byId(id);
  },
  byAdId(ad_object_id) {
    return db.prepare('SELECT * FROM members WHERE ad_object_id = ?').get(String(ad_object_id)) ?? null;
  },
  /**
   * Søgning og sideinddeling af medarbejderlisten.
   * Bevar den lange liste håndterlig, når der er 1600 medarbejdere:
   * serveren leverer kun det viste side.
   */
  page({ q = '', limit = 50, offset = 0, team_id = null, department_id = null, includeInactive = false } = {}) {
    const where = [];
    const params = [];
    if (!includeInactive) where.push('active = 1');
    if (q) {
      where.push('(lower(name) LIKE ? OR lower(email) LIKE ? OR lower(COALESCE(job_title, \'\')) LIKE ?)');
      const like = `%${String(q).toLowerCase()}%`;
      params.push(like, like, like);
    }
    if (team_id) {
      where.push('team_id = ?');
      params.push(team_id);
    }
    if (department_id) {
      where.push('department_id = ?');
      params.push(department_id);
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
    const total = db.prepare(`SELECT COUNT(*) AS n FROM members ${clause}`).get(...params).n;
    const rows = db
      .prepare(`SELECT * FROM members ${clause} ORDER BY name COLLATE NOCASE LIMIT ? OFFSET ?`)
      .all(...params, limit, offset);
    return { rows, total, limit, offset };
  },
  count() {
    return db.prepare('SELECT COUNT(*) AS n FROM members WHERE active = 1').get().n;
  },
  adminCount() {
    return db.prepare("SELECT COUNT(*) AS n FROM members WHERE active = 1 AND role = 'admin'").get().n;
  },
};

/* --------------------------------------------------------------- strukturer */

export const departments = {
  all() {
    return db.prepare('SELECT * FROM departments ORDER BY sort_order, name COLLATE NOCASE').all();
  },
  byId(id) {
    return db.prepare('SELECT * FROM departments WHERE id = ?').get(id) ?? null;
  },
  create(name, { parent_id = null, leader = null, sort_order = 0 } = {}) {
    const info = db
      .prepare('INSERT INTO departments (name, slug, parent_id, leader, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(String(name).trim(), slugify(name), parent_id, leader, sort_order, nowIso());
    return this.byId(Number(info.lastInsertRowid));
  },
  update(id, patch) {
    const fields = [];
    const values = [];
    if (patch.name != null) {
      fields.push('name = ?', 'slug = ?');
      values.push(String(patch.name).trim(), slugify(patch.name));
    }
    if (patch.parent_id !== undefined) {
      fields.push('parent_id = ?');
      values.push(patch.parent_id);
    }
    if (patch.leader !== undefined) {
      fields.push('leader = ?');
      values.push(patch.leader);
    }
    if (patch.sort_order != null) {
      fields.push('sort_order = ?');
      values.push(Number(patch.sort_order));
    }
    if (!fields.length) return this.byId(id);
    values.push(id);
    db.prepare(`UPDATE departments SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.byId(id);
  },
  remove(id) {
    db.prepare('DELETE FROM departments WHERE id = ?').run(id);
  },
};

export const teams = {
  all() {
    return db.prepare('SELECT * FROM teams ORDER BY sort_order, name COLLATE NOCASE').all();
  },
  byId(id) {
    return db.prepare('SELECT * FROM teams WHERE id = ?').get(id) ?? null;
  },
  create(department_id, name, { leader = null, sort_order = 0 } = {}) {
    const info = db
      .prepare('INSERT INTO teams (department_id, name, slug, leader, sort_order, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(department_id, String(name).trim(), slugify(name), leader, sort_order, nowIso());
    return this.byId(Number(info.lastInsertRowid));
  },
  update(id, patch) {
    const fields = [];
    const values = [];
    if (patch.name != null) {
      fields.push('name = ?', 'slug = ?');
      values.push(String(patch.name).trim(), slugify(patch.name));
    }
    if (patch.department_id != null) {
      fields.push('department_id = ?');
      values.push(patch.department_id);
    }
    if (patch.leader !== undefined) {
      fields.push('leader = ?');
      values.push(patch.leader);
    }
    if (patch.sort_order != null) {
      fields.push('sort_order = ?');
      values.push(Number(patch.sort_order));
    }
    if (!fields.length) return this.byId(id);
    values.push(id);
    db.prepare(`UPDATE teams SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.byId(id);
  },
  remove(id) {
    db.prepare('DELETE FROM teams WHERE id = ?').run(id);
  },
};

/* ------------------------------------------------- afdelingsstier til CSV */

/**
 * Afdelingens fulde sti, fx "Organisation › Drift".
 * Det er den, der gør, at hele organisationstræet kan eksporteres til én CSV.
 */
export function departmentPath(id) {
  const parts = [];
  let current = id;
  const seen = new Set();
  while (current && !seen.has(current)) {
    seen.add(current);
    const dept = departments.byId(current);
    if (!dept) break;
    parts.unshift(dept.name);
    current = dept.parent_id ?? null;
  }
  return parts.join(' › ');
}

/**
 * Går en afdelingssti igennem og opretter de niveauer, der mangler.
 * "A › B" giver hele stien, uanset om A og B allerede findes.
 */
export function ensureDepartmentPath(path) {
  const parts = String(path || '')
    .split('›')
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) return null;

  const all = departments.all();
  let parent = null;
  let dept = null;
  for (const name of parts) {
    const lower = name.toLowerCase();
    dept = all.find((d) => (d.parent_id ?? null) === parent && d.name.toLowerCase() === lower) || null;
    if (!dept) {
      dept = departments.create(name, { parent_id: parent });
      all.push(dept);
    }
    parent = dept.id;
  }
  return dept;
}

/** Finder eller opretter et team i en given afdeling. */
export function ensureTeam(department_id, name) {
  const text = String(name || '').trim();
  if (!text) return null;
  const lower = text.toLowerCase();
  const found = teams.all().find((t) => t.department_id === department_id && t.name.toLowerCase() === lower);
  return found || teams.create(department_id, text);
}

export const statuses = {
  all() {
    return db.prepare('SELECT * FROM statuses WHERE active = 1 ORDER BY sort_order, label COLLATE NOCASE').all();
  },
  adminAll() {
    return db.prepare('SELECT * FROM statuses ORDER BY active DESC, sort_order, label COLLATE NOCASE').all();
  },
  byId(id) {
    return db.prepare('SELECT * FROM statuses WHERE id = ?').get(id) ?? null;
  },
  activeCount() {
    return db.prepare('SELECT COUNT(*) AS n FROM statuses WHERE active = 1').get().n;
  },
  create({ label, color, sort_order = 0 }) {
    const info = db
      .prepare('INSERT INTO statuses (label, color, sort_order, created_at) VALUES (?, ?, ?, ?)')
      .run(String(label).trim(), color || '#58B6F0', sort_order, nowIso());
    return this.byId(Number(info.lastInsertRowid));
  },
  update(id, patch) {
    const fields = [];
    const values = [];
    for (const [key, value] of Object.entries(patch)) {
      if (!['label', 'color', 'sort_order', 'active'].includes(key)) continue;
      fields.push(`${key} = ?`);
      values.push(value);
    }
    if (!fields.length) return this.byId(id);
    values.push(id);
    db.prepare(`UPDATE statuses SET ${fields.join(', ')} WHERE id = ?`).run(...values);
    return this.byId(id);
  },
  remove(id) {
    db.prepare('DELETE FROM statuses WHERE id = ?').run(id);
  },
};

/* ------------------------------------------------------------------- entries */

export const entries = {
  add({ member_id, action, status_id = null, note = null, return_at = null, source = 'web' }) {
    const info = db
      .prepare(
        `INSERT INTO entries (member_id, action, at, status_id, note, return_at, source)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(member_id, action, nowIso(), status_id, note, return_at || null, source);
    return Number(info.lastInsertRowid);
  },
  latestFor(member_id) {
    return db.prepare('SELECT * FROM entries WHERE member_id = ? ORDER BY id DESC LIMIT 1').get(member_id) ?? null;
  },
  recent(limit = 50) {
    return db
      .prepare(
        `SELECT e.*, m.name AS member_name, m.email AS member_email
         FROM entries e JOIN members m ON m.id = e.member_id
         ORDER BY e.id DESC LIMIT ?`,
      )
      .all(limit);
  },
  recentForTeam(team_id, limit = 8) {
    return db
      .prepare(
        `SELECT e.*, m.name AS member_name
         FROM entries e JOIN members m ON m.id = e.member_id
         WHERE m.team_id = ? AND m.active = 1
         ORDER BY e.id DESC LIMIT ?`,
      )
      .all(team_id, limit);
  },
};

/* -------------------------------------------------------------- oversigten */

/** Nuværende tilstand for alle aktive medarbejdere (seneste entry pr. medarbejder). */
export function currentStates() {
  const rows = db
    .prepare(
      `SELECT m.id AS member_id, m.name, m.email, m.team_id, m.department_id, m.role,
              e.id AS entry_id, e.action, e.at, e.status_id, e.note, e.return_at,
              s.label AS status_label, s.color AS status_color
       FROM members m
       LEFT JOIN entries e ON e.id = (
         SELECT id FROM entries WHERE member_id = m.id ORDER BY id DESC LIMIT 1
       )
       LEFT JOIN statuses s ON s.id = e.status_id
       WHERE m.active = 1
       ORDER BY m.name COLLATE NOCASE`,
    )
    .all();
  return new Map(rows.map((r) => [r.member_id, r]));
}

/**
 * Organisationen som træ: afdelinger (evt. underafdelinger) → teams → medarbejdere.
 * Tællere (inde/ude) summeres opad, så en afdeling viser hele sit område.
 *
 * `withMembers: false` (standard) leverer kun tællinger — det er det, der
 * holder svaret let, når organisationen tæller 1600 medarbejdere. Medlemmer
 * hentes enkeltvis, når brugeren folder et team ud.
 */
export function organisation({ withMembers = false } = {}) {
  const nodes = new Map(
    departments.all().map((d) => [
      d.id,
      {
        id: d.id,
        name: d.name,
        leader: d.leader ?? null,
        parent_id: d.parent_id ?? null,
        sort_order: d.sort_order ?? 0,
        type: 'department',
        departments: [],
        teams: [],
        members: [],
        counts: { in: 0, out: 0, total: 0 },
      },
    ]),
  );

  const teamNodes = new Map(
    teams.all().map((t) => [
      t.id,
      {
        id: t.id,
        name: t.name,
        leader: t.leader ?? null,
        department_id: t.department_id,
        sort_order: t.sort_order ?? 0,
        type: 'team',
        members: [],
        counts: { in: 0, out: 0, total: 0 },
      },
    ]),
  );

  const loose = { id: null, name: 'Uden tilknytning', type: 'team', leader: null, members: [], counts: { in: 0, out: 0, total: 0 } };

  // Tællerne hentes direkte i SQL, så træet ikke vokser med antal medarbejdere.
  const counted = db
    .prepare(
      `SELECT m.team_id AS team_id, m.department_id AS department_id,
              COUNT(*) AS total,
              SUM(CASE WHEN e.action = 'in' THEN 1 ELSE 0 END) AS inside
       FROM members m
       LEFT JOIN entries e ON e.id = (
         SELECT id FROM entries WHERE member_id = m.id ORDER BY id DESC LIMIT 1
       )
       WHERE m.active = 1
       GROUP BY m.team_id, m.department_id`,
    )
    .all();

  for (const row of counted) {
    const total = row.total;
    const inside = row.inside || 0;
    const target = row.team_id ? teamNodes.get(row.team_id) : row.department_id ? nodes.get(row.department_id) : loose;
    if (!target) continue;
    target.counts.total += total;
    target.counts.in += inside;
    target.counts.out += total - inside;
  }

  if (withMembers) {
    const state = currentStates();
    for (const row of state.values()) {
      const member = {
        id: row.member_id,
        name: row.name,
        email: row.email,
        role: row.role,
        avatar: row.avatar ?? null,
        avatar_color: row.avatar_color ?? null,
        action: row.action ?? 'out',
        at: row.at ?? null,
        note: row.note ?? null,
        status_id: row.status_id ?? null,
        status_label: row.status_label ?? null,
        status_color: row.status_color ?? null,
      };
      const team = row.team_id ? teamNodes.get(row.team_id) : null;
      if (team) {
        team.members.push(member);
        continue;
      }
      const dept = row.department_id ? nodes.get(row.department_id) : null;
      if (dept) {
        dept.members.push(member);
        continue;
      }
      loose.members.push(member);
    }
  }

  for (const team of teamNodes.values()) {
    const dept = nodes.get(team.department_id);
    if (dept) dept.teams.push(team);
  }
  for (const node of nodes.values()) {
    if (node.parent_id != null && nodes.has(node.parent_id)) nodes.get(node.parent_id).departments.push(node);
  }

  const byName = (a, b) => a.name.localeCompare(b.name, 'da');
  const roll = (node) => {
    let counts = { in: 0, out: 0, total: 0 };
    for (const team of node.teams) {
      counts.in += team.counts.in;
      counts.out += team.counts.out;
      counts.total += team.counts.total;
    }
    counts.in += node.counts.in;
    counts.out += node.counts.out;
    counts.total += node.counts.total;
    for (const child of node.departments) {
      const childCounts = roll(child);
      counts.in += childCounts.in;
      counts.out += childCounts.out;
      counts.total += childCounts.total;
    }
    node.counts = counts;
    return counts;
  };

  const roots = [...nodes.values()].filter((n) => n.parent_id == null || !nodes.has(n.parent_id));
  for (const root of roots) roll(root);

  const sortTree = (node) => {
    node.departments.sort(byName);
    node.teams.sort(byName);
    for (const child of node.departments) sortTree(child);
  };
  for (const root of roots) sortTree(root);

  return { tree: roots, loose };
}

/**
 * Medlemmerne i ét team (eller én afdelings løse medlemmer) med aktuel status.
 * Hentes kun for det, brugeren faktisk kigger på.
 */
export function membersOf({ team_id = null, department_id = null, loose = false, limit = 200, offset = 0 } = {}) {
  const where = ['m.active = 1'];
  const params = [];
  if (team_id) {
    where.push('m.team_id = ?');
    params.push(team_id);
  } else if (department_id) {
    where.push('m.team_id IS NULL AND m.department_id = ?');
    params.push(department_id);
  } else if (loose) {
    where.push('m.team_id IS NULL AND m.department_id IS NULL');
  } else {
    return { rows: [], total: 0 };
  }

  const clause = where.join(' AND ');
  const rows = db
    .prepare(
      `SELECT m.id, m.name, m.email, m.role, m.team_id, m.department_id, m.avatar, m.avatar_color,
              e.action, e.at, e.note, e.status_id,
              s.label AS status_label, s.color AS status_color
       FROM members m
       LEFT JOIN entries e ON e.id = (
         SELECT id FROM entries WHERE member_id = m.id ORDER BY id DESC LIMIT 1
       )
       LEFT JOIN statuses s ON s.id = e.status_id
       WHERE ${clause}
       ORDER BY m.name COLLATE NOCASE
       LIMIT ? OFFSET ?`,
    )
    .all(...params, limit, offset);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM members m WHERE ${clause}`).get(...params).n;
  return { rows, total };
}

export function statusOf(memberId) {
  const row = currentStates().get(memberId);
  return row ? { action: row.action ?? 'out', at: row.at ?? null, status_id: row.status_id ?? null } : null;
}

/* ------------------------------------------------------------------ beskeder */

export const messages = {
  /** Postkassen: alle beskeder til mig, nyeste først. */
  inbox(member_id) {
    return db
      .prepare(
        `SELECT m.*, s.name AS sender_name, s.email AS sender_email, s.avatar AS sender_avatar,
                s.avatar_color AS sender_avatar_color, s.job_title AS sender_job_title
         FROM messages m
         JOIN members s ON s.id = m.sender_id
         WHERE m.recipient_id = ?
         ORDER BY m.id DESC
         LIMIT 100`,
      )
      .all(member_id);
  },
  sent(member_id) {
    return db
      .prepare(
        `SELECT m.*, r.name AS recipient_name, r.email AS recipient_email
         FROM messages m
         JOIN members r ON r.id = m.recipient_id
         WHERE m.sender_id = ?
         ORDER BY m.id DESC
         LIMIT 100`,
      )
      .all(member_id);
  },
  unreadCount(member_id) {
    return db
      .prepare('SELECT COUNT(*) AS n FROM messages WHERE recipient_id = ? AND read_at IS NULL')
      .get(member_id).n;
  },
  send({ sender_id, recipient_id, body }) {
    const info = db
      .prepare('INSERT INTO messages (sender_id, recipient_id, body, created_at) VALUES (?, ?, ?, ?)')
      .run(sender_id, recipient_id, String(body).slice(0, 2000), nowIso());
    return Number(info.lastInsertRowid);
  },
  markRead(id, member_id) {
    db.prepare('UPDATE messages SET read_at = ? WHERE id = ? AND recipient_id = ? AND read_at IS NULL').run(
      nowIso(),
      id,
      member_id,
    );
  },
  /** Alle ulæste beskeder fra én afsender markeres som læst på én gang. */
  markAllReadFrom(sender_id, member_id) {
    db.prepare('UPDATE messages SET read_at = ? WHERE recipient_id = ? AND sender_id = ? AND read_at IS NULL').run(
      nowIso(),
      member_id,
      sender_id,
    );
  },
  remove(id, member_id) {
    db.prepare('DELETE FROM messages WHERE id = ? AND (sender_id = ? OR recipient_id = ?)').run(id, member_id, member_id);
  },
};

/* ------------------------------------------------------------------ kalender */

export const events = {
  /** Begivenheder i et tidsrum — mit hold og alle i organisationen. */
  inRange({ from, to, member_id = null, team_id = null, department_id = null, limit = 300 } = {}) {
    const where = ['e.starts_at < ?', 'COALESCE(e.ends_at, e.starts_at) >= ?'];
    const params = [to, from];
    if (member_id) {
      where.push('e.member_id = ?');
      params.push(member_id);
    }
    if (team_id) {
      where.push('m.team_id = ?');
      params.push(team_id);
    }
    if (department_id) {
      where.push('m.department_id = ?');
      params.push(department_id);
    }
    const clause = where.join(' AND ');
    return db
      .prepare(
        `SELECT e.*, m.name AS member_name, m.team_id, m.department_id
         FROM events e JOIN members m ON m.id = e.member_id
         WHERE ${clause}
         ORDER BY e.starts_at
         LIMIT ?`,
      )
      .all(...params, limit);
  },
  byId(id) {
    return db.prepare('SELECT * FROM events WHERE id = ?').get(id) ?? null;
  },
  create({ member_id, title, location = null, starts_at, ends_at = null, all_day = false }) {
    const info = db
      .prepare(
        `INSERT INTO events (member_id, title, location, starts_at, ends_at, all_day, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(member_id, String(title).trim(), location, starts_at, ends_at, all_day ? 1 : 0, nowIso());
    return this.byId(Number(info.lastInsertRowid));
  },
  remove(id, member_id) {
    db.prepare('DELETE FROM events WHERE id = ? AND member_id = ?').run(id, member_id);
  },
  countForMonth(member_id, from, to) {
    return db
      .prepare(
        `SELECT COUNT(*) AS n FROM events
         WHERE member_id = ? AND starts_at < ? AND COALESCE(ends_at, starts_at) >= ?`,
      )
      .get(member_id, to, from).n;
  },
};

/* ---------------------------------------------------------------- ressourcer */

export const resources = {
  all() {
    return db.prepare('SELECT * FROM resources ORDER BY kind, name COLLATE NOCASE').all();
  },
  byId(id) {
    return db.prepare('SELECT * FROM resources WHERE id = ?').get(id) ?? null;
  },
  create({ name, kind = 'rum', location = null, capacity = null }) {
    const info = db
      .prepare('INSERT INTO resources (name, kind, location, capacity, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(String(name).trim(), kind, location, capacity, nowIso());
    return this.byId(Number(info.lastInsertRowid));
  },
  remove(id) {
    db.prepare('DELETE FROM resources WHERE id = ?').run(id);
  },
  /** Bookinger for en ressource i et tidsrum. */
  bookingsFor(resource_id, from, to) {
    return db
      .prepare(
        `SELECT b.*, m.name AS member_name
         FROM bookings b JOIN members m ON m.id = b.member_id
         WHERE b.resource_id = ? AND b.starts_at < ? AND b.ends_at > ?
         ORDER BY b.starts_at`,
      )
      .all(resource_id, to, from);
  },
  /** Bookinger i et tidsrum for alle ressourcer — bruges af kalenderen. */
  bookingsInRange(from, to) {
    return db
      .prepare(
        `SELECT b.*, r.name AS resource_name, r.kind AS resource_kind, m.name AS member_name
         FROM bookings b
         JOIN resources r ON r.id = b.resource_id
         JOIN members m ON m.id = b.member_id
         WHERE b.starts_at < ? AND b.ends_at > ?
         ORDER BY b.starts_at`,
      )
      .all(to, from);
  },
  book({ resource_id, member_id, title = null, starts_at, ends_at }) {
    const clash = db
      .prepare(
        `SELECT COUNT(*) AS n FROM bookings
         WHERE resource_id = ? AND starts_at < ? AND ends_at > ?`,
      )
      .get(resource_id, ends_at, starts_at).n;
    if (clash) return { ok: false, error: 'Ressourcen er allerede bestilt i det tidsrum.' };
    const info = db
      .prepare(
        `INSERT INTO bookings (resource_id, member_id, title, starts_at, ends_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(resource_id, member_id, title, starts_at, ends_at, nowIso());
    return { ok: true, id: Number(info.lastInsertRowid) };
  },
  cancelBooking(id, member_id) {
    db.prepare('DELETE FROM bookings WHERE id = ? AND member_id = ?').run(id, member_id);
  },
};

/* --------------------------------------------------------------- statusboard */

/**
 * Statusboardet: alle aktive medarbejdere med deres nuværende status,
 * tilbage-tidspunkt og sidste opdatering — som i videoens board.
 */
export function statusBoard({ q = '', status = null, team_id = null, department_id = null, limit = 300, viewer_id = 0 } = {}) {
  const where = ['m.active = 1'];
  const params = [];
  if (q) {
    where.push('(lower(m.name) LIKE ? OR lower(m.email) LIKE ? OR lower(COALESCE(m.job_title, \'\')) LIKE ?)');
    const like = `%${String(q).toLowerCase()}%`;
    params.push(like, like, like);
  }
  if (status) {
    where.push('COALESCE(s.label, \'\') = ?');
    params.push(status);
  }
  if (team_id) {
    where.push('m.team_id = ?');
    params.push(team_id);
  }
  if (department_id) {
    where.push('m.department_id = ?');
    params.push(department_id);
  }
  const clause = where.join(' AND ');
  const rows = db
    .prepare(
      `SELECT m.id, m.name, m.email, m.role, m.job_title, m.avatar, m.avatar_color,
              m.team_id, m.department_id,
              t.name AS team_name, d.name AS department_name,
              e.action, e.at, e.note, e.return_at, e.status_id,
              s.label AS status_label, s.color AS status_color,
              (SELECT COUNT(*) FROM messages msg
                WHERE msg.sender_id = m.id AND msg.recipient_id = ? AND msg.read_at IS NULL) AS unread_from
       FROM members m
       LEFT JOIN teams t ON t.id = m.team_id
       LEFT JOIN departments d ON d.id = m.department_id
       LEFT JOIN entries e ON e.id = (
         SELECT id FROM entries WHERE member_id = m.id ORDER BY id DESC LIMIT 1
       )
       LEFT JOIN statuses s ON s.id = e.status_id
       WHERE ${clause}
       ORDER BY m.name COLLATE NOCASE
       LIMIT ?`,
    )
    .all(Number(viewer_id) || 0, ...params, limit);
  const total = db.prepare(`SELECT COUNT(*) AS n FROM members m WHERE ${clause}`).get(...params).n;
  return { rows, total };
}

/* ------------------------------------------------------------------ rapporter */

/**
 * Tids- og fremmærerapport: hvor mange timer har hver person været inde,
 * og hvordan tiden er fordelt på statusser.
 */
export function attendanceReport({ from, to } = {}) {
  const people = db
    .prepare(
      `SELECT m.id, m.name, m.team_id,
              COUNT(e.id) AS entries,
              SUM(CASE WHEN e.action = 'in' THEN 1 ELSE 0 END) AS ins,
              SUM(CASE WHEN e.action = 'out' THEN 1 ELSE 0 END) AS outs
       FROM members m
       LEFT JOIN entries e ON e.member_id = m.id AND e.at >= ? AND e.at < ?
       WHERE m.active = 1
       GROUP BY m.id
       ORDER BY ins DESC, m.name COLLATE NOCASE`,
    )
    .all(from, to);
  const byStatus = db
    .prepare(
      `SELECT COALESCE(s.label, 'Ingen status') AS label, COALESCE(s.color, '#8aa6c8') AS color,
              COUNT(*) AS n
       FROM entries e LEFT JOIN statuses s ON s.id = e.status_id
       WHERE e.at >= ? AND e.at < ?
       GROUP BY e.status_id
       ORDER BY n DESC`,
    )
    .all(from, to);
  const totals = db
    .prepare(
      `SELECT COUNT(*) AS entries,
              SUM(CASE WHEN action = 'in' THEN 1 ELSE 0 END) AS ins,
              SUM(CASE WHEN action = 'out' THEN 1 ELSE 0 END) AS outs
       FROM entries WHERE at >= ? AND at < ?`,
    )
    .get(from, to);
  return { people, byStatus, totals };
}
