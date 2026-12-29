import {lessonDigest} from './teaching-timeline.mjs'
import { Worker,isMainThread,parentPort,workerData } from 'node:worker_threads'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'

if(!isMainThread && workerData?.liveMemory){
  const {LiveMemoryStore}=await import('./live-memory-store.mjs')
  const store=new LiveMemoryStore({listen:true})
  parentPort.on('message',({id,request,receipt})=>{
    try{
      const value=receipt?store.settle(receipt):request.operation==='planningNotes'?store.planningNotes(request.goal):store.call(request)
      parentPort.postMessage({id,value})
    }catch(e){parentPort.postMessage({id,error:e.message})}
  })
}

let worker,serial=0
const jobs=new Map()
const disabled=()=>process.env.OPENSKYDIVE_NO_MEMORY==='1'||process.env.OPENSKYDIVE_NO_LOG==='1'
const indexed=()=>!disabled()&&existsSync(join(homedir(),'.openskydive','memory','state.sqlite'))
function send(request,receipt){
  if(disabled())return Promise.reject(Error('Memory disabled'))
  if(!worker){
    const thread=worker=new Worker(new URL(import.meta.url),{workerData:{liveMemory:true},execArgv:['--no-warnings']})
    thread.on('message',({id,value,error})=>{
      const job=jobs.get(id)
      jobs.delete(id)
      if(!jobs.size)thread.unref()
      if(error)job?.reject(Error(error))
      else job?.resolve(value)
    })
    const fail=()=>{
      if(worker!==thread)return
      worker=undefined
      for(const job of jobs.values())job.reject(Error('Local memory unavailable'))
      jobs.clear()
    }
    thread.on('error',fail)
    thread.on('exit',fail)
  }
  const id=++serial
  const done=Promise.withResolvers()
  jobs.set(id,done)
  worker.ref()
  worker.postMessage({id,request,receipt})
  return done.promise
}
export const memoryCall=request=>send(request)
export const settleExperience=receipt=>{
  if(process.env.OPENSKYDIVE_EXPERIENCE==='1' && process.env.OPENSKYDIVE_NO_LOG!=='1')void send(null,receipt).catch(()=>{})
}
export function warmMemory(){
  if(!worker && indexed())void send({operation:'recall',goal:''}).catch(()=>{})
}
export async function hints(goal,bundle,ms=30,operation='recall'){
  if(!indexed())return []
  let timer
  try{
    return await Promise.race([send({operation,goal,bundle}),new Promise(resolve=>{timer=setTimeout(()=>resolve([]),ms)})])
  }catch{return []}finally{clearTimeout(timer)}
}
export const planningNotes=(goal,ms)=>hints(goal,undefined,ms,'planningNotes')
export async function rememberLesson(bundle,notes){
  return memoryCall({operation:'remember',bundle,text:lessonDigest(notes)})
}
