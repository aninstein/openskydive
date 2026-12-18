import { createServer, createConnection } from 'node:net'
import { randomUUID, createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { lstatSync, mkdirSync, unlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { once } from 'node:events'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'
import { executable } from './bridge.mjs'

const desktop = executable.endsWith('/MacOS/OpenSkydive Desktop')
function address() {
  const dir = '/tmp/openskydive-' + process.getuid()
  mkdirSync(dir,{recursive:true,mode:0o700})
  const stat=lstatSync(dir)
  if (!stat.isDirectory() || stat.uid!==process.getuid() || (stat.mode & 0o077)) throw Error('Unsafe socket directory')
  const key=createHash('sha256').update(homedir()).digest('hex').slice(0,16)
  return dir + (desktop ? '/desktop-' : '/float-') + key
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
export function serveCards(write,signal) {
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
        const card=cardPayload(JSON.parse(input))
        pending.set(id,socket)
        write({card,cardId:id})
      } catch { socket.destroy() }
    })
  })
  server.on('error',()=>server.close())
  try {
    const path=address()
    if (lstatSync(path,{throwIfNoEntry:false})?.isSocket()) unlinkSync(path)
    server.listen(path)
  } catch { server.close() }
  signal.addEventListener('abort',()=>{
    for(const socket of pending.values())socket.destroy()
    server.close()
  },{once:true})
  return ({cardId,displayed,width,height})=>{
    pending.get(cardId)?.end(JSON.stringify({displayed,queued:!displayed,width,height}))
    pending.delete(cardId)
  }
}

export async function presentResult(card) {
  const path=address()
  for(let attempt=0;attempt<60;attempt++) {
    const socket=createConnection(path)
    try {
      await once(socket,'connect')
    } catch (error) {
      socket.destroy()
      if (!['ENOENT','ECONNREFUSED'].includes(error.code)) throw error
      if (!attempt) {
        const child=spawn(desktop ? executable : process.execPath,
          desktop ? ['--float'] : [fileURLToPath(new URL('./cli.mjs',import.meta.url)),'float'],
          {detached:true,stdio:'ignore'})
        await once(child,'spawn')
        child.unref()
      }
      await wait(100)
      continue
    }
    socket.setTimeout(8000,()=>socket.destroy(Error('No floating window receipt')))
    socket.write(JSON.stringify(card)+'\n')
    let reply=''
    for await (const data of socket) reply+=data
    if (!reply) throw Error('No floating window receipt')
    return JSON.parse(reply)
  }
  throw Error('OpenSkydive floating window unavailable. Check the running app version.')
}
