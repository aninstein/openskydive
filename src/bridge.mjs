import { ensureTaskHost } from './result.mjs'
import { VideoWindow } from './video.mjs'
import { spawn, execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

// Only the private conversation worker needs Desktop-specific live collaboration.
// An MCP process launched from the same bundle uses the base helper like any CLI.
const agent = import.meta.url.endsWith('/Contents/Resources/src/bridge.mjs') &&
  process.argv[1] === fileURLToPath(new URL('../worker.mjs',import.meta.url))
export const executable = fileURLToPath(new URL(agent ? '../../MacOS/OpenSkydive Desktop' :
  '../bin/compat/OpenSkydive.app/Contents/MacOS/OpenSkydive', import.meta.url))

export async function doctor(signal) {
  const { stdout } = await promisify(execFile)(executable, ['--doctor'], { signal, timeout: 8000 })
  return JSON.parse(stdout)
}

// Transport flags select CLI/MCP presentation. The native service decides screen sharing.
export const cliBridge = () => new Bridge(executable, ['--service','--immediate',process.argv[2] === 'mcp' ? '--mcp' : '--cli'])

// A single outstanding request keeps the native process and the model in lockstep.
export class Bridge {
  // A takeover can arrive between requests, even during Ollama inference.
  // A new frame after resume creates a new cancellation scope.
  turn = new AbortController()
  constructor(command = executable, args = command === executable ? ['--service'] : []) {
    this.taskHost = process.platform === 'darwin' && !agent && command === executable && (args.includes('--motion') || args.includes('--immediate') || args.includes('--shared-ui'))
    const video = new VideoWindow()
    const child = this.child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    this.closed = new Promise(resolve => child.once('close', () => {
      video.clear()
      this.ended = true
      this.pending?.reject(new Error('OpenSkydive 已停止或空闲超时，请勿自行重启。'))
      resolve()
    }))
    const fail = err => {
      this.pending?.reject(err)
      this.stop()
    }
    child.on('error', fail)
    child.stdin.on('error', fail)
    createInterface({ input: child.stdout }).on('line', line => {
      try {
        const data = JSON.parse(line)
        if (data.event === 'streamFrame') {
          video.push(data)
          return
        }
        if (data.event === 'panelPaused' || data.event === 'takeover') video.clear()
        if (data.frame && data.scope) data.video = video.prior(data)
        if (data.event === 'panel') {
          this.onPanel?.(data)
          return
        }
        if (data.event === 'panelPaused' || data.event === 'panelResumed') {
          this.panelPaused = data.event === 'panelPaused'
          this.pending?.watchdog()
          return
        }
        if (data.event && this.onLive && ['video','onset','speech','pause','resume','end'].includes(data.event)) {
          if(data.event==='pause'||data.event==='resume')this.livePaused=data.event==='pause'
          this.onLive(data)
          return
        }
        if (data.event === 'takeover' || data.event === 'sceneChanged') {
          this.turn.abort(data.event)
          return
        }
        if (data.frame && this.turn.signal.aborted) this.turn = new AbortController()
        if (typeof data.partial === 'string') return this.pending?.partial?.(data.partial)
        if (data.error) this.pending?.reject(new Error(data.error))
        else this.pending?.resolve(data)
      } catch {
        fail(new Error('OpenSkydive 原生助手返回了无效数据'))
      }
    })
  }

  // Window events remain available while a desktop RPC awaits user input.
  panel(action, note) {
    if (!this.ended && !this.stopping && this.child.stdin.writable)
      this.child.stdin.write(JSON.stringify({op:'panel', mode:action, note})+'\n')
  }

  liveText(text) {
    if(!this.onLive || this.livePaused || this.ended || this.stopping)return false
    this.child.stdin.write(JSON.stringify({op:'liveText',goal:text})+'\n')
    return true
  }

  async preload(signal) {
    if (this.taskHost) await this.send({op:'preload'}, signal)
  }

  async send(request, signal, partial) {
    signal.throwIfAborted()
    if (this.taskHost && !this.hostReady && ['indicator','preload','prepare','start','webStart','routine'].includes(request.op)) {
      await ensureTaskHost()
      this.hostReady = true
      signal.throwIfAborted()
    }
    if (this.ended || this.stopping) throw new Error('请先开始 OpenSkydive 会话')
    if (this.pending) throw new Error('上一项操作尚未结束')
    const cancel = () => this.stop()
    signal.addEventListener('abort', cancel, { once: true })
    // A user pause can outlast an individual RPC. Keep the job-wide
    // cancellation signal, and restart the RPC timer on explicit resume.
    let timer
    const watchdog = () => {
      clearTimeout(timer)
      if (!this.panelPaused) timer = setTimeout(cancel, 185000)
    }
    watchdog()
    try {
      return await new Promise((resolve, reject) => {
        this.pending = { resolve, reject, partial, watchdog }
        this.child.stdin.write(JSON.stringify(request) + '\n')
      })
    } finally {
      this.pending = undefined
      clearTimeout(timer)
      signal.removeEventListener('abort', cancel)
    }
  }

  async stop() {
    if (!this.ended && !this.stopping) {
      this.stopping = true
      this.child.kill('SIGTERM')
      const timer = setTimeout(() => this.child.kill('SIGKILL'), 1200)
      await this.closed
      clearTimeout(timer)
    }
    return this.closed
  }
}

// Read-only tasks have no control session. Tie the native indicator lifetime
// to the actual work, and propagate Stop even when the task is awaiting I/O.
export async function withTaskIndicator(mode, signal, run, makeBridge = cliBridge) {
  signal.throwIfAborted()
  const feedback = makeBridge()
  const stopped = new AbortController()
  feedback.closed.then(() => stopped.abort())
  const active = AbortSignal.any([signal, stopped.signal])
  try {
    await feedback.send({op:'indicator', mode}, active)
    return await run(active, phase => feedback.send({op:'phase', mode:phase}, active))
  } finally {
    await feedback.stop()
  }
}
