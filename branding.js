// In/Out — branding.
//
// Appen skal kunne bruges af en hvilken som helst organisation, så navne,
// accentfarve og logo er indstillinger — ikke noget der er baget ind i koden.
//
// Alt gemmes i settings-tabellen, og der er ingen persondata i det.

import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import { DATA_DIR, settings } from './db.js';

/** Standardværdier — en tom organisation, der kan sættes op i et par klik. */
export const DEFAULT_BRANDING = {
  orgName: 'Min Organisation',
  unitName: 'Min Afdeling',
  accent: '#77b8d8',
};

/** Moduler, der kan slås fra. Rækkefølgen bruges i admin. */
export const MODULE_KEYS = ['kalender', 'ressourcer', 'beskeder'];

export const MODULE_LABELS = {
  kalender: 'Kalender',
  ressourcer: 'Ressourcer',
  beskeder: 'Beskeder',
};

const BRANDING_DIR = join(DATA_DIR, 'branding');

/** Hvilken fil der er uploadet som logo (kun filnavnet gemmes). */
function logoSetting() {
  return String(settings.get('brand_logo', '') || '');
}

/** Er der uploadet et logo? */
export function hasLogo() {
  const file = logoSetting();
  return Boolean(file) && existsSync(join(BRANDING_DIR, file));
}

/** Stien til logofilen, eller null. */
export function logoPath() {
  const file = logoSetting();
  if (!file) return null;
  const full = join(BRANDING_DIR, file);
  return existsSync(full) ? full : null;
}

/** Alt branding — bruges af både den offentlige rute og admin. */
export function getBranding() {
  const logo = logoPath();
  return {
    orgName: String(settings.get('brand_org_name', DEFAULT_BRANDING.orgName)),
    unitName: String(settings.get('brand_unit_name', DEFAULT_BRANDING.unitName)),
    accent: String(settings.get('brand_accent', DEFAULT_BRANDING.accent)),
    logoUrl: logo ? `/api/branding/logo?v=${settings.get('brand_logo_at', '0')}` : null,
    modules: getModules(),
  };
}

/**
 * Gemmer branding. Kun de nævnte felter — ingen andre settings kan
 * overskrives herfra.
 */
export function setBranding(patch = {}) {
  if (patch.orgName !== undefined) {
    const value = String(patch.orgName).trim().slice(0, 80);
    settings.set('brand_org_name', value || DEFAULT_BRANDING.orgName);
  }
  if (patch.unitName !== undefined) {
    const value = String(patch.unitName).trim().slice(0, 80);
    settings.set('brand_unit_name', value || DEFAULT_BRANDING.unitName);
  }
  if (patch.accent !== undefined) {
    const value = String(patch.accent).trim();
    if (!/^#[0-9a-fA-F]{6}$/.test(value)) return { error: 'Ugyldig farve.' };
    settings.set('brand_accent', value);
  }
  return { branding: getBranding() };
}

/** Hvilke moduler der er slået til. Alle er til som standard. */
export function getModules() {
  const out = {};
  for (const key of MODULE_KEYS) out[key] = settings.getBool(`module_${key}`, true);
  return out;
}

/** Slår et modul til eller fra. */
export function setModule(key, enabled) {
  if (!MODULE_KEYS.includes(key)) return { error: 'Ukendt modul.' };
  settings.set(`module_${key}`, enabled ? '1' : '0');
  return { modules: getModules() };
}

/** Er et modul slået til? */
export function moduleOn(key) {
  return settings.getBool(`module_${key}`, true);
}

/* --------------------------------------------------------------- logo-upload */

const ALLOWED = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const MAX_LOGO_BYTES = 1024 * 1024;

/**
 * Gemmer et uploadet logo.
 *
 * SVG accepteres ikke: et billede med indlejret script kan køre kode i
 * browseren, når det åbnes direkte. PNG, JPEG, WebP og GIF er alle passive.
 */
export function saveLogo(dataUrl) {
  const match = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=]+)$/i.exec(String(dataUrl || '').trim());
  if (!match) return { error: 'Filen kunne ikke læses.' };
  const mime = match[1].toLowerCase();
  const ext = ALLOWED[mime];
  if (!ext) return { error: 'Billedet skal være PNG, JPEG, WebP eller GIF.' };

  let buffer;
  try {
    buffer = Buffer.from(match[2], 'base64');
  } catch {
    return { error: 'Filen kunne ikke læses.' };
  }
  if (!buffer.length) return { error: 'Filen er tom.' };
  if (buffer.length > MAX_LOGO_BYTES) return { error: 'Logoet må højst være 1 MB.' };

  // Tjek at filen faktisk er et billede — ikke en tekstfil med en billede-endelse.
  if (!looksLikeImage(buffer, mime)) return { error: 'Filen er ikke et gyldigt billede.' };

  mkdirSync(BRANDING_DIR, { recursive: true });
  const old = logoSetting();
  if (old) {
    try {
      rmSync(join(BRANDING_DIR, old), { force: true });
    } catch {
      /* den gamle fil kan blive liggende — det er harmløst */
    }
  }
  const name = `logo.${ext}`;
  writeFileSync(join(BRANDING_DIR, name), buffer);
  settings.set('brand_logo', name);
  settings.set('brand_logo_at', String(Date.now()));
  return { branding: getBranding() };
}

/** Fjerner logoet igen. */
export function removeLogo() {
  const old = logoSetting();
  if (old) {
    try {
      rmSync(join(BRANDING_DIR, old), { force: true });
    } catch {
      /* ignoreres */
    }
  }
  settings.remove('brand_logo');
  settings.remove('brand_logo_at');
  return { branding: getBranding() };
}

/** Genkender billeder på deres signatur — ikke på deres endelse. */
function looksLikeImage(buffer, mime) {
  if (mime === 'image/png') return buffer.length > 8 && buffer.subarray(1, 4).toString('latin1') === 'PNG';
  if (mime === 'image/jpeg') return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mime === 'image/gif') return buffer.subarray(0, 3).toString('latin1') === 'GIF';
  if (mime === 'image/webp') {
    return buffer.subarray(0, 4).toString('latin1') === 'RIFF' && buffer.subarray(8, 12).toString('latin1') === 'WEBP';
  }
  return false;
}
