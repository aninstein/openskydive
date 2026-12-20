import { reason } from './reason.mjs'
import { watch } from 'node:fs'
import { basename, dirname } from 'node:path'
import { probe, stream } from './connectors.mjs'
import { Store, final, view } from './store.mjs'
import { decide } from './policy.mjs'
import { check, object } from './spec.mjs'

// The partial index on tasks(due) is the persistent priority queue. No timer
// per wait, and no O(number of jobs) rebuild after ordinary updates.
export class Runtime {
  constructor(path, publish = () => {}, activity = () => {}) {
    this.publish = publish
    this.activity = activity
    this.watched = new Map()
    this.inflight = new Map()
    this.queue = new Map()
    this.counts = new Map()
    this.analysis = new Map()
    this.db = new Store(path, (t) => this.changed(t))
    this.recover()
    this.gc = setInterval(() => this.cleanup(), 3600000)
    this.gc.unref()
  }
  cleanup() {
    const horizon = Date.now() - 30 * 86400000
    this.db.db
      .prepare('DELETE FROM audit WHERE at<? AND id NOT IN (SELECT id FROM tasks WHERE due IS NOT NULL)')
      .run(horizon)
    this.db.db
      .prepare(
        'DELETE FROM inbox WHERE at<? AND NOT EXISTS(SELECT 1 FROM tasks WHERE due IS NOT NULL AND owner=scope)',
      )
      .run(horizon)
  }
  recover() {
    for (const t of this.db.active()) {
      this.syncWatch(t)
      if (t.state === 'analyzing') this.analyze(t)
      if (['waiting', 'checking'].includes(t.state) && this.db.requestCheck(t, Date.now(), true)) {
        this.db.tx(() => this.db.save(t, 'reconcile'))
      }
    }
    // The first RPC can arrive before a zero-delay timer. Settle overdue
    // local work before exposing the recovered state, even beyond one batch.
    // Use a snapshot of IDs, then re-read in tick in case a dependency changed.
    const due = this.db.db.prepare('SELECT id FROM tasks WHERE due<=? ORDER BY due').all(Date.now())
    this.dispatchDue(due)
  }
  analyze(t) {
    this.analysis.set(t.taskId, t.generation)
    if (this.analyzer) return
    this.analyzer = new AbortController()
    void this.drainAnalysis()
  }
  async drainAnalysis() {
    while (!this.closed && this.analysis.size) {
      const [taskId, generation] = this.analysis.entries().next().value
      this.analysis.delete(taskId)
      const t = this.db.read(taskId)
      if (t.generation !== generation || t.state !== 'analyzing' || t.deadline <= Date.now()) continue
      this.analyzingId = taskId
      let assessment
      try {
        assessment = await reason(t, AbortSignal.any([this.analyzer.signal, AbortSignal.timeout(60000)]))
      } catch {
        /* Preserve the original evidence for review. */
      }
      if (this.closed) return
      this.analyzingId = undefined
      this.analyzer = new AbortController()
      this.db.tx(() => {
        const current = this.db.read(taskId)
        if (current.generation !== generation || current.state !== 'analyzing') return
        const now = Date.now()
        if (!this.db.expire(current, now)) {
          if (assessment) {
            current.assessment = assessment
            current.completed = now
            current.state = current.outcome
          } else {
            current.evidenceReason = current.reason
            current.reason = 'local-model-unavailable'
            current.state = 'waiting_human'
          }
        }
        this.db.settleParent(current, now)
        this.db.save(current, assessment ? 'assessed' : current.reason)
      })
      this.arm()
    }
    this.analyzer = null
  }
  changed(t) {
    if (t.state === 'analyzing') this.analyze(t)
    else if (this.analyzingId === t.taskId) this.analyzer?.abort()
    this.syncWatch(t)
    for (const entry of this.inflight.values()) {
      const pending = entry.requests.get(t.taskId)
      if (pending && (pending.generation !== t.generation || !['waiting', 'checking'].includes(t.state))) {
        entry.requests.delete(t.taskId)
        if (!entry.requests.size) entry.ctl.abort()
      }
    }
    const q = this.queue.get(t.taskId)
    if (q && (q.generation !== t.generation || !['waiting', 'checking'].includes(t.state)))
      this.queue.delete(t.taskId)
    this.publish(t.owner, view(t))
  }
  syncWatch(t) {
    const key = t.taskId
    const existing = this.watched.get(key)
    if (existing && existing.generation === t.generation && ['checking', 'waiting'].includes(t.state)) return
    existing?.close()
    this.watched.delete(key)
    if (!['checking', 'waiting'].includes(t.state) || !t.triggers.some((s) => ['file', 'poll'].includes(s.type)))
      return
    let c
    try {
      c = this.db.probeFor(t)
    } catch {
      return
    }
    if (c.type === 'http' && !c.stream) return
    let pending
    const changed = (online) => {
      if (pending || this.closed) return
      pending = setTimeout(() => {
        pending = undefined
        if (this.closed) return
        this.db.tx(() => {
          const current = this.db.read(key)
          if (current.generation !== t.generation || !['waiting', 'checking'].includes(current.state)) return
          this.db.requestCheck(current, Date.now(), true)
          current.triggers.find((s) => ['poll', 'file'].includes(s.type)).online = online
          this.db.save(current, 'change-notification')
        })
        this.arm()
      }, 100)
    }
    const ctl = new AbortController()
    if (c.type === 'file') {
      try {
        const watcher = watch(dirname(c.path), { signal: ctl.signal }, (_, filename) => {
          if (!filename || filename === basename(c.path)) changed(true)
        })
        watcher.on('error', () => changed(false))
      } catch {
        /* Polling still works if the directory doesn't exist yet. */
      }
    } else void stream(c, ctl.signal, changed)
    this.watched.set(key, {
      generation: t.generation,
      close() {
        clearTimeout(pending)
        ctl.abort()
      },
    })
  }
  handle({ owner, command, spec = {}, mode }) {
    check(typeof owner === 'string' && owner.length > 0 && owner.length < 256 && object(spec))
    if (command === 'decide') return decide(spec)
    if (command === 'binding') return this.db.binding(spec.goal)
    if (command === 'plan') {
      const result = this.db.tx(() => this.db.plan(owner, spec, mode))
      this.arm()
      return result
    }
    if (command === 'connector') {
      check(owner === 'cli')
      return this.db.putConnector(spec)
    }
    if (command === 'wake' && owner === 'cli') {
      this.recover()
      return { reconciled: true }
    }
    if (command === 'health')
      return {
        pid: process.pid,
        active: this.activeCount(),
        inflight: this.inflight.size,
        watchers: this.watched.size,
      }
    if (command === 'ready')
      return (
        this.db.db
          .prepare("SELECT id FROM tasks WHERE owner=? AND state='ready' ORDER BY rowid LIMIT 1")
          .get(owner) ?? {}
      )
    if (['begin', 'resolve'].includes(command))
      check(owner === 'cli' || owner.startsWith('desktop:') || command === 'begin', 'Review from local CLI')
    const result = this.db.tx(() =>
      ['auto', 'wait', 'schedule'].includes(command)
        ? this.db.register(owner, spec, command, mode ?? 'notify_only')
        : this.db.control(owner, command, spec),
    )
    this.arm()
    return result
  }
  activeCount() {
    return this.db.db.prepare('SELECT count(*) AS n FROM tasks WHERE due IS NOT NULL').get().n
  }
  arm() {
    if (this.closed) return
    clearTimeout(this.timer)
    const next = this.db.db.prepare('SELECT due FROM tasks WHERE due IS NOT NULL ORDER BY due LIMIT 1').get()
    if (this.hasWork !== Boolean(next)) {
      this.hasWork = Boolean(next)
      this.activity(this.hasWork)
    }
    if (next) this.timer = setTimeout(() => this.tick(), Math.min(60000, Math.max(0, next.due - Date.now())))
  }
  tick() {
    const rows = this.db.db.prepare('SELECT id FROM tasks WHERE due<=? ORDER BY due LIMIT 128').all(Date.now())
    this.dispatchDue(rows)
  }
  dispatchDue(rows) {
    for (const row of rows) {
      const request = this.db.tx(() => this.db.tick(row.id))
      if (request) this.queue.set(row.id, request)
    }
    this.pump()
    this.arm()
  }
  pump() {
    if (this.closed) return
    for (const [taskId, r] of this.queue) {
      if (this.inflight.size >= 16) break
      const t = this.db.read(taskId)
      const name = r.resource.connector
      const n = this.counts.get(name) ?? 0
      if (n >= 4) continue
      this.queue.delete(taskId)
      if (t.generation !== r.generation || !['waiting', 'checking'].includes(t.state) || t.deadline <= Date.now())
        continue
      let c
      try {
        c = this.db.probeFor(t)
      } catch {
        this.record(r, null, { blocked: true, message: 'Connector changed' })
        continue
      }
      const key = JSON.stringify([t.owner, name, r.resource, r.timeout])
      if (this.inflight.has(key) && !this.inflight.get(key).ctl.signal.aborted) {
        this.inflight.get(key).requests.set(taskId, r)
        continue
      }
      const ctl = new AbortController()
      const requests = new Map([[taskId, r]])
      this.inflight.set(key, { ctl, requests })
      this.counts.set(name, n + 1)
      const signal = AbortSignal.any([ctl.signal, AbortSignal.timeout(r.timeout)])
      probe(c, r.resource, signal)
        .then(
          (data) => {
            for (const request of requests.values()) this.record(request, data)
          },
          (error) => {
            const message = /^(HTTP \d+|Wrong resource identity|Oversized receipt|Invalid receipt)$/.test(
              error.message,
            )
              ? error.message
              : error.code === 'ENOENT'
                ? 'Awaiting receipt file'
                : 'Probe unavailable'
            for (const request of requests.values())
              this.record(request, null, {
                message,
                retry: error.retry,
                blocked: error.blocked || message === 'Wrong resource identity',
              })
          },
        )
        .finally(() => {
          if (this.inflight.get(key)?.ctl === ctl) this.inflight.delete(key)
          this.counts.set(name, this.counts.get(name) - 1)
          this.pump()
          this.arm()
        })
    }
  }
  record(r, data, error) {
    if (this.closed) return
    this.db.tx(() => {
      const t = this.db.read(r.taskId)
      if (final(t) || t.generation !== r.generation) return
      const result = this.db.observation(r.taskId, r.generation, r.index, data, error)
      if (result && t.scheduleId) this.db.settleParent(this.db.read(t.taskId), Date.now())
    })
  }
  close() {
    this.closed = true
    this.analyzer?.abort()
    clearTimeout(this.timer)
    clearInterval(this.gc)
    for (const watcher of this.watched.values()) watcher.close()
    for (const { ctl } of this.inflight.values()) ctl.abort()
    this.db.close()
  }
}
