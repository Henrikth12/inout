// Nulstiller databasen (sletter db-filerne).
import { rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dataDir = join(root, 'data');

for (const file of ['inout.db', 'inout.db-wal', 'inout.db-shm']) {
  const path = join(dataDir, file);
  if (existsSync(path)) {
    rmSync(path);
    console.log(`Slet: ${file}`);
  }
}
console.log('Databasen er nulstillet. Kør "npm run seed" for at fylde den igen.');
