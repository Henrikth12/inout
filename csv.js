// CSV — læsning og skrivning af medarbejderlister.
// Kun Node's indbyggede moduler; ingen npm-afhængigheder.
//
// Skilletegnet findes automatisk, så både dansk Excel (semikolon)
// og almindelige CSV-filer (komma) kan læses.

const CANDIDATES = [';', ',', '\t'];

/** Første logiske linje — tekst indtil et linjeskift uden for citattegn. */
function firstLogicalLine(text) {
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '"') {
      if (inQuotes && text[i + 1] === '"') {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (!inQuotes && (ch === '\n' || ch === '\r')) return text.slice(0, i);
  }
  return text;
}

/** Finder det skilletegn, der optræder flest gange i overskriftsrækken. */
export function detectSeparator(text) {
  const line = firstLogicalLine(String(text ?? '').replace(/^\uFEFF/, ''));
  let best = ';';
  let bestCount = 0;
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i += 1;
        continue;
      }
      inQuotes = !inQuotes;
      continue;
    }
    if (inQuotes || !CANDIDATES.includes(ch)) continue;
    const count = line.split(ch).length - 1;
    if (count > bestCount) {
      best = ch;
      bestCount = count;
    }
  }
  return bestCount ? best : ';';
}

/**
 * Læser en CSV-tekst til et array af rækker.
 * Håndterer citattegn, dobbelte citattegn, linjeskift i felter og BOM.
 */
export function parseCsv(text, separator) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const sep = separator || detectSeparator(src);
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  let i = 0;

  const pushField = () => {
    row.push(field);
    field = '';
  };
  const pushRow = () => {
    pushField();
    rows.push(row);
    row = [];
  };

  while (i < src.length) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        quoted = false;
        i += 1;
        continue;
      }
      field += ch;
      i += 1;
      continue;
    }
    if (ch === '"' && field === '') {
      quoted = true;
      i += 1;
      continue;
    }
    if (ch === sep) {
      pushField();
      i += 1;
      continue;
    }
    if (ch === '\r') {
      i += 1;
      continue;
    }
    if (ch === '\n') {
      pushRow();
      i += 1;
      continue;
    }
    field += ch;
    i += 1;
  }
  if (field !== '' || row.length) pushRow();

  // tomme rækker springes over
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));
}

/** Et felt skal i anførselstegn, hvis det indeholder skilletegn, tegn eller linjeskift. */
export function csvField(value, separator) {
  const text = value == null ? '' : String(value);
  if (text.includes('"') || text.includes('\n') || text.includes('\r') || text.includes(separator)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Samler rækker til CSV-tekst med CRLF, så Excel er glad. */
export function toCsv(rows, separator = ';') {
  return rows.map((row) => row.map((cell) => csvField(cell, separator)).join(separator)).join('\r\n');
}
