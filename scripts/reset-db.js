/**
 * Deletes the local SQLite database so the portal starts clean on next launch.
 *
 *   npm run reset
 */
try { process.loadEnvFile(); } catch (_) { /* optional .env */ }
const fs = require('fs');
const path = require('path');

const dbPath = path.resolve(process.env.DB_PATH || path.join(__dirname, '..', 'data', 'unified.db'));
let removed = 0;

for (const suffix of ['', '-shm', '-wal']) {
  const target = dbPath + suffix;
  if (fs.existsSync(target)) {
    fs.unlinkSync(target);
    removed++;
  }
}

console.log(removed ? `Removed ${removed} database file(s) at ${dbPath}.` : `No database found at ${dbPath}.`);
