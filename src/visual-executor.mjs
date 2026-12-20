// Decode old visual calibration files for explicit history queries only.
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { constants, openSync, closeSync, fstatSync, lstatSync, mkdirSync, readFileSync } from 'node:fs'
import { catalog } from './visual-catalog.mjs'

const pattern = '^[a-z0-9][a-z0-9_-]{0,47}$'
export const executorField = (description) => ({ type: 'string', pattern, maxLength: 48, description })
export function validName(name) {
  return typeof name === 'string' && new RegExp(pattern).test(name)
}

export function storage(name, home) {
  if (!validName(name)) throw Error('Invalid visual executor name')
  const root = join(home, '.openskydive')
  const dir = join(root, 'executors')
  for (const path of [root, dir]) {
    try {
      mkdirSync(path, { mode: 0o700 })
    } catch (e) {
      if (e.code !== 'EEXIST') throw e
    }
    const stat = lstatSync(path)
    if (!stat.isDirectory() || stat.uid !== process.getuid() || stat.mode & 0o077)
      throw Error('Expected private visual executor directory')
  }
  return join(dir, name + '.json')
}

export function empty() {
  return {
    badges: 0,
    iconCount: 0,
    heightSum: 0,
    textCues: 0,
    inferred: 0,
    samples: 0,
    recovered: 0,
    maxShift: 0,
    matched: 0,
    scaleSum: 0,
    scaleSquares: 0,
    traces: 0,
    interrupted: 0,
    holds: 0,
  }
}
export function load(path, key) {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.uid !== process.getuid() || st.size > 4096 || st.mode & 0o077 || st.nlink !== 1)
      throw Error('Unsafe visual executor file')
    const record = JSON.parse(readFileSync(fd, 'utf8'))
    if (
      ![1, 2].includes(record?.version) ||
      !/^[a-f0-9]{64}$/.test(record.scope) ||
      (key && record.scope !== key)
    )
      throw Error('Visual executor does not match this URL and plan')
    const stats = empty()
    for (const field of Object.keys(stats)) {
      const limit =
        field === 'heightSum'
          ? 192000
          : field === 'scaleSum'
            ? 42000
            : field === 'scaleSquares'
              ? 5880000
              : 300
      const n =
        record.observed?.[field] ??
        (['badges', 'iconCount', 'heightSum', 'textCues', 'inferred'].includes(field)
          ? 0
          : record.version === 1 && ['matched', 'scaleSum', 'scaleSquares'].includes(field)
            ? 0
            : undefined)
      if (!Number.isInteger(n) || n < 0 || n > limit) throw Error('Invalid visual executor observations')
      stats[field] = n
    }
    if (
      stats.badges > stats.samples ||
      stats.heightSum > stats.iconCount * 640 ||
      stats.recovered > stats.samples ||
      stats.maxShift > 6 ||
      stats.interrupted > stats.traces
    )
      throw Error('Invalid visual executor observations')
    const base =
      Number.isInteger(record.dragMs) && record.dragMs >= 150 && record.dragMs <= 3000 ? record.dragMs : 550
    const parent = validName(record.parent) ? record.parent : undefined
    const policy = fit(stats, base)
    if (record.version === 2 && record.scalePrior && parent) {
      const { mean, count } = record.scalePrior
      if (
        !Number.isInteger(mean) ||
        mean < 64 ||
        mean > 136 ||
        !Number.isInteger(count) ||
        count < 1 ||
        count > 3
      )
        throw Error('Invalid executor prior')
      Object.assign(policy, withPrior(stats, base, { mean, count }))
    }
    return { version: record.version, scope: record.scope, stats, parent, policy }
  } finally {
    closeSync(fd)
  }
}

// A conservative search radius from measured displacement. Do not lower the
// similarity gate. Slow and stabilize releases only with visible negative feedback.
export function fit(stats, dragMs) {
  const rate = stats.traces ? stats.interrupted / stats.traces : 0
  const mean = stats.scaleSum / stats.matched
  const spread = Math.sqrt(Math.max(0, stats.scaleSquares / stats.matched - mean * mean))
  return {
    ...(stats.matched >= 3 && mean >= 64 && mean <= 136 && spread <= 12
      ? { scalePct: Math.round(mean), tolerancePct: Math.min(12, Math.ceil(2 * spread) + 3) }
      : {}),
    ...(stats.badges >= 2 ? { badge: true } : {}),
    ...(stats.textCues && stats.iconCount >= 3 && stats.heightSum >= stats.iconCount * 6
      ? { cueHeight: Math.round(stats.heightSum / stats.iconCount) }
      : {}),
    shift: stats.recovered ? Math.min(6, stats.maxShift + 1) : 0,
    dragMs: Math.min(3000, Math.round(dragMs * (1 + 0.6 * rate))),
    settleMs: Math.round(100 * rate),
  }
}

// Require fresh agreement before carrying over any old calibration. At most
// three old samples may help estimate scale. Relearn timing and shifts locally.
export function withPrior(stats, dragMs, prior) {
  const pooled = {
    ...stats,
    matched: stats.matched + prior.count,
    scaleSum: stats.scaleSum + prior.count * prior.mean,
    scaleSquares: stats.scaleSquares + prior.count * prior.mean ** 2,
  }
  return fit(pooled, dragMs)
}
export function findExecutors(prefix = '', home = homedir()) {
  if (prefix && !validName(prefix)) throw Error('Invalid executor prefix')
  const dir = dirname(storage('catalog', home))
  return catalog(dir, (db) => {
    const rows = prefix
      ? db
          .prepare('SELECT * FROM profiles WHERE name GLOB ? ORDER BY created DESC LIMIT 25')
          .all(prefix + '*')
      : db.prepare('SELECT * FROM profiles ORDER BY created DESC LIMIT 25').all()
    const history = db.prepare('SELECT * FROM trials WHERE name=? AND scope=? ORDER BY created DESC LIMIT 10')
    const versions = []
    for (const { name, created } of rows) {
      if (!validName(name)) continue
      let entry
      try {
        entry = load(storage(name, home))
      } catch (e) {
        if (e.code === 'ENOENT') continue
        throw e
      }
      const { stats, scope, policy, parent, version } = entry
      versions.push({
        name,
        created,
        parent,
        version,
        observed: stats,
        policy,
        trials: history.all(name, scope).map(({ scope, name, ...run }) => run),
      })
    }
    return {
      general: { actions: ['match', 'trace', 'hold'], repeat: 1, intervalMs: 600, dragMs: 550 },
      versions,
    }
  })
}
