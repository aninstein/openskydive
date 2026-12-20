import { DatabaseSync } from 'node:sqlite'
import { randomUUID, createHash } from 'node:crypto'
import { connectorConfig } from './connectors.mjs'
import { check, normalize, name, keys, number, next, object, sourceConfig } from './spec.mjs'
import { decide, outcome, terminal } from './policy.mjs'

const json = JSON.stringify
const unpack = (row) => row && JSON.parse(row.body)
const digest = (data) => createHash('sha256').update(json(data)).digest('hex')
const id = () => randomUUID()
const isProbe = (s) => ['poll', 'file'].includes(s.type)
export const final = (t) => terminal.has(t.state)

function due(t) {
  if (final(t)) return null
  if (t.state === 'leased') return Math.min(t.deadline, t.lease.until)
  if (t.state !== 'waiting' && t.state !== 'checking') return t.deadline
  const times = t.triggers.map((s) => s.due).filter(Number.isFinite)
  return Math.min(t.deadline, ...times, ...(t.gate ? [t.notBefore] : []))
}
export function view(t) {
  const {
    taskId,
    generation,
    created,
    updated,
    state,
    decision,
    reason,
    deadline,
    probes,
    goal,
    outcome,
    receipt,
    previous,
    completed,
    scheduleId,
    occurrences,
    delivery,
    problem,
    dispatchId,
    scheduledAt,
    mode,
    nextStep,
  } = t
  return {
    taskId,
    assessment: t.assessment,
    continuation:
      t.spec.resume === 'agent' ? 'agent' : t.spec.resume === 'local' ? 'local' : t.spec.then ? 'read' : 'record',
    planId: t.planId,
    stepId: t.spec.stepId,
    generation,
    created,
    updated,
    state,
    decision,
    reason,
    deadline,
    probes,
    goal,
    outcome,
    receipt,
    previous,
    completed,
    scheduleId,
    occurrences,
    delivery,
    problem,
    dispatchId,
    scheduledAt,
    resumeMode: mode,
    nextStep,
    nextCheckAt: due(t),
    canCheck: ['waiting', 'checking'].includes(state) && t.triggers.some(isProbe),
    untrusted: true,
  }
}
export class Store {
  constructor(path, notify = () => {}) {
    this.db = new DatabaseSync(path)
    this.notify = notify
    this.db.exec('PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;')
    check(this.db.prepare('PRAGMA user_version').get().user_version <= 1, 'Newer scheduler schema')
    this.db.exec(
      'BEGIN IMMEDIATE;' +
        'CREATE TABLE IF NOT EXISTS tasks(id TEXT PRIMARY KEY,owner TEXT,request TEXT,hash TEXT,state TEXT,due INTEGER,body TEXT,UNIQUE(owner,request));' +
        'CREATE INDEX IF NOT EXISTS due ON tasks(due) WHERE due IS NOT NULL;' +
        'CREATE INDEX IF NOT EXISTS owned ON tasks(owner,state);' +
        'CREATE TABLE IF NOT EXISTS routes(source TEXT,topic TEXT,resource TEXT,id TEXT,PRIMARY KEY(source,topic,resource,id));' +
        'CREATE INDEX IF NOT EXISTS route_task ON routes(id);' +
        'CREATE TABLE IF NOT EXISTS inbox(scope TEXT,source TEXT,event TEXT,hash TEXT,at INTEGER,PRIMARY KEY(scope,source,event));' +
        'CREATE TABLE IF NOT EXISTS edges(parent TEXT,child TEXT,PRIMARY KEY(parent,child));' +
        'CREATE INDEX IF NOT EXISTS edge_child ON edges(child);' +
        'CREATE TABLE IF NOT EXISTS connectors(name TEXT PRIMARY KEY,body TEXT);' +
        'CREATE TABLE IF NOT EXISTS audit(id TEXT,at INTEGER,reason TEXT,state TEXT);' +
        'CREATE INDEX IF NOT EXISTS timeline ON audit(id,at);' +
        'PRAGMA user_version=1;COMMIT;',
    )
  }
  close() {
    this.db.close()
  }
  tx(fn) {
    this.db.exec('BEGIN IMMEDIATE')
    this.changes = new Map()
    let value
    try {
      value = fn()
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      throw e
    }
    for (const t of this.changes.values()) this.notify(t)
    return value
  }
  read(taskId, owner) {
    const t = unpack(this.db.prepare('SELECT body FROM tasks WHERE id=?').get(name(taskId)))
    check(t && (owner === undefined || t.owner === owner), 'Unknown task')
    return t
  }
  list(owner, limit = 100) {
    return this.db
      .prepare('SELECT body FROM tasks WHERE owner=? ORDER BY rowid DESC LIMIT ?')
      .all(owner, limit)
      .map(unpack)
  }
  active() {
    return this.db.prepare('SELECT body FROM tasks WHERE due IS NOT NULL').all().map(unpack)
  }
  connector(key) {
    if (key) return unpack(this.db.prepare('SELECT body FROM connectors WHERE name=?').get(name(key)))
  }
  putConnector(c) {
    connectorConfig(c)
    this.db
      .prepare('INSERT INTO connectors VALUES(?,?) ON CONFLICT(name) DO UPDATE SET body=excluded.body')
      .run(c.name, json(c))
    return { name: c.name, type: c.type }
  }
  // Only operators may opt a connector in to resolution by literal ID.
  // Do not disclose paths or guess between ambiguous names.
  binding(goal) {
    check(typeof goal === 'string' && goal.length <= 1500)
    const ids = new Set((goal.match(/[a-zA-Z0-9][a-zA-Z0-9._:@/-]*/g) ?? []).map((s) => s.replace(/[.:]+$/, '')))
    const matches = []
    for (const row of this.db
      .prepare("SELECT body FROM connectors WHERE json_extract(body,'$.resourceId') IS NOT NULL")
      .iterate()) {
      const c = unpack(row)
      if (ids.has(c.resourceId)) matches.push({ connector: c.name, id: c.resourceId })
      if (matches.length > 1) return { decision: 'needs_source', reason: 'ambiguous-resource' }
    }
    return matches.length ? { resource: matches[0] } : { decision: 'needs_source', reason: 'no-bound-resource' }
  }
  save(t, why) {
    t.updated = Date.now()
    t.next = due(t)
    this.db
      .prepare(
        'INSERT INTO tasks VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,due=excluded.due,body=excluded.body',
      )
      .run(t.taskId, t.owner, t.spec.requestId ?? null, t.hash, t.state, t.next, json(t))
    if (why) this.db.prepare('INSERT INTO audit VALUES(?,?,?,?)').run(t.taskId, t.updated, why, t.state)
    if (final(t)) this.db.prepare('DELETE FROM routes WHERE id=?').run(t.taskId)
    this.changes.set(t.taskId, t)
    if (t.planId && final(t)) this.release(t)
    return view(t)
  }
  // An ordered graph is validated and registered in one transaction.
  // Unrelated roots can progress while a dependent branch sleeps.
  plan(owner, spec, mode, now = Date.now()) {
    keys(spec, 'steps deadline requestId')
    const { steps } = spec
    check(Array.isArray(steps) && steps.length > 0 && steps.length <= 32, 'Expected 1–32 ordered steps')
    const tasks = new Map()
    const planId = id()
    let existing
    for (const { requires = [], ...step } of steps) {
      const key = name(step.stepId)
      check(!tasks.has(key) && Array.isArray(requires) && requires.length <= 32)
      check(!step.requestId, 'Use a plan requestId')
      const deps = requires.map((entry) => {
        const { stepId, outcome = 'succeeded' } = typeof entry === 'string' ? { stepId: entry } : entry
        check(
          tasks.has(stepId) && ['succeeded', 'failed'].includes(outcome),
          'Unknown, circular or invalid dependency',
        )
        return { taskId: tasks.get(stepId).taskId, outcome }
      })
      check(new Set(deps.map((e) => e.taskId)).size === deps.length)
      const row = this.register(
        owner,
        {
          ...step,
          deadline: spec.deadline ?? step.deadline,
          requestId: spec.requestId ? digest([name(spec.requestId), key]) : undefined,
        },
        'wait',
        mode,
        now,
      )
      check(row.taskId, 'A step was not admitted')
      const t = this.read(row.taskId, owner)
      check(!t.recurring, 'Use separate schedules outside a plan')
      if (t.planId) {
        existing ??= t.planId
        check(t.planId === existing && t.planHash === digest(spec), 'Conflicting plan')
      } else {
        check(!existing, 'Conflicting plan')
        t.planId = planId
        t.planHash = digest(spec)
        t.requires = deps
        if (deps.length) {
          t.state = 'blocked'
          for (const dep of deps) this.db.prepare('INSERT INTO edges VALUES(?,?)').run(dep.taskId, t.taskId)
        }
        this.save(t, 'plan')
      }
      tasks.set(key, view(t))
    }
    return { planId: existing ?? planId, steps: [...tasks.values()] }
  }
  release(parent) {
    for (const { child } of this.db.prepare('SELECT child FROM edges WHERE parent=?').all(parent.taskId)) {
      const t = this.read(child)
      if (t.state !== 'blocked') continue
      const deps = t.requires.map((dep) => ({ task: this.read(dep.taskId), expected: dep.outcome }))
      const bad = deps.some(
        ({ task, expected }) =>
          final(task) && (task.state === 'delivered' ? task.outcome : task.state) !== expected,
      )
      if (bad) {
        t.state = 'cancelled'
        t.reason = 'dependency-not-met'
        this.save(t, t.reason)
      } else if (deps.every(({ task }) => final(task))) {
        const now = Date.now()
        t.state = 'waiting'
        t.reason = 'dependencies-verified'
        for (const s of t.triggers) {
          if (s.type === 'after') s.due = now + s.seconds * 1000
          if (s.silenceSec) s.due = now + s.silenceSec * 1000
        }
        if (!this.expire(t, now) && !this.requestCheck(t, now, true)) {
          if (t.triggers.some((s) => s.failed)) this.finish(t, 'failed', 'event-failed', now)
          else this.evaluate(t, now, t.reason)
        }
        this.save(t, t.reason)
      }
    }
  }
  expire(t, now) {
    if (!final(t) && now >= t.deadline) {
      t.state = 'timed_out'
      t.reason = 'deadline'
      t.completed = now
      delete t.lease
      return true
    }
    return false
  }
  // Registration and the subscription are one transaction. The first GET is
  // intentionally after commit, closing the subscribe/snapshot race.
  register(owner, spec, command, mode, now = Date.now()) {
    check(object(spec) && json(spec).length <= 12000, 'Invalid task size')
    const hash = digest(spec)
    if (spec.requestId) {
      const old = this.db
        .prepare('SELECT body,hash FROM tasks WHERE owner=? AND request=?')
        .get(owner, name(spec.requestId))
      if (old) {
        check(old.hash === hash, 'Conflicting requestId')
        return view(unpack(old))
      }
    }
    const decision = decide(spec, command !== 'auto')
    if (['needs_source', 'stop', 'review', 'continue', 'verify'].includes(decision.decision)) return decision
    const c = this.connector(spec.resource?.connector)
    const config = normalize(spec, now, c)
    if (command === 'schedule') check(config.recurring, 'Expected cron or interval')
    const probe = config.triggers.find(isProbe)
    if (decision.decision === 'inspect' && !probe)
      return { decision: 'needs_source', reason: 'confirm-event-subscription' }
    if (decision.decision === 'inline' && !probe) return decision
    const follow = this.connector(spec.then?.connector)
    check(!spec.then || follow, 'Unknown follow-up connector')
    check(!follow?.resourceId || follow.resourceId === spec.then.id, 'Different follow-up resource')
    check(
      this.db.prepare('SELECT COUNT(*) AS n FROM tasks WHERE due IS NOT NULL').get().n < 10000,
      'Too many active waits',
    )
    const checking = decision.decision !== 'wait'
    const t = {
      ...config,
      taskId: id(),
      generation: 1,
      owner,
      hash,
      spec,
      goal: spec.goal ?? '',
      created: now,
      ...decision,
      state: checking ? 'checking' : 'waiting',
      probes: 0,
      occurrences: 0,
      mode: spec.resume === 'agent' ? mode : 'automatic',
      connectorHash: c && digest(c),
      followHash: follow && digest(follow),
    }
    for (const s of t.triggers) {
      if (s.type === 'event') {
        this.db.prepare('INSERT OR IGNORE INTO routes VALUES(?,?,?,?)').run(s.source, s.topic, s.key, t.taskId)
        s.last = spec.baseline?.state
        s.version = spec.baseline?.revision
      }
      if (isProbe(s)) s.version = spec.baseline?.revision
    }
    return this.save(t, t.reason)
  }
  // All routes execute on the same writer. The task row is also its durable
  // single-slot outbox. Delivery cannot be claimed until this commit succeeds.
  finish(t, result, reason, now) {
    if (this.expire(t, now)) return
    if (result === 'succeeded' && t.spec.then && !t.nextStep) {
      t.previous = t.receipt
      t.nextStep = t.spec.then.id
      t.triggers = [{ type: 'poll', due: now }]
      t.state = 'waiting'
      t.reason = 'fetch-follow-up'
      t.gate = false
      t.generation++
      delete t.receipt
      this.db.prepare('DELETE FROM routes WHERE id=?').run(t.taskId)
      return
    }
    t.outcome = result
    t.reason = reason
    t.completed = now
    if (t.spec.resume === 'agent') {
      t.state = 'ready'
      t.dispatchId = id()
    } else if (t.spec.resume === 'local') {
      t.state = 'analyzing'
      delete t.completed
    } else t.state = result
  }
  evaluate(t, now, reason) {
    if (this.expire(t, now)) return
    const probe = t.triggers.find(isProbe)
    if (probe && !probe.hit) return
    const hit = t.spec.match === 'all' ? t.triggers.every((s) => s.hit) : t.triggers.some((s) => s.hit)
    if (!hit) return
    if (now < t.notBefore) {
      t.gate = true
      return
    }
    this.finish(t, 'succeeded', reason, now)
  }
  observation(taskId, generation, index, data, error, now = Date.now()) {
    const t = this.read(taskId)
    const before = t.state
    if (t.generation !== generation || !['checking', 'waiting'].includes(t.state)) return
    if (this.expire(t, now)) return this.save(t, t.reason)
    const s = t.triggers[index]
    t.probes++
    if (t.state === 'checking' && now - t.created >= 30000) {
      t.state = 'waiting'
      t.decision = 'wait'
      t.reason = 'inline-budget'
    }
    if (error) {
      t.problem = error.message
      if (error.blocked) {
        t.reason = 'probe-blocked'
        t.state = 'waiting_human'
        return this.save(t, 'probe-blocked')
      }
      s.errors = (s.errors ?? 0) + 1
      const delay = Math.max(error.retry ?? 0, Math.min(300000, 1000 * 2 ** Math.min(9, s.errors)))
      s.due = Math.min(t.deadline, now + delay)
      s.retryAt = error.retry ? s.due : undefined
      return this.save(t, 'probe-backoff')
    }
    const changed = t.receipt?.state !== data.state
    s.errors = 0
    delete t.problem
    delete s.retryAt
    s.attempt = changed ? 0 : (s.attempt ?? 0) + 1
    const cap = s.capSec ?? 60
    const backup = t.triggers.some((x) => x.type === 'event' && x.online) || s.online
    const seconds = backup
      ? (s.backupSec ?? 300)
      : Math.min(cap, (s.firstSec ?? 5) * 2 ** Math.min(s.attempt, 16) * (0.9 + Math.random() * 0.2))
    s.due = now + Math.max(1000, Math.round(seconds * 1000))
    if (s.version != null && !(data.revision >= s.version)) return this.save(t, 'stale-receipt')
    if (s.version != null && data.revision === s.version && changed && t.receipt) {
      t.problem = 'Conflicting receipt for the same version'
      t.state = 'waiting_human'
      t.reason = 'conflicting-version'
      return this.save(t, t.reason)
    }
    if (changed || s.version !== data.revision || s.lastChange == null) s.lastChange = now
    if (data.revision != null) s.version = data.revision
    t.receipt = data
    const result = data.accepted ? undefined : outcome(data.state, t.nextStep ? {} : t.spec)
    if (!result && t.spec.limits?.maxIdleSec && now - s.lastChange >= t.spec.limits.maxIdleSec * 1000) {
      t.reason = 'stalled'
      if (t.spec.resume === 'agent') this.finish(t, 'inconclusive', t.reason, now)
      else t.state = 'waiting_human'
      return this.save(t, t.reason)
    }
    if (!result && t.spec.limits?.maxIdleSec)
      s.due = Math.min(s.due, s.lastChange + t.spec.limits.maxIdleSec * 1000)
    if (result && t.state === 'checking') {
      t.decision = 'verify'
      t.state = 'waiting'
    }
    if (result === 'failed') {
      this.finish(t, result, 'verified-failure', now)
    } else if (result === 'succeeded') {
      s.hit = true
      this.evaluate(t, now, 'verified-success')
    } else {
      s.hit = false
      if (t.state === 'checking') {
        const d = decide({
          ...t.spec,
          observation: {
            ...t.spec.observation,
            state: data.state,
            blocked: true,
            ...(data.accepted ? { httpStatus: 202 } : {}),
            elapsedSec: (t.spec.observation?.elapsedSec ?? 0) + (now - t.created) / 1000,
            unchanged: s.attempt,
          },
        })
        if (d.decision === 'wait') {
          Object.assign(t, d)
          t.state = 'waiting'
        } else s.due = now + 2500
      }
    }
    if (!result && data.retryAfterMs) {
      s.retryAt = now + data.retryAfterMs
      s.due = Math.max(s.retryAt, s.due)
      if (t.state === 'checking' && data.retryAfterMs >= 30000) {
        t.state = 'waiting'
        t.decision = 'wait'
        t.reason = 'server-retry-after'
      }
    }
    return this.save(t, result || before !== t.state ? t.reason : changed ? 'state-changed' : undefined)
  }
  probeFor(t) {
    const c = this.connector((t.nextStep ? t.spec.then : t.spec.resource).connector)
    check(c && digest(c) === (t.nextStep ? t.followHash : t.connectorHash), 'Connector changed')
    return c
  }
  requestCheck(t, now, force = false) {
    const s = t.triggers.find(isProbe)
    if (s) {
      s.due = Math.max(now, s.retryAt ?? 0)
      if (force) s.hit = false
    }
    return !!s
  }
  emit(owner, event, now = Date.now()) {
    keys(event, 'eventId source topic key revision data occurredAt taskId')
    // A CLI publisher can address a specific opaque task ID, including a
    // task owned by an attached host. Never fan out across hosts.
    const target = event.taskId ? this.read(name(event.taskId), owner === 'cli' ? undefined : owner) : null
    if (target) owner = target.owner
    const scope = target ? owner + '/' + target.taskId : owner
    const { eventId, source, topic, key, revision, data = {} } = event
    for (const field of [eventId, source, topic, key]) name(field)
    keys(data, 'state previous digest')
    for (const field of Object.values(data)) name(field)
    if (revision !== undefined) number(revision, 0, Number.MAX_SAFE_INTEGER)
    const hash = digest(event)
    const insert = this.db
      .prepare('INSERT OR IGNORE INTO inbox VALUES(?,?,?,?,?)')
      .run(scope, source, eventId, hash, now)
    if (!insert.changes) {
      check(
        this.db
          .prepare('SELECT hash FROM inbox WHERE scope=? AND source=? AND event=?')
          .get(scope, source, eventId).hash === hash,
        'Conflicting event ID',
      )
      return { duplicate: true, accepted: true }
    }
    let matched = 0
    const routes = this.db
      .prepare('SELECT id FROM routes WHERE source=? AND topic=? AND resource=?')
      .all(source, topic, key)
    for (const row of routes) {
      if (target && target.taskId !== row.id) continue
      const t = this.read(row.id)
      if (t.owner !== owner || !['waiting', 'checking', 'paused', 'blocked'].includes(t.state)) continue
      if (this.expire(t, now)) {
        this.save(t, t.reason)
        continue
      }
      let accepted = false
      for (const s of t.triggers) {
        if (s.type !== 'event' || s.topic !== topic || s.source !== source || s.key !== key) continue
        if ((s.from || s.mode === 'changed') && (revision == null || !data.state)) continue
        if (s.version != null && !(revision > s.version)) continue
        const before = s.last
        const gap = s.version != null && revision > s.version + 1
        const previous = data.previous ?? (gap ? null : before)
        const consistent = gap || before == null || previous === before
        s.version = revision
        s.last = data.state
        s.online = true
        accepted = true
        if (s.silenceSec) {
          s.due = now + s.silenceSec * 1000
          continue
        }
        const transition = s.from == null || previous === s.from
        const result = outcome(data.state, t.spec)
        // Identical heartbeats keep the original stabilization window. A
        // missing range or a conflicting previous state invalidates it.
        const continuing = !gap && before === data.state && (s.due != null || s.hit)
        const hit =
          consistent &&
          (continuing ||
            (transition &&
              (s.mode !== 'changed' || (previous != null && previous !== data.state)) &&
              (s.to
                ? s.to === data.state
                : s.mode === 'received' || s.mode === 'changed' || result === 'succeeded')))
        s.hit = hit && (!s.stableSec || Boolean(continuing && s.hit))
        s.failed = result === 'failed'
        if (s.stableSec) s.due = hit && !s.hit ? (continuing ? s.due : now + s.stableSec * 1000) : null
        if (!t.triggers.some(isProbe)) {
          s.receipt = { eventId, source, key, revision, state: data.state, at: now }
          t.receipt = s.receipt
        }
      }
      if (!accepted) continue
      matched++
      if (!['paused', 'blocked'].includes(t.state)) {
        if (!this.requestCheck(t, now, true)) {
          if (t.triggers.some((s) => s.failed)) this.finish(t, 'failed', 'event-failed', now)
          else this.evaluate(t, now, 'event')
        }
      }
      this.save(t, 'event')
    }
    return { accepted: true, matched }
  }
  occurrence(t, s, now) {
    const limit = t.spec.repeatCount ?? 1000
    const maxTurns = t.spec.limits?.maxReasoningTurns ?? 20
    const last = t.child && this.read(t.child)
    const busy = last && !final(last)
    if (busy && s.anchor === 'finish') {
      s.due = null
      return
    }
    const late = now - s.due > (s.graceSec ?? 60) * 1000
    const slots = []
    if (!late || s.misfire !== 'skip') {
      slots.push(s.due)
      if (late && s.misfire === 'catch_up') {
        while (slots.length < (s.catchUp ?? 3)) {
          const extra = next(s, slots.at(-1))
          if (extra > now) break
          slots.push(extra)
        }
      }
    }
    if (s.type === 'interval' && s.anchor !== 'finish') {
      s.due += (1 + Math.floor((now - s.due) / (s.everySec * 1000))) * s.everySec * 1000
    } else s.due = next(s, now)
    for (const at of slots) {
      if (busy || (['agent', 'local'].includes(t.spec.resume) && t.child && !final(this.read(t.child)))) {
        if (s.overlap === 'coalesce') s.pending = at
        continue
      }
      if (['agent', 'local'].includes(t.spec.resume) && t.occurrences >= maxTurns) {
        t.state = 'waiting_human'
        t.reason = 'reasoning-budget'
        break
      }
      const child = {
        ...t,
        taskId: id(),
        hash: id(),
        created: now,
        scheduleId: t.taskId,
        recurring: false,
        spec: { ...t.spec, requestId: undefined },
        triggers: [],
        scheduledAt: at,
        child: undefined,
      }
      child.receipt = { scheduledAt: at, at: now, state: 'due' }
      this.finish(child, 'succeeded', 'scheduled', now)
      t.child = child.taskId
      this.save(child, child.reason)
      t.occurrences++
      if (t.occurrences >= limit) {
        t.state = 'succeeded'
        t.completed = now
        break
      }
      if (s.anchor === 'finish' && !final(child)) {
        s.due = null
        break
      }
    }
  }
  settleParent(t, now) {
    if (!t.scheduleId || !final(t)) return
    const parent = this.read(t.scheduleId)
    if (parent.child !== t.taskId || final(parent)) return
    const s = parent.triggers[0]
    if (s.anchor === 'finish') s.due = next(s, now)
    if (s.pending) {
      s.due = now
      delete s.pending
    }
    this.save(parent, 'occurrence-ended')
  }
  tick(taskId, now = Date.now()) {
    const t = this.read(taskId)
    if (final(t) || t.next > now) return
    if (this.expire(t, now)) {
      this.settleParent(t, now)
      this.save(t, 'deadline')
      return
    }
    if (t.state === 'leased') {
      t.state = t.lease.started ? 'waiting_human' : 'ready'
      t.reason = t.lease.started ? 'delivery-unknown' : 'lease-expired'
      delete t.lease
      this.save(t, t.reason)
      return
    }
    if (t.recurring) {
      this.occurrence(t, t.triggers[0], now)
      this.save(t, 'schedule')
      return
    }
    let request
    if (t.gate && now >= t.notBefore) {
      t.gate = false
      this.requestCheck(t, now, true)
    }
    for (const [index, s] of t.triggers.entries()) {
      if (s.due == null || s.due > now) continue
      if (isProbe(s)) {
        if (t.probes >= (t.spec.limits?.maxProbes ?? 2000)) {
          t.state = 'waiting_human'
          t.reason = 'probe-budget'
          this.save(t, t.reason)
          return
        }
        // Reserve a retry in case the service dies before the response.
        s.due = now + 1000 * ((t.spec.limits?.probeTimeoutSec ?? 8) + 2)
        request = {
          taskId,
          generation: t.generation,
          index,
          resource: t.nextStep ? t.spec.then : t.spec.resource,
          timeout: (t.spec.limits?.probeTimeoutSec ?? 8) * 1000,
        }
      } else {
        s.hit = true
        s.due = null
        if (t.triggers.some(isProbe) && t.spec.match === 'all') {
          this.requestCheck(t, now, true)
        } else if (!t.triggers.some(isProbe)) t.receipt = s.receipt ?? { state: 'due', at: now, trigger: s.type }
      }
    }
    this.evaluate(t, now, 'timer')
    this.save(t, request ? undefined : t.reason)
    if (request && ['waiting', 'checking'].includes(t.state) && request.generation === t.generation) return request
  }
  control(owner, command, p, now = Date.now()) {
    if (command === 'list') return { tasks: this.list(owner).map(view) }
    if (command === 'emit') return this.emit(owner, p, now)
    if (command === 'connectors')
      return {
        connectors: this.db
          .prepare('SELECT name FROM connectors ORDER BY name')
          .all()
          .map((x) => x.name),
      }
    if (command === 'preview') {
      const s = sourceConfig(p, now)
      check(['cron', 'interval'].includes(s.type))
      const second = next(s, s.due)
      return { next: [s.due, second, next(s, second)].map((x) => new Date(x).toISOString()) }
    }
    const t = this.read(p.taskId, owner)
    if (command === 'history')
      return {
        history: this.db
          .prepare('SELECT at,reason,state FROM audit WHERE id=? ORDER BY rowid DESC LIMIT 120')
          .all(t.taskId)
          .reverse(),
      }
    if (this.expire(t, now)) {
      this.settleParent(t, now)
      this.save(t, t.reason)
    }
    if (command === 'status') return view(t)
    check(!final(t), 'Task has ended')
    if (p.expectedGeneration != null) check(t.generation === p.expectedGeneration, 'Stale generation')
    if (command === 'cancel') {
      t.generation++
      t.reason = 'cancelled'
      t.state = 'cancelled'
      t.completed = now
      delete t.lease
      if (t.child && !final(this.read(t.child))) this.control(owner, 'cancel', { taskId: t.child }, now)
    } else if (command === 'pause') {
      check(['checking', 'waiting', 'ready', 'leased'].includes(t.state), 'Cannot pause')
      t.generation++
      t.beforePause = t.lease?.started ? 'waiting_human' : t.state === 'leased' ? 'ready' : t.state
      delete t.lease
      t.state = 'paused'
    } else if (command === 'resume') {
      check(t.state === 'paused', 'Not paused')
      t.generation++
      t.state = t.beforePause
      if (['checking', 'waiting'].includes(t.state)) {
        if (!this.requestCheck(t, now, true) && !t.recurring) {
          if (t.triggers.some((s) => s.failed)) this.finish(t, 'failed', 'event-failed', now)
          else this.evaluate(t, now, 'resumed')
        }
      }
    } else if (command === 'edit') {
      check(t.recurring && ['waiting', 'paused'].includes(t.state), 'Edit applies to active schedules')
      const rule = sourceConfig(p.rule, now)
      check(['cron', 'interval'].includes(rule.type))
      t.generation++
      t.spec.sources = [p.rule]
      t.triggers = [rule]
    } else if (command === 'check') {
      check(['waiting', 'checking'].includes(t.state) && this.requestCheck(t, now, true), 'No active probe')
    } else if (command === 'claim') {
      check(t.state === 'ready', 'Not ready')
      check(!this.db.prepare("SELECT 1 FROM tasks WHERE owner=? AND state='leased'").get(owner), 'Session busy')
      t.state = 'leased'
      t.lease = { token: id(), until: now + 60000 }
      this.save(t, 'claimed')
      return { ...view(t), lease: t.lease.token, checkpoint: t.spec.checkpoint, stepId: t.spec.stepId }
    } else if (['renew', 'ack', 'begin'].includes(command)) {
      check(t.state === 'leased' && p.lease === t.lease.token && t.lease.until > now, 'Invalid lease')
      if (command === 'begin') {
        check(!t.lease.started, 'Already sent')
        t.lease.started = true
      }
      if (command === 'ack') {
        t.state = 'delivered'
        t.delivery = now
        delete t.lease
      } else t.lease.until = now + 60000
    } else if (command === 'resolve') {
      check(t.state === 'waiting_human' && p.confirm === true, 'Explicit review required')
      check(!['reasoning-budget', 'probe-budget'].includes(t.reason), 'Budget exhausted')
      if (t.spec.resume === 'local' && t.outcome) {
        t.generation++
        // Only retry the read-only assessment. Its input must describe the
        // original result, not the previous runtime's model availability.
        t.reason = t.evidenceReason ?? (t.outcome === 'failed' ? 'verified-failure' : 'verified-success')
        delete t.evidenceReason
        t.state = 'analyzing'
      } else if (t.dispatchId) {
        check(['delivered', 'cancelled'].includes(p.result), 'Confirm delivery or cancel')
        t.state = p.result
      } else {
        t.generation++
        t.state = 'waiting'
        for (const source of t.triggers) if (isProbe(source)) source.lastChange = now
        this.requestCheck(t, now, true)
      }
    } else throw Error('Unknown task command')
    this.settleParent(t, now)
    return this.save(t, command)
  }
}
