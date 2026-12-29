import assert from 'node:assert/strict'
import {test,beforeEach,afterEach} from 'node:test'
import {mkdtempSync,readFileSync,existsSync,rmSync} from 'node:fs'
import {tmpdir,homedir} from 'node:os'
import {join} from 'node:path'
import {LiveSession} from '../src/live-session.mjs'
import {openStore} from '../src/navigation-store.mjs'
import {saveLesson,manage,resolveBinding,settleBinding} from '../src/lesson-store.mjs'

const original={...process.env}
let home,file
beforeEach(()=>{
  home=mkdtempSync(join(tmpdir(),'sky-teaching-'))
  file=join(home,'.openskydive/strategies/navigation.sqlite')
  Object.assign(process.env,{HOME:home,OPENSKYDIVE_NO_MEMORY:'0',OPENSKYDIVE_NO_LOG:'0'})
  assert.equal(homedir(),home)
})
afterEach(()=>{
  for(const k of ['HOME','OPENSKYDIVE_NO_LOG','OPENSKYDIVE_NO_MEMORY']){
    if(original[k]===undefined)delete process.env[k]
    else process.env[k]=original[k]
  }
  rmSync(home,{recursive:true,force:true})
})
const binding={command:'downloads',source:'menu',key:'j',modifiers:['cmd','shift']}
const keyboard={system:'macOS',layout:'pinyin',version:'22',focus:'AXGroup',bundle:'app.unit',bindings:[binding]}
const click={kind:'click',modifiers:['shift'],target:'PrivateSample'}
const first={...click,keyboard,role:'AXButton',until:'PrivateReady'}
const key={kind:'key',modifiers:binding.modifiers,key:'j',command:'downloads'}
const last={...key,keyboard,until:'下载内容'}
const task={controller:'vision',goal:'Shift 点击PrivateSample',until:first.until}
const downloads={controller:'vision',goal:'打开下载内容',until:last.until}
const scene={frame:'one',mode:'control',scope:'here',displayID:2,windowID:3,controlRev:3,bundle:keyboard.bundle,keyboard,
  controls:[{text:first.target,role:first.role,at:[11,10]}]}
const signal=new AbortController().signal
const save=(steps=[first])=>{
  const {planId,version}=saveLesson(steps,'origin')
  return {planId,version,step:0}
}
const resolve=(ref,view=scene,step=task)=>resolveBinding(ref,view,step,'independent')
const status=()=>manage('list')[0]
const bridge=()=>({instanceID:'test',capabilities:{guidedLesson:1,interruptWhileBusy:true},
  async control(op){this.panelPaused=op==='interrupt';return {accepted:true}}})
function setup(){
  const b=bridge()
  const s=new LiveSession(b,{teaching:true})
  const send=(event,data)=>s.change({event,epoch:s.epoch,sessionId:s.sessionId,...data},signal)
  const teach=(mode,data)=>send('lesson',{mode,lessonId:'x',revision:s.teaching.lesson?.revision,...data})
  const receive=(phase='review')=>b.onLesson({id:'x',revision:1,phase,steps:[{kind:'note',text:'private'},structuredClone(first)]})
  return {b,s,send,teach,receive}
}
async function active(){
  const {b,s,send}=setup()
  await send('onset',{source:'text',turnId:'fresh'})
  await send('final',{turnId:'fresh',basePlanRev:0,edits:[{op:'add',nodeId:'A',...task}]})
  await send('resume',{basePlanRev:1,nodeId:'A'})
  const ticket=s.observe(scene,s.epoch)
  return {b,s,send,ticket}
}
const result=cmd=>({...scene,frame:'next',completed:1,commandID:cmd.commandID,commandRev:cmd.controlRev,
  dispatch:'complete',release:'posted',controls:[{text:first.until,role:'AXStaticText'}]})

test('teaching is opt-in, and needs an upgraded native helper',async()=>{
  const b=bridge(),s=new LiveSession(b)
  assert.equal(b.onLesson,undefined)
  b.onTakeover()
  assert.equal(s.status().lesson,undefined)
  await assert.rejects(s.change({event:'lesson',mode:'begin',sessionId:s.sessionId,epoch:1},signal),/not enabled/)
  delete b.capabilities.guidedLesson
  assert.throws(()=>new LiveSession(b,{teaching:true}),/unavailable/)
})
test('teaching invalidates active tickets, stops first, remains paused after review',async()=>{
  const {b,s,ticket,send}=await active()
  b.send=async req=>{
    assert.equal(s.ticket,undefined)
    assert.equal(req.op,'guided')
    b.panelPaused=true
    b.onTakeover()
    b.onLesson({phase:'recording',id:'x',revision:1,steps:[]})
    return {accepted:true}
  }
  await send('lesson',{mode:'begin'})
  assert.throws(()=>s.begin(ticket,scene,click))
  await assert.rejects(send('resume',{nodeId:'A',basePlanRev:1}),/review/)
  b.onLesson({phase:'review',id:'x',revision:3,steps:[first]})
  await send('lesson',{mode:'keep',lessonId:'x',revision:3})
  assert.ok(s.status().localPause)
  assert.equal(s.status().active,undefined)
  assert.equal(existsSync(file),false)
  s.close()
  assert.equal(b.onLesson,undefined)
  assert.equal(s.status().lesson,undefined)
})
test('review corrections retire old revisions and never enter recovery snapshots',async()=>{
  const {b,s,teach,receive}=setup()
  receive()
  await teach('edit',{step:0,edit:'delete'})
  await teach('edit',{step:0,edit:'explain',note:'only sample'})
  b.onLesson({id:'x',phase:'review',revision:2,steps:[]})
  assert.equal(s.status().lesson.steps[0].rule,'only sample')
  await assert.rejects(teach('save',{revision:1}),/Stale/)
  assert.doesNotMatch(JSON.stringify(s.snapshot()),/sample|only|lesson/i)
  await teach('discard')
  assert.equal(existsSync(file),false)
})
for(const edit of ['manual','parameter'])test(edit+' step cannot silently become an executable template',async()=>{
  const {teach,receive}=setup()
  receive()
  await teach('edit',{step:1,edit})
  await assert.rejects(teach('save'),/manual/)
  assert.equal(existsSync(file),false)
})
for(const flag of ['OPENSKYDIVE_NO_MEMORY','OPENSKYDIVE_NO_LOG'])test(flag+' prevents all teaching store access',()=>{
  process.env[flag]='1'
  assert.throws(()=>save(),/disabled/)
  assert.throws(()=>manage('list'),/disabled/)
  assert.equal(existsSync(file),false)
})
test('binding tables contain no arbitrary labels, paths, transcripts, positions or session identity',()=>{
  save([{kind:'note',text:'secret'},{kind:'cue',text:'ding'},
    {...first,at:[51345,90873],rule:'~/source/private.swift'},last])
  const db=openStore(home,true)
  try{
    for(const name of ['key_bindings','gesture_bindings','routes'])
      assert.equal(db.prepare('SELECT COUNT(*) n FROM '+name).get().n,name==='routes'?0:1)
  }finally{db.close()}
  assert.doesNotMatch(readFileSync(file).toString(),/secret|ding\x00|PrivateSample|PrivateReady|source\/private|app\.unit|pinyin|下载内容|51345|90873/)
})
test('ambiguous, expired, sensitive and unverified observations cannot be saved',()=>{
  for(const step of [{...first,until:null},{...first,target:'发送'},{...first,role:'AXTextField'},
    {...first,kind:'drag'},{...first,modifiers:['shift','shift']},{...last,key:'q'},
    {...first,keyboard:{...keyboard,version:'unknown'}},{kind:'manual'},{kind:'scroll'}])
    assert.throws(()=>save([step]))
  assert.throws(()=>save(Array(9).fill(first)))
  assert.equal(existsSync(file),false)
})
test('new task requires unique target, role, verifier, app, layout, focus and exact modifiers',()=>{
  const ref=save()
  assert.throws(()=>resolveBinding(ref,scene,task,'origin'))
  for(const view of [{controls:[]},{bundle:'other'},{controls:[...scene.controls,...scene.controls]},
    {controls:[{...scene.controls[0],role:'AXLink'}]},{controls:[...scene.controls,{text:first.until}]},
    ...['layout','version','focus'].map(k=>({keyboard:{...keyboard,[k]:'other'}}))])
    assert.throws(()=>resolve(ref,{...scene,...view}))
  for(const override of [{goal:'点击别的'},{goal:'cmd 点击PrivateSample'},{until:'wrong'}])
    assert.throws(()=>resolve(ref,scene,{...task,...override}))
  assert.deepEqual(resolve(ref).action,click)
})
test('candidate cannot supply an action, or get credit from an alternate path',async()=>{
  const ref=save(),{s,send,ticket}=await active()
  const {suggestions}=await send('strategy',{mode:'suggest'})
  assert.equal(suggestions[0].state,'candidate')
  assert.throws(()=>s.teaching.action(ref,s))
  assert.throws(()=>s.teaching.action(ref,s,[{...click,modifiers:[]}]))
  const command=s.begin(ticket,scene,click)
  s.finish(command,scene,result(command))
  assert.equal(status().wins,0)
})
test('only current matched native receipt enables a verified one-step reuse',async()=>{
  const ref=save(),{s,ticket}=await active()
  const trial=s.teaching.action(ref,s,[click])
  const cmd=s.begin(ticket,scene,click,trial)
  s.finish(cmd,scene,result(cmd))
  assert.equal(status().wins,1)
  const next=await active()
  assert.deepEqual(next.s.teaching.action(ref,next.s).action,click)
  settleBinding(trial)
  assert.equal(status().wins,1)
})
for(const failure of ['interrupt','partial','unknown','old','timeout','other window','wrong receipt'])
  test(failure+' cannot promote or penalize a strategy',async()=>{
    const ref=save(),{s,b,ticket}=await active()
    const cmd=s.begin(ticket,scene,click,s.teaching.action(ref,s,[click]))
    const after=result(cmd)
    if(failure==='interrupt')b.onTakeover()
    if(failure==='partial')after.dispatch='partial'
    if(failure==='unknown')after.release='unknown'
    if(failure==='old')after.frame=scene.frame
    if(failure==='other window')after.windowID++
    if(failure==='wrong receipt')after.controls=[]
    s.finish(cmd,scene,failure==='timeout'?undefined:after)
    assert.equal(status().state,'candidate')
    assert.equal(status().wins,0)
  })
test('two-step strategy scores only once after both bindings match',()=>{
  const ref=save([first,last])
  const next={...ref,step:1}
  assert.throws(()=>resolve(next,scene,downloads))
  const progress=settleBinding(resolve(ref))
  assert.equal(status().wins,0)
  const second=resolveBinding(next,scene,downloads,'independent',progress)
  assert.deepEqual(second.action,key)
  settleBinding(second)
  assert.equal(status().state,'verified')
  assert.equal(status().wins,1)
})
test('confirmed menu rebind disables the affected version, missing evidence does not',()=>{
  const ref=save([last])
  const view=bindings=>({...scene,keyboard:{...keyboard,bindings}})
  assert.throws(()=>resolve(ref,view([]),downloads))
  assert.equal(status().state,'candidate')
  assert.throws(()=>resolve(ref,view([{...binding,key:'u'}]),downloads),/disabled/)
  assert.equal(status().state,'disabled')
})
test('rollback requires revalidation, disabled and forgotten versions reject late receipts',()=>{
  const ref=save(),old=resolve(ref)
  const replacement=saveLesson([first],'other',ref)
  assert.equal(replacement.version,2)
  assert.throws(()=>resolve(ref))
  assert.equal(manage('rollback',ref).state,'candidate')
  settleBinding(old)
  assert.equal(manage('list').find(v=>v.version===1).wins,0)
  const pending=resolve(ref)
  manage('disable',ref)
  settleBinding(pending)
  assert.throws(()=>resolve(ref))
  manage('forget',ref)
  assert.throws(()=>settleBinding(pending),/expired/)
  assert.deepEqual(manage('list'),[])
  const db=openStore(home,true)
  try{assert.deepEqual(db.prepare('SELECT * FROM gesture_bindings').all(),[])}finally{db.close()}
})
test('unverified templates expire after thirty days',()=>{
  const ref=save(),db=openStore(home,false)
  try{db.exec('UPDATE lesson_plans SET created=0')}finally{db.close()}
  assert.deepEqual(manage('list'),[])
  assert.throws(()=>resolve(ref))
})
test('a multi-step trial cannot change windows between steps, and takeover clears progress',async()=>{
  const ref=save([first,last]),{b,s,ticket}=await active()
  const cmd=s.begin(ticket,scene,click,s.teaching.action(ref,s,[click]))
  s.finish(cmd,scene,result(cmd))
  assert.equal(s.teaching.progress.next,1)
  s.teaching.scene={...scene,windowID:12}
  assert.throws(()=>s.teaching.check({active:true,ticket:'t',observation:scene.frame,bridge:b,restrictions:new Set()}),/window/)
  b.onTakeover()
  assert.equal(s.teaching.progress,undefined)
  assert.equal(status().wins,0)
})

test('verified modified click stays advisory without explicit gesture intent',async()=>{
  const ref=save()
  settleBinding(resolve(ref))
  const {s}=await active()
  s.active.step.goal='查看PrivateSample'
  assert.throws(()=>s.teaching.action(ref,s),/authorized/)
  s.restrictions.add('read-only')
  assert.throws(()=>s.teaching.action(ref,s,[click]),/observe/)
})

test('forget during dispatch cannot resurrect a template or lose a verified command receipt',async()=>{
  const ref=save(),{s,ticket}=await active()
  const cmd=s.begin(ticket,scene,click,s.teaching.action(ref,s,[click]))
  manage('forget',ref)
  s.finish(cmd,scene,result(cmd))
  assert.equal(cmd.outcome,'verified')
  assert.equal(s.status().learningSkipped,true)
  assert.deepEqual(manage('list'),[])
})

test('cancelled caller retains native receipt without promoting the action',async()=>{
  const ref=save(),{s,ticket}=await active()
  const cmd=s.begin(ticket,scene,click,s.teaching.action(ref,s,[click]))
  const controller=new AbortController()
  await assert.rejects(s.execute(cmd,scene,controller.signal,async()=>{
    controller.abort()
    return result(cmd)
  }),{name:'AbortError'})
  assert.equal(cmd.outcome,'verified')
  assert.equal(status().state,'candidate')
})

const methodKeyboard={...keyboard,bundle:'com.jetbrains.intellij',focus:'AXTextArea',bindings:[]}
const until='已定位方法声明'
const call={kind:'click',role:'AXMethodCall',modifiers:['cmd'],target:'firstPrivate(String)',keyboard:methodKeyboard,until}
const method='secondPrivate(String)'
const view={...scene,keyboard:methodKeyboard,bundle:methodKeyboard.bundle,controls:[{role:call.role,text:method,at:[10,40]}]}
const request={controller:'vision',goal:'Cmd 点击 '+method+' 跳到定义',until}
test('a declaration lesson binds only an unambiguous new signature and current gesture',()=>{
  const ref=save([call])
  assert.equal(resolve(ref,view,request).action.target,method)
  assert.doesNotMatch(readFileSync(file,'latin1'),/firstPrivate|secondPrivate/)
  for(const goal of ['跳到定义','不要'+request.goal,request.goal+' 或 other(int)',request.goal.replace('Cmd','Shift'),
    request.goal.replace('second','othersecond'),request.goal.replace('String','long'),'Cmd 点击 '+method+' 查找引用'])
    assert.throws(()=>resolve(ref,view,{...request,goal}))
  for(const controls of [[],[...view.controls,...view.controls],[{...view.controls[0],role:'AXStaticText'}]])
    assert.throws(()=>resolve(ref,{...view,controls},request))
  assert.throws(()=>save([{...call,modifiers:[]}]))
  assert.throws(()=>new LiveSession(bridge(),{teaching:true,method}))
})
for(const receipt of [undefined,'secondPrivate(long)',method]){
  test('declaration requires native overload evidence '+receipt,async()=>{
    const ref=save([call]), b=bridge()
    b.capabilities.methodLesson=1
    const s=new LiveSession(b,{teaching:true,method})
    const send=(event,data)=>s.change({event,epoch:s.epoch,sessionId:s.sessionId,...data},signal)
    await send('onset',{source:'text',turnId:'new'})
    await send('final',{turnId:'new',basePlanRev:0,edits:[{op:'add',nodeId:'A',...request}]})
    await send('resume',{basePlanRev:1,nodeId:'A'})
    const ticket=s.observe(view,s.epoch)
    const action={kind:'click',target:method,modifiers:['cmd']}
    assert.throws(()=>s.begin(ticket,view,{...action,target:'other(int)'}))
    const cmd=s.begin(ticket,view,action,s.teaching.action(ref,s,[action]))
    s.finish(cmd,view,{...result(cmd),bundle:view.bundle,controls:[{text:until,role:'AXStaticText'}],methodDeclaration:receipt})
    assert.equal(status().wins,Number(receipt===method))
    assert.equal(cmd.outcome,receipt===method?'verified':'unknown')
  })
}
test('continuous dictation requires explicit voice, compatible helper and active unmuted teaching',async()=>{
  const {b,s,teach,receive}=setup()
  receive('recording')
  b.send=async req=>({accepted:req.op==='guided'&&['listen','unlisten'].includes(req.mode)})
  await assert.rejects(teach('listen'),/microphone/)
  s.voice=true
  s.muted=false
  await assert.rejects(teach('listen'),/microphone/)
  b.capabilities.lessonVoice=1
  await teach('listen')
  await teach('unlisten')
  for(const flags of [{muted:true},{playing:true},{turn:{}}]){
    Object.assign(s,{muted:false,playing:false,turn:undefined},flags)
    await assert.rejects(teach('listen'),/microphone/)
  }
})
