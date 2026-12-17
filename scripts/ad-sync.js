// In/Out — hent brugere ind fra Active Directory (Microsoft Graph).
//
// Der bruges kun Node's indbyggede moduler: Graph er REST/JSON, så det
// kræver ingen npm-pakker. Scriptet kan bruges på to måder:
//
//   1. Som cron/job:  node scripts/ad-sync.js
//   2. Fra admin-siden: knappen "Hent brugere fra AD" (samme kode).
//
// Opsætning — miljøvariabler på den maskine, der kører appen:
//   AD_TENANT_ID            Azure AD / Entra tenant-id          (påkrævet)
//   AD_CLIENT_ID            App-registreringens client-id        (påkrævet)
//   AD_CLIENT_SECRET        App-registreringens secret           (påkrævet)
//   AD_DOMAIN               Valgfrit domæne til brugere uden mailadresse
//   AD_TEAM_MAP             Valgfrit JSON: {"AD-gruppe": hold-id}
//   AD_DEFAULT_TEAM_ID      Valgfrit: hold nye brugere havner i
//   AD_DEFAULT_DEPARTMENT_ID Valgfrit: afdeling nye brugere havner i
//   AD_TEAM_OVERRIDE        "1" hvis AD skal overskrive manuel teamplacering
//
// App-registreringen skal have tilladelse til User.Read.All (og
// Directory.Read.All, hvis hold skal bruges).

import { departments, members, settings } from '../db.js';

const GRAPH = 'https://graph.microsoft.com/v1.0';
const LOGIN = 'https://login.microsoftonline.com';

const env = process.env;

export function adStatus() {
  const missing = ['AD_TENANT_ID', 'AD_CLIENT_ID', 'AD_CLIENT_SECRET'].filter((key) => !env[key]);
  const last = settings.get('ad_last_sync', null);
  let parsed = null;
  if (last) {
    try {
      parsed = JSON.parse(last);
    } catch {
      parsed = null;
    }
  }
  return {
    configured: missing.length === 0,
    missing,
    tenant: env.AD_TENANT_ID || null,
    last: parsed,
  };
}

async function accessToken() {
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    client_id: env.AD_CLIENT_ID,
    client_secret: env.AD_CLIENT_SECRET,
    scope: 'https://graph.microsoft.com/.default',
  });
  const res = await fetch(`${LOGIN}/${env.AD_TENANT_ID}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.access_token) {
    throw new Error(data.error_description || data.error || 'Kunne ikke få adgangstoken fra Microsoft.');
  }
  return data.access_token;
}

async function graph(token, url) {
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error?.message || `Graph svarede ${res.status}.`);
  }
  return data;
}

/** Alle brugere i AD — bladrer gennem alle sider. */
async function allUsers(token) {
  const users = [];
  let url = `${GRAPH}/users?$select=id,displayName,mail,userPrincipalName,jobTitle,department,accountEnabled&$top=999`;
  while (url) {
    const data = await graph(token, url);
    users.push(...(data.value || []));
    url = data['@odata.nextLink'] || null;
  }
  return users;
}

/** Medlemmer pr. AD-gruppe → hold-id (til teamkassen). */
async function groupTeams(token) {
  const map = JSON.parse(env.AD_TEAM_MAP || '{}');
  const names = Object.keys(map);
  if (!names.length) return new Map();

  const result = new Map();
  const groups = await graph(token, `${GRAPH}/groups?$select=id,displayName&$top=999`);
  for (const group of groups.value || []) {
    if (!names.includes(group.displayName)) continue;
    const members = await graph(token, `${GRAPH}/groups/${group.id}/members?$select=id&$top=999`);
    const ids = new Set((members.value || []).map((m) => m.id));
    for (const name of names) {
      if (name !== group.displayName) continue;
      result.set(name, { teamId: Number(map[name]), ids });
    }
  }
  return result;
}

function emailOf(user) {
  if (user.mail) return String(user.mail).trim().toLowerCase();
  const upn = String(user.userPrincipalName || '').trim().toLowerCase();
  if (upn && env.AD_DOMAIN) return `${upn}@${String(env.AD_DOMAIN).trim().toLowerCase()}`;
  return upn.includes('@') ? upn : '';
}

function departmentIdOf(user) {
  if (env.AD_DEFAULT_DEPARTMENT_ID) return Number(env.AD_DEFAULT_DEPARTMENT_ID);
  const name = String(user.department || '').trim();
  if (!name) return null;
  const match = departments.all().find((d) => String(d.name).trim().toLowerCase() === name.toLowerCase());
  return match ? match.id : null;
}

/**
 * Henter alle brugere fra AD og opdaterer medarbejderlisten.
 * Nye brugere oprettes, kendte opdateres, og deaktiverede AD-konti
 * sættes til inaktive — kodeord og avatarer røres aldrig.
 */
export async function syncFromAD() {
  const status = adStatus();
  if (!status.configured) {
    const error = new Error(`AD er ikke konfigureret. Mangler: ${status.missing.join(', ')}.`);
    error.code = 'AD_NOT_CONFIGURED';
    throw error;
  }

  const token = await accessToken();
  const [users, groupTeamsMap] = await Promise.all([allUsers(token), groupTeams(token)]);

  const summary = { total: users.length, created: 0, updated: 0, deactivated: 0, at: new Date().toISOString() };

  for (const user of users) {
    const email = emailOf(user);
    if (!email) continue;
    const name = String(user.displayName || email).trim();
    const enabled = user.accountEnabled !== false;

    let teamId = null;
    for (const [groupName, info] of groupTeamsMap) {
      if (info.ids.has(user.id)) {
        teamId = info.teamId;
        break;
      }
    }
    if (teamId == null && env.AD_DEFAULT_TEAM_ID) teamId = Number(env.AD_DEFAULT_TEAM_ID);
    const departmentId = departmentIdOf(user);

    const existing = members.byAdId(user.id) || members.byEmail(email);
    if (existing) {
      const patch = { name, ad_object_id: user.id, active: enabled ? 1 : 0 };
      // Manuel teamplacering bevares, medmindre AD skal have sidste ord.
      if (teamId != null && (env.AD_TEAM_OVERRIDE === '1' || !existing.team_id)) patch.team_id = teamId;
      if (departmentId != null && (env.AD_TEAM_OVERRIDE === '1' || !existing.department_id)) {
        patch.department_id = departmentId;
      }
      members.update(existing.id, patch);
      summary.updated += 1;
      if (!enabled && existing.active) summary.deactivated += 1;
      continue;
    }

    const created = members.create({
      email,
      name,
      department_id: departmentId,
      team_id: teamId,
      role: 'member',
    });
    members.update(created.id, { ad_object_id: user.id, active: enabled ? 1 : 0 });
    summary.created += 1;
    if (!enabled) summary.deactivated += 1;
  }

  settings.set('ad_last_sync', JSON.stringify(summary));
  return summary;
}

/* Kør som selvstændigt script: node scripts/ad-sync.js */
if (process.argv[1] && process.argv[1].endsWith('ad-sync.js')) {
  syncFromAD()
    .then((summary) => {
      console.log('AD-import gennemført:', summary);
      process.exit(0);
    })
    .catch((err) => {
      console.error('AD-import mislykkedes:', err.message);
      process.exit(1);
    });
}
