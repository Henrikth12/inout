// In/Out — statusfarver.
//
// Der er 20 faste farver. Alle er mørke nok til, at hvid tekst kan stå på
// dem — så en statusknap aldrig bliver ulæselig. Administratoren vælger
// blandt dem i stedet for at blande sig selv.
//
// Farvernes tekstfarve findes alligevel ud fra kontrasten, så gamle statusser
// med en lys farve (fx fra en tidligere import) også er læsbare.

export const STATUS_COLORS = [
  { value: '#1d4ed8', label: 'Blå' },
  { value: '#1e40af', label: 'Dyb blå' },
  { value: '#4338ca', label: 'Indigo' },
  { value: '#6d28d9', label: 'Lilla' },
  { value: '#7e22ce', label: 'Violet' },
  { value: '#a21caf', label: 'Magenta' },
  { value: '#be185d', label: 'Rosa' },
  { value: '#b91c1c', label: 'Rød' },
  { value: '#c2410c', label: 'Orange' },
  { value: '#b45309', label: 'Rav' },
  { value: '#a16207', label: 'Olie' },
  { value: '#4d7c0f', label: 'Grøn olie' },
  { value: '#15803d', label: 'Grøn' },
  { value: '#047857', label: 'Smaragd' },
  { value: '#0f766e', label: 'Teal' },
  { value: '#0e7490', label: 'Cyan' },
  { value: '#0c4a6e', label: 'Dyb cyan' },
  { value: '#334155', label: 'Slate' },
  { value: '#57534e', label: 'Grå' },
  { value: '#3f3f46', label: 'Zink' },
];

/** Standardfarven for en ny status. */
export const DEFAULT_STATUS_COLOR = '#1d4ed8';

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isHexColor(value) {
  return HEX.test(String(value || '').trim());
}

/** Findes farven i paletten? */
export function isPaletteColor(value) {
  const hex = String(value || '').trim().toLowerCase();
  return STATUS_COLORS.some((color) => color.value === hex);
}

/** Hvid eller sort tekst — alt efter hvor mørk baggrundsfarven er. */
export function textOn(hex) {
  const match = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!match) return '#ffffff';
  const digits = match[1];
  const r = parseInt(digits.slice(0, 2), 16);
  const g = parseInt(digits.slice(2, 4), 16);
  const b = parseInt(digits.slice(4, 6), 16);
  const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
  return lum > 0.55 ? '#0b1220' : '#ffffff';
}
