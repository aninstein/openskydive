import { acquireDesktop } from './desktop-queue.mjs'
import { ensureTaskHost } from './result.mjs'
import { viewKey } from './page-state.mjs'
import { VideoWindow } from './video.mjs'
import { negotiate } from './capabilities.mjs'
import { commandTiming } from './trace.mjs'
import { randomUUID } from 'node:crypto'
import { spawn, execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createInterface } from 'node:readline'
import { promisify } from 'node:util'

export const executable = fileURLToPath(new URL('../bin/compat/OpenSkydive.app/Contents/MacOS/OpenSkydive', import.meta.url))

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
  #acks = new Map()
  constructor(command = executable, args = command === executable ? ['--service'] : []) {
    this.taskHost = process.platform === 'darwin' && command === executable && (args.includes('--motion') || args.includes('--immediate') || args.includes('--shared-ui'))
    const video = new VideoWindow()
    const child = this.child = spawn(command, args, { stdio: ['pipe', 'pipe', 'ignore'] })
    this.closed = new Promise(resolve => child.once('close', () => {
      video.clear()
      this.capabilities = undefined
      this.authority = undefined
      this.turn.abort('closed')
      this.ended = true
      for(const pending of this.#acks.values())pending.finish()
      this.pending?.reject(new Error('OpenSkydive 已停止当前执行，请核对本步结果。'))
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
        if (data.event === 'controlAck') {
          const pending=this.#acks.get(data.commandID)
          if(pending && data.instanceID===this.instanceID && pending.epoch===data.epoch)pending.finish(data)
          return
        }
        if (data.event === 'streamFrame') {
          if (this.panelPaused || this.turn.signal.reason === 'takeover') return
          if (!viewKey(data) || viewKey(data)!==this.view) return
          if (video.push(data)) this.onStreamFrame?.(data)
          return
        }
        if (data.event === 'panelPaused' || data.event === 'takeover' || data.event === 'sceneChanged') {
          this.view=undefined
          video.clear()
          this.onStreamFrame?.(null)
        }
        if (data.event==='calculation' && this.pending?.op==='routine'){
          this.calculation?.(data)
          return
        }
        if (data.event === 'lesson') {this.onLesson?.(data.lesson);return}
        if (data.event === 'panel') {
          this.onPanel?.(data)
          return
        }
        if (data.event === 'panelPaused' || data.event === 'panelResumed') {
          this.panelPaused = data.event === 'panelPaused'
          if(!this.panelPaused && data.physical===true)this.onPhysicalResume?.()
          this.pending?.watchdog()
          return
        }
        if (data.event && this.onLive && ['video','onset','speech','pause','resume','end'].includes(data.event)) {
          if(data.event==='pause'||data.event==='resume')this.livePaused=data.event==='pause'
          this.onLive(data)
          return
        }
        if (data.event === 'takeover' || data.event === 'sceneChanged') {
          if (data.event === 'takeover') {
            const revoked = Number.isSafeInteger(data.controlRev) ? data.controlRev : 0
            this.revokedThrough = Math.max(this.revokedThrough ?? 0, revoked, this.authority?.rev ?? 0, this.pending?.rev ?? 0)
            this.authority = undefined
            if (this.pending) this.pending.taken = true
            if(data.physical===true)this.onPhysicalInput?.()
            this.onTakeover?.(data.physical===true)
          }
          this.turn.abort(data.event)
          return
        }
        // Unsubscribed and future events must not consume the outstanding reply.
        if (data.event || !this.pending || this.pending.settled) return
        if (data.commandID !== undefined && data.commandID !== this.pending.commandID) return
        if (this.pending.commandID && this.capabilities?.commandTiming === 1 &&
            data.commandID === undefined) {
          // A decode failure can occur before native has an id. Never accept
          // an uncorrelated success, or wait for a second reply after failure.
          if (data.error) fail(new Error('无法关联动作回执，请核对执行结果'))
          return
        }
        if (typeof data.partial === 'string') return this.pending.partial?.(data.partial)
        this.pending.settled = true
        if (data.timing !== undefined) {
          const timing = this.pending.commandID && this.capabilities?.commandTiming === 1 && commandTiming(data.timing)
          if (timing) data.timing = timing
          else delete data.timing
        }
        const act = this.pending.op === 'act'
        if (this.pending.op==='observe' && this.pending.taken && !data.error && this.onTakeover) {
          this.pending.resolve({takeover:true,interrupted:'控制权已改变，请重新观察'})
          return
        }
        if (act && !data.error && (this.pending.taken || data.takeover ||
            (this.pending.rev !== undefined && data.commandRev !== this.pending.rev))) {
          if (this.pending.rev !== undefined) {
            this.revokedThrough = Math.max(this.revokedThrough ?? 0,this.pending.rev)
            this.turn.abort('takeover')
          }
          data.takeover = true
          data.interrupted = '控制权已改变，请重新观察并核对已执行的步骤'
          delete data.frame
        }
        if (act && !data.error && this.pending.rev !== undefined && (data.partialInput || data.dispatch === 'partial')) {
          data.partialInput = true
          data.interrupted ??= '动作只派发了一部分，请重新观察并核对现场'
          delete data.frame
        }
        if (act && !data.error && this.pending.rev !== undefined &&
            (!['none','partial','complete'].includes(data.dispatch) || !['none','posted'].includes(data.release) && !(this.pending.motor && data.release==='held'))) {
          data.interrupted = '无法确认输入或释放状态，请手动核对'
          data.partialInput = true
          delete data.frame
        }
        if (!data.error && data.frame) {
          const view=viewKey(data)
          if (!view || view!==this.view) {
            video.clear()
            if (this.view) this.onStreamFrame?.(null)
            this.view=view
          }
          if (data.scope) data.video = video.prior(data)
          if (Object.hasOwn(data, 'capabilities')) {
            const next = negotiate(data.capabilities, this.mode, this.entry)
            if (this.capabilities?.controlRevision && !next?.controlRevision)
              return fail(new Error('接管能力已丢失，请停止并核对现场'))
            if (next?.interruptWhileBusy) {
              if (typeof data.instanceID!=='string' || !data.instanceID ||
                  (this.instanceID && data.instanceID!==this.instanceID))
                return fail(Error('原生实例已变化，请停止并核对现场'))
              this.instanceID=data.instanceID
            }
            this.capabilities = next
          }
          if (this.capabilities?.controlRevision) {
            if (!Number.isSafeInteger(data.controlRev) || data.controlRev <= (this.revokedThrough ?? 0) || this.panelPaused ||
                (act && data.controlRev !== this.pending.rev))
              return fail(new Error('控制版本无效，请停止并核对现场'))
            if (act && this.turn.signal.reason === 'sceneChanged') this.turn = new AbortController()
            this.authority = {frame:data.frame,rev:data.controlRev}
          }
          if (this.turn.signal.aborted && !this.panelPaused && !act) this.turn = new AbortController()
          if (this.capabilities) data.capabilities = this.capabilities
        }
        if (data.error) this.pending?.reject(new Error(data.error))
        else this.pending?.resolve(data)
      } catch {
        fail(new Error('OpenSkydive 原生助手返回了无效数据'))
      }
    })
  }

  // Independent of the ordinary RPC slot, including during a held drag.
  async control(op,epoch) {
    if (!['interrupt','handback'].includes(op) || !this.capabilities?.interruptWhileBusy ||
        !this.instanceID || !Number.isSafeInteger(epoch) || epoch<1 || this.stopping || this.ended)
      throw Error('无法确认中断通道')
    const commandID=randomUUID()
    if (op==='interrupt') {
      this.authority=undefined
      if(this.pending)this.pending.taken=true
      this.turn.abort('takeover')
    }
    const start=performance.now()
    const result=await new Promise(resolve=>{
      const timer=setTimeout(()=>finish(),2000)
      const finish=data=>{
        clearTimeout(timer)
        this.#acks.delete(commandID)
        resolve(data)
      }
      this.#acks.set(commandID,{epoch,finish})
      this.child.stdin.write(JSON.stringify({op,epoch,commandID,instanceID:this.instanceID})+'\n')
    })
    if(op==='handback' && result?.accepted===false && result.waitingForInput===true &&
       Number.isSafeInteger(result.controlRev))return {waitingForInput:true}
    if(result?.accepted!==true || !Number.isSafeInteger(result.controlRev)) {
      if(!result || op==='interrupt')await this.stop()
      throw Error('请在本机交回控制并重新观察，无法确认释放时停止任务')
    }
    return {controlRev:result.controlRev,elapsedMs:Math.round(performance.now()-start)}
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
    // Admission waits are cancellable and do not hold the interrupt pipe.
    // The native lease is still mandatory and lasts until the child exits.
    if(this.taskHost && ['start','routine','webStart'].includes(request.op) && !this.admitted){
      if(this.admitting)throw Error('Already awaiting desktop')
      this.admitting=true
      const closed=new AbortController()
      this.closed.then(()=>closed.abort())
      try{
        const release=await acquireDesktop(AbortSignal.any([signal,closed.signal]))
        this.closed.then(release).catch(()=>{})
        this.admitted=true
      }finally{this.admitting=false}
      signal.throwIfAborted()
      if(this.ended || this.stopping)throw Error('Desktop closed while waiting')
    }
    // Re-check after desktop admission. An onset or a correction can arrive
    // while the helper starts or while another process owns the desktop.
    if(this.beforeDispatch && ['act','routine','webAct','webCheck','webPermit','transfer','start','webStart'].includes(request.op)){
      await this.beforeDispatch(request,signal)
      signal.throwIfAborted()
      if(this.ended || this.stopping)throw Error('Desktop stopped')
    }
    if (request.op === 'start') {
      this.capabilities = undefined
      this.authority = undefined
      this.revokedThrough = 0
      this.mode = request.mode
      this.entry = request.remote ? 'online' : 'local'
    }
    if (request.op === 'act' && this.capabilities?.controlRevision) {
      if (!this.authority || this.authority.frame !== request.frame || this.panelPaused || this.turn.signal.aborted) {
        // No write to the native pipe has happened. Only the local live
        // planner can reacquire a frame and propose a different command.
        if(this.entry==='local' && this.beforeDispatch && this.turn.signal.aborted && !this.panelPaused &&
           ['sceneChanged','takeover'].includes(this.turn.signal.reason))
          return {completed:0,dispatch:'none',release:'none',stale:true,takeover:this.turn.signal.reason==='takeover'}
        throw Error('控制权或画面已变化，请重新观察')
      }
      request = {...request,controlRev:this.authority.rev}
      this.authority = undefined
    }
    if (request.op === 'act' && this.capabilities?.commandTiming === 1 && !request.commandID)
      request = { ...request, commandID: randomUUID() }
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
        this.pending = { resolve, reject, partial, watchdog, op:request.op,
          commandID:request.commandID, rev:request.controlRev, motor:!!request.motorChunk }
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
