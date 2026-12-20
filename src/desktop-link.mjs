// The base owns the UI and the CLI queue. Desktop gets a private pipe, never
// the public card socket, MCP clients' prompts, or a copy of CLI task history.
import { spawn } from 'node:child_process'
import { accessSync, constants, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const active = job => ['queued','running'].includes(job.state)

export function findDesktop(home=homedir()) {
  const name = 'OpenSkydive Desktop.app'
  const paths = [join(home,'Applications',name),join('/Applications',name)]
  try {
    const saved = JSON.parse(readFileSync(join(home,'Library/Application Support/OpenSkydive/desktop-link.json'),'utf8'))
    if (typeof saved.path==='string' && saved.path.startsWith('/') && saved.path.endsWith('/'+name)) paths.unshift(saved.path)
  } catch {}
  for (const path of paths) {
    try {
      const root=join(path,'Contents')
      if (readFileSync(join(root,'Resources/desktop-build'),'utf8').trim()!=='shared-ui-v2') continue
      accessSync(join(root,'Helpers/node'),constants.X_OK)
      accessSync(join(root,'Resources/worker.mjs'),constants.R_OK)
      return root
    } catch {}
  }
}

export class DesktopLink {
  constructor(send, signal, discover=findDesktop) {
    this.send=send
    this.discover=discover
    this.signal=signal
    signal.addEventListener('abort',()=>this.stop(),{once:true})
  }
  // Merge only for display. Each worker persists and cancels its own jobs.
  publish(message,remote=false) {
    if (message.jobs) {
      if (remote) {
        this.remote=message
        this.send({extensionModel:message.model})
      } else this.base=message
      if (!this.base) return
      const jobs=[...this.base.jobs,...(this.remote?.jobs??[])].sort((a,b)=>a.created-b.created)
      this.send({...this.base,jobs,error:message.error,held:this.base.held})
    } else if (message.harness) {
      if (remote) this.extension=message.harness
      else this.library=message.harness
      const base=this.library, ext=this.extension
      if (!base) return
      this.send({harness:ext ? {...ext,vision:base.vision,models:base.models,busy:base.busy||ext.busy,
        message:base.message||ext.message,catalogWarning:base.catalogWarning,catalogUpdatedAt:base.catalogUpdatedAt} : base})
    } else {
      if (remote && message.windowBusy!==undefined) this.busy=message.windowBusy
      if (remote && message.panelEvent) this.panel=message.panelEvent==='closed'?undefined:message.id
      this.send(message)
    }
  }
  forward(command) {
    if (this.child?.stdin.writable) this.child.stdin.write(JSON.stringify(command)+'\n')
  }
  open() {
    if (this.stopping) return this.send({windowError:'Desktop 正在退出，请稍后再试。'})
    if (this.child) return this.send({desktopOpen:true})
    if (this.pending) return
    const root=this.discover()
    if (!root) return this.send({windowError:'请安装兼容的 OpenSkydive Desktop。',show:true})
    // The native host verifies and loads the nested bundle before any worker
    // starts. Only this reply to a pending attach can start the private pipe.
    this.pending=root
    this.send({attachWindow:root})
  }
  start() {
    if (!this.pending || this.child || this.signal.aborted) return
    this.root=this.pending
    this.pending=undefined
    const cwd=join(this.root,'Resources')
    const env={}
    for (const key of ['HOME','USER','PATH','LANG','TMPDIR','LC_ALL','TZ','KRB5CCNAME','KRB5_CONFIG','OPENSKYDIVE_NO_LOG'])
      if (process.env[key]) env[key]=process.env[key]
    const child=this.child=spawn(join(this.root,'Helpers/node'),['--no-warnings',join(cwd,'worker.mjs')],{
      cwd,env,stdio:['pipe','pipe','ignore']
    })
    child.on('error',()=>{})
    child.stdin.on('error',()=>child.kill())
    createInterface({input:child.stdout}).on('line',line=>{
      if (this.child!==child || this.signal.aborted) return
      try { this.publish(JSON.parse(line),true) } catch { child.kill() }
    })
    child.once('close',()=>{
      if (this.signal.aborted || this.child!==child) return
      if (this.panel) this.send({panelEvent:'closed',id:this.panel})
      this.child=this.remote=this.extension=this.panel=undefined
      this.busy=false
      this.send({detachWindow:true,...(!this.stopping && {windowError:'Desktop 已断开，请重新打开。未重放任何任务。'})})
      this.stopping=false
      this.root=undefined
      if (this.base) this.publish(this.base)
      if (this.library) this.publish({harness:this.library})
    })
    this.forward({op:'ready'})
    if (this.preferences) this.forward(this.preferences)
    if (this.base?.held) this.forward({op:'hold'})
    this.send({desktopOpen:true})
  }
  stop() {
    this.pending=undefined
    const child=this.child
    if (!child || this.stopping) return
    this.stopping=true
    child.stdin.end()
    const timer=setTimeout(()=>child.kill(),4000)
    timer.unref()
    child.once('close',()=>clearTimeout(timer))
  }
  route(command) {
    const {op,id}=command
    if (op==='modelStop' && this.extension?.busy) {
      this.forward(command)
      return false
    }
    if (op==='modelRemove' && (this.base?.jobs.some(active) || this.base?.preparing)) {
      this.send({windowError:'请等待当前任务和模型准备结束。'})
      return true
    }
    if (op==='windowReady') { this.start();return true }
    if (op==='windowFailed') { this.pending=undefined;return true }
    if (op==='windowClose') {
      if (this.busy || this.remote?.jobs.some(active) || this.extension?.busy)
        this.send({windowError:'请先结束 Desktop 任务或等待模型准备完成。'})
      else this.stop()
      return true
    }
    if (op==='desktopOpen') { this.open();return true }
    if (op==='panel' && command.action==='preferences') this.preferences=command
    if (op==='hold' || (op==='panel' && command.action==='preferences')) {
      this.forward(command)
      return false
    }
    if (this.remote?.jobs.some(job=>job.id===id) && ['panel','retry','cancel','remove'].includes(op)) {
      this.forward(command)
      return true
    }
    if (op!=='extensionCommand' && op!=='modelRemove') return false
    if (this.child && !this.stopping) this.forward(op==='extensionCommand'?command.payload:command)
    else this.send({windowError:'请先打开 OpenSkydive Desktop。'})
    return true
  }
}
