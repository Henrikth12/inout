// In/Out — afsendelse af mail.
//
// Bruges, når en medarbejder har glemt sin adgangskode: appen sender en
// 6-cifret kode til mailadressen.
//
// Der bruges kun Node's indbyggede moduler — ingen npm-pakker.
//
// To transports:
//   smtp  — en almindelig mailkonto (fx cPanel) over STARTTLS
//   graph — Microsoft Graph, når afdelingen bruger Microsoft 365
//
// Valget styres af INOUT_MAIL_TRANSPORT. Er den ikke sat, vælges SMTP, hvis
// SMTP-værdierne findes, ellers Graph, hvis Graph-værdierne findes.
//
// Miljøvariabler:
//   INOUT_MAIL_TRANSPORT   "smtp" eller "graph" (valgfrit)
//   INOUT_MAIL_FROM        Afsenderadresse, fx no-reply@example.com (påkrævet)
//   INOUT_SMTP_HOST        fx mail.example.com
//   INOUT_SMTP_PORT        587 (STARTTLS) eller 465 (TLS direkte)
//   INOUT_SMTP_SECURE      "1" = krypteret direkte (port 465)
//   INOUT_SMTP_USER        Bruger navn på mailkontoen
//   INOUT_SMTP_PASSWORD    Adgangskode til mailkontoen
//   AD_TENANT_ID           Graph: tenant-id
//   AD_CLIENT_ID           Graph: client-id
//   AD_CLIENT_SECRET       Graph: secret
//   INOUT_APP_URL          Det offentlige adresse, linket i mailen skal pege på

import net from 'node:net';
import tls from 'node:tls';

const env = process.env;
const GRAPH = 'https://graph.microsoft.com/v1.0';
const LOGIN = 'https://login.microsoftonline.com';

const SMTP_VARS = ['INOUT_SMTP_HOST', 'INOUT_SMTP_USER', 'INOUT_SMTP_PASSWORD'];
const GRAPH_VARS = ['AD_TENANT_ID', 'AD_CLIENT_ID', 'AD_CLIENT_SECRET'];

/** Hvilken transport er konfigureret, og hvad mangler der? */
export function mailStatus() {
  const smtpMissing = SMTP_VARS.filter((key) => !env[key]);
  const graphMissing = GRAPH_VARS.filter((key) => !env[key]);
  const explicit = String(env.INOUT_MAIL_TRANSPORT || '').trim().toLowerCase();

  let transport = explicit;
  if (!transport) {
    if (smtpMissing.length === 0) transport = 'smtp';
    else if (graphMissing.length === 0) transport = 'graph';
  }

  let missing = [];
  if (transport === 'smtp') missing = smtpMissing;
  else if (transport === 'graph') missing = graphMissing;
  else missing = [...smtpMissing, ...graphMissing];

  if (!env.INOUT_MAIL_FROM) missing = [...missing, 'INOUT_MAIL_FROM'];

  return {
    transport: transport || null,
    configured: Boolean(transport) && missing.length === 0,
    missing,
    from: env.INOUT_MAIL_FROM || null,
  };
}

/* ─────────────────────────────── SMTP ─────────────────────────────── */

/**
 * En lille SMTP-klient. Den taler STARTTLS og AUTH LOGIN — det er, hvad
 * cPanel-mailservere svarer på. Ingen npm-pakker nødvendige.
 */
class Smtp {
  constructor(socket) {
    this.socket = socket;
    this.buffer = '';
    this.waiter = null;
    this.dead = false;

    socket.setEncoding('utf8');
    socket.on('data', (chunk) => {
      this.buffer += chunk;
      this.flush();
    });
    socket.on('error', (err) => this.fail(err));
    socket.on('close', () => this.fail(new Error('SMTP-forbindelsen blev lukket.')));
  }

  /** Samler et svar, der kan bestå af flere linjer ("250-…\r\n250 …"). */
  flush() {
    if (!this.waiter) return;
    const match = /^(?:\d{3}-[^\r\n]*\r?\n)*\d{3} [^\r\n]*\r?\n/.exec(this.buffer);
    if (!match) return;
    const raw = match[0];
    this.buffer = this.buffer.slice(raw.length);
    const code = Number(raw.slice(0, 3));
    const text = raw
      .split(/\r?\n/)
      .filter((line) => line.length > 3)
      .map((line) => line.slice(4))
      .join(' ');
    const waiter = this.waiter;
    this.waiter = null;
    if (code >= 400) waiter.reject(new Error(`SMTP ${code}: ${text}`));
    else waiter.resolve({ code, text });
  }

  expect() {
    return new Promise((resolve, reject) => {
      this.waiter = { resolve, reject };
      this.flush();
    });
  }

  fail(err) {
    this.dead = true;
    if (!this.waiter) return;
    const waiter = this.waiter;
    this.waiter = null;
    waiter.reject(err);
  }

  async command(line) {
    if (this.dead) throw new Error('SMTP-forbindelsen er lukket.');
    this.socket.write(`${line}\r\n`);
    return this.expect();
  }
}

function connectPlain(host, port) {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port });
    socket.once('connect', () => resolve(socket));
    socket.once('error', reject);
  });
}

function connectSecure(host, port) {
  return new Promise((resolve, reject) => {
    const socket = tls.connect({ host, port, servername: host, rejectUnauthorized: false });
    socket.once('secureConnect', () => resolve(socket));
    socket.once('error', reject);
  });
}

/** Skifter en almindelig forbindelse om til TLS (STARTTLS). */
function upgradeToTls(socket, host) {
  return new Promise((resolve, reject) => {
    socket.removeAllListeners('data');
    socket.removeAllListeners('error');
    socket.removeAllListeners('close');
    const secure = tls.connect({ socket, servername: host, rejectUnauthorized: false });
    secure.once('secureConnect', () => resolve(secure));
    secure.once('error', reject);
  });
}

/** Dot-stuffing: en linje, der kun er et punkt, skal escapes i mailteksten. */
function dotStuff(text) {
  return String(text).replace(/\r?\n/g, '\r\n').replace(/^\./gm, '..');
}

function encodeHeader(value) {
  const text = String(value || '');
  // ASCII går direkte igennem; resten kodes som base64 (RFC 2047).
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7E]*$/.test(text)) return text;
  return `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

async function sendWithSmtp(message) {
  const host = env.INOUT_SMTP_HOST;
  const port = Number(env.INOUT_SMTP_PORT || 587);
  const secure = env.INOUT_SMTP_SECURE === '1' || port === 465;

  let socket = secure ? await connectSecure(host, port) : await connectPlain(host, port);
  let smtp = new Smtp(socket);

  try {
    await smtp.expect(); // hilsen fra serveren (220)

    let hello = await smtp.command('EHLO inout.local');
    if (hello.code !== 250) hello = await smtp.command('HELO inout.local');
    if (hello.code !== 250) throw new Error(`SMTP ${hello.code}: ${hello.text}`);

    if (!secure && /STARTTLS/i.test(hello.text)) {
      const go = await smtp.command('STARTTLS');
      if (go.code !== 220) throw new Error(`STARTTLS afvist: ${go.text}`);
      socket = await upgradeToTls(socket, host);
      smtp = new Smtp(socket);
      const again = await smtp.command('EHLO inout.local');
      if (again.code !== 250) throw new Error(`SMTP ${again.code}: ${again.text}`);
      hello = again;
    }

    if (env.INOUT_SMTP_USER) {
      if (/AUTH[^\n]*LOGIN/i.test(hello.text) || /AUTH LOGIN/i.test(hello.text)) {
        await smtp.command('AUTH LOGIN');
        await smtp.command(Buffer.from(env.INOUT_SMTP_USER, 'utf8').toString('base64'));
        const done = await smtp.command(Buffer.from(env.INOUT_SMTP_PASSWORD, 'utf8').toString('base64'));
        if (done.code !== 235) throw new Error(`Login mislykkedes: ${done.text}`);
      } else if (/AUTH[^\n]*PLAIN/i.test(hello.text)) {
        const raw = `\0${env.INOUT_SMTP_USER}\0${env.INOUT_SMTP_PASSWORD}`;
        const done = await smtp.command(`AUTH PLAIN ${Buffer.from(raw, 'utf8').toString('base64')}`);
        if (done.code !== 235) throw new Error(`Login mislykkedes: ${done.text}`);
      } else {
        throw new Error('Serveren understøtter ikke AUTH LOGIN.');
      }
    }

    await smtp.command(`MAIL FROM:<${env.INOUT_MAIL_FROM}>`);
    await smtp.command(`RCPT TO:<${message.to}>`);
    const data = await smtp.command('DATA');
    if (data.code !== 354) throw new Error(`DATA afvist: ${data.text}`);

    const body = [
      `From: ${encodeHeader(message.fromName || 'In/Out')} <${env.INOUT_MAIL_FROM}>`,
      `To: ${message.to}`,
      `Subject: ${encodeHeader(message.subject)}`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      'Content-Transfer-Encoding: 8bit',
      '',
      dotStuff(message.text),
      '.',
    ].join('\r\n');

    socket.write(`${body}\r\n`);
    const sent = await smtp.expect();
    if (sent.code !== 250) throw new Error(`Serveren afviste mailen: ${sent.text}`);

    await smtp.command('QUIT');
    return { transport: 'smtp', to: message.to };
  } finally {
    try {
      socket.destroy();
    } catch {
      /* forbindelsen er allerede lukket */
    }
  }
}

/* ─────────────────────────────── Graph ─────────────────────────────── */

async function graphToken() {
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

async function sendWithGraph(message) {
  const token = await graphToken();
  const res = await fetch(`${GRAPH}/users/${encodeURIComponent(env.INOUT_MAIL_FROM)}/sendMail`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      message: {
        subject: message.subject,
        body: { contentType: 'Text', content: message.text },
        toRecipients: [{ emailAddress: { address: message.to } }],
      },
      saveToSentItems: false,
    }),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Graph ${res.status}: ${detail.slice(0, 200)}`);
  }
  return { transport: 'graph', to: message.to };
}

/* ───────────────────────────────afsend ─────────────────────────────── */

/**
 * Sender en mail. Kaster, hvis transporten ikke er konfigureret eller
 * serveren afviser mailen.
 */
export async function sendMail(message) {
  const status = mailStatus();
  if (!status.configured) {
    throw new Error(`Mail er ikke konfigureret. Mangler: ${status.missing.join(', ')}`);
  }
  if (status.transport === 'graph') return sendWithGraph(message);
  return sendWithSmtp(message);
}
