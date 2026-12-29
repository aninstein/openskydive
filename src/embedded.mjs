import { liveConfig, setupLive } from './realtime-client.mjs'
import { pluginOwner } from './scheduler/host.mjs'
import { task,installed } from './scheduler/client.mjs'
import { createRequire } from 'node:module'
import { direct } from './intent.mjs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { focusAssistant } from './result.mjs'
import { Bridge } from './bridge.mjs'
import { runDesktop } from './assistant.mjs'
import { TaskQueue } from './tasks.mjs'
import { Cooperation } from './cooperate.mjs'

const version = createRequire(import.meta.url)('../package.json').version
const path = '/api/openskydive.tasks'
const storage = process.env.DSH_HOME || join(homedir(),'.dsh')
const host = import.meta.url.includes('/profiles/desktop/') ? 'desktop' : 'web'
const history = join(storage,'openskydive',host+'-tasks.json')

export class EmbeddedBoard {
  constructor({selection=liveConfig,blocked = () => false, file = history, run = runDesktop, connect = () => new Bridge()} = {}) {
    this.selection=selection
    this.blocked = blocked
    this.connect = connect
    this.lifetime = new AbortController()
    this.openRequests = new Map()
    this.coop = new Cooperation()
    this.replies = new Map()
    this.options = {file,run:(job,signal,progress,trace)=>run(job,signal,progress,blocked,true,text=>{
      const entry=this.replies.get(job.id)
      if(entry&&!signal.aborted)entry.text=text
    },trace),update:()=>{}}
  }

  async assist(agent,signal){
    signal.throwIfAborted()
    const grant=this.coop.take(agent)
    const queue=this.queue ??= new TaskQueue(this.options)
    if(queue.active||queue.held||queue.jobs.some(j=>j.state==='queued')){
      grant.phase='returned'
      return {status:'desktop-busy'}
    }
    if(grant.mode==='control'&&this.blocked()){
      grant.phase='returned'
      return {status:'input-blocked'}
    }
    const config=this.selection()
    if(!config || grant.model!==config.model || grant.liveRevision!==config.revision)throw Error(setupLive)
    const id=queue.add({...grant,goal:grant.desktop,liveConfig:config})
    grant.desktopId=id
    const job=queue.jobs.find(j=>j.id===id)
    const entry={}
    this.replies.set(id,entry)
    const cancel=()=>queue.command({op:'cancel',id})
    signal.addEventListener('abort',cancel,{once:true})
    try {
      await queue.idle
      signal.throwIfAborted()
      return {status:job.result,completed:job.completed,actions:job.actions??[],
        ...(job.result==='matched'&&{matched:grant.until}),
        ...(job.result==='model-reports-done'&&entry.text&&{unverifiedScreenData:entry.text})}
    } finally {
      if(grant.phase==='desktop')grant.phase='returned'
      signal.removeEventListener('abort',cancel)
      this.replies.delete(id)
    }
  }

  open(sessionId) {
    const now = Date.now()
    for (const [id,time] of this.openRequests) if (time < now) this.openRequests.delete(id)
    if (sessionId) this.openRequests.set(sessionId, now+15000)
  }

  async close() {
    this.lifetime.abort()
    this.queue?.stop()
    await this.queue?.idle
  }

  async native(request, signal, partial) {
    const bridge = this.connect()
    try {
      return await bridge.send(request,AbortSignal.any([this.lifetime.signal,signal]),partial)
    } finally { await bridge.stop() }
  }

  async handle(input) {
    this.lifetime.signal.throwIfAborted()
    const {op,id,client,sessionId} = input
    if (op === 'ping') {
      const open = (this.openRequests.get(sessionId) ?? 0) > Date.now()
      if (open) this.openRequests.delete(sessionId)
      return {open,active:this.queue?.jobs.filter(j=>['running','queued'].includes(j.state)).length ?? 0}
    }
    if (typeof client !== 'string' || !client || client.length > 80) throw Error('无效面板')
    if(op==='configureLive'){
      if(!await focusAssistant('config')){
        const child=spawn(process.execPath,[fileURLToPath(new URL('./cli.mjs',import.meta.url)),'config'],
          {detached:true,stdio:'ignore'})
        child.unref()
        await new Promise((resolve,reject)=>child.once('spawn',resolve).once('error',reject))
      }
      return {opened:true}
    }
    if(op==='chatAccess'){
      const {permission,goal}=input
      if(input.confirm!==true||!['launch','view','draft'].includes(permission))throw Error('请手动选择本次微信权限')
      if(permission==='draft'&&(this.blocked()||typeof goal!=='string'||!goal.trim()||goal.length>120||/[\p{Cc}\u2028\u2029]/u.test(goal)))throw Error('请检查 DSH 键鼠权限和单行草稿')
      return this.native({op,permission,submitted:true,...(permission==='draft'&&{goal})},AbortSignal.timeout(20000))
    }
    if (op === 'accessStatus') return this.native({op},AbortSignal.timeout(8000))
    if (op === 'accessPrompt' || op === 'accessSettings') {
      const {permission} = input
      if (!['accessibility','screen','microphone','speech'].includes(permission)) throw Error('未知权限')
      return this.native({op,permission},AbortSignal.timeout(90000))
    }
    if (op === 'listen') {
      if (this.mic) throw Error('麦克风正在使用')
      const mic = this.mic = {client,control:new AbortController(),partial:'等待麦克风授权…'}
      try {
        return await this.native({op},AbortSignal.any([mic.control.signal,AbortSignal.timeout(60000)]),
          text=>{mic.partial=text})
      } finally { this.mic = null }
    }
    if (op === 'silence') {
      if (this.mic?.client === client) this.mic.control.abort()
      return {}
    }

    const queue = this.queue ??= new TaskQueue(this.options)
    const config=this.selection()
    const model=config?.model??'host'
    if(op==='cooperate'){
      if(input.mode!=='tools'&&(queue.held||queue.active))throw Error('请先恢复队列或等待当前桌面任务结束')
      if(input.mode!=='tools'&&(input.model!==model||!config))throw Error(setupLive)
      if(input.mode==='control'&&this.blocked())throw Error('DSH 已禁止系统输入')
      return this.coop.prepare({...input,liveRevision:config?.revision})
    }
    if(op==='admission'){this.coop.settle(input);return {}}
    if(op==='deferred'){
      if(!sessionId||!['pause','resume','cancel','check'].includes(input.command))throw Error('无效的任务控制')
      await task(input.command,{taskId:id,expectedGeneration:input.generation},{owner:pluginOwner(sessionId),signal:this.lifetime.signal})
    } else if (op === 'add') {
      if(input.live && (!config || config.revision!==input.live || input.remote))throw Error(setupLive)
      if (input.remote || !direct(input) && !input.live)throw Error(setupLive)
      if (this.blocked() && input.mode === 'control') throw Error('DSH 已禁止系统输入')
      const task=queue.add({goal:input.goal,shortcut:input.shortcut,kind:input.kind,mode:input.mode,until:input.until,model:input.live?config.model:'host',liveConfig:input.live?config:undefined,remote:input.remote})
      this.replies.set(task,{client,sessionId,expires:Date.now()+1800000})
    } else if (op === 'hold') {
      if (typeof input.held === 'boolean' && input.held !== queue.held) queue.command({op})
    } else if (['cancel','retry','remove'].includes(op)) {
      const job = queue.jobs.find(j=>j.id===id)
      if (!job || (op === 'remove' && ['running','queued'].includes(job.state))) throw Error('任务状态已改变')
      if (op === 'retry' && this.blocked() && job.mode === 'control') throw Error('DSH 已禁止系统输入')
      const key=queue.command({op,id})
      if(op==='retry')this.replies.set(key,{client,sessionId,expires:Date.now()+1800000})
      if(op==='remove')this.replies.delete(id)
    } else if (op !== 'state') throw Error('未知操作')
    const answers={}
    for(const [key,e] of this.replies){
      if(e.expires<Date.now())this.replies.delete(key)
      else if(e.text&&e.client===client&&e.sessionId===sessionId)answers[key]=e.text
    }
    let deferred=[]
    if(sessionId&&installed()){
      try{deferred=(await task('list',{},{owner:pluginOwner(sessionId),signal:this.lifetime.signal})).tasks}
      catch{this.problem='后台任务暂时不可用'}
    }
    return {version,live:config,jobs:queue.jobs,deferred,answers,cooperation:this.coop.list(client,sessionId),held:queue.held,blocked:this.blocked(),model,
      models:config?[{id:model,name:model,ready:true}]:[],preparing:false,problem:this.problem,
      partial:this.mic?.client===client ? this.mic.partial : ''}
  }
}

const headers = {'content-type':'application/json','cache-control':'no-store','x-content-type-options':'nosniff'}
const result = (body,status=200) => new Response(JSON.stringify(body),{status,headers})
export async function route(board,request) {
  if (request.method !== 'POST' || request.headers.get('x-openskydive') !== 'panel' ||
      request.headers.get('content-type') !== 'application/json' ||
      ['cross-site','same-site'].includes(request.headers.get('sec-fetch-site'))) return result({},403)
  try {
    const raw = await request.text()
    if (raw.length > 16000) return result({},413)
    return result(await board.handle(JSON.parse(raw)))
  } catch (e) {
    // Never echo the request or provider response in DSH diagnostics.
    const safe = /^(API \d{3}|[\u4e00-\u9fa5]|DSH )/.test(e.message) && e.message.length < 80
    return result({problem:safe ? e.message : '操作未完成，请检查本机权限和配置。'},400)
  }
}

export function registerPanel(ctx,board) {
  ctx.effect(()=>()=>board.close())
  ctx.inject(['connection'],scope=>{
    if (!scope.connection?.fetch?.register) return
    scope.effect(()=>scope.connection.fetch.register({path,methods:['POST'],requestBody:'buffered',
      fetch:request=>route(board,request)}),'openskydive: panel')
  })
  // 0.1 Web uses the loopback WebServer service instead of the Connection router.
  ctx.inject(['webServer'],scope=>{
    const server = scope.webServer
    if (!server?.register || scope.get?.('connection')?.fetch?.register) return
    scope.effect(()=>server.register({kind:'exact',path,async handler(req,res) {
      const authority = req.headers.host
      if (req.method !== 'POST' || !['127.0.0.1','localhost'].includes(server.host) ||
          !['127.0.0.1','localhost'].some(h=>authority===h+':'+server.port) ||
          req.headers.origin !== 'http://'+authority || req.headers['x-openskydive'] !== 'panel') {
        res.writeHead(403);res.end();return
      }
      let body = ''
      req.setEncoding('utf8')
      for await (const chunk of req) {
        body += chunk
        if (body.length>16000) {res.writeHead(413);res.end();return}
      }
      const response = await route(board,new Request('http://'+authority+path,
        {method:'POST',headers:req.headers,body}))
      res.writeHead(response.status,headers)
      res.end(await response.text())
    }}),'openskydive: classic panel')
  })
}
