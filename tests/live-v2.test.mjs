import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync,readFileSync,writeFileSync,rmSync,unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { LiveInput,inputLength,flushLiveLogs } from '../src/live-input.mjs'
import { LiveSession } from '../src/live-session.mjs'
import { LiveMemoryStore } from '../src/live-memory-store.mjs'

const signal=new AbortController().signal
const dir=t=>{
  const path=mkdtempSync(join(tmpdir(),'sky-v2-'))
  t.after(()=>rmSync(path,{force:true,recursive:true}))
  return path
}
function session(){
  let stopped=0
  const bridge={capabilities:{interruptWhileBusy:true},instanceID:'t',control:async op=>{
    if(op==='interrupt')stopped++
    return {controlRev:stopped}
  }}
  const s=new LiveSession(bridge,{liveInputV2:true,voice:true})
  const event=(event,fields={})=>s.change({sessionId:s.sessionId,epoch:s.epoch,event,...fields},signal)
  const input=(text,fields={})=>event('input',{source:'text',text,sequence:s.lastInput+1,...fields})
  const commit=(edits,fields={})=>event('commit',{inputRev:s.input.rev,basePlanRev:s.planRev,edits,...fields})
  const resume=()=>event('resume',{basePlanRev:s.planRev,nodeId:'A'})
  return {s,input,commit,resume,event,stopped:()=>stopped}
}
const add=nodeId=>({nodeId,op:'add',goal:'点击样本',until:'完成标记'})
const before={frame:'1',scope:'s',windowID:1,bundle:'app',displayID:2,controlRev:2,controls:[{text:'样本',role:'AXButton'}]}
const after=(c,text)=>({...before,commandRev:2,commandID:c.commandID,completed:1,dispatch:'complete',release:'posted',frame:'2',controls:[{text}]})
const begin=s=>s.begin(s.observe(before,s.epoch),before,{kind:'click',target:'样本'},undefined,'中间标记')

test('retains shared snapshots until last reference settles; equal words at different positions survive',()=>{
  const w=new LiveInput({size:6,logging:false})
  w.append('一二三四五六')
  w.bind('A',1)
  w.bind('B',1)
  w.settle('A','verified')
  w.append('七八九')
  const view=()=>w.view().segments.map(a=>[a.text,a.state])
  assert.deepEqual(view(),[['一二三四五六','partial'],['七八九','unsubmitted']])
  w.settle('B','verified')
  w.bind('C',2,'held',0,2)
  assert.deepEqual(view(),[['四五六','completed'],['七八','submitted'],['九','unsubmitted']])
  w.append('七八九')
  assert.deepEqual(view().at(-1),['七八九','unsubmitted'])
  assert.equal(inputLength('打开 iTerm2 和 foo-bar 👨‍👩‍👦'),6)
})
test('history includes anchor and ten earlier completions plus all unfinished nodes',()=>{
  const w=new LiveInput({logging:false})
  for(let i=1;i<=17;i++)w.bind(i,w.append('一步'),i<=14?'verified':'held')
  assert.deepEqual(w.view().nodes.map(n=>n.key),Array.from({length:14},(_,i)=>i+4))
})
test('partial speech never dispatches, stale decisions and repeated deliveries are rejected',async()=>{
  const {s,input,commit,event}=session()
  const voice={source:'voice',audioToken:s.audioToken}
  await input('初稿',{...voice,partial:true})
  assert.equal(s.input.rev,0)
  await assert.rejects(commit([add('A')]))
  await input('测试步骤',voice)
  assert.equal((await input('重复',{sequence:2})).duplicate,true)
  await assert.rejects(input('跳号',{sequence:5}))
  await assert.rejects(commit([add('A')],{inputRev:0}))
  await commit([add('A')],{ranges:[{rev:1,start:0,end:2}]})
  await assert.rejects(commit([add('B')]),/already/)
  await commit([add('B')],{ranges:[{rev:1,start:2,end:4}]})
  await input('取消第二步')
  await commit([{op:'cancel',nodeId:'B'}])
  assert.deepEqual(s.status().ready,['A'])
  assert.equal((await event('window')).window.segments.at(-1).state,'closed')
})
test('on new evidence continue inside one node, preserve completed node on correction',async()=>{
  const {s,input,commit,resume,event}=session()
  await input('开始')
  await commit([add('A')])
  await resume()
  await event('mute')
  assert.equal(s.active.nodeId,'A')
  const c=begin(s)
  s.finish(c,before,after(c,'中间标记'))
  assert.equal(c.outcome,'progress')
  assert.equal(s.active.nodeId,'A')
  const next=begin(s)
  s.finish(next,before,after(next,'完成标记'))
  assert.equal(s.nodes[0].state,'verified')
  await input('改一下')
  await assert.rejects(commit([{...add('A'),op:'replace'}]),/Immutable/)
  assert.equal(s.nodes[0].state,'verified')
  assert.doesNotMatch(JSON.stringify(s.snapshot()),/中间标记|完成标记|开始/)
})
test('uncertain actions and changed windows cannot produce a progress ticket',async()=>{
  for(const patch of [{partialInput:true},{windowID:2},{controlRev:6},{release:'unknown'},{controls:[{text:'无关'}]}]){
    const {s,input,commit,resume}=session()
    await input('继续')
    await commit([add('A')])
    await resume()
    const c=begin(s)
    s.finish(c,before,{...after(c,'中间标记'),...patch})
    assert.equal(c.outcome,'unknown')
    assert.equal(s.active,undefined)
    assert.equal(s.pendingEffect,true)
  }
})
test('halt has no turn limit; it invalidates pending plans and never turns the session off',async()=>{
  const {s,input,commit,resume,event,stopped}=session()
  for(let i=0;i<513;i++)await input('转写',{partial:true})
  await input('继续')
  await commit([add('A')])
  await resume()
  const c=begin(s)
  await event('halt')
  s.finish(c,before,after(c,'完成标记'))
  assert.equal(c.outcome,'late-verified')
  assert.equal(s.ended,undefined)
  assert.equal(stopped(),1)
  assert.equal(s.muted,false)
  await input('添加')
  const pending=commit([add('B')])
  await event('halt')
  await assert.rejects(pending,/Superseded/)
})
test('notes follow app and workspace, manual edits, index loss, deletion and scoped statistics',async t=>{
  const home=dir(t),other=dir(t)
  let store=new LiveMemoryStore({home,listen:true})
  const bundle='test.app'
  const find=(goal,b=bundle)=>store.call({operation:'search',goal,bundle:b})
  const note=store.remember({bundle,text:'查找同名方法时先检查参数'})
  assert.equal(find('同名方法').length,1)
  assert.equal(find('同名方法','other.app').length,0)
  assert.throws(()=>store.remember({text:'口令 1234'}))
  writeFileSync(note.document,readFileSync(note.document,'utf8').replace('查找同名方法时先检查参数','订单明细优先检查日期'))
  assert.equal(find('同名方法').length,0)
  await sleep(180)
  assert.equal(find('订单明细')[0].version,2)
  const receipt={attempt:randomUUID(),bundle,method:'quick',outcome:'verified',elapsed:20}
  store.settle(receipt)
  store.settle(receipt)
  assert.equal(store.call({operation:'stats',bundle})[0].samples,1)
  store.close()
  unlinkSync(join(home,'.openskydive','memory','index.sqlite'))
  store=new LiveMemoryStore({home,cwd:other})
  assert.equal(find('订单明细').length,0)
  store.close()
  store=new LiveMemoryStore({home})
  assert.equal(find('订单明细').length,1)
  assert.throws(()=>store.call({operation:'forget',id:note.id,bundle,version:1}),/Stale/)
  store.call({operation:'forget',id:note.id,bundle,version:2})
  assert.equal(find('订单明细').length,0)
  store.close()
})
test('rotating input and node logs contain only metadata',async t=>{
  const old=process.env.HOME,home=dir(t)
  process.env.HOME=home
  t.after(()=>{process.env.HOME=old})
  const w=new LiveInput()
  w.bind('Private-ID',w.append('私人内容'))
  w.settle('Private-ID','verified')
  await flushLiveLogs()
  for(const file of ['live-input','live-tasks']){
    const body=readFileSync(join(home,'.openskydive','logs',file+'.jsonl'),'utf8')
    assert.doesNotMatch(body,/私人内容|Private-ID/)
    assert.match(body,/session/)
  }
})

test('desktop reservations wait FIFO, honour abort and release across independent connections',async t=>{
  const {acquireDesktop}=await import('../src/desktop-queue.mjs')
  const home=dir(t)
  const release=await acquireDesktop(signal,home)
  const cancel=new AbortController(),seen=[]
  const skipped=acquireDesktop(cancel.signal,home)
  const next=acquireDesktop(signal,home).then(done=>{seen.push(1);return done})
  const last=acquireDesktop(signal,home).then(done=>{seen.push(2);return done})
  cancel.abort()
  await assert.rejects(skipped)
  assert.deepEqual(seen,[])
  release()
  const second=await next
  assert.deepEqual(seen,[1])
  second()
  ;(await last)()
  assert.deepEqual(seen,[1,2])
})

test('local relationship proposals can only use frozen input and existing targets',async()=>{
  const {propose}=await import('../src/live-planner.mjs')
  const {s,input,commit,event}=session()
  await input('点击保存，然后点击设置')
  const plan=async response=>propose(s.window().window,s.nodes,
    async()=>Response.json({message:{content:JSON.stringify(response)}}),'fixture',signal)
  await assert.rejects(plan({step0:'append'}))
  await assert.rejects(plan({step0:'append',step1:'cancel:bad'}))
  const draft=await plan({updates:[{relation:'append',goal:'点击保存'},{relation:'append',goal:'点击设置'}]})
  assert.equal(s.nodes.length,0)
  assert.deepEqual(draft.edits.map(e=>e.goal),['点击保存','点击设置'])
  await commit(draft.edits,{ranges:draft.ranges})
  await input('取消第二步')
  const update=await plan({updates:[{relation:'cancel:T2',goal:''}]})
  await commit(update.edits,{ranges:update.ranges})
  assert.equal(s.nodes[1].state,'cancelled')
  await input('不用处理')
  const range={start:0,end:4,rev:3}
  await event('dismiss',{basePlanRev:s.planRev,inputRev:3,ranges:[range]})
  assert.equal(s.window().window.segments.at(-1).state,'noAction')
  await assert.rejects(commit([add('C')],{ranges:[range]}))
})

test('floating submissions are not marked delivered before the workflow is known',async()=>{
  const {LiveTurn}=await import('../src/live-input.mjs')
  const input=new LiveInput({logging:false})
  const a=new LiveTurn(input,'first','点击甲，然后点击乙','voice')
  const b=new LiveTurn(input,'second','第三步','text')
  assert.equal(b.history.segments[0].state,'unsubmitted')
  a.plan([{goal:'点击甲'},{goal:'点击乙'}])
  a.step(0,'verified')
  assert.deepEqual(input.view().segments.map(s=>s.state),['completed','submitted','unsubmitted'])
  a.finish('review')
  b.finish('cancelled')
  assert.deepEqual(input.view().segments.map(s=>s.state),['completed','submitted','noAction'])
})

test('three independent sequences create a review-only draft, never a runnable skill',t=>{
  const store=new LiveMemoryStore({home:dir(t)})
  t.after(()=>store.close())
  const step={steps:['quick/opened','vision/matched'],attempt:randomUUID(),outcome:'verified'}
  for(let i=0;i<5;i++)store.settle(step)
  assert.deepEqual(store.call({operation:'drafts'}),[])
  store.settle({...step,attempt:randomUUID()})
  const saved=store.settle({...step,attempt:randomUUID()})
  assert.equal(store.call({operation:'drafts'}).length,1)
  assert.equal(store.call({operation:'get',id:saved.id})[0].type,'skill')
  assert.equal(store.call({operation:'recall',goal:'流程草稿'}).length,0)
  store.call({operation:'forget',id:saved.id,version:saved.version})
  assert.deepEqual(store.call({operation:'drafts'}),[])
})

test('stdio MCP reuses the verified intermediate frame without a second observe',async t=>{
  const {Bridge}=await import('../src/bridge.mjs')
  const {createEngine}=await import('../src/engine.mjs')
  const {serveMcp}=await import('../src/mcp.mjs')
  const {PassThrough}=await import('node:stream')
  const {createInterface}=await import('node:readline')
  const script=`
    let n=0,clicks=0,observations=0
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const req=JSON.parse(line)
      if(req.op==='act')clicks++
      if(req.op==='observe')observations++
      const label=['样本','中间标记','完成标记'][clicks]
      console.log(JSON.stringify({
        app:'fixture',scope:'s',instanceID:'native-1',frame:'f'+(++n),bundle:'app',windowID:1,displayID:1,mode:'control',
        width:200,height:100,controlRev:2,observations,
        capabilities:{controlRevision:1,commandTiming:1,interruptWhileBusy:true,interruptVersion:1},
        controls:[{role:'AXButton',text:label,at:[32,22]}],
        ...(req.op==='act'&&{commandID:req.commandID,commandRev:2,completed:1,dispatch:'complete',release:'posted'})
      }))
    })`
  const input=new PassThrough(),output=new PassThrough()
  const lines=createInterface({input:output})[Symbol.asyncIterator]()
  const engine=createEngine(()=>new Bridge(process.execPath,['-e',script]))
  const server=serveMcp(input,output,engine)
  t.after(async()=>{input.end();await server;output.end()})
  let id=0
  async function call(args){
    input.write(JSON.stringify({jsonrpc:'2.0',id:++id,method:args?'tools/call':'initialize',
      params:args?{name:engine.definition.name,arguments:args}:{}})+'\n')
    const {result}=JSON.parse((await lines.next()).value)
    assert.ok(!result.isError,result.content?.[0]?.text)
    return result.structuredContent
  }
  await call()
  const start=await call({op:'start',mode:'control',goal:'点击样本',collaboration:{liveInputV2:true}})
  const edit=(event,data)=>call({op:'session',change:{event,sessionId:start.session.sessionId,epoch:0,...data}})
  await edit('input',{source:'text',sequence:1,text:'点击样本'})
  await edit('commit',{basePlanRev:0,inputRev:1,edits:[add('A')]})
  await edit('resume',{basePlanRev:1,nodeId:'A'})
  const frame=await call({op:'observe',ocr:false})
  const click=(s,target,progressUntil)=>call({op:'act',ocr:false,frame:s.frame,ticket:s.ticket,actions:[{kind:'click',target}],progressUntil})
  const middle=await click(frame,'样本','中间标记')
  assert.ok(middle.ticket)
  assert.notEqual(middle.ticket,frame.ticket)
  const end=await click(middle,'中间标记')
  assert.equal(end.observations,1)
  assert.equal(end.session.nodes[0].state,'verified')
  assert.equal(end.ticket,undefined)
  await call({op:'stop'})
})

test('mid-workflow correction blocks the unstarted suffix without replaying the first step',async()=>{
  const {LiveTurn}=await import('../src/live-input.mjs')
  const {planBoundary}=await import('../src/live-planner.mjs')
  const input=new LiveInput({logging:false})
  const a=new LiveTurn(input,'a','点击甲，然后点击乙','voice')
  const steps=['点击甲','点击乙'].map(goal=>({goal,controller:'vision',mode:'control'}))
  a.plan(steps)
  a.step(0,'verified')
  const b=new LiveTurn(input,'b','取消第二步','voice')
  a.followups.push(b)
  const use=(_,work)=>work(async()=>Response.json({message:{content:'{"step0":"cancel:T2"}'}}))
  const allowed=await a.beforeStep(1,next=>planBoundary(a,next,steps,1,'fixture',use,signal))
  assert.equal(allowed,false)
  assert.equal(b.cancelledAt,1)
  assert.equal(input.nodes.get('a.0').state,'verified')
  assert.equal(input.nodes.get('a.1').state,'cancelled')
})

test('a lost commit acknowledgement can be queried again without reapplying or changing the decision',async()=>{
  const {s,input,event}=session()
  await input('点击样本')
  const change={decisionId:'one',inputRev:1,basePlanRev:0,edits:[add('A')]}
  await event('commit',change)
  await input('新任务')
  const reply=await event('commit',change)
  assert.equal(reply.committedRev,1)
  assert.equal(reply.duplicate,true)
  assert.equal(s.nodes.length,1)
  await assert.rejects(event('commit',{...change,edits:[add('B')]}),/Conflicting/)
})

test('failed planning retries in background, ignores stale suggestions and stops on interruption',async()=>{
  const {SuggestionRetry}=await import('../src/live-planner.mjs')
  let calls=0,rev=0
  const ready=Promise.withResolvers()
  const retry=new SuggestionRetry(async()=>{
    if(++calls===2){ready.resolve();return {proposal:{clarify:true}}}
    return {pending:true,retryable:true}
  },()=>rev,5)
  assert.equal((await retry.request(signal)).retryAfterMs,5)
  await Promise.race([ready.promise,sleep(250)])
  assert.equal((await retry.request(signal)).proposal.clarify,true)
  rev++
  assert.equal(retry.state,'idle')
  await retry.request(signal)
  retry.abort()
  await sleep(25)
  assert.equal(calls,3)
})

test('only explicit experience affects repeated planning and failures supersede previous successes',t=>{
  const before=process.env.OPENSKYDIVE_EXPERIENCE
  t.after(()=>{if(before===undefined)delete process.env.OPENSKYDIVE_EXPERIENCE;else process.env.OPENSKYDIVE_EXPERIENCE=before})
  const home=dir(t),store=new LiveMemoryStore({home})
  t.after(()=>store.close())
  const goal='查找商品规格，查看详情', route=['vision','read']
  const receipt={attempt:randomUUID(),goal,route,failed:0}
  process.env.OPENSKYDIVE_EXPERIENCE='1'
  store.settle(receipt);store.settle(receipt)
  assert.deepEqual(store.planningNotes(goal),[])
  store.settle({...receipt,attempt:randomUUID()})
  assert.match(store.planningNotes(goal)[0].text,/独立完成/)
  store.settle({...receipt,attempt:randomUUID(),failed:2})
  assert.match(store.planningNotes(goal)[0].text,/第 2 步缺少/)
  assert.deepEqual(store.planningNotes(goal+'页'),[])
  assert.deepEqual(store.call({operation:'recall',goal}),[])
  assert.ok(!readFileSync(join(home,'.openskydive','memory','state.sqlite')).includes(goal))
  process.env.OPENSKYDIVE_EXPERIENCE='0'
  assert.deepEqual(store.planningNotes(goal),[])
  process.env.OPENSKYDIVE_EXPERIENCE='1'
  assert.equal(store.call({operation:'forget_experience',goal}).removed,3)
  assert.deepEqual(store.planningNotes(goal),[])
})
