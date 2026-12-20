// Regression fixture for reading records produced by the retired calibrator.
// Kept outside the distributed CLI/MCP package.
import { createHash, randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { existsSync, linkSync, unlinkSync, writeFileSync } from 'node:fs'
import { trackPatch, inside } from '../../src/visual-targets.mjs'
import { catalog } from '../../src/visual-catalog.mjs'
import { storage, empty, load, fit, withPrior } from '../../src/visual-executor.mjs'
function publish(path, record) {
  const tmp = path + '.' + randomUUID()
  try {
    writeFileSync(tmp, JSON.stringify(record, null, 2) + '\n', { flag: 'wx', mode: 0o600 })
    linkSync(tmp, path) // Only publish complete files, never overwrite a previous run.
  } finally {
    try {
      unlinkSync(tmp)
    } catch (e) {
      if (e.code !== 'ENOENT') throw e
    }
  }
}

export function visualScope(url, plan) {
  const { area, reference, actions, start, until, repeat, intervalMs, dragMs } = plan
  return createHash('sha256')
    .update(
      JSON.stringify([
        new URL(url).href,
        area,
        reference,
        [...actions].sort(),
        start,
        until,
        repeat,
        intervalMs,
        dragMs,
      ]),
    )
    .digest('hex')
}
function learnScale(stats, source) {
  if (!source?.policy.scalePct || !stats.matched) return
  const mean = source.policy.scalePct
  if (Math.abs(stats.scaleSum / stats.matched - mean) > source.policy.tolerancePct) return
  return { mean, count: Math.min(source.stats.matched, 3) }
}

export function recordScore(name, logId, score, home = homedir()) {
  if (!logId || !Number.isInteger(score) || score < 0) return
  catalog(dirname(storage(name, home)), (db) =>
    db.prepare('UPDATE trials SET score=? WHERE name=? AND id=? AND score IS NULL').run(score, name, logId),
  )
}

export function checkNewProfile(name, home = homedir()) {
  if (existsSync(storage(name, home))) throw Error('Visual executor already exists. Use a new learning name.')
}

export function createExecutor(url, plan, home = homedir()) {
  const name = plan.learn ?? plan.executor
  if (!name) return
  const path = storage(name, home)
  const key = visualScope(url, plan)
  if (plan.learn && existsSync(path))
    throw Error('Visual executor already exists. Use executor or a new learning name.')
  const learned = plan.executor ? load(path, key) : undefined
  const source = plan.from ? load(storage(plan.from, home)) : undefined
  const applied = learned?.version === 2 ? learned.policy : fit(learned?.stats ?? empty(), plan.dragMs)
  let adjusted = 0
  const observed = empty()
  const sampled = new WeakSet()
  let pending
  return {
    applied,
    current() {
      const prior = learnScale(observed, source)
      return prior ? withPrior(observed, plan.dragMs, prior) : fit(observed, plan.dragMs)
    },
    missingCue() {
      observed.textCues = Math.min(300, observed.textCues + 1)
    },
    action(h) {
      if (h.inferred) observed.inferred++
      if (h.kind === 'match' && h.crop && !h.inferred && h.scalePct) {
        observed.heightSum += h.crop.h
        observed.iconCount++
      }
      if (h.adjusted) adjusted++
      if (h.kind === 'match' && h.scalePct) {
        observed.matched++
        observed.scaleSum += h.scalePct
        observed.scaleSquares += h.scalePct ** 2
      }
      if (h.kind === 'trace') {
        observed.traces++
        pending = h
      }
      if (h.kind === 'hold') observed.holds++
    },
    wantsFeedback(now) {
      return pending && now - pending.time < 1100
    },
    feedback(labels, area, now) {
      if (!pending || now - pending.time > 1500) return
      if (
        labels.some(
          ({ text, point }) =>
            inside(point, area) &&
            /中断|松手过早|提前松开|interrupted|released too (soon|early)/iu.test(
              text.replace(/\s+/g, ' ').trim(),
            ),
        )
      ) {
        observed.interrupted++
        pending = undefined
      }
    },
    observe(frame, history, area, ref, now) {
      if (!ref || plan.repeat === 1) return
      // Shadow test on post-action frames. Compare a fixed crop with a local
      // search without dispatching a probe click or changing the baseline.
      for (const h of history) {
        if (h.kind !== 'match' || sampled.has(h) || now - h.time < Math.min(400, plan.intervalMs * 0.8))
          continue
        sampled.add(h)
        if (now - h.time > plan.intervalMs + 350) continue
        observed.samples++
        const recovered = trackPatch(frame, h, h.sample, area, ref, 6)
        if (!recovered && trackPatch(frame, h, h.sample, area, ref, 0, true)?.badge) observed.badges++
        if (recovered?.shift) {
          observed.recovered++
          observed.maxShift = Math.max(observed.maxShift, recovered.shift)
        }
      }
    },
    finish(outcome) {
      const result = {
        name,
        mode: learned ? 'specialized' : 'general',
        applied,
        observed,
        adjusted,
        parent: plan.from ?? learned?.parent,
      }
      if (
        (plan.until || outcome.discovery ? outcome.status === 'finished' : outcome.status === 'duration') &&
        outcome.completed > 0
      ) {
        if (!learned) {
          const scalePrior = learnScale(observed, source)
          result.trained = scalePrior
            ? withPrior(observed, plan.dragMs, scalePrior)
            : fit(observed, plan.dragMs)
          if (source) result.reusedScaleSamples = scalePrior?.count ?? 0
          publish(path, {
            version: 2,
            scope: key,
            observed,
            dragMs: plan.dragMs,
            parent: plan.from,
            scalePrior,
          })
        }
        rememberTrial(dirname(path), name, key, result, outcome)
      } else result.skipped = 'No completed exercise with actions'
      return result
    },
  }
}

// Keep the pointer at the destination for the last part of the same bounded
// native gesture. The fresh-frame check still validates the original rail.
export function settlePath(path, { dragMs, settleMs }) {
  if (!settleMs) return path
  const count = Math.min(128 - path.length, Math.ceil(((path.length - 1) * settleMs) / dragMs))
  return path.concat(Array(count).fill(path.at(-1)))
}
export function rememberTrial(dir, name, scope, result, outcome, now = Date.now()) {
  catalog(dir, (db) => {
    db.exec('BEGIN IMMEDIATE')
    db.prepare('INSERT OR IGNORE INTO profiles VALUES (?,?)').run(name, now)
    db.prepare('INSERT INTO trials VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
      outcome.logId ?? randomUUID(),
      name,
      scope,
      now,
      result.mode,
      null,
      outcome.completed,
      outcome.stale ?? 0,
      result.adjusted,
      result.observed.interrupted,
      outcome.durationMs ?? null,
    )
    db.exec('COMMIT')
  })
}
