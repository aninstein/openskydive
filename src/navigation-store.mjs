// Private navigation records stay on this machine.
// All local identifiers are digests. The only plaintext paths are action tokens.
import { homedir } from 'node:os'
import { join } from 'node:path'
import { closeSync, constants, lstatSync, mkdirSync, openSync } from 'node:fs'
import { fingerprint, publicPlan, official, universal } from './navigation-library.mjs'

export function enabled() {
  return process.env.OPENSKYDIVE_NO_MEMORY !== '1' && process.env.OPENSKYDIVE_NO_LOG !== '1'
}
export function openStore(home, readOnly) {
  const root = join(home, '.openskydive')
  const dir = join(root, 'strategies')
  const path = join(dir, 'navigation.sqlite')
  for (const folder of [root, dir]) {
    if (!readOnly) mkdirSync(folder, { mode: 0o700, recursive: true })
    const st = lstatSync(folder, { throwIfNoEntry: false })
    if (!st && readOnly) return
    if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077)
      throw Error('Unsafe navigation directory')
  }
  for (const file of [path, path + '-journal', path + '-wal', path + '-shm']) {
    const st = lstatSync(file, { throwIfNoEntry: false })
    if (!st && readOnly && file === path) return
    if (st && (!st.isFile() || st.nlink !== 1 || st.uid !== process.getuid() || st.mode & 0o077))
      throw Error('Unsafe navigation file')
  }
  if (!readOnly) closeSync(openSync(path, constants.O_CREAT | constants.O_NOFOLLOW | constants.O_RDWR, 0o600))
  const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
  const db = new DatabaseSync(path, { readOnly })
  try {
    db.exec('PRAGMA busy_timeout=80; PRAGMA trusted_schema=OFF')
    if (!readOnly)
      db.exec(`
      CREATE TABLE IF NOT EXISTS routes(
        scope TEXT, kind TEXT, plan TEXT, app TEXT, command TEXT, steps TEXT,
        environment TEXT, wins INTEGER, failures INTEGER, learned INTEGER, reused INTEGER,
        blocked INTEGER, updated INTEGER, PRIMARY KEY(scope,plan));
      CREATE INDEX IF NOT EXISTS navigation_plan ON routes(plan);
    `)
    return db
  } catch (error) {
    db.close()
    throw error
  }
}

export function localRoutes(scope, home = homedir()) {
  const db = openStore(home, true)
  try {
    return db?.prepare('SELECT * FROM routes WHERE scope=? ORDER BY updated DESC').all(scope) ?? []
  } finally {
    db?.close()
  }
}

export function recordRoute({ scope, kind, app, command, steps, environment }, event, home = homedir()) {
  if (!enabled()) return
  const plan = fingerprint({ app, command, steps })
  const db = openStore(home, false)
  try {
    const win = Number(event !== 'failed')
    db.prepare(
      `INSERT INTO routes VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(scope,plan) DO UPDATE SET wins=wins+excluded.wins,
        failures=failures+excluded.failures, blocked=excluded.blocked,
        learned=learned+excluded.learned, reused=reused+excluded.reused, updated=excluded.updated`,
    ).run(
      scope,
      kind,
      plan,
      app,
      command,
      JSON.stringify(steps),
      environment,
      win,
      1 - win,
      Number(event === 'planned'),
      Number(event === 'reused'),
      1 - win,
      Date.now(),
    )
  } finally {
    db.close()
  }
}

// One successful replay after a planner-assisted run in each of two distinct
// environments. A failed replay or a competing path prevents automatic selection.
export function inventory(home = homedir()) {
  const db = openStore(home, true)
  let rows
  try {
    rows = db?.prepare('SELECT * FROM routes ORDER BY updated DESC').all() ?? []
  } finally {
    db?.close()
  }
  const local = { personal: 0, environment: 0, blocked: 0 }
  const groups = new Map()
  for (const row of rows) {
    if (row.blocked) local.blocked++
    if (row.kind !== 'candidate') {
      if (row.kind === 'personal' || row.kind === 'environment') local[row.kind]++
      continue
    }
    const { app, command } = row
    const steps = JSON.parse(row.steps)
    const plan = publicPlan(app, command, steps)
    if (fingerprint(plan) !== row.plan) throw Error('Invalid candidate')
    for (const target of [app, ...(universal.includes(command) ? ['*'] : [])]) {
      const route = publicPlan(target, command, steps)
      const id = fingerprint(route)
      if (!groups.has(id)) groups.set(id, { id, route, wins: 0, failures: 0, reuses: 0, verified: new Set() })
      const item = groups.get(id)
      item.wins += row.wins
      item.failures += row.failures
      item.reuses += row.reused
      if (row.environment && row.learned && row.reused && !row.blocked)
        item.verified.add(target === '*' ? app : row.environment)
    }
  }
  const candidates = [...groups.values()]
    .filter((g) => g.route.app !== '*' || g.verified.size >= 2)
    .map(({ verified, ...item }) => {
      const conflict = [...groups.values()].some(
        (other) =>
          other.id !== item.id &&
          other.route.app === item.route.app &&
          other.route.command === item.route.command &&
          other.wins,
      )
      return {
        ...item,
        environments: verified.size,
        eligible: !conflict && !item.failures && verified.size >= 2,
      }
    })
  const preferred = candidates.filter((item) => item.eligible && item.route.app === '*')
  return {
    local,
    candidates: candidates.filter(
      ({ route }) =>
        route.app === '*' ||
        !preferred.some(
          ({ route: p }) =>
            p.command === route.command && JSON.stringify(p.steps) === JSON.stringify(route.steps),
        ),
    ),
    official,
  }
}
