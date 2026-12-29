import test from 'node:test'
import assert from 'node:assert/strict'
import { runLocal } from '../src/local.mjs'
import { lines } from '../src/response-lines.mjs'
import { batches } from '../src/flow.mjs'

const signal=AbortSignal.timeout(10000)
const api = step => async () => new Response(JSON.stringify({message:{content:JSON.stringify(step)},done:true}))
const state = {mode:'guide',frame:'frame',jpeg:'secret-image',ocr:[{text:'private',at:[42,58]}]}
test('local model keeps screen data out of results and resolves labels on-device',async()=>{
  const commands=[]
  const res=await runLocal(api({kind:'mark',target:'private',x:0,y:1}),async req=>{
    commands.push(req)
    return {...state,completed:1}
  },{goal:'mark',mode:'guide'},signal)
  assert.equal(res.status,'marked')
  assert.deepEqual(commands[1].actions,[{kind:'mark',x:42,y:58}])
  assert.doesNotMatch(JSON.stringify(res),/private|secret-image/)
})
test('an ambiguous or invalid model action never dispatches in guide mode',async()=>{
  let calls=0
  const res=await runLocal(api({kind:'click',target:'private'}),async()=>{calls++;return state},{mode:'guide'},signal)
  assert.equal(calls,1)
  assert.equal(res.completed,0)
})
test('duplicate model input is blocked before replay',async()=>{
  const res=await runLocal(api({kind:'click',target:'private'}),async()=>({...state,mode:'control',completed:1}),{mode:'control'},signal)
  assert.equal(res.status,'repeat-blocked')
  assert.equal(res.completed,1)
})
test('until checks actual returned screen text',async()=>{
  let calls=0
  const res=await runLocal(api({kind:'click',target:'private'}),async()=>({...state,mode:'control',completed:1,
    controls:++calls===2?[{text:'已完成'}]:[]}),{mode:'control',until:'已完成'},signal)
  assert.equal(res.status,'matched')
})
test('streaming UTF-8 response tolerates split Chinese characters',async()=>{
  const bytes=new TextEncoder().encode('{"a":"你好"}\n{"b":1}')
  const stream=new ReadableStream({start(c){for(const b of bytes)c.enqueue(Uint8Array.of(b));c.close()}})
  assert.deepEqual(await Array.fromAsync(lines(new Response(stream))),[{a:'你好'},{b:1}])
})
test('streamed text without a clean finish cannot dispatch a partial line',async()=>{
  await assert.rejects(Array.fromAsync(batches([{type:'text-delta',text:'[{"kind":"key","key":"a"}]'}],signal)))
  await assert.rejects(Array.fromAsync(batches([{type:'text-delta',text:'[{"kind":"click","x":10,"y":10}]\n'}],signal)))
})

test('model plans from changed screens, not the previous target number',async()=>{
  const events=[],prompts=[]
  const plans=[{kind:'click',id:1},{kind:'click',id:1}]
  let frame=0
  const model=async(path,body)=>{
    prompts.push(JSON.parse(body.messages.at(-1).content))
    return api(plans.shift())()
  }
  const run=await runLocal(model,async req=>{
    if(req.op==='act'){
      assert.equal(req.frame,String(frame))
      assert.deepEqual(req.actions,[{kind:'click',x:80,y:40}])
      frame++
    }
    return {mode:'control',frame:String(frame),width:300,height:160,completed:1,
      controls:[{text:['Choose','Apply','Saved'][frame],at:[80,40]}]}
  },{goal:'Choose and apply',mode:'control',until:'Saved',activity:async e=>events.push(e)},signal)
  assert.deepEqual(prompts[1].completed[0].outcome.newLabels,['Apply'])
  assert.equal(run.status,'matched')
  assert.equal(run.completed,2)
  assert.ok(events.some(e=>e.step===1&&e.note.includes('规划')&&e.note.includes('上一步 · 点击「Choose」')))
})

test('an invalid target triggers a new observation and a corrected plan without replaying input',async()=>{
  const seen=[]
  const plans=[{kind:'click',target:'Missing'},{kind:'click',target:'Next'}]
  const run=await runLocal(async()=>api(plans.shift())(),async req=>{
    seen.push(req.op)
    if(req.op==='act')assert.equal(req.frame,'observe')
    return {mode:'control',frame:req.op,completed:1,controls:[{text:req.op==='act'?'Success':'Next',at:[32,64]}]}
  },{goal:'Go forward',mode:'control',until:'Success'},signal)
  assert.equal(run.status,'matched')
  assert.deepEqual(seen,['start','observe','act'])
})

test('receipt text that existed at launch does not certify execution',async()=>{
  const res=await runLocal(api({kind:'done'}),async()=>({...state,mode:'control'}),{mode:'control',until:'private'},signal)
  assert.equal(res.status,'unverified')
})

test('a visible sensitive button cannot be clicked by a planner',async()=>{
  const res=await runLocal(api({kind:'click',id:1}),async req=>{
    assert.equal(req.op,'start')
    return {...state,mode:'control',controls:[{text:'发送',at:[50,50]}]}
  },{mode:'control'},signal)
  assert.equal(res.status,'handoff')
})

test('clarification resumes on a fresh frame and keeps the same action budget',async()=>{
  const requests=[], events=[]
  const steps=[{kind:'ask',question:'哪一种颜色？',options:['蓝色','红色']},{kind:'click',id:1}]
  const run=await runLocal(async(_,body)=>{
    assert.ok(body.format.properties.kind.enum.includes('ask'))
    if(steps.length===1)assert.match(JSON.parse(body.messages[1].content).goal,/蓝色/)
    return api(steps.shift())()
  },async req=>{
    requests.push(req.op)
    if(req.op==='clarify')return {answer:'蓝色'}
    if(req.op==='act'){
      assert.equal(req.frame,'observe')
      assert.equal(req.actions[0].x,96)
    }
    return {mode:'control',frame:req.op,completed:1,width:300,height:150,
      controls:[{text:req.op==='act'?'Success':'Blue',at:[req.op==='start'?30:96,50]}]}
  },{goal:'Choose a color',mode:'control',until:'Success',interactive:true,rounds:1,activity:e=>events.push(e)},signal)
  assert.deepEqual(requests,['start','clarify','observe','act'])
  assert.equal(run.completed,1)
  assert.equal(run.status,'matched')
  assert.equal(events.at(-1).round,2)
})

test('clarification is local, non-sensitive and cannot repeatedly interrupt the same task',async()=>{
  for(const [interactive,question,expected] of [[false,'颜色？',0],[true,'验证码是什么？',0],[true,'颜色？',1]]){
    let asked=0
    const run=await runLocal(api({kind:'ask',question}),async req=>{
      if(req.op==='clarify'){asked++;return {answer:'蓝色'}}
      return {...state,mode:'control'}
    },{goal:'Choose',mode:'control',interactive},signal)
    assert.equal(asked,expected)
    assert.equal(run.status,'blocked')
  }
})

test('local planning failures surface a cause without leaking model output or dispatching input',async()=>{
  for(const [failure,status] of [[new SyntaxError('private output'),'local-model-format'],[Error('本地推理请求失败 HTTP 500'),'local-model-error']]){
    const res=await runLocal(async()=>{throw failure},async req=>{
      assert.equal(req.op,'start')
      return state
    },{goal:'定位',mode:'guide'},signal)
    assert.equal(res.status,status)
    assert.equal(res.completed,0)
    assert.doesNotMatch(JSON.stringify(res),/private/)
  }
})
