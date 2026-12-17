// In/Out — tastaturgenveje.
//
// Der er 10 pladser. Hver pladser binder en tastekombination til en handling:
//   toggle          → tjek ind / ud
//   default-status  → sæt min standardstatus
//   status          → sæt en bestemt status
//
// Der er to niveauer: en standard for hele appen (administratoren sætter den)
// og en personlig overskrivning (hver bruger kan selv ændre). Den personlige
// vinder, når den findes.

import { settings } from './db.js';

export const SLOT_COUNT = 10;

export const ACTIONS = {
  NONE: 'none',
  TOGGLE: 'toggle',
  DEFAULT_STATUS: 'default-status',
  STATUS: 'status',
};

export const ACTION_LABELS = {
  [ACTIONS.NONE]: 'Ikke sat',
  [ACTIONS.TOGGLE]: 'Tjek ind / ud',
  [ACTIONS.DEFAULT_STATUS]: 'Min standardstatus',
  [ACTIONS.STATUS]: 'Sæt status',
};

const GLOBAL_KEY = 'shortcuts:global';
const userKey = (memberId) => `shortcuts:user:${memberId}`;

/**
 * Standardopsætningen. F12 og F2 tjekker ind/ud — F2 er der, fordi nogle
 * browsere bruger F12 til udviklerværktøjet. Skift+F12 sætter standardstatus.
 */
export function defaultSlots() {
  const slots = [];
  slots.push({ key: 'F12', action: ACTIONS.TOGGLE, status_id: null });
  slots.push({ key: 'F2', action: ACTIONS.TOGGLE, status_id: null });
  slots.push({ key: 'Shift+F12', action: ACTIONS.DEFAULT_STATUS, status_id: null });
  while (slots.length < SLOT_COUNT) slots.push({ key: '', action: ACTIONS.NONE, status_id: null });
  return slots;
}

/**
 * Renser de gemte pladser.
 *
 * Kaster en fejl, hvis to pladser bruger den samme tast — ellers ville den
 * ene genvej aldrig nå at køre, og det ville være svært at finde fejlen.
 */
export function cleanSlots(raw) {
  const list = Array.isArray(raw) ? raw : [];
  const slots = [];
  const used = new Map();
  for (let i = 0; i < SLOT_COUNT; i += 1) {
    const slot = list[i] || {};
    const key = String(slot.key || '').trim();
    let action = String(slot.action || ACTIONS.NONE);
    if (!Object.values(ACTIONS).includes(action)) action = ACTIONS.NONE;
    const rawId = Number(slot.status_id);
    const statusId = Number.isFinite(rawId) && rawId > 0 ? rawId : null;
    if (!key) {
      slots.push({ key: '', action: ACTIONS.NONE, status_id: null });
      continue;
    }
    if (used.has(key)) {
      throw new Error(`Tasten ${key} er brugt to gange.`);
    }
    used.set(key, i);
    slots.push({
      key,
      action: action === ACTIONS.NONE ? ACTIONS.TOGGLE : action,
      status_id: action === ACTIONS.STATUS ? statusId : null,
    });
  }
  return slots;
}

function parse(raw) {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw);
    if (!Array.isArray(data)) return null;
    return cleanSlots(data);
  } catch {
    return null;
  }
}

/** Appens standard — den alle har, indtil en bruger selv ændrer. */
export function globalSlots() {
  return parse(settings.get(GLOBAL_KEY, null)) || defaultSlots();
}

/** Den enkelte brugers egne pladser, eller null hvis brugeren ikke har ændret. */
export function userSlots(memberId) {
  return parse(settings.get(userKey(memberId), null));
}

/** De pladser, der gælder for en bruger: egne, ellers appens standard. */
export function effectiveSlots(memberId) {
  return userSlots(memberId) || globalSlots();
}

export function saveGlobalSlots(slots) {
  const clean = cleanSlots(slots);
  settings.set(GLOBAL_KEY, JSON.stringify(clean));
  return clean;
}

export function saveUserSlots(memberId, slots) {
  const clean = cleanSlots(slots);
  settings.set(userKey(memberId), JSON.stringify(clean));
  return clean;
}

/** Brugeren går tilbage til appens standard. */
export function resetUserSlots(memberId) {
  settings.remove(userKey(memberId));
  return globalSlots();
}
