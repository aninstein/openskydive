import test from 'node:test'
import assert from 'node:assert/strict'
import {Bridge} from '../src/bridge.mjs'
import {runLocal} from '../src/local.mjs'
import {instantStep} from '../src/realtime.mjs'
import {record} from '../src/trace.mjs'

const button={text:'下一步',role:'AXButton',at:[100,200]}
const state={mode:'control',frame:'a',width:800,height:600,controls:[button]}
const job={mode:'control',goal:'请点击「下一步」按钮',rounds:1,until:'提交成功'}
const done={...state,frame:'done',completed:1,controls:[{text:job.until}]}
const signal=AbortSignal.timeout(10000)
const never=()=>assert.fail('unexpected inference')
test('exact route requires a single accessible button and one explicit action',()=>{
  assert.deepEqual(instantStep(job.goal,state),{kind:'click',target:'下一步'})
  assert.equal(instantStep('点击下一步',{...state,mode:'guide'}).kind,'mark')
  for(const s of [{mode:'read'},{controls:[button,button]},{controls:[],ocr:[button]},{controls:[{...button,role:'AXStaticText'}]}]){
    assert.equal(instantStep(job.goal,{...state,...s}),undefined)
  }
  for(const goal of ['不要点击下一步','点击下一步再打开微信','点击「下一步」，然后输入','点一下“下一步”两次'])
    assert.equal(instantStep(goal,state),undefined)
})
test('exact route validates the target, never claims success without evidence',async()=>{
  const unsafe={...state,controls:[{...button,text:'发送'}]}
  assert.equal((await runLocal(never,async()=>unsafe,{...job,goal:'点击发送'},signal)).status,'handoff')
  const result=await runLocal(never,async req=>req.op==='act'?done:state,{...job,until:''},signal)
  assert.equal(result.status,'action-issued')
  assert.equal(result.completed,1)
})
test('fresh coordinates replace refused commands only once per receipt',async()=>{
  const seen=[]
  const result=await runLocal(never,async req=>{
    if(req.op==='start'){assert.equal(req.realtime,true);return state}
    seen.push(req)
    return seen.length===1 ? {...state,frame:'b',stale:true,completed:0,interrupted:'stale',controls:[{...button,at:[300,200]}]}:done
  },job,signal)
  assert.deepEqual(seen.map(r=>[r.frame,r.actions[0].x]),[['a',100],['b',300]])
  assert.notEqual(seen[0].commandID,seen[1].commandID)
  assert.equal(result.status,'matched')
  assert.equal(result.completed,1)
})
test('stale repair has a hard limit and cannot replay partial or unknown input',async()=>{
  for (const completed of [0,1,undefined]) {
    let count=0
    const result=await runLocal(never,async req=>{
      if(req.op==='start')return state
      return {...state,frame:String(++count),interrupted:'stale',stale:true,completed}
    },job,signal)
    assert.equal(count,completed===0?3:1)
    assert.equal(result.status,completed===0?'unstable':'interrupted')
  }
})
test('takeover in the pipe aborts an in-flight plan and never consumes its RPC reply',async t=>{
  const proc=`
    const io = require('node:readline').createInterface({input:process.stdin})
    const send=x=>console.log(JSON.stringify(x))
    io.on('line',line=>{
      const req=JSON.parse(line)
      if(req.op==='start') send(${JSON.stringify(state)})
      else if(req.op==='activity'){send({event:'takeover'});send({ok:true})}
      else if(req.op==='observe')send({...${JSON.stringify(state)},frame:'new',userCorrection:'标出下一步'})
      else if(req.op==='act'&&req.frame==='new'&&req.actions[0].kind==='mark')send(${JSON.stringify(done)})
      else send({error:'unexpected action'})
    })`
  const bridge=new Bridge(process.execPath,['-e',proc])
  t.after(()=>bridge.stop())
  const send=req=>bridge.send(req,signal)
  let calls=0
  const result=await runLocal(async(_,body,turn)=>{
    calls++
    const response=await send({op:'activity'})
    assert.ok(response.ok)
    assert.ok(turn.aborted)
    return new Response(JSON.stringify({message:{content:'{"kind":"click","id":1}'},done:true}))
  },send,{...job,goal:'继续操作',turn:()=>bridge.turn.signal},signal)
  assert.equal(result.status,'marked')
  assert.equal(calls,1)
  assert.equal(bridge.turn.signal.aborted,false)
})
test('obsolete observations cannot certify completion or consume an action',async()=>{
  let n=0
  const result=await runLocal(never,async req=>{
    if(req.op==='start')return state
    if(req.op==='act')return {...done,obsolete:true}
    n++
    return state
  },job,signal)
  assert.notEqual(result.status,'matched')
  assert.equal(n,1)
})
test('trace records only frame numbers and predefined decisions',()=>{
  const run={created:Date.now()}
  const fields={sequence:7,live:true,instant:true,stale:true,screen:'secret',jpeg:'secret',target:'secret'}
  for(const p of ['observe','plan','repair'])record(run,p,fields)
  assert.match(run.trace[0].detail,/实时帧 7/)
  assert.match(run.trace[1].detail,/跳过模型/)
  assert.doesNotMatch(JSON.stringify(run),/secret/)
})
test('major scene changes cancel the old turn before dispatch and replan on the next frame',async()=>{
  let active=new AbortController(), plans=0, actions=0
  const result=await runLocal(async(_,body,turn)=>{
    plans++
    if(plans===1){
      active.abort('sceneChanged')
      turn.throwIfAborted()
    }
    return new Response(JSON.stringify({message:{content:'{"kind":"click","id":1}'},done:true}))
  },async req=>{
    if(req.op==='start')return state
    if(req.op==='observe'){
      active=new AbortController()
      return {...state,frame:'new',controls:[{...button,at:[700,400]}]}
    }
    assert.equal(req.frame,'new')
    assert.equal(req.actions[0].x,700)
    actions++
    return done
  },{...job,goal:'继续操作',turn:()=>active.signal},signal)
  assert.deepEqual([plans,actions,result.status],[2,1,'matched'])
})
test('a partial input followed by resume cannot repeat the typed prefix',async()=>{
  let inputs=0
  const result=await runLocal(async()=>new Response(JSON.stringify({message:{content:'{"kind":"type","text":"abc"}'},done:true})),async req=>{
    if(req.op==='start')return state
    inputs++
    return {...state,partialInput:true,userCorrection:'',completed:0,interrupted:'paused'}
  },{...job,goal:'输入 abc'},signal)
  assert.equal(result.status,'interrupted')
  assert.equal(inputs,1)
})

test('manual pause signals do not consume the in-flight RPC or forge a correction',async t=>{
  const proc=`
    process.stdin.once('data',()=>{
      const send=v=>console.log(JSON.stringify(v))
      send({event:'panelPaused'})
      send({event:'takeover'})
      setTimeout(()=>{
        send({event:'panelResumed'})
        send({frame:'fresh',stale:true,completed:0})
      },25)
    })
  `
  const bridge=new Bridge(process.execPath,['-e',proc])
  t.after(()=>bridge.stop())
  const old=bridge.turn.signal
  const reply=await bridge.send({op:'observe'},AbortSignal.timeout(5000))
  assert.equal(old.aborted,true)
  assert.equal(bridge.panelPaused,false)
  assert.equal(bridge.turn.signal.aborted,false)
  assert.deepEqual(reply,{frame:'fresh',stale:true,completed:0})
})

test('window controls reach a helper waiting for clarification without consuming its reply',async t=>{
  const proc=`
    const send=v=>console.log(JSON.stringify(v))
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const req=JSON.parse(line)
      if(req.op==='clarify'){
        send({event:'panelPaused'})
        send({event:'panel',mode:'state',question:true})
      }else if(req.op==='panel' && req.mode==='answer'){
        send({event:'panelResumed'})
        send({answer:req.note})
      }
    })
  `
  const bridge=new Bridge(process.execPath,['-e',proc])
  t.after(()=>bridge.stop())
  bridge.onPanel=panel=>{
    if(panel.question && bridge.panelPaused)bridge.panel('answer','蓝色')
  }
  const reply=await bridge.send({op:'clarify'},AbortSignal.timeout(5000))
  assert.deepEqual(reply,{answer:'蓝色'})
  assert.equal(bridge.panelPaused,false)
})
