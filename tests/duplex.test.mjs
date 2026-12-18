import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {Perception,SpeechTurns,runDuplex} from '../src/duplex.mjs'
import {TaskQueue} from '../src/tasks.mjs'
import {defaultModel as model} from '../src/models.mjs'

const words=(text,final=false,epoch=1)=>({event:'speech',epoch,text,final})
const start=epoch=>({event:'onset',epoch})
const frame=(sequence,bundle='example.test')=>({event:'video',bundle,sequence,jpeg:'image'+sequence,live:true})
const screen={mode:'control',frame:'first',width:420,height:320,controls:[{text:'下一步',role:'AXButton',at:[200,90]}]}
const description=value=>Response.json({message:{content:value}})
const job={goal:'实时协作',limit:24,model}

test('only explicit app clauses start before final words, including revisions and duplicates',()=>{
  const turns=new SpeechTurns()
  for(const text of ['打开微','打开微信','不要打开微信然后','点击下一步然后','输入你好然后','打开微信然后别再打开'])assert.equal(turns.accept(words(text)),undefined)
  assert.deepEqual(turns.accept(words('帮我打开微信，然后')), {goal:'帮我打开微信',early:true})
  assert.equal(turns.accept(words('帮我打开微信，然后搜索')),undefined)
  assert.deepEqual(turns.accept(words('帮我打开微信，然后搜索资料',true)),{goal:'搜索资料',continuation:true})
  assert.equal(turns.accept(words('帮我打开微信，然后搜索资料',true)),undefined)
  assert.deepEqual(turns.accept(words('不对，改成计算器',true,2)),{goal:'打开计算器',corrected:true})
  assert.equal(turns.accept(words('打开微信',true,1)),undefined)
  assert.deepEqual(turns.accept(words('把背景改成红色',true,3)),{goal:'把背景改成红色'})
  assert.deepEqual(turns.accept(words('停一下',false,4)),{interrupt:true})
  assert.deepEqual(turns.accept(words('结束协作',false,5)),{end:true})
})

test('temporal vision reads newest frames in order and discards cross-app history',async()=>{
  const hold=Promise.withResolvers()
  const calls=[]
  const vision=new Perception(async(_,body)=>{
    calls.push(body.messages.at(-1).images)
    if(calls.length===1)await hold.promise
    return description('screen '+calls.length)
  },model,AbortSignal.timeout(5000))
  for(const n of [1,2,3,4,3])vision.push(frame(n))
  assert.equal(calls.length,1)
  hold.resolve()
  await tick()
  assert.deepEqual(calls,[['image1'],['image1','image4']])
  assert.equal(vision.context(frame(3)).length,1)
  assert.equal(vision.context(frame(4)).length,2)
  vision.push(frame(5,'another'))
  await tick()
  assert.equal(vision.context(frame(5)),undefined)
  assert.deepEqual(calls.at(-1),['image5'])
  vision.reset()
  assert.equal(vision.context(frame(6,'another')),undefined)
  assert.equal(vision.previous,null)
})

function setup(api,respond){
  const controller=new AbortController()
  const bridge={turn:new AbortController()}
  const calls=[],traces=[]
  const send=async req=>{
    calls.push(req)
    if(req.op==='duplex')return {status:'listening'}
    if(req.op==='liveOpen')return {status:'opened',completed:1}
    return respond?.(req,bridge)??{}
  }
  const run=runDuplex(api,bridge,send,job,controller.signal,()=>{},(phase,data)=>traces.push({phase,data}))
  return {calls,run,traces,event:m=>bridge.onLive(m),controller}
}
test('two clauses share one session without waiting for the final transcript to activate an app',async()=>{
  const {calls,run,traces,event}=setup(()=>assert.fail(),req=>req.op==='act'?{...screen,completed:1}:screen)
  await tick()
  event(start(1))
  event(words('打开计算器然后'))
  await tick()
  assert.equal(calls.filter(r=>r.op==='liveOpen').length,1)
  event(words('打开计算器然后标出下一步',true))
  await tick()
  assert.equal(calls.find(r=>r.op==='act').actions[0].kind,'mark')
  event({event:'end'})
  assert.deepEqual(await run,{status:'live-ended',completed:2})
  assert.doesNotMatch(JSON.stringify(traces),/计算器|下一步|image1/)
})
test('same tick partial and final transcripts preserve order',async()=>{
  const {run,event,calls}=setup(()=>assert.fail())
  await tick()
  event(words('打开计算器然后'))
  event(words('打开计算器然后打开飞书',true))
  await tick()
  event({event:'end'})
  assert.equal((await run).completed,2)
  assert.deepEqual(calls.filter(c=>c.op==='liveOpen').map(c=>c.goal),['计算器','飞书'])
})
test('speech onset aborts foreground inference before the new transcript and rejects the old answer',async()=>{
  const inference=Promise.withResolvers()
  let turn
  const {calls,event,run}=setup(async(_,body,signal)=>{
    turn=signal
    await inference.promise
    return description('{"kind":"click","id":1}')
  },()=>screen)
  await tick()
  event(words('继续原来的编辑',true))
  await tick()
  assert.ok(!turn.aborted)
  event(start(2))
  assert.ok(turn.aborted)
  event(words('不对，打开计算器',true,2))
  inference.resolve()
  await tick()
  assert.equal(calls.some(r=>r.op==='act'),false)
  assert.equal(calls.find(r=>r.op==='liveOpen').epoch,2)
  event({event:'end'})
  assert.equal((await run).completed,1)
})
test('idle vision reaches the foreground prompt, never sends frames to an online planner',async()=>{
  let prompt
  const {event,run,calls}=setup(async(_,body)=>{
    if(!body.stream)return description('local-only view')
    prompt=JSON.parse(body.messages.at(-1).content)
    return new Response(JSON.stringify({done:true,message:{content:'已看见'}}))
  },()=>({...screen,...frame(3)}))
  await tick()
  event(frame(1))
  await tick()
  event(words('读一下屏幕',true))
  await tick()
  assert.equal(prompt.recentViews[0].description,'local-only view')
  assert.equal(calls.at(-1).note,'已看见')
  assert.ok(!calls.some(x=>x.op==='plan'||x.op==='act'))
  event({event:'end'})
  await run
})
test('ending an idle session aborts background vision and unblocks the job',async()=>{
  let signal
  const {event,run,controller}=setup(async(_,body,turn)=>{
    signal=turn
    return new Promise((_,reject)=>turn.addEventListener('abort',()=>reject(turn.reason)))
  })
  await tick()
  event(frame(1))
  controller.abort()
  await assert.rejects(run,/abort/i)
  assert.ok(signal.aborted)
})
test('a live session cannot be queued, retried, or enabled by ordinary task fields',async()=>{
  const seen=[]
  const q=new TaskQueue({update(){},run:async j=>{seen.push(j.duplex);return {status:'live-ended',completed:0}}})
  q.held=true
  assert.throws(()=>q.startLive(model))
  q.held=false
  const id=q.startLive(model)
  assert.throws(()=>q.startLive(model))
  await q.idle
  q.command({op:'retry',id})
  q.command({op:'add',goal:'实时协作',mode:'control',duplex:true})
  await q.idle
  assert.deepEqual(seen,[true,undefined])
})

test('guide can start at a boundary while typing and clicking wait for final speech',()=>{
  const turns=new SpeechTurns()
  assert.deepEqual(turns.accept(words('标出下一步按钮，然后')), {goal:'标出下一步按钮',early:true})
  assert.deepEqual(turns.accept(words('标出下一步按钮，然后点击下一步',true)), {goal:'点击下一步',continuation:true})
  assert.equal(turns.accept(words('不要标出下一步然后',false,2)),undefined)
  assert.equal(turns.accept(words('请点击下一步然后',false,3)),undefined)
})

test('live readback reaches the panel before the last token and is never interpreted as an action',async()=>{
  let writer
  const stream=new ReadableStream({start(out){writer=out}})
  const emit=(content,done=false)=>writer.enqueue(new TextEncoder().encode(JSON.stringify({message:{content},done})+'\n'))
  const {event,calls,run}=setup(async(_,body)=>{
    assert.equal(body.format,undefined)
    return new Response(stream)
  },()=>screen)
  await tick()
  event(words('读一下屏幕',true))
  await tick()
  emit('第一句。')
  await tick()
  assert.equal(calls.at(-1).op,'liveAnswer')
  assert.equal(calls.at(-1).goal,'第一句。')
  emit('{"kind":"click","id":1}',true)
  writer.close()
  await tick()
  assert.equal(calls.at(-1).note,'第一句。{"kind":"click","id":1}')
  assert.ok(!calls.some(c=>c.op==='act'))
  event({event:'end'})
  await run
})

test('interrupting streamed readback drops a late sentence and accepts a fresh correction',async()=>{
  let writer
  const stream=new ReadableStream({start(out){writer=out}})
  const emit=(content,done=false)=>writer.enqueue(new TextEncoder().encode(JSON.stringify({message:{content},done})+'\n'))
  const {event,calls,run}=setup(async()=>new Response(stream),()=>screen)
  await tick()
  event(words('看看屏幕',true))
  await tick()
  emit('第一句。')
  await tick()
  event(start(2))
  event(words('不对，改成计算器',true,2))
  emit('第二句。',true)
  writer.close()
  await tick()
  assert.deepEqual(calls.filter(c=>c.op==='liveAnswer').map(c=>c.goal),['第一句。'])
  assert.equal(calls.find(c=>c.op==='liveOpen').goal,'计算器')
  event({event:'end'})
  await run
})

test('speech onset cancels a multi-step web task before input and accepts correction in the same session',async()=>{
  const bridge={turn:new AbortController()}, calls=[]
  let started=Promise.withResolvers(), launched=Promise.withResolvers()
  const signal=AbortSignal.timeout(3000)
  const run=runDuplex(()=>assert.fail(),bridge,async req=>{
    calls.push(req)
    if(req.op==='duplex')return {status:'listening'}
    if(req.op==='liveOpen'){
      if(req.routine==='webpage')return {status:'navigated',completed:1}
      launched.resolve()
      return {status:'opened',completed:1}
    }
    if(req.op==='liveGoal'){
      started.resolve()
      return {frame:'first',bundle:'browser',page:{id:'home',host:'example.org',items:[]}}
    }
    return {}
  },job,signal,()=>{},()=>{})
  await tick()
  bridge.onLive(start(1))
  bridge.onLive(words('打开 example.org 搜索 Quantum，然后打开第一条结果',true,1))
  await started.promise
  await tick()
  bridge.onLive(start(2))
  bridge.onLive(words('不对，改成计算器',true,2))
  await launched.promise
  await tick()
  bridge.onLive({event:'end'})
  assert.equal((await run).status,'live-ended')
  assert.equal(calls.filter(c=>c.op==='act').length,0)
  assert.deepEqual(calls.filter(c=>c.op==='liveOpen').map(c=>c.routine),['webpage','application'])
})

test('speech onset cancels pending cues and the next utterance only marks the revised target',async()=>{
  const pending=Promise.withResolvers()
  const {event,run,calls}=setup(()=>assert.fail(),req=>{
    if(req.op==='act')return req.epoch===1 ? pending.promise : {...screen,completed:1}
    return screen
  })
  await tick()
  event(start(1))
  event(words('用文字标注下一步为「点击下一步，然后打开计算器」，再圈出下一步',true))
  await tick()
  event(start(2))
  event(words('用指针指向下一步',true,2))
  pending.resolve({...screen,completed:1})
  await tick()
  assert.deepEqual(calls.filter(r=>r.op==='act').map(r=>[r.epoch,r.actions[0].kind,r.actions[0].tool]),[
    [1,'mark','text'],[2,'mark','pointer']])
  assert.equal(calls.some(r=>r.op==='liveOpen'),false)
  event({event:'end'})
  await run
})

test('manual pause preserves the active voice command and continues on a fresh target',async()=>{
  const pending=Promise.withResolvers()
  const {event,run,calls}=setup(()=>assert.fail(),req=>{
    if(req.op==='act')return req.frame==='first'?pending.promise:{...screen,completed:1}
    return screen
  })
  await tick()
  event(start(1))
  event(words('圈出下一步',true))
  await tick()
  event({event:'pause',epoch:1})
  await tick()
  assert.equal(calls.filter(r=>r.op==='act').length,1)
  event({event:'resume',epoch:1})
  pending.resolve({...screen,frame:'fresh',stale:true,completed:0,controls:[{...screen.controls[0],at:[100,120]}]})
  await tick()
  assert.deepEqual(calls.filter(r=>r.op==='act').map(r=>[r.epoch,r.frame,r.actions[0].x]),[
    [1,'first',200],[1,'fresh',100]])
  event({event:'end'})
  assert.deepEqual(await run,{status:'live-ended',completed:1})
})
