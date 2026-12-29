import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {assignSpeech,lessonDigest,skillDraft} from '../src/teaching-timeline.mjs'
import {LiveMemoryStore} from '../src/live-memory-store.mjs'
import {planningRuntime,analyzeEvidence} from '../src/task-planner.mjs'
import {planTasks} from '../src/workflow.mjs'
import {decideFloating,inferIntent} from '../src/floating-answer.mjs'
import {TaskQueue} from '../src/tasks.mjs'
import {withRealtime,liveConfig,realtimeSession} from '../src/realtime-client.mjs'
import {predict} from '../src/local.mjs'
import {createEngine} from '../src/engine.mjs'
import {teachStep} from '../src/tutorial.mjs'
const signal=new AbortController().signal
const model='gpt-realtime-2.1-mini'
const config={model,revision:randomUUID()}
const screen={frame:'current',width:640,height:480,mode:'guide',controls:[{text:'保存',role:'AXButton',at:[45,80]}],jpeg:'sample'}
const connect=send=>()=>({send,stop(){}})

test('Live selection validates model IDs, transport, secure endpoint and revision',t=>{
  const dir=mkdtempSync(join(tmpdir(),'sky-live-choice'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'realtime.json')
  assert.equal(liveConfig(file),undefined)
  for(const value of [{model},{...config,model:' '},{...config,model:'bad\nid'},{...config,transport:'unknown'},{...config,endpoint:'http://bad.example'},{...config,endpoint:'https://key@bad.example'},{...config,transport:'chat'},{...config,model:null}]){
    writeFileSync(file,JSON.stringify(value))
    assert.equal(liveConfig(file),undefined)
  }
  writeFileSync(file,JSON.stringify({...config,key:'not persisted',url:'not accepted'}))
  assert.deepEqual(liveConfig(file),config)
})

test('one Live pipe handles intent, plan, vision and teaching; action deltas cannot execute',async()=>{
  const replies=[{intent:'guide'},{success:'已标出',tasks:[{action:'guide',target:'保存',value:'',expected:'已标出'}]},
    {kind:'mark',id:1},{kind:'click',id:1,explanation:'选择保存'}]
  let started=0,closed=0
  const calls=[]
  await withRealtime(config,signal,async api=>{
    assert.equal((await decideFloating({model,goal:'标出保存按钮'},signal)).intent,'guide')
    const runtime=planningRuntime({model},()=>assert.fail('local fallback'))
    const plan=await runtime.use(signal,api=>planTasks({goal:'标出保存按钮',mode:'guide',model,signal,api}))
    assert.equal(plan.steps[0].mode,'guide')
    assert.deepEqual(await predict(api,'保存',screen,[],model),{kind:'mark',id:1})
    const lesson=await teachStep(api,model,'保存',screen,[],signal,()=>{})
    assert.equal(lesson.explanation,'选择保存')
    await assert.rejects(withRealtime({...config,revision:randomUUID()},signal,()=>{}),/online-config/)
  },()=>{
    started++
    return {async send(data,active,partial){
      assert.deepEqual(data.liveConfig,config)
      assert.equal(data.op,'liveGenerate')
      assert.match(data.liveInput.instructions,/JSON/)
      calls.push(data.liveInput)
      partial?.('{"kind":"click"}')
      return {content:JSON.stringify(replies.shift())}
    },stop(){closed++}}
  })
  assert.equal(started,1)
  assert.equal(closed,1)
  assert.deepEqual(calls.map(c=>c.images),[[],[],['sample'],['sample']])
})

test('configured vision preserves display targeting and the guide restriction',async()=>{
  const calls=[]
  const engine=createEngine(()=>{
    const {promise:closed,resolve:stop}=Promise.withResolvers()
    return {closed,stop,async send(request){
      calls.push(request)
      if(request.op==='visionSelection')return {selection:'realtime',...config}
      return {...screen,completed:1}
    }}
  })
  const run=kind=>withRealtime(config,signal,()=>engine.call({op:'vision',mode:'guide',goal:'请指出目标',display:'1'}),
    connect(async()=>({content:JSON.stringify({kind,id:1})})))
  assert.equal((await run('mark')).status,'marked')
  assert.deepEqual(calls[1].liveConfig,config)
  assert.equal(calls[1].display,'1')
  assert.equal(calls[2].actions[0].kind,'mark')
  calls.length=0
  assert.equal((await run('click')).status,'online-action')
  assert.ok(!calls.some(c=>c.op==='act'))
})

test('Live rejects invalid output, accidental second models, late responses and unsubmitted input',async()=>{
  for(const raw of ['{"intent":"delete"}','{"intent":"control","command":"edit"}','{}','not json']){
    await assert.rejects(withRealtime(config,signal,api=>inferIntent(api,model,'检查',signal),connect(async()=>({content:raw}))))
  }
  const control=new AbortController()
  const client=realtimeSession(config,connect(async()=>{
    control.abort()
    return {content:'{"intent":"control"}'}
  }))
  await assert.rejects(client.use(signal,api=>inferIntent(api,model,'取消',control.signal)),{name:'AbortError'})
  await assert.rejects(client.use(signal,api=>inferIntent(api,'other','检查',signal)),/online-config/)
  await client.close()
})

test('a Live question is answered directly without granting a desktop action',async()=>{
  const replies=['{"intent":"host"}','这是文字回答']
  const decision=await withRealtime(config,signal,()=>decideFloating({model,goal:'什么是多态'},signal),
    connect(async()=>({content:replies.shift()})))
  assert.deepEqual(decision,{intent:'answer',answer:'这是文字回答'})
})

test('queue stores one revision and speech source and rejects split assignments',async()=>{
  const queue=new TaskQueue({update(){},run:async job=>({status:'marked',completed:1})})
  const job={model,goal:'标出搜索框',speechSource:'moss',liveConfig:{...config,key:'not persisted'}}
  assert.throws(()=>queue.add({...job,planner:{model:'other'}}))
  assert.throws(()=>queue.add({...job,remote:{model:'other'}}))
  queue.add(job)
  job.liveConfig.model='later'
  await queue.idle
  assert.deepEqual(queue.jobs[0].liveConfig,config)
  assert.match(queue.jobs[0].trace[1].detail,/MOSS/)
  assert.doesNotMatch(JSON.stringify(queue.jobs),/not persisted/)
})

test('speech is paired by overlap, including ties, leading and trailing narration',()=>{
  const result=assignSpeech([{start:5,end:8},{start:11,end:34},{start:20,end:40},{start:80,end:90}],[[10,30],[30,50]])
  assert.deepEqual(result,[[0,1,2],[3]])
  assert.deepEqual(assignSpeech([{start:27,end:48}],[[10,30],[30,50]]),[[],[0]])
  assert.deepEqual(assignSpeech([],[]),[])
})

test('a lesson is recalled in the original app only, without coordinates or raw frames',t=>{
  const home=mkdtempSync(join(tmpdir(),'record-skill-'))
  const store=new LiveMemoryStore({home})
  t.after(()=>{store.close();rmSync(home,{force:true,recursive:true})})
  const bundle='app.demo'
  const text=lessonDigest([
    {at:600,click:[799,349],role:'AXButton',control:'筛选'},
    {at:700,scene:true,jpeg:'private-pixels'},
    {at:1780,click:[129,912],role:'AXButton',control:'查看'},
    {at:1220,end:2140,voice:'核对订单明细'},
    {at:200,end:810,voice:'先筛选记录'}
  ])
  assert.match(text,/筛选.*先筛选记录.*画面变化\n.*查看.*核对订单明细/)
  assert.doesNotMatch(text,/799|912|private-pixels/)
  const {id}=store.call({operation:'remember',bundle,text})
  assert.equal(store.call({operation:'recall',bundle:'app.other',goal:'订单明细'}).length,0)
  const [hit]=store.call({operation:'recall',bundle,goal:'订单明细'})
  assert.equal(hit.id,id)
  assert.match(skillDraft(hit,bundle),/name: lesson-.*\n.*app.demo/)
})

test('host feedback needs both a goal and observations before model selection',async()=>{
  await assert.rejects(analyzeEvidence({goal:'检查',summary:'  '},signal),/观察摘要/)
  await assert.rejects(analyzeEvidence({goal:'检查',summary:'未提交',model:'openskydive-9b'},signal),/不可用/)
})

test('a floating Live conversation reuses one pipe, with fresh connections on changes and cancellation',async()=>{
  const {realtimeConversation}=await import('../src/realtime-client.mjs')
  let opens=0,stops=0
  const owner=new AbortController()
  const conversation=realtimeConversation(owner.signal,()=>{
    opens++
    return {async send(){return {content:'{"intent":"guide"}'}},stop(){stops++}}
  })
  const run=(cfg,s=signal)=>conversation.run(cfg,s,()=>decideFloating({goal:'指出位置',model:cfg.model},s))
  assert.equal((await run(config)).intent,'guide')
  await run(config)
  assert.deepEqual([opens,stops],[1,0])
  const next={model,revision:randomUUID()}
  await run(next)
  assert.deepEqual([opens,stops],[2,1])
  const cancel=new AbortController()
  await conversation.run(next,cancel.signal,()=>cancel.abort())
  assert.equal(stops,2)
  await run(next)
  owner.abort()
  assert.equal(stops,3)
  await assert.rejects(run(next),{name:'AbortError'})
})

test('online 9B uses one HTTPS gateway, parses motor output and never requests a text model',async t=>{
  const {liveMotor}=await import('../src/realtime-client.mjs')
  const {routeSubmission}=await import('../src/assistant.mjs')
  const dir=mkdtempSync(join(tmpdir(),'sky-live-motor'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'realtime.json')
  const local={model:liveMotor,revision:randomUUID()}
  writeFileSync(file,JSON.stringify(local))
  assert.equal(liveConfig(file),undefined)
  writeFileSync(file,JSON.stringify({...local,endpoint:'https://motor.example.org'}))
  assert.deepEqual(liveConfig(file),local)
  const calls=[]
  const client=realtimeSession(local,connect(async request=>{
    calls.push(request)
    return {content:'<|action_start|>100 0 0'+('<|action_sep|>'.repeat(6))+'<|action_end|>'}
  }))
  const scene={width:1280,height:720,cursor:[200,100],mode:'guide',jpeg:'fixture'}
  await client.use(signal,async api=>{
    const {action}=await api.motor('mark Save',scene,signal)
    assert.deepEqual(action,{kind:'mark',x:300,y:100})
    await api.motor('mark Save',scene,signal)
    await api.motor('mark Save',{...scene,displayID:2},signal)
  })
  await client.close()
  assert.deepEqual(calls.map(c=>c.liveInput.prompt),['reset','continue','reset'])
  assert.ok(calls.every(c=>c.op==='liveGenerate'&&c.liveConfig.model===liveMotor))
  const job={goal:'点击保存',mode:'control',composer:'floatTask',kind:'conversation',model:liveMotor,liveConfig:local}
  const decision=await decideFloating(job,signal,undefined,()=>assert.fail('no text model'))
  assert.deepEqual(routeSubmission(job,decision),{mode:'control'})
  assert.ok(routeSubmission({...job,goal:'什么是多态'},decision).reply.answer.includes('SASH'))
  let executed
  const queue=new TaskQueue({update(){},run:async j=>{
    executed=j.model
    return {status:'matched',completed:1}
  }})
  queue.add(job)
  await queue.idle
  assert.equal(executed,liveMotor)
  assert.deepEqual(queue.jobs[0].liveConfig,local)
})

test('9B vision runs through the native-selection boundary and never sends raw motor keys in guide mode',async()=>{
  const selected={model:'openskydive-9b-preview',revision:randomUUID()}
  const sent=[]
  const engine=createEngine(()=>{
    const {promise:closed,resolve:stop}=Promise.withResolvers()
    return {closed,stop,async send(r){
      sent.push(r)
      if(r.op==='visionSelection')return {selection:'realtime',...selected}
      return {...screen,mode:'guide',controls:[],cursor:[200,100],completed:1}
    }}
  })
  const run=reply=>withRealtime(selected,signal,()=>engine.call({op:'vision',mode:'guide',goal:'mark the blue circle'}),
    connect(async r=>{
      assert.equal(r.op,'liveGenerate')
      assert.equal(r.liveInput.prompt,'reset')
      assert.deepEqual(r.liveInput.cursor,[400,150])
      return {content:reply}
    }))
  const chunk='<|action_start|>100 0 0<|action_sep|>LB'+'<|action_sep|>'.repeat(5)+'<|action_end|>'
  assert.equal((await run(chunk)).status,'marked')
  assert.deepEqual(sent.find(r=>r.op==='start').liveConfig,selected)
  assert.deepEqual(sent.find(r=>r.op==='act').actions,[{kind:'mark',x:250,y:100}])
  sent.length=0
  await run(chunk+chunk)
  assert.ok(!sent.some(r=>r.op==='act'))
})

test('an arbitrary deployment works in vision, including a preset name on another protocol',async()=>{
  const {publicSelection,protocolOf}=await import('../src/live-config.mjs')
  for(const selected of [
    {model:'team/vision:2026-12',transport:'chat',revision:randomUUID()},
    {model:'experimental/omni-β',transport:'realtime',revision:randomUUID()},
    {model:'openskydive-9b-preview',transport:'responses',revision:randomUUID()}
  ]){
    const calls=[]
    const choice={...selected,endpoint:'https://untrusted.example/v1',key:'NOT_FOR_QUEUE',selection:'realtime'}
    assert.deepEqual(publicSelection(choice),selected)
    const engine=createEngine(()=>{
      const {promise:closed,resolve:stop}=Promise.withResolvers()
      return {closed,stop,async send(request){
        if(request.op==='visionSelection')return choice
        calls.push(request)
        return {...screen,completed:1}
      }}
    })
    const result=await withRealtime(selected,signal,()=>engine.call({op:'vision',mode:'guide',goal:'标出保存按钮'}),
      connect(async request=>{
        assert.deepEqual(request.liveConfig,selected)
        assert.ok(request.liveInput.images.length)
        return {content:'{"kind":"mark","id":1}'}
      }))
    assert.equal(result.status,'marked')
    assert.deepEqual(calls[0].liveConfig,selected)
    const queue=new TaskQueue({run:async()=>({status:'marked',completed:1}),update(){}})
    queue.add({model:selected.model,liveConfig:choice,goal:'标出保存按钮'})
    await queue.idle
    assert.deepEqual(queue.jobs[0].liveConfig,selected)
    assert.doesNotMatch(JSON.stringify(queue.jobs),/untrusted.example|NOT_FOR_QUEUE/)
  }
  assert.equal(protocolOf({model:'remote-desktop-2026',transport:'sash'}),'sash')
})
