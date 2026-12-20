// The base owns the UI and the CLI queue. Desktop gets a private pipe, never
// the public card socket, MCP clients' prompts, or a copy of CLI task history.
import { spawn } from 'node:child_process'
import { accessSync, constants, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { selectedModel } from './models.mjs'

const active = job => ['queued','running'].includes(job.state)
const desktopOps = new Set(['ask','clearChat','remember','forget','editMemory','stopChat','interruptChat',
  'liveText','duplex','environment','chatModel','modelRemove'])
const support = join(homedir(),'Library/Application Support/OpenSkydive')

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
      if (readFileSync(join(root,'Resources/desktop-build'),'utf8').trim()!=='shared-ui-v1') continue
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
    const sync=setInterval(()=>this.discoverChange(),2500)
    sync.unref()
    signal.addEventListener('abort',()=>{
      clearInterval(sync)
      this.stop()
    },{once:true})
  }
  discoverChange(force=false) {
    const root=this.discover()
    if (!force && root===this.root) return
    this.root=root
    this.send({agentAvailable:!!root || !!this.child,chatModel:selectedModel(join(support,'Desktop/model.json'))})
  }
  // Merge only for display. Each worker persists and cancels its own jobs.
  publish(message,agent=false) {
    if (message.jobs) {
      if (agent) {
        this.remote=message
        this.send({chatModel:message.model})
      } else this.base=message
      if (!this.base) return
      const jobs=[...this.base.jobs,...(this.remote?.jobs??[])].sort((a,b)=>a.created-b.created)
      this.send({...this.base,jobs,error:message.error,held:this.base.held})
    } else if (message.harness) {
      if (agent) this.extension=message.harness
      else this.library=message.harness
      const base=this.library, ext=this.extension
      if (!base) return
      this.send({harness:ext ? {...ext,vision:base.vision,models:base.models,busy:base.busy||ext.busy,
        message:base.message||ext.message,catalogWarning:base.catalogWarning,catalogUpdatedAt:base.catalogUpdatedAt} : base})
    } else {
      if (agent && message.personal) this.busy=!!message.personal.status
      if (agent && message.panelEvent) this.panel=message.panelEvent==='closed'?undefined:message.id
      this.send(message)
    }
  }
  sendAgent(command) {
    if (this.child?.stdin.writable) this.child.stdin.write(JSON.stringify(command)+'\n')
  }
  start() {
    if (this.stopping) {
      this.send({agentError:'个人助理正在退出，请稍后再试。'})
      return false
    }
    if (this.child) return true
    this.discoverChange()
    if (!this.root) {
      this.send({agentError:'未找到兼容的 Desktop，请从应用程序打开新版 OpenSkydive Desktop。',show:true})
      return false
    }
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
      this.send({agentRunning:false,...(!this.stopping && {agentError:'个人助理已断开，请重新打开对话。未重放任何任务。'})})
      this.stopping=false
      this.discoverChange()
      if (this.base) this.publish(this.base)
      if (this.library) this.publish({harness:this.library})
    })
    this.sendAgent({op:'ready'})
    if (this.preferences) this.sendAgent(this.preferences)
    if (this.base?.held) this.sendAgent({op:'hold'})
    this.send({agentRunning:true})
    return true
  }
  stop() {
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
      this.sendAgent(command)
      return false
    }
    if (op==='modelRemove' && (this.base?.jobs.some(active) || this.base?.preparing)) {
      this.send({agentError:'请等待当前任务和模型准备结束。'})
      return true
    }
    if (op==='agentClose') {
      if (this.busy || this.remote?.jobs.some(active) || this.extension?.busy)
        this.send({agentError:'请先结束助理任务或等待模型准备完成。'})
      else this.stop()
      return true
    }
    if (op==='agentOpen' || op==='desktopOpen') {
      if (this.start() && op==='desktopOpen') this.send({desktopOpen:true})
      return true
    }
    if (op==='panel' && command.action==='preferences') this.preferences=command
    if (op==='hold' || (op==='panel' && command.action==='preferences')) {
      this.sendAgent(command)
      return false
    }
    if (this.remote?.jobs.some(job=>job.id===id) && ['panel','retry','cancel','remove'].includes(op)) {
      this.sendAgent(command)
      return true
    }
    if (!desktopOps.has(op) && !/^(session|skill|plugin)/.test(op)) return false
    if (this.start()) this.sendAgent(op==='chatModel'?{op:'select',id}:command)
    return true
  }
}
