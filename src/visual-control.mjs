import { literalTarget } from './visual-locator.mjs'
import { setTimeout as sleep } from 'node:timers/promises'
import { executorField, validName } from './visual-executor.mjs'
import { cueLabel, cueState, chooseIcons, choices } from './visual-prompt.mjs'
import { targets, difference, rect, inside } from './visual-targets.mjs'

const box = { type: 'array', minItems: 4, maxItems: 4, items: { type: 'number', minimum: 0, maximum: 1 } }
const names = ['match', 'trace', 'hold']
export const visualSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['actions', 'area'],
  description:
    'One local visual feedback loop. Coordinates are fractions of the entire Chrome window [left,top,right,bottom]. Select only actions requested for an isolated public exercise.',
  properties: {
    from: executorField('Deprecated. Ignored, no profile is read.'),
    learn: executorField('Deprecated. Ignored, no profile is written.'),
    executor: executorField('Deprecated. Ignored, only general control is available.'),
    actions: {
      type: 'array',
      minItems: 1,
      maxItems: 3,
      uniqueItems: true,
      items: { type: 'string', enum: names },
    },
    area: { ...box, description: 'Bounded interaction area. Exclude navigation.' },
    reference: {
      ...box,
      description: 'Read-only sample strip inside area, required for match. Fit the reference icons closely.',
    },
    start: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
      description: 'Unique visible start label inside area. Omit for running exercises.',
    },
    until: {
      type: 'string',
      minLength: 1,
      maxLength: 64,
      description: 'Visible completion label. Stops without clicking it.',
    },
    repeat: {
      type: 'integer',
      minimum: 1,
      maximum: 5,
      description: 'Maximum clicks per matching object. Default 1.',
    },
    intervalMs: {
      type: 'integer',
      minimum: 100,
      maximum: 5000,
      description: 'Minimum delay between clicks on the same target. Default 600.',
    },
    dragMs: {
      type: 'integer',
      minimum: 150,
      maximum: 3000,
      description: 'Rail traversal time. Default 550.',
    },
  },
}
export function visualPlan(plan) {
  const invalid = () => {
    throw Error('Invalid visual plan: check actions, area, reference and timing')
  }
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) invalid()
  for (const [key, value] of Object.entries(plan)) {
    if (!Object.hasOwn(visualSchema.properties, key)) invalid()
    const prop = visualSchema.properties[key]
    if (prop.type === 'integer' && (!Number.isInteger(value) || value < prop.minimum || value > prop.maximum))
      invalid()
    if (prop.type === 'string' && (typeof value !== 'string' || !value.trim() || value.length > 64)) invalid()
  }
  if (plan.executor !== undefined && plan.learn !== undefined) invalid()
  if (plan.from !== undefined && (!plan.learn || plan.from === plan.learn)) invalid()
  for (const key of ['learn', 'executor', 'from'])
    if (plan[key] !== undefined && !validName(plan[key])) invalid()
  const { area, reference, actions } = plan
  if (
    !Array.isArray(actions) ||
    !actions.length ||
    new Set(actions).size !== actions.length ||
    actions.some((a) => !names.includes(a))
  )
    invalid()
  function valid(p) {
    return (
      Array.isArray(p) &&
      p.length === 4 &&
      p.every((n) => Number.isFinite(n) && n >= 0 && n <= 1) &&
      p[2] > p[0] &&
      p[3] > p[1]
    )
  }
  if (!valid(area) || (actions.includes('match') && !reference)) invalid()
  if (
    reference !== undefined &&
    (!valid(reference) || reference.some((v, i) => (i < 2 ? v < area[i] : v > area[i])))
  )
    invalid()
  return { repeat: 1, intervalMs: 600, dragMs: 550, ...plan }
}

const near = (a, b, r = 5) => Math.hypot(a[0] - b[0], a[1] - b[1]) <= r
const clean = (text) => text.replace(/^[\s▶▷►]+/u, '').replace(/\s+/gu, '')
export function stable(before, after, [x, y]) {
  let sum = 0
  const { width, height } = before
  if (width !== after.width || height !== after.height || x < 6 || y < 6 || x >= width - 6 || y >= height - 6)
    return false
  for (let j = -5; j <= 5; j++)
    for (let i = -5; i <= 5; i++) {
      const at = ((Math.floor(y) + j) * width + Math.floor(x) + i) * 3
      for (let k = 0; k < 3; k++) sum += Math.abs(before.data[at + k] - after.data[at + k])
    }
  return sum < 11 * 11 * 3 * 14
}

// Only standalone time labels in the work area are actionable. Timers in a
// title or prompt and ambiguous groups of durations are ignored.
export function timedTarget(labels, area, reference) {
  const found = []
  for (const { text, point } of labels) {
    if (!inside(point, area) || (reference && inside(point, reference))) continue
    const m = clean(text).match(/^(\d+(?:[.,]\d{1,3})?)(ms|s|sec|秒|毫秒)$/iu)
    if (!m) continue
    const ms = Math.round(Number(m[1].replace(',', '.')) * (/^(ms|毫秒)$/iu.test(m[2]) ? 1 : 1000))
    if (ms >= 80 && ms <= 5000) found.push({ point, ms })
  }
  return found.length === 1 ? found[0] : undefined
}

export function visualRun(plan, seconds, trace) {
  return { visual: true, run: (controls) => controlVisual(controls, plan, seconds, trace) }
}

export async function controlVisual(
  { press, gesture, labels, snapshot, signal, vision, feedback },
  plan,
  seconds,
  trace = () => {},
) {
  const policy = { strokes: true, badge: true, shift: 2, scalePct: 100, tolerancePct: 36 }
  const events = []
  const timing = []
  let cueNumber = 0
  const note = (event, meta = {}) => {
    if (events.length < 150) events.push({ ms: Math.round(performance.now() - start), event, ...meta })
  }
  const finished = (text) =>
    text.some((o) =>
      plan.until
        ? clean(o.text) === clean(plan.until)
        : feedback &&
          /^(?:测试完成|挑战完成|本轮结束|游戏结束|成绩单|gameover|testcomplete|results)$/i.test(
            clean(o.text),
          ),
    )
  const counts = { match: 0, trace: 0, hold: 0 }
  const wait = (ms) => sleep(ms, undefined, { signal })
  let first = await snapshot()
  const area = rect(first, plan.area)
  let ref = plan.reference && rect(first, plan.reference)
  if (plan.start) {
    let items
    const deadline = performance.now() + 4200
    do {
      items = (await labels()).filter(
        (o) =>
          inside(o.point, area) && (!ref || !inside(o.point, ref)) && clean(o.text) === clean(plan.start),
      )
      if (items.length) break
      await wait(180)
      first = await snapshot()
    } while (performance.now() < deadline)
    if (items.length !== 1) throw Error('Expected one visible start label')
    const { point } = items[0]
    await press(point, (f) => stable(first, f, point))
    await wait(120)
  }
  const start = performance.now(),
    end = start + seconds * 1000
  if (plan.learn || plan.executor) note('legacy-calibration-ignored')
  const history = []
  let cue
  let status = 'duration',
    lastRead = -Infinity,
    completed = 0,
    iterations = 0,
    stale = 0
  function discard() {
    cue?.abort.abort()
    cue = undefined
  }
  try {
    while (performance.now() < end && completed < 300) {
      signal.throwIfAborted()
      const observed = performance.now()
      const recognizing = cue?.pending && !cue.notified && observed - cue.observed > 300
      if (recognizing) cue.notified = true
      const frame = await snapshot(recognizing)
      if (cue && !cue.current(frame)) {
        if (!cue.hits) note('cue-ended-without-input', { id: cue.id, attempts: cue.attempts ?? 0 })
        discard()
      }
      const { matches, path, items, hasReference } = targets(frame, plan, history, policy, cue)
      const missing = ref && plan.actions.includes('match') && !hasReference && !path && items.length > 0
      if (!missing && cue) discard()
      iterations++
      const now = performance.now()
      // A completed slider may render its handle at the other end. Treat
      // both ends as the same control until the rail disappears.
      const sameTarget = (h, point) =>
        near(point, h.point, 9) || (h.kind === 'trace' && near(point, h.destination, 14))
      // Update identity only when both the original and previous appearance
      // still agree. Keep the original click time and repeat budget.
      for (const h of history) {
        const tracked = matches.find((m) => m.tracked === h)
        if (tracked) Object.assign(h, { point: tracked.point, crop: tracked.crop, seen: now })
      }
      // Suppress duplicate gestures while the target remains visible. Release
      // the identity only after a sustained absence, not a single dropped frame.
      for (let i = history.length - 1; i >= 0; i--) {
        const h = history[i]
        if (
          (h.kind === 'match' &&
            matches.some(
              (m) => near(m.point, h.point, m.size * 0.55) && difference(h.sample, m.sample) < 16,
            )) ||
          (h.kind === 'trace' && path && sameTarget(h, path[0]))
        )
          h.seen = now
        if (h.kind !== 'hold' && now - h.seen > Math.max(1200, plan.intervalMs)) history.splice(i, 1)
      }
      const available = (kind, point) => !history.some((h) => h.kind === kind && sameTarget(h, point))
      const clicks = (m) =>
        history.filter(
          (h) =>
            h.kind === 'match' &&
            near(h.point, m.point, Math.max(5, m.size * 0.55)) &&
            difference(h.sample, m.sample) < 16,
        )
      const match = matches.find((m) => {
        const past = clicks(m)
        return past.length < plan.repeat && (!past.length || now - past.at(-1).time >= plan.intervalMs)
      })
      let action
      let text
      let ocrMs
      if (
        (missing && !cue && now - lastRead > 145) ||
        ((plan.until || feedback) && !cue?.pending && now - lastRead > 1000)
      ) {
        const reading = performance.now()
        text = await labels()
        lastRead = performance.now()
        ocrMs = Math.round(lastRead - reading)
        if (finished(text)) {
          status = 'finished'
          break
        }
      }
      // Only auto-discovered reference strips may move. Never reinterpret a
      // caller-specified area. Reacquire on a fresh frame before acting.
      if (ref && feedback?.locate && !cue && text && !match && !path) {
        const next = feedback.locate(frame, text, items)
        if (next) {
          const box = rect(frame, next)
          const height = ref[3] - ref[1]
          const dx = Math.abs(box[0] + box[2] - ref[0] - ref[2]) / 2
          const dy = Math.abs(box[1] + box[3] - ref[1] - ref[3]) / 2
          if (dx <= height && dy <= 2 * height && (dy > height / 2 || box[3] - box[1] > 1.4 * height)) {
            ref = box
            plan = { ...plan, reference: next }
            note('reference-updated')
            continue
          }
        }
      }
      if (missing && !cue && text) {
        const label = cueLabel(text, ref)
        if (label) {
          cue = {
            ...cueState(frame, ref),
            label,
            id: ++cueNumber,
            observed,
            native: frame.observedMs,
            abort: new AbortController(),
            score: feedback?.points(text),
            rejected: [],
            attempts: 0,
            verified: new Set(),
          }
          note('read-text', { id: cue.id, score: cue.score, ocrMs })
        }
      }
      if (
        cue &&
        !cue.pending &&
        !cue.blocked &&
        !cue.icons?.length &&
        cue.attempts < 2 &&
        now >= (cue.retry ?? 0)
      ) {
        const sizes = items
          .filter((o) => !inside(o.point, ref) && o.h >= 6 && o.w >= 4 && o.w < o.h * 2 && o.h < o.w * 3)
          .map((o) => o.h)
          .sort((a, b) => a - b)
        const height = sizes[sizes.length >> 1]
        const options = height
          ? choices(frame, items, ref, height).filter(
              (o) => !cue.rejected.some((s) => difference(s, o.sample) < 17),
            )
          : []
        const literal = text && literalTarget(text, options, cue.label)
        if (literal) {
          cue.icons = [literal]
          note('literal', { id: cue.id, latency: Math.round(performance.now() - cue.observed) })
        } else if (options.length && vision) {
          const pending = cue
          const started = performance.now()
          pending.pending = true
          pending.attempts++
          note('select', { id: pending.id, candidates: options.length, height, attempt: pending.attempts })
          const active = AbortSignal.any([signal, pending.abort.signal])
          // Accumulate matches across sheets without dropping rare appearances.
          // A late promise can only supply evidence, never dispatch input.
          const select = async () => {
            const icons = []
            for (let offset = 0; offset < options.length; offset += 35) {
              active.throwIfAborted()
              icons.push(
                ...(await chooseIcons(
                  { ...vision, signal: active },
                  frame,
                  options.slice(offset, offset + 35),
                  pending.label,
                )),
              )
            }
            return icons
          }
          select()
            .then((icons) => {
              if (cue !== pending || active.aborted) return
              pending.icons = icons
              note(icons.length ? 'selected' : 'no-selection', {
                id: pending.id,
                count: icons.length,
                modelMs: Math.round(performance.now() - started),
                latency: Math.round(performance.now() - pending.observed),
              })
            })
            .catch(() => {
              if (cue === pending && !active.aborted) note('model-error', { id: pending.id })
            })
            .finally(() => {
              pending.pending = false
              pending.retry = performance.now() + 160
            })
        } else if (!cue.empty) {
          note(options.length ? 'no-model' : 'no-candidates', { id: cue.id })
          cue.empty = true
        }
      }
      if (path && available('trace', path[0])) {
        action = {
          kind: 'trace',
          point: path[0],
          ms: plan.dragMs,
          path,
          verify: (f) => {
            const fresh = targets(f, plan).path
            return fresh?.length === path.length && path.every((p, i) => near(p, fresh[i], 3))
          },
        }
      } else if (!path && match) {
        action = {
          kind: 'match',
          ...match,
          verify: (f) =>
            targets(f, plan, history, policy, cue).matches.some(
              (m) =>
                m.inferred === match.inferred &&
                near(m.point, match.point, match.size * 0.3) &&
                difference(m.sample, match.sample) < 12 &&
                difference(m.feature, match.feature) < 16,
            ),
        }
      } else if (
        !cue &&
        !path &&
        !matches.length &&
        plan.actions.includes('hold') &&
        (text || now - lastRead > 600)
      ) {
        text ??= await labels()
        lastRead = performance.now()
        if (finished(text)) {
          status = 'finished'
          break
        }
        const hold = timedTarget(text, area, ref)
        for (let i = history.length - 1; i >= 0; i--) {
          const h = history[i]
          if (h.kind !== 'hold') continue
          if (hold && near(h.point, hold.point, 9)) h.seen = now
          else if (now - h.seen > 1200) history.splice(i, 1)
        }
        if (hold && available('hold', hold.point) && items.some((i) => near(i.point, hold.point, 18))) {
          action = { kind: 'hold', ...hold, path: [hold.point], verify: (f) => stable(frame, f, hold.point) }
        }
      }
      if (!action) {
        await wait(24)
        continue
      }
      const { kind, point, ms = 0, verify } = action
      if (performance.now() + ms >= end) break
      let down
      try {
        down = ms ? await gesture(action.path, ms, verify) : await press(point, verify)
      } catch (e) {
        if (e.message !== 'Target changed before input') throw e
        stale++
        await wait(35)
        continue
      }
      const time = performance.now()
      history.push({
        kind,
        point,
        destination: action.path?.at(-1),
        sample: action.sample,
        crop: action.crop,
        feature: action.feature,
        time,
        seen: time,
      })
      counts[kind]++
      completed++
      trace({ kind, completed, elapsed: Math.round(performance.now() - start) })
      const origin = action.inferred && cue && !cue.hits ? cue.native : frame.observedMs
      timing.push({
        kind,
        ...(Number.isFinite(down) && down >= origin && { observedToDownMs: Math.round(down - origin) }),
        elapsedMs: Math.round(time - start),
        frameToReceiptMs: Math.round(time - observed),
        ...(action.inferred && cue && { cue: cue.id }),
      })
      if (action.inferred && cue) {
        if (!cue.hits) note('first-input-receipt', { id: cue.id, latency: Math.round(time - cue.observed) })
        cue.hits = (cue.hits ?? 0) + 1
        // Check a new hypothesis against the visible score before repeating it.
        if (feedback && !cue.verified.has(action.sample)) {
          await wait(155)
          const fresh = await snapshot()
          if (!cue.current(fresh)) continue
          let score = feedback.points(await labels())
          if (score === undefined) {
            await wait(90)
            if (!cue.current(await snapshot())) continue
            score = feedback.points(await labels())
          }
          lastRead = performance.now()
          if (score === undefined || cue.score === undefined) {
            note('feedback-unreadable', { id: cue.id })
            cue.icons = []
            cue.blocked = true
          } else if (score <= cue.score) {
            note('no-gain-reselect', { score })
            cue.rejected.push(action.sample)
            cue.icons = cue.icons.filter((o) => o.sample !== action.sample)
            cue.retry = 0
          } else {
            note('score-increased', {
              before: cue.score,
              score,
            })
            cue.verified.add(action.sample)
          }
          cue.score = score
          continue
        }
      }
      await wait(90)
    }
  } finally {
    discard()
  }
  if (completed >= 300) status = 'limit'
  return {
    status,
    counts,
    completed,
    iterations,
    stale,
    timing,
    events,
    durationMs: Math.round(performance.now() - start),
  }
}
