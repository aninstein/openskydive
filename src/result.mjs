import { createServer, createConnection } from 'node:net'
import { randomUUID, createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { lstatSync, mkdirSync, unlinkSync } from 'node:fs'
import { homedir, userInfo } from 'node:os'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
const channel='float'
const pages=new Set(['activity','config','board-settings','settings','store','float','assistant'])
// The lock winner opens this socket only after the native host is ready.
// Navigation never carries task data and is safe to retry during cold start.
export async function focusAssistant(navigate, waitForOwner=false) {
  if (!pages.has(navigate)) return false
  const path=address('ui-v1')
  for(let i=0;i<(waitForOwner?60:1);i++){
    const socket=createConnection({path})
    try {
      await once(socket,'connect')
      socket.setTimeout(2000,()=>socket.destroy(Error('OpenSkydive 界面未响应')))
      socket.write(JSON.stringify({navigate})+'\n')
      let response=''
      for await(const chunk of socket)response+=chunk
      if(response==='ok')return true
    } catch(error) {
      if(!['ENOENT','ECONNREFUSED','ECONNRESET'].includes(error.code))throw error
    } finally {socket.destroy()}
    if(waitForOwner)await wait(100)
  }
  if(waitForOwner)throw Error('旧版界面仍在运行或尚未就绪，请在任务结束后退出旧版 OpenSkydive。')
  return false
}
// The assistant owns the only task surface. Cold starts use the same UI lock
// as float/config but neither focus an app nor reveal an idle window.
let startingHost
export function ensureTaskHost() {
  // A shell can override HOME for an isolated run. macOS still takes its
  // native UI lock in the login home. Never start a second owner in that case.
  if (homedir() !== userInfo().homedir && !process.env.CFFIXED_USER_HOME) return
  startingHost ??= (async () => {
    if (await focusAssistant('activity')) return
    const child = spawn(process.execPath,[fileURLToPath(new URL('./cli.mjs',import.meta.url)),'_activity'],
      {detached:true,stdio:'ignore'})
    child.unref()
    await once(child,'spawn')
    await focusAssistant('activity',true)
  })().finally(() => { startingHost = undefined })
  return startingHost
}

function address(host=channel,ink=false) {
  const dir = '/tmp/openskydive-' + process.getuid()
  mkdirSync(dir,{recursive:true,mode:0o700})
  const stat=lstatSync(dir)
  if (!stat.isDirectory() || stat.uid!==process.getuid() || (stat.mode & 0o077)) throw Error('Unsafe socket directory')
  const key=createHash('sha256').update(homedir()).digest('hex').slice(0,16)
  return dir + '/' + host + (ink ? '-ink-v1-' : '-') + key
}

// Display-only. Never forward arbitrary fields, task commands or HTML to the assistant.
export function cardPayload({summary,title='任务结果',size='large',chart='table',points=[],unit=''}) {
  if (typeof summary!=='string'||!summary.trim()||summary.length>4000 ||
      typeof title!=='string'||!title.trim()||title.length>80||typeof unit!=='string'||unit.length>12 ||
      !['small','medium','large'].includes(size)||!['table','bar','line'].includes(chart)||
      !Array.isArray(points)||points.length>24||(chart!=='table' && points.length<2))
    throw Error('Invalid result card')
  const labels=new Set()
  const rows=points.map(item=>{
    const {label,value}=item ?? {}
    if (typeof label!=='string'||!label.trim()||label.length>40||labels.has(label)||
        !Number.isFinite(value)||Math.abs(value)>1e15) throw Error('Invalid chart point')
    labels.add(label)
    return {label,value}
  })
  return {summary,title,size,chart,points:rows,unit}
}

// Only the native assistant that acquired the single-instance lock announces ready.
// A separate private endpoint accepts a single lifecycle verb. Neither
// result cards, navigation nor a model/tool response can trigger it.
export async function quitAssistant(){
  const socket=createConnection(address('quit-v1'))
  try{
    await once(socket,'connect')
    socket.setTimeout(6000,()=>socket.destroy(Error('退出状态待核对')))
    socket.write('quit\n')
    let value=''
    for await(const part of socket)value+=part
    if(value!=='accepted')throw Error('退出状态待核对')
    return {status:'exiting'}
  }finally{socket.destroy()}
}
export function serveCards(write,signal,board,navigate,quit) {
  if(quit){
    const path=address('quit-v1')
    if(lstatSync(path,{throwIfNoEntry:false})?.isSocket())unlinkSync(path)
    const server=createServer(socket=>{
      socket.on('error',()=>socket.destroy())
      socket.setTimeout(1500,()=>socket.destroy())
      socket.once('data',data=>{
        if(String(data)!=='quit\n')return socket.destroy()
        socket.end('accepted')
        void quit()
      })
    })
    server.on('error',()=>server.close())
    server.listen(path)
    signal.addEventListener('abort',()=>server.close(),{once:true})
  }
  if(navigate)listen(write,signal,null,navigate)
  const cards=listen(write,signal)
  if(!board)return cards
  // Older helpers accept only result cards. Keep their IPC names out of
  // board discovery so an old personal app cannot swallow CLI requests.
  const ink=listen(write,signal,board)
  return receipt=>receipt.board ? ink(receipt) : cards(receipt)
}

function listen(write,signal,board,navigate) {
  const pending=new Map()
  const server=createServer(socket=>{
    socket.setTimeout(8000,()=>socket.destroy())
    const id=randomUUID()
    socket.on('error',()=>socket.destroy())
    socket.once('close',()=>pending.delete(id))
    let input=''
    socket.setEncoding('utf8')
    socket.on('data',data=>{
      input+=data
      if (input.length>40000 || pending.has(id)) return socket.destroy()
      if (!input.endsWith('\n')) return
      try {
        const payload=JSON.parse(input)
        if(navigate) {
          if (pages.has(payload.navigate)) navigate(payload.navigate)
          else return socket.destroy()
          return socket.end('ok')
        }
        if(board) {
          if(!payload.board)return socket.destroy()
          pending.set(id,socket)
          socket.setTimeout(105000)
          const controller=new AbortController()
          socket.once('close',()=>controller.abort())
          board(payload.board,id,AbortSignal.any([signal,controller.signal])).catch(error=>{
            if(pending.delete(id))socket.end(JSON.stringify({error:error.message}))
          })
          return
        }
        const card=cardPayload(payload)
        pending.set(id,socket)
        write({card,cardId:id})
      } catch { socket.destroy() }
    })
  })
  server.on('error',()=>server.close())
  try {
    const path=address(navigate?"ui-v1":channel,!!board)
    if (lstatSync(path,{throwIfNoEntry:false})?.isSocket()) unlinkSync(path)
    server.listen(path)
  } catch { server.close() }
  signal.addEventListener('abort',()=>{
    for(const socket of pending.values())socket.destroy()
    server.close()
  },{once:true})
  return ({cardId,displayed,queued=!displayed,width,height,board})=>{
    pending.get(cardId)?.end(JSON.stringify(board??{displayed,queued,width,height}))
    pending.delete(cardId)
  }
}

export function presentResult(card) {return deliver(card)}
// One owner per profile. Never replay a command after an ambiguous receipt.
export function presentBoard(board,signal) {
  return deliver({board},signal,address(channel,true))
}
async function deliver(card,signal,path=address()) {
  for(let attempt=0;attempt<60;attempt++) {
    signal?.throwIfAborted()
    const socket=createConnection({path,signal})
    try {
      await once(socket,'connect')
    } catch (error) {
      socket.destroy()
      if (!['ENOENT','ECONNREFUSED'].includes(error.code)) throw error
      if(card.board?.command==='save')throw Error('请先打开画板')
      if(['status','close'].includes(card.board?.command))return {displayed:false,speaking:false}
      if (!attempt) {
        const child=spawn(process.execPath, [fileURLToPath(new URL('./cli.mjs',import.meta.url)),'float'],
          {detached:true,stdio:'ignore'})
        await once(child,'spawn')
        child.unref()
      }
      await wait(100)
      continue
    }
    socket.setTimeout(card.board?.command==='status'?3000:card.board?105000:8000,()=>socket.destroy(Error('No floating window receipt')))
    socket.write(JSON.stringify(card)+'\n')
    let reply=''
    for await (const data of socket) reply+=data
    if (!reply) throw Error('No floating window receipt')
    const receipt=JSON.parse(reply)
    if(receipt.error)throw Error(receipt.error)
    return receipt
  }
  throw Error('OpenSkydive floating window unavailable. Check the running app version.')
}
