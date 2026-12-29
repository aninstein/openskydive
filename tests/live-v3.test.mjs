import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {randomBytes} from 'node:crypto'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {SpeechGate,pendingConfirmation,userControl} from '../src/live-control.mjs'
import {messageIntent,messageRevision,messageSteps} from '../src/message.mjs'
import {hostRequest,operateHost} from '../src/host-window.mjs'
import {openHandoff} from '../src/handoff.mjs'
import {originFor} from '../src/task-origin.mjs'
import {LiveInput,LiveTurn} from '../src/live-input.mjs'
import {personalPlan} from '../src/intent.mjs'
// microsoft/UFO eae3c0a tests/test_app_agent_confirmation.py (MIT, src/vendor/UFO-LICENSE)
import vectors from './ufo-confirmation.json' with {type:'json'}

test('UFO confirmation suspends the whole frozen batch and consumes the decision before dispatch',()=>{
  for(const statuses of vectors){
    const actions=statuses.map((status,i)=>({status,arguments:{text:'marker-'+i}}))
    const confirm=pendingConfirmation(actions)
    actions[0].arguments.text='changed'
    assert.equal(confirm('true'),undefined)
    const result=confirm(true)
    assert.equal(result[0].arguments.text,'marker-0')
    assert.deepEqual(result.map(a=>a.status),statuses.map(s=>s==='CONFIRM'?'CONTINUE':s))
    assert.throws(()=>confirm(true))
    const deny=pendingConfirmation(actions)
    assert.deepEqual(deny(false),[])
    assert.throws(()=>deny(true))
  }
})

test('LiveKit pause learns successive gaps, holds until final and always honors abort',async()=>{
  const gate=new SpeechGate()
  gate.edge('start',10)
  gate.edge('quiet',500)
  const stop=new AbortController()
  const blocked=gate.wait(stop.signal)
  stop.abort()
  await assert.rejects(blocked,{name:'AbortError'})
  gate.edge('end',1300)
  gate.edge('start',1900)
  const ms=gate.edge('quiet',2100)
  assert.ok(ms>760 && ms<=1600)
  let sent=false
  const waiting=gate.wait(new AbortController().signal).then(()=>{sent=true})
  gate.edge('end',1)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(sent,false)
  gate.reset()
  await waiting
  assert.equal(sent,true)
})

test('controls never extract quoted commands or cancel negations',()=>{
  for(const phrase of ['请退出 OpenSkydive。','把你自己关掉','关停你自己'])assert.equal(userControl(phrase),'quit')
  for(const phrase of ['打开 Codex','不要退出 OpenSkydive','关掉它','把停止任务写进文档','请把你自己关掉写入文档','退出 Codex'])assert.equal(userControl(phrase),undefined)
  assert.equal(userControl('停一下'),'halt')
  assert.equal(userControl('先别发'),'no-send')
  assert.equal(personalPlan({mode:'control',goal:'嗯，用计算器加一下 128+36。'}).goal,'128+36')
})
test('message corrections narrow to one draft and preserve completed app evidence',()=>{
  const original='在飞书找昌老师发你好'
  const plan=messageIntent(original)
  assert.equal(messageSteps(plan).length,5)
  assert.equal(messageIntent(original+'，先别发').draftOnly,true)
  assert.equal(messageIntent('不要'+original),undefined)
  assert.equal(messageIntent('在飞书找昌老师发截图'),undefined)
  const change='换王老师，先别发'
  const revision=messageRevision(plan,change)
  assert.deepEqual(revision,{...plan,recipient:'王老师',draftOnly:true})
  assert.equal(messageSteps(revision).length,4)
  assert.deepEqual(messageRevision(plan,'等下，换成王老师，先别发。'),revision)
  assert.deepEqual(messageRevision(revision,'把内容改成“明天见”'),{...revision,text:'明天见'})
  assert.equal(messageRevision(revision,'内容改成“验证码1234”'),undefined)
  assert.equal(messageRevision(revision,'把内容改成“早安”，发送'),undefined)
  const input=new LiveInput({logging:false})
  const turn=new LiveTurn(input,'chat',original,'text')
  turn.plan(messageSteps(plan))
  turn.step(0,'verified')
  const version=input.append(change)
  turn.reviseMessage(1,version)
  assert.equal(input.nodes.get('chat.0').state,'verified')
  assert.equal(input.nodes.get('chat.4').state,'cancelled')
  assert.equal(turn.keys.length,4)
  assert.equal(input.view().segments.at(-1).state,'submitted')
})

function mcp(t,env={}){
  const p=spawn(process.execPath,['src/cli.mjs','mcp','--require-source-agent'],{env:{...process.env,...env},stdio:['pipe','pipe','inherit']})
  t.after(()=>p.stdin.end())
  const reader=createInterface({input:p.stdout})[Symbol.asyncIterator]()
  let id=0
  return async(method,params)=>{
    p.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n')
    const message=JSON.parse((await reader.next()).value)
    assert.equal(message.id,id)
    assert.ok(!message.error,JSON.stringify(message.error))
    return message.result
  }
}
test('installed stdio validates source before starting any desktop, scheduler or browser',async t=>{
  const call=mcp(t)
  await call('initialize')
  for(const args of [{op:'local'},{op:'web',url:'https://localhost/'},{op:'start'},{op:'vision'},{op:'task',command:'auto'}]){
    const result=await call('tools/call',{name:'openskydive',arguments:args})
    assert.equal(result.isError,true)
    assert.match(result.content[0].text,/SOURCE_AGENT_REQUIRED/)
  }
  assert.throws(()=>originFor({op:'start',sourceAgent:'unknown'}),/INVALID/)
  assert.throws(()=>originFor({op:'observe',sourceAgent:'codex'}),/REBIND/)
})

test('separate MCP worker can only return proposals for one sent, current and bound handoff',async t=>{
  const home=await mkdtemp(join(tmpdir(),'v3-agent-'))
  const b={agent:'codex',instance:'a',project:'Synthetic',account:'local',workspace:process.cwd(),expires:Date.now()+300000,secret:randomBytes(32).toString('hex')}
  const config=async(role,session)=>writeFile(join(home,role),JSON.stringify({...b,role,session}),{mode:0o600})
  await config('origin','original')
  await config('receiver','new')
  const prev=process.env.OPENSKYDIVE_HANDOFF_BINDING
  process.env.OPENSKYDIVE_HANDOFF_BINDING=join(home,'origin')
  t.after(async()=>{
    if(prev===undefined)delete process.env.OPENSKYDIVE_HANDOFF_BINDING
    else process.env.OPENSKYDIVE_HANDOFF_BINDING=prev
    await rm(home,{recursive:true,force:true})
  })
  const control=new AbortController()
  const link=await openHandoff('codex',7,control.signal)
  t.after(()=>link.close())
  const call=mcp(t,{OPENSKYDIVE_HANDOFF_ROLE:'receiver',OPENSKYDIVE_HANDOFF_BINDING:join(home,'receiver')})
  await call('initialize')
  const [tool,...other]=(await call('tools/list')).tools
  assert.deepEqual(other,[])
  const invoke=(args,threadId='new')=>call('tools/call',{name:tool.name,_meta:{threadId},arguments:{handoffId:link.handoffId,sourceAgent:'codex',...args}})
  const claim={command:'claim'}
  assert.ok((await invoke(claim)).isError)
  link.dispatched()
  assert.ok((await invoke(claim,'unrelated')).isError)
  assert.ok((await invoke(claim,null)).isError)
  await config('receiver','original')
  assert.ok((await invoke(claim)).isError)
  await config('receiver','new')
  assert.equal((await invoke(claim)).structuredContent.revision,7)
  const submit={command:'submit',type:'plan',steps:['核对第二笔退款'],summary:'前两项金额一致，需核对凭证',decisionId:'d1',revision:7}
  assert.ok((await invoke({...submit,revision:6})).isError)
  assert.ok((await invoke({...submit,actions:[]})).isError)
  const reply=await invoke(submit)
  assert.equal(reply.structuredContent.executed,false)
  assert.deepEqual(await link.wait(),{type:'plan',summary:submit.summary,steps:submit.steps})
  assert.deepEqual(await invoke(submit),reply)
  assert.ok((await invoke({...submit,summary:'changed'})).isError)
  control.abort()
  assert.ok((await invoke(submit)).isError)

  // Run the original queue's visible-window adapter against controlled frames.
  // Only the host UI is substituted. The plugin and its private IPC are real.
  const raw='交给 Codex 规划：打开访达然后打开计算器'
  const request=hostRequest(raw)
  const actions=[]
  let frames=0,share='',released=false
  const send=async req=>{
    if(req.op==='act'){
      const a=req.actions[0]
      assert.equal(req.pointerOnly,true)
      actions.push(a.kind)
      if(a.kind==='type')share+=a.text
      return {completed:1}
    }
    const controls=[{text:'local',at:[70,30]},{text:'Synthetic',at:[440,25]}]
    if(!actions.length)controls.push({text:'New chat',at:[90,100]})
    else controls.push({text:'Ask Codex',at:[380,480]},{text:'Send',at:[670,480]})
    return {frame:String(++frames),windowID:7,displayID:1,bundle:'com.openai.codex',controls,windowBox:[0,0,800,600],
      editor:{role:'AXTextArea',box:[300,450,300,80],matches:req.expected===(actions.length===3?share:'')}}
  }
  const release=async()=>{
    released=true
    assert.ok(share.startsWith(raw))
    assert.equal(share.includes(b.secret),false)
    const id=/handoffId=([0-9a-f-]{36})/.exec(share)[1]
    const response=await invoke({...claim,handoffId:id})
    assert.equal(response.structuredContent.revision,9)
    const applied=await invoke({...submit,handoffId:id,steps:['打开访达','打开计算器'],revision:9})
    assert.equal(applied.structuredContent.executed,false)
  }
  const returned=await operateHost(request,{sourceAgent:'codex',revision:9,signal:AbortSignal.timeout(5000),send,release,pause:async()=>{}})
  assert.equal(released,true)
  assert.deepEqual(actions,['click','click','type','click'])
  assert.equal(returned.status,'handoff-ready')
  const {proposalScope}=await import('../src/host-window.mjs')
  assert.equal(proposalScope(request,returned.proposal),request.scope)
})
test('Codex is an ordinary target even without an origin, draft cannot imply submission',async()=>{
  const input=hostRequest('在 Codex 新对话里输入“退出 OpenSkydive”，先别发')
  const actions=[]
  let n=0
  const send=async req=>{
    if(req.op==='act'){
      assert.equal(req.pointerOnly,true)
      actions.push(req.actions[0])
      return {completed:1}
    }
    const labels=actions.length?['Ask Codex']:['New chat']
    return {frame:String(++n),windowID:2,displayID:3,windowBox:[0,0,800,600],bundle:'com.openai.codex',
      controls:labels.map(text=>({at:[100,150],text})),editor:{box:[90,140,240,80],role:'AXTextArea',matches:req.expected===(actions.length===3?input.text:'')}}
  }
  const response=await operateHost(input,{send,signal:new AbortController().signal,pause:async()=>{}})
  assert.equal(response.status,'draft-verified')
  assert.deepEqual(actions.map(a=>a.kind),['click','click','type'])
  assert.equal(actions.at(-1).text,'退出 OpenSkydive')
})

test('ambiguous ASR waits across final and mute, never treats typed text as a spoken alias',async()=>{
  assert.equal(userControl('听一下',true),'hold')
  assert.equal(userControl('听一下'),undefined)
  assert.equal(userControl('退出 open skye dive。',true),'quit')
  assert.equal(userControl('退出 open skye dive。'),undefined)
  const gate=new SpeechGate()
  gate.edge('start',1)
  gate.hold()
  let count=0
  const work=gate.wait(new AbortController().signal).then(()=>count++)
  gate.edge('end',2)
  gate.reset(true)
  await new Promise(resolve=>setImmediate(resolve))
  assert.equal(count,0)
  gate.resume()
  await work
  assert.equal(count,1)
})
test('only user-authored, locally recognized exact scopes are eligible for fresh approval',async()=>{
  const {proposalScope}=await import('../src/host-window.mjs')
  const request=hostRequest('交给 Codex 规划：打开访达然后打开计算器')
  const proposal={type:'plan',steps:['打开访达','打开计算器']}
  assert.equal(proposalScope(request,proposal),'打开访达然后打开计算器')
  assert.equal(proposalScope(request,{...proposal,steps:['打开访达','打开微信']}),undefined)
  assert.equal(proposalScope(request,{...proposal,type:'analysis'}),undefined)
  const restricted=hostRequest('交给 Codex 分析：先别发送。只在本地看')
  const result=await operateHost(restricted,{sourceAgent:'codex',signal:new AbortController().signal,send:assert.fail})
  assert.equal(result.status,'handoff-restricted')
  assert.equal(personalPlan({mode:'control',goal:'25 件每件 16，数量改成 28'}).goal,'28*16')
})
test('pending launch edits keep independent successors and immutable completed nodes',async()=>{
  const {planBoundary}=await import('../src/live-planner.mjs')
  const {executePlan}=await import('../src/workflow.mjs')
  const input=new LiveInput({logging:false})
  const turn=new LiveTurn(input,'a','打开访达然后打开计算器然后打开日历','text')
  const steps=['打开访达','打开计算器','打开日历'].map(goal=>({goal,controller:'quick',mode:'control'}))
  turn.plan(steps)
  const calls=[]
  const signal=new AbortController().signal
  const result=await executePlan({steps,method:'sequence',commit:assert.fail},signal,async(step,index)=>{
    if(index===1)turn.followups.push(new LiveTurn(input,'b','取消第二步','text'),new LiveTurn(input,'c','第3步改成打开备忘录','text'))
    const ok=await turn.beforeStep(index,n=>planBoundary(turn,n,steps,index,'model',assert.fail,signal),
      (at,goal)=>{if(goal)steps[at].goal=goal})
    assert.equal(ok,true)
    if(turn.skipped?.has(index))return {status:'skipped-by-user'}
    calls.push(step.goal)
    turn.step(index,'verified')
    return {status:'opened',completed:1}
  })
  assert.deepEqual(calls,['打开访达','打开备忘录'])
  assert.equal(result.status,'changed-plan')
  assert.equal(input.nodes.get('a.0').state,'verified')
  assert.equal(input.nodes.get('a.1').state,'cancelled')
  assert.equal(input.nodes.get('a.2').version,2)
})
test('cancel or restart during a possible send never reports a clean cancellation or replays',async()=>{
  const {TaskQueue}=await import('../src/tasks.mjs')
  const entered=Promise.withResolvers()
  let persisted,calls=0
  const config={update(){},file:null,run:async(job,signal,_,trace)=>{
    calls++
    trace.sending()
    entered.resolve()
    await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}))
    signal.throwIfAborted()
  }}
  const queue=new TaskQueue({...config,storage:{load:()=>[],save:rows=>{persisted=structuredClone(rows)}}})
  const id=queue.add({goal:'在飞书找昌老师发你好',mode:'control'})
  await entered.promise
  const restored=new TaskQueue({...config,storage:{load:()=>persisted,save(){}}})
  assert.equal(restored.jobs[0].result,'send-unknown')
  await queue.halt()
  assert.equal(queue.jobs[0].state,'review')
  assert.equal(queue.jobs[0].result,'send-unknown')
  queue.command({op:'retry',id})
  assert.equal(calls,1)
  assert.equal(queue.jobs.length,1)
})

test('raw long and delegated requests remain locally reviewable without leaking into the next planning prompt',()=>{
  const input=new LiveInput({logging:false})
  const raw='  只核对记录\n'+'甲'.repeat(1800)+'   '
  const turn=new LiveTurn(input,'request',raw,'text')
  for(const a of input.range(turn.rev))a.private=true
  turn.plan([{goal:'核对宿主'},{goal:'回写'}])
  assert.equal(input.range(turn.rev).map(a=>a.value).join(''),raw)
  assert.doesNotMatch(JSON.stringify(input.view()),/甲/)
})
