// Real Qwen inference on deterministic offscreen views. The speech deltas and
// the native target are fixtures. This does not open the mic or control the Mac.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {setTimeout as sleep} from 'node:timers/promises'
import {Bridge} from '../src/bridge.mjs'
import {withModel} from '../src/ollama.mjs'
import {defaultModel as model} from '../src/models.mjs'
import {runDuplex} from '../src/duplex.mjs'
import {mkdirSync} from 'node:fs'

mkdirSync('bin',{recursive:true})
const binary=resolve('bin/duplex-fixture')
execFileSync('xcrun',['swiftc','-target',process.arch+'-apple-macosx14.0','scripts/visual-fixture.swift','-o',binary])
const app=new Bridge(binary,['--replay'])
const signal=AbortSignal.timeout(120000)
async function until(test){
  while(!test())await sleep(15,undefined,{signal})
}
try{
  const a=await app.send({op:'start'},signal)
  const b=await app.send({op:'act',frame:a.frame,actions:[{kind:'click',x:a.controls[1].at[0],y:a.controls[1].at[1]}]},signal)
  await withModel(signal,async api=>{
    const bridge={turn:new AbortController()}
    const captured=[]
    const sends=[],readbacks=[]
    const turns=[]
    let liveContext=0
    const instrument=async(path,body,abort)=>{
      if(body.stream) {
        turns.push(abort)
        liveContext=JSON.parse(body.messages.at(-1).content).recentViews?.length??0
      }
      const res=await api(path,body,abort)
      if(!body.stream)captured.push(body.messages.at(-1).images.length)
      return res
    }
    const send=async req=>{
      sends.push(req.op)
      if(req.op==='liveAnswer')readbacks.push(req.goal)
      if(req.op==='duplex')return {status:'listening'}
      if(req.op==='liveGoal')return {...b,live:true,bundle:'test',sequence:2}
      if(req.op==='liveOpen')return {completed:1,status:'opened'}
      if(req.op==='act'){
        assert.equal(req.epoch,3)
        assert.equal(req.actions[0].kind,'mark')
        assert.deepEqual([req.actions[0].x,req.actions[0].y],b.controls[0].at)
        return {...b,completed:1}
      }
      return {}
    }
    const live=runDuplex(instrument,bridge,send,{goal:'实时协作',limit:24,model},signal,()=>{},()=>{})
    const event=(epoch,text,final)=>bridge.onLive({event:'speech',epoch,text,final})
    await sleep(20)
    for(const [index,view] of [a,b].entries()){
      bridge.onLive({event:'video',sequence:index+1,jpeg:view.jpeg,bundle:'test'})
      await until(()=>captured.length>index)
      await sleep(40)
    }
    assert.deepEqual(captured,[1,2])
    event(1,'打开计算器然后',false)
    await until(()=>sends.includes('liveResult'))
    event(1,'打开计算器然后',true)
    event(2,'看看当前窗口，详细描述所有可见内容',true)
    await until(()=>turns.length===1)
    assert.equal(liveContext,2)
    bridge.onLive({event:'onset',epoch:3})
    assert.ok(turns[0].aborted)
    event(3,'不对，标出 JADE 按钮',true)
    await until(()=>sends.includes('act'))
    await until(()=>sends.filter(op=>op==='liveResult').length===2)
    event(4,'看看屏幕，简要描述界面和文字。',true)
    await until(()=>sends.filter(op=>op==='liveResult').length===3)
    assert.ok(readbacks.join('').trim().length>0)
    bridge.onLive({event:'end'})
    const result=await live
    assert.deepEqual(result,{status:'live-ended',completed:2})
    assert.equal(sends.filter(x=>x==='act').length,1)
    console.log({model,imagesPerObservation:captured,liveContext,readbackChunks:readbacks.length,priorPlanAborted:turns[0].aborted,result})
  })
}finally{await app.stop()}
