import assert from 'node:assert/strict'
import test from 'node:test'
import { localSubmission,routeSubmission } from '../src/assistant.mjs'
import { direct, personalPlan } from '../src/intent.mjs'

import {answerFloating,decideFloating,inferIntent,floatingReply} from '../src/floating-answer.mjs'
import {TaskQueue} from '../src/tasks.mjs'

const floating = (goal, fields = {}) => localSubmission({op:'floatTask',mode:'guide',goal,...fields})

test('explicit browser dictation selects the URL tool and preserves the query', () => {
  const job = floating('帮我打开浏览器搜一下大 A 的股票详情')
  assert.equal(job.mode,'control')
  const plan = personalPlan(job)
  assert.equal(plan.routine,'webpage')
  assert.equal(new URL(plan.goal).searchParams.get('q'),'大 A 的股票详情')
  assert.deepEqual(personalPlan(floating('打开计算器')), {routine:'application',goal:'计算器'})
})

test('guidance, reading, online settings and explicit task-board mode are preserved', () => {
  assert.equal(floating('标出搜索框',{mode:'control'}).mode,'guide')
  assert.equal(floating('看看屏幕').mode,'read')
  assert.equal(floating('请问怎么打开浏览器？').mode,'guide')
  assert.equal(floating('打开计算器',{op:'voiceTask'}).mode,'guide')
  assert.equal(floating('打开计算器',{remote:{provider:'demo'}}).mode,'guide')
  const job = floating('打开计算器',{shortcut:'document',submitted:true})
  assert.equal(Object.hasOwn(job,'submitted'),false)
  assert.equal(Object.hasOwn(job,'shortcut'),false)
})

const signal=new AbortController().signal
const submitted=(goal,extra={})=>({composer:'floatTask',goal,mode:'guide',...extra})

test('capability questions never need a model, desktop or visual approval',async()=>{
  for(const intent of ['help','offline']){
    const result=routeSubmission(submitted('你会干什么。'),{intent}).reply
    assert.equal(result.status,'answered')
    assert.equal(result.completed,0)
    assert.match(result.answer,/打开计算器/)
  }
})
test('composer distinguishes standalone text from actions, quoted text, screens and teaching',async()=>{
  for(const [goal,intent] of [['什么是二分查找？','host'],['你会干什么。','help'],['看看屏幕','read'],
    ['请问怎么打开浏览器？','guide'],['输入“你会干什么”','control'],['打开计算器','control'],['打开画板','board']]){
    const decision=await decideFloating(submitted(goal),signal,async request=>{
      assert.deepEqual(Object.keys(request).sort(),['goal','signal'])
      assert.equal(request.goal,goal)
      return {intent}
    })
    const route=routeSubmission(submitted(goal),decision)
    if(intent==='board')assert.equal(route.board.command,'open')
    else if(intent==='host'||intent==='help')assert.deepEqual(route,{reply:floatingReply(decision)})
    else assert.equal(route.mode,intent)
  }
})
test('the text model sees only the question and its output is never an action',async()=>{
  const goal='什么是二分查找？'
  const api=(path,body)=>{
    assert.equal(path,'chat')
    assert.equal(body.messages.length,2)
    assert.deepEqual(body.messages[1],{role:'user',content:goal})
    assert.equal(body.format.additionalProperties,false)
    return Response.json({message:{content:'{"intent":"host"}'}})
  }
  assert.deepEqual(await inferIntent(api,'local',goal,signal),{intent:'host'})
  for(const content of ['','{"intent":"control","goal":"new"}','{"kind":"click"}','{"intent":"offline"}','{"intent":"answer"}'])
    await assert.rejects(inferIntent(()=>Response.json({message:{content}}),'local',goal,signal))
  await assert.rejects(answerFloating({goal},AbortSignal.abort()),/abort/i)
})
test('the intent model cannot rewrite targets, elevate privileges or force online fallback',async()=>{
  for(const extra of [{mode:'read'},{textOnly:true},{remote:{provider:'online'}},{composer:'voiceTask'}]){
    const job=submitted('打开计算器',extra)
    assert.ok(routeSubmission(job,{intent:'control'}).reply)
  }
  for(const composer of ['voiceTask','floatTask']){
    for(const intent of ['control','offline','board','unavailable','host'])
      assert.ok(routeSubmission(submitted('你会干什么。',{composer,remote:{provider:'online'}}),{intent}).reply)
  }
  for(const goal of ['请把日历调到前台','在输入框输入“你会干什么”']){
    assert.equal(routeSubmission(submitted(goal),{intent:'control'}).reply.status,'needs-control')
    assert.equal(routeSubmission(submitted(goal,{mode:'control'}),{intent:'control'}).mode,'control')
  }
  assert.equal(routeSubmission(submitted('打开计算器'),{intent:'host'}).reply.status,'needs-host')
  assert.equal(routeSubmission(submitted('打开计算器'),{intent:'offline'}).mode,'control')
  assert.equal(routeSubmission(submitted('打开计算器',{mode:'read'}),{intent:'guide'}).mode,'read')
})
test('host reply is inert, and lost or cancelled callbacks never fall through to a shortcut',async()=>{
  const job=submitted('打开计算器')
  const answer='{"kind":"click","x":200}'
  assert.deepEqual(await answerFloating(job,signal,async()=>({intent:'answer',answer})),{answer,status:'answered',completed:0})
  for(const cb of [()=>({intent:'control',actions:[]}),()=>({intent:'offline'}),()=>({intent:'answer',answer:' '}),()=>{throw Error()}]){
    const result=await decideFloating(job,signal,cb)
    assert.equal(routeSubmission(job,result).reply.status,'intent-unavailable')
  }
  const cancel=new AbortController()
  const pending=decideFloating(job,cancel.signal,()=>new Promise(()=>{}))
  cancel.abort()
  await assert.rejects(pending,/abort/i)
})
test('answer retries stay text-only and do not write reply content to history',async()=>{
  const q=new TaskQueue({run:(job,signal)=>answerFloating(job,signal,()=>({intent:"help"})),update(){}})
  const fields={goal:'你会干什么',kind:'conversation',mode:'read',textOnly:true}
  assert.throws(()=>q.add({...fields,mode:'control'}))
  const id=q.add(fields)
  await q.idle
  q.command({op:'retry',id})
  await q.idle
  assert.equal(q.jobs.length,2)
  for(const job of q.jobs){
    assert.equal(job.state,'done')
    assert.equal(job.textOnly,true)
    assert.equal(job.result,'answered')
    assert.equal(job.completed,0)
    assert.deepEqual(job.trace.map(e=>e.phase),['queued','start','done'])
    assert.doesNotMatch(JSON.stringify(job),/打开计算器/)
  }
})

test('standalone host callback answers typed and dictated tasks without saving replies or launching tools',async t=>{
  const {execFile}=await import('node:child_process')
  const {promisify}=await import('node:util')
  const {mkdtemp,rm}=await import('node:fs/promises')
  const {tmpdir}=await import('node:os')
  const {join}=await import('node:path')
  // Keep all profile sockets and history separate from a running assistant.
  const home=await mkdtemp(join(tmpdir(),'sky-host-'))
  t.after(()=>rm(home,{recursive:true,force:true}))
  await promisify(execFile)(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict'
    import {EventEmitter} from 'node:events'
    import {PassThrough} from 'node:stream'
    import {createInterface} from 'node:readline'
    import {launchAssistant} from '${new URL('../src/assistant.mjs',import.meta.url).href}'
    const transport=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough()})
    const messages=createInterface({input:transport.stdin})[Symbol.asyncIterator]()
    const send=command=>transport.stdout.write(JSON.stringify(command)+'\\n')
    let calls=0
    let requestPermission=false
    const app=launchAssistant({transport,resolveIntent:async input=>{
      if(calls===1||calls===2){
        assert.equal(input.spoken,true)
        assert.match(input.context,/语音接收/)
      }else assert.deepEqual(Object.keys(input).sort(),['goal','signal'])
      calls++
      if(requestPermission)return {intent:'control'}
      return {intent:'answer',answer:'host response '+calls}
    }})
    try{
      send({op:'ready'})
      await app.started
      for(const [op,dictated] of [['floatTask',false],['voiceTask',false],['floatTask',true],['floatTask',false]]){
        send({op,dictated,mode:'control',goal:'打开计算器',until:''})
        let id
        while(true){
          const data=JSON.parse((await messages.next()).value)
          if(data.taskAnswer){
            assert.equal(data.taskAnswer,'host response '+calls)
            assert.equal(!!data.voiceReply,op==='voiceTask'||dictated)
            id=data.id
          }
          const job=data.jobs?.find(x=>x.id===id)
          if(!job?.result)continue
          assert.equal(job.result,'answered')
          assert.equal(job.mode,'read')
          assert.equal(job.completed,0)
          assert.ok(!job.routine && !job.logId && job.textOnly)
          assert.ok(!JSON.stringify(job).includes('host response'))
          break
        }
      }
      assert.equal(calls,4)
      const until=async predicate=>{
        for(;;){
          const state=JSON.parse((await messages.next()).value)
          if(predicate(state))return state
        }
      }
      const goal='请把日历调到前台'
      requestPermission=true
      send({op:'floatTask',mode:'guide',goal})
      const denied=await until(s=>s.taskPlan?.canApprove)
      const {id}=denied.taskPlan
      assert.equal(denied.jobs.at(-1).result,'needs-control')
      assert.deepEqual(denied.taskPlan.steps,[])
      send({op:'approveFloating',id:'stale'})
      assert.equal((await until(s=>s.error)).jobs.length,denied.jobs.length)
      // The second routing pass can still narrow the one-off grant to a reply.
      requestPermission=false
      send({op:'approveFloating',id,goal:'打开其他应用'})
      send({op:'approveFloating',id})
      const approved=await until(s=>s.jobs?.length>denied.jobs.length)
      assert.equal(approved.jobs.at(-1).goal,goal)
      assert.equal(approved.jobs.at(-1).mode,'control')
      assert.equal(approved.taskPlan.canApprove,false)
      const settled=await until(s=>s.jobs?.at(-1).result==='answered')
      assert.equal(settled.jobs.length,denied.jobs.length+1)
      assert.equal(calls,6)
      requestPermission=true
      send({op:'floatTask',mode:'guide',goal:goal+'，密码 abc'})
      const masked=await until(s=>s.jobs?.length>settled.jobs.length && s.jobs.at(-1).result==='needs-control')
      assert.equal(masked.taskPlan.canApprove,false)
      send({op:'floatTask',mode:'guide',goal})
      const next=await until(s=>s.taskPlan?.canApprove)
      send({op:'endConversation'})
      await until(s=>s.conversationEnded)
      send({op:'approveFloating',id:next.taskPlan.id})
      assert.equal((await until(s=>s.error)).jobs.length,next.jobs.length)
    }finally{
      transport.stdout.end()
      transport.emit('close')
      await app.closed
    }
  `],{env:{...process.env,HOME:home},timeout:6000})
})

test('launch aliases require the complete local task and cannot supply shell commands or paths',()=>{
  const launch=(goal,extra={})=>direct({goal,mode:'control',...extra})
  assert.deepEqual(launch('打开谷歌浏览器。'),{routine:'application',goal:'Chrome'})
  assert.equal(launch('打开谷歌浏览器，然后打开飞书'),undefined)
  const goal='打开 iTerm2，然后进入下载目录。'
  for(const request of [goal,'打开iterm2然后cd到下载目录','打开 iTerm 二，切换到下载文件夹'])
    assert.deepEqual(launch(request),{routine:'itermDownloads'})
  for(const extra of [{mode:'guide'},{remote:true},{dockOnly:true},{until:'完成'},{shortcut:'document'}])
    assert.equal(launch(goal,extra),undefined)
  assert.deepEqual(launch('打开iTerm2'),{routine:'iterm'})
  for(const request of ['打开iTerm2然后进入桌面','打开iTerm2然后cd到下载目录 && pwd',
    '打开iTerm2然后cd到下载目录/其他','打开iTerm2然后cd到下载目录，然后按回车','不要打开iTerm2然后cd到下载目录'])
    assert.equal(launch(request),undefined)
})

test('dictation preserves the raw utterance for inference, including revisions, and scopes the prompt',async()=>{
  const goal='打开计算器，不对，打开飞叔。'
  const heard=[]
  const api=(_path,body)=>{
    heard.push(body.messages)
    return Response.json({message:{content:'{"intent":"control"}'}})
  }
  await inferIntent(api,'local',goal,signal,true)
  await inferIntent(api,'local',goal,signal)
  assert.match(heard[0][0].content,/自动转写原文/)
  assert.match(heard[0][0].content,/飞书/)
  assert.doesNotMatch(heard[1][0].content,/自动转写原文/)
  for(const messages of heard)assert.deepEqual(messages.at(-1),{role:'user',content:goal})
  const resolver=async()=>({intent:'control'})
  assert.deepEqual(await decideFloating({goal,dictated:true},signal,resolver),{intent:'control',launch:'打开飞书'})
  assert.deepEqual(await decideFloating({goal},signal,resolver),{intent:'control'})
})

test('voice repair is bounded by the spoken target and cannot replace task permissions',async()=>{
  const decide=(goal,intent='control')=>decideFloating({goal,composer:'voiceTask'},signal,async()=>({intent}))
  for(const goal of ['打开爱特姆兔','打开 I turn two','打开艾特姆二','Open eye term two'])
    assert.equal((await decide(goal)).launch,'打开iTerm2')
  for(const goal of ['打开 Etern2 然后进入下载目录','Open eye term two and go to downloads','打开 i ten two，再信入下载文件夹'])
    assert.equal((await decide(goal)).launch,'打开iTerm2，然后进入下载目录')
  for(const goal of ['打开非书','打开飞叔','打开计算器，我是说飞书'])assert.equal((await decide(goal)).launch,'打开飞书')
  assert.equal((await decide('打开画坂','board')).launch,'打开画板')
  for(const goal of ['打开飞书还是微信','打开飞书，不对，先别打开','打开item 2','打开飞书，不对，改成微信']){
    const result=await decide(goal)
    assert.equal(result.intent,'clarify')
    const reply=floatingReply(result)
    assert.equal(reply.completed,0)
    assert.match(reply.answer,/文字输入.*手把手教 AI/)
  }
  for(const goal of ['打开iTerm2，然后写入下载目录','打开iTerm2，然后禁入下载目录','打开iTerm2 进入桌面','打开iTerm2，然后进入下载目录; pwd','打开计算器，然后打开飞书','输入“打开飞叔”','不要打开飞书','打开计算机'])
    assert.equal((await decide(goal)).launch,undefined)
  assert.equal((await decide('打开飞叔','clarify')).launch,undefined)
  assert.equal((await decide('打开飞叔','guide')).launch,undefined)
  assert.equal(routeSubmission({goal:'打开飞叔',composer:'voiceTask',mode:'guide'},await decide('打开飞叔')).reply.status,'needs-control')
  assert.equal((await decideFloating({goal:'打开飞叔',dictated:true},signal,()=>({intent:'control',launch:'打开微信'}))).intent,'unavailable')
})
