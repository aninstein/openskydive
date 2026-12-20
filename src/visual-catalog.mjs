// The catalogue contains only task identifiers and numeric run summaries.
// Calibration files are authoritative. The catalogue never supplies input.
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { readdirSync, lstatSync, openSync, closeSync, constants } from 'node:fs'

export function catalog(dir, use) {
  const path = join(dir, 'catalog.sqlite')
  const fd = openSync(
    path,
    constants.O_RDWR | constants.O_CREAT | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    0o600,
  )
  closeSync(fd)
  const st = lstatSync(path)
  if (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || st.mode & 0o077)
    throw Error('Unsafe executor catalogue')
  const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite')
  const db = new DatabaseSync(path)
  try {
    db.exec(`PRAGMA busy_timeout=3000;
      PRAGMA trusted_schema=OFF;
      CREATE TABLE IF NOT EXISTS profiles(name TEXT PRIMARY KEY, created INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS ordered_profiles ON profiles(created DESC);
      CREATE TABLE IF NOT EXISTS trials(id TEXT PRIMARY KEY, name TEXT NOT NULL, scope TEXT NOT NULL,
        created INTEGER NOT NULL, mode TEXT NOT NULL, score INTEGER, completed INTEGER,
        stale INTEGER, adjusted INTEGER, interrupted INTEGER, duration INTEGER);
      CREATE INDEX IF NOT EXISTS history ON trials(name,scope,created DESC);`)
    const index = db.prepare('INSERT OR IGNORE INTO profiles VALUES (?,?)')
    // Import pre-catalogue profiles once, without editing or executing them.
    if (!db.prepare('PRAGMA user_version').get().user_version) {
      db.exec('BEGIN IMMEDIATE')
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        if (entry.isFile() && /^[a-z0-9][a-z0-9_-]{0,47}\.json$/.test(entry.name))
          index.run(entry.name.slice(0, -5), Math.trunc(lstatSync(join(dir, entry.name)).mtimeMs))
      }
      db.exec('PRAGMA user_version=1; COMMIT')
    }
    return use(db)
  } finally {
    db.close()
  }
}
