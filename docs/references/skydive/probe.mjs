// No native bridge, microphone, UI events or user data. All RPCs terminate here.
// Core alone exercises the page probe. Set LIVE_REFERENCE_HOST to an optional trusted checkout.
import {setImmediate as tick, setTimeout as sleep} from 'node:timers/promises'
import {pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {Perception} from '../../../src/perception.mjs'
const host = process.env.LIVE_REFERENCE_HOST
const loadHost = name => import(pathToFileURL(resolve(host, 'agent', name+'.mjs')))
const {runDuplex} = host ? await loadHost('duplex') : {}
const {PlanMemory} = host ? await loadHost('plans') : {}
import {defaultModel as model} from '../../../src/models.mjs'
import {withModel} from '../../../src/ollama.mjs'
const controller = new AbortController()
const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(120000)])
async function until(check){while(!check())await sleep(2,undefined,{signal})}
function start(duplex,api) {
  const calls=[],bridge={turn:new AbortController()}
  const job={model,goal:'实时协作',limit:24,...duplex&&{duplex:true,recall:()=>({preferences:[]})}}
  const run=runDuplex(api,bridge,async req=>{
    calls.push(req.op)
    if(req.op==='duplex')return {status:'listening'}
    if(req.op==='liveOpen')return {status:'opened',completed:1}
    return {}
  },job,signal,()=>{},()=>{})
  return {calls,emit:msg=>bridge.onLive(msg),end:async()=>{bridge.onLive({event:'end'});return run}}
}
const word=(text,final=false,epoch=1)=>({event:'speech',text,final,epoch})
const onset=(epoch)=>({event:'onset',epoch})
const response=()=>Response.json({message:{content:JSON.stringify({step1:'quick'})}})
const result={mode:'simulated voice and native RPC',partial:[]}
if (host) for(const duplex of [false,true]){
  const job=start(duplex,async()=>response())
  await tick()
  job.emit(onset(1))
  job.emit(word('打开计算器然后'))
  await tick()
  const count=job.calls.filter(c=>c==='liveOpen').length
  result.partial.push({duplex,openRequestsBeforeFinal:count})
  await job.end()
}
if (host) {
  let turn
  const hold=Promise.withResolvers()
  const job=start(true,async(_,body,s)=>{turn=s;await hold.promise;return response()})
  await tick()
  job.emit(onset(1))
  job.emit(word('打开计算器',true))
  await until(()=>turn)
  job.emit(onset(2))
  const aborted=turn.aborted
  hold.resolve()
  await tick()
  await job.end()
  result.bargeIn={duplex:true,cancelSignalled:aborted,lateOpenOrAct:job.calls.filter(k=>['liveOpen','act'].includes(k)).length}
}
{
  const p=new Perception(async()=>Response.json({message:{content:'page A'}}),model,signal)
  const a={sequence:1,bundle:'app',displayID:1,liveWindow:'W',live:true,page:{id:'A'},jpeg:'fake'}
  p.push(a)
  await tick()
  const b={...a,page:{id:'B'},sequence:2}
  result.memory={sameWindowDifferentPage:p.context(b)?.length??0,otherWindow:p.context({...b,liveWindow:'W2'})?.length??0}
  p.close()
}
if (host) {
  const memory=new PlanMemory()
  memory.remember([{text:'任务甲',allowed:['quick','vision']}],['quick'])
  result.memory.differentGoalSameOptions=memory.suggest([{text:'任务乙',allowed:['quick','vision']}])
}
if(!host) result.skipped = ['host dialogue', 'host planning hints']
if(process.argv.includes('--qwen')){
  if(!host) throw Error('Set LIVE_REFERENCE_HOST before running --qwen')
  result.local={model,observations:[]}
  await withModel(signal,async api=>{
    for(let i=0;i<4;i++){
      const modelTimes=[]
      const job=start(true,async(...args)=>{
        const t=performance.now()
        const reply=await api(...args)
        const payload=await reply.json()
        modelTimes.push(Math.round(performance.now()-t))
        return Response.json(payload)
      })
      await tick()
      job.emit(onset(1))
      const startAt=performance.now()
      job.emit(word('打开计算器',true))
      await until(()=>job.calls.includes('liveResult'))
      const ms=Math.round(performance.now()-startAt)
      const opened=job.calls.includes('liveOpen')
      result.local.observations.push({modelTimes,finalToFakeReceiptMs:ms,opened})
      await job.end()
    }
  })
}
console.log(JSON.stringify(result,null,2))
controller.abort()
