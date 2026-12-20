import { Cron } from 'croner'
import { sourcesFor } from './policy.mjs'

export function check(ok, message = 'Invalid task specification') {
  if (!ok) throw Error(message)
}
export function object(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}
export function name(value) {
  check(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:@/-]{0,159}$/.test(value), 'Invalid identifier')
  return value
}
export function number(value, min, max) {
  check(Number.isSafeInteger(value) && value >= min && value <= max, 'Expected integer ' + min + '..' + max)
  return value
}
export function keys(value, allowed) {
  check(
    object(value) && Object.keys(value).every((k) => allowed.split(' ').includes(k)),
    'Invalid or unknown fields',
  )
}
export function instant(value) {
  if (typeof value === 'number') return number(value, 1, 8640000000000000)
  check(
    typeof value === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(value) && Number.isFinite(Date.parse(value)),
    'Expected timestamp with UTC offset',
  )
  return Date.parse(value)
}
const year = 366 * 86400
export function next(source, after) {
  if (source.type === 'interval') return after + source.everySec * 1000
  const cron = new Cron(source.expr, { timezone: source.zone, paused: true })
  let date = cron.nextRun(new Date(after))
  // A spring-forward gap can normalize 02:30 to 03:30. Check the wall
  // clock against the original rule before accepting the occurrence.
  for (let i = 0; date && !cron.match(date) && i < 4; i++) date = cron.nextRun(date)
  check(date && cron.match(date) && date.getTime() > after, 'No future occurrence')
  return date.getTime()
}
export function sourceConfig(source, now) {
  check(object(source))
  const s = { ...source }
  switch (s.type) {
    case 'after':
      keys(s, 'type seconds')
      s.due = now + number(s.seconds, 1, year) * 1000
      break
    case 'at':
      keys(s, 'type at')
      s.due = instant(s.at)
      break
    case 'interval':
    case 'cron':
      keys(s, 'type everySec anchor expr zone misfire overlap graceSec catchUp')
      if (s.type === 'interval') {
        number(s.everySec, 1, year)
        check(['start', 'finish'].includes(s.anchor ?? 'start'))
      } else {
        check(
          typeof s.expr === 'string' &&
            s.expr.length <= 100 &&
            /^[\d,\s*/-]+$/.test(s.expr) &&
            s.expr.trim().split(/\s+/).length === 5,
          'Use a five-field cron',
        )
        check(typeof s.zone === 'string' && s.zone.length <= 80, 'Expected IANA zone')
        new Intl.DateTimeFormat('en', { timeZone: s.zone })
      }
      check(['skip', 'coalesce', 'catch_up'].includes(s.misfire ?? 'coalesce'))
      check(['skip', 'coalesce'].includes(s.overlap ?? 'skip'))
      number(s.graceSec ?? 60, 1, year)
      number(s.catchUp ?? 3, 1, 20)
      s.due = next(s, now)
      break
    case 'poll':
    case 'file':
      keys(s, 'type firstSec capSec backupSec')
      number(s.firstSec ?? 5, 1, 86400)
      number(s.capSec ?? 60, s.firstSec ?? 5, 86400)
      number(s.backupSec ?? 300, 1, 86400)
      s.due = now
      break
    case 'event':
      keys(s, 'type source topic key from to mode silenceSec stableSec')
      name(s.source)
      name(s.topic)
      name(s.key)
      if (s.from !== undefined) name(s.from)
      if (s.to !== undefined) name(s.to)
      if (s.stableSec !== undefined) number(s.stableSec, 1, year)
      if (s.silenceSec !== undefined) {
        check(!s.stableSec && !s.from && !s.to, 'Silence is a separate trigger')
        s.due = now + 1000 * number(s.silenceSec, 1, year)
      }
      check(['received', 'changed', 'state'].includes(s.mode ?? 'state'))
      break
    default:
      throw Error('Unknown wake source')
  }
  return s
}
export function normalize(spec, now, connector) {
  keys(
    spec,
    'schema requestId goal stepId resource sources observation resume deadline limits success failure match notBefore baseline reason checkpoint repeatCount then',
  )
  check((spec.schema ?? 1) === 1)
  const sources = sourcesFor(spec)
  check(Array.isArray(sources) && sources.length >= 1 && sources.length <= 12, 'Specify 1–12 wake sources')
  const triggers = sources.map((s) => sourceConfig(s, now))
  const recurring = triggers.some((s) => ['interval', 'cron'].includes(s.type))
  check(!recurring || triggers.length === 1, 'One recurring rule per schedule')
  if (recurring) number(spec.repeatCount ?? 1000, 1, 100000)
  const poll = triggers.filter((s) => s.type === 'poll' || s.type === 'file')
  check(poll.length <= 1, 'Use a single authoritative probe per task')
  if (spec.resource) {
    keys(spec.resource, 'connector id project sha')
    name(spec.resource.id)
    if (spec.resource.project) name(spec.resource.project)
    if (spec.resource.sha) name(spec.resource.sha)
    if (spec.resource.connector) name(spec.resource.connector)
  }
  if (poll.length) {
    check(connector && spec.resource?.id, 'Unknown connector or resource')
    check(!connector.resourceId || connector.resourceId === spec.resource.id, 'Different bound resource')
    if (poll[0].type === 'file') check(connector.type === 'file')
  }
  if (spec.requestId !== undefined) name(spec.requestId)
  if (spec.observation !== undefined) {
    const o = spec.observation
    keys(
      o,
      'state httpStatus resourceId stopped paused cancelled needsApproval takeover unknownWrite unauthorized interactive activeInput blocked subscribed remainingSec elapsedSec unchanged etaSec retryAfterSec background exclusiveResource',
    )
    for (const [k, v] of Object.entries(o)) {
      if (['state', 'resourceId'].includes(k)) name(v)
      else if (k === 'httpStatus') number(v, 100, 599)
      else if (k.endsWith('Sec') || k === 'unchanged') number(v, 0, year)
      else check(typeof v === 'boolean', 'Expected boolean observation')
    }
  }
  if (spec.stepId !== undefined) name(spec.stepId)
  if (spec.baseline) {
    keys(spec.baseline, 'revision state')
    number(spec.baseline.revision ?? 0, 0, Number.MAX_SAFE_INTEGER)
    if (spec.baseline.state !== undefined) name(spec.baseline.state)
  }
  check(typeof (spec.goal ?? '') === 'string' && (spec.goal ?? '').length <= 1500)
  check(['any', 'all'].includes(spec.match ?? 'any'))

  check(!spec.checkpoint || object(spec.checkpoint))
  check(
    !/"(?:password|authorization|secret|token|cookie|api.?key|headers?)"\s*:/i.test(
      JSON.stringify(spec.checkpoint ?? {}),
    ),
    'Do not persist credentials',
  )
  check(['agent', 'record', 'local'].includes(spec.resume ?? 'record'))
  check(JSON.stringify(spec.checkpoint ?? {}).length <= 2048, 'Checkpoint too long')
  for (const values of [spec.success, spec.failure]) {
    if (values !== undefined)
      check(
        Array.isArray(values) &&
          values.length > 0 &&
          values.length <= 24 &&
          values.every((v) => name(v).toLowerCase() === v),
      )
  }
  check(
    !(spec.success ?? ['success', 'succeeded', 'completed', 'done', 'passed', 'finished']).some((v) =>
      (spec.failure ?? ['failure', 'failed', 'cancelled', 'canceled', 'error', 'rejected']).includes(v),
    ),
  )
  const limits = spec.limits ?? {}
  keys(limits, 'maxProbes probeTimeoutSec maxReasoningTurns maxIdleSec')
  if (limits.maxIdleSec !== undefined) number(limits.maxIdleSec, 1, year)
  number(limits.maxProbes ?? 2000, 1, 100000)
  number(limits.probeTimeoutSec ?? 8, 1, 60)
  number(limits.maxReasoningTurns ?? 20, 1, 1000)
  const notBefore = spec.notBefore === undefined ? now : instant(spec.notBefore)
  const last = Math.max(now, notBefore, ...triggers.map((s) => s.due ?? 0))
  const deadline =
    spec.deadline === undefined ? (recurring ? now + year * 1000 : last + 86400000) : instant(spec.deadline)
  check(deadline > notBefore && deadline > now && deadline <= now + (year + 2) * 86400000, 'Invalid deadline')
  if (spec.then) {
    keys(spec.then, 'connector id project sha')
    name(spec.then.connector)
    name(spec.then.id)
    if (spec.then.project) name(spec.then.project)
    if (spec.then.sha) name(spec.then.sha)
  }
  return { triggers, recurring, deadline, notBefore }
}
