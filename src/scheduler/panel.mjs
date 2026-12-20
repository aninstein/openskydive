import { task, token, installed } from './client.mjs'
import { consume } from './host.mjs'
import { setTimeout as delay } from 'node:timers/promises'

// Binding is independent of the currently selected tab in the UI.
export function desktopBinding(dir, thread) {
  return token(JSON.stringify([dir, thread?.id, thread?.workspace, thread?.fingerprint, thread?.wakeEpoch]))
}
export class PanelTasks {
  constructor(host, dir) {
    this.host = host
    this.dir = dir
  }
  get owner() {
    return 'desktop:' + desktopBinding(this.dir, this.host.thread)
  }
  close() {
    this.ctl?.abort()
    this.ctl = null
  }
  bind() {
    if (this.host.closed || !installed()) return
    const owner = this.owner
    if (this.current === owner && this.ctl) return
    this.close()
    this.current = owner
    this.ctl = new AbortController()
    const signal = this.ctl.signal
    const host = this.host
    const available = () =>
      !signal.aborted &&
      !host.closed &&
      this.owner === owner &&
      !host.active &&
      !host.pending.size &&
      (!host.hosted || Boolean(host.key && host.thread.admitted))
    void consume(owner, signal, available, (packet) => host.onWake(packet, signal))
    void this.observe(owner, signal)
  }
  async observe(owner, signal) {
    while (!signal.aborted) {
      try {
        const data = await task('list', {}, { owner, signal })
        if (signal.aborted) return
        this.items = data.tasks
        this.host.write({ deferred: this.items })
        await task('changes', {}, { owner, signal, timeout: 35000 })
      } catch {
        if (signal.aborted) return
        await delay(3000, undefined, { signal }).catch(() => {})
      }
    }
  }
  async control(command, spec, signal) {
    if (
      !['auto', 'pause', 'resume', 'cancel', 'check', 'schedule', 'edit', 'preview', 'resolve'].includes(command)
    )
      throw Error('不支持的长任务操作')
    const result = await task(command, spec, { owner: this.owner, mode: 'on_reconnect', signal })
    this.bind()
    return result
  }
}
