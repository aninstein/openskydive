import { test } from 'node:test'
import assert from 'node:assert/strict'
import { nativeMotorJob, allowedMotorChunk } from '../src/native-motor.mjs'
import { runLocal } from '../src/local.mjs'

const model='openskydive-9b-preview'
const goal='在编辑器中拖动选区然后输入 abc'
const defaults={model,goal,mode:'control',nativeMotor:true,planner:{model:'other'}}
const zeros=Array(6).fill(0)
const plan=(keys,mode='move_or_key')=>({mode,keys,dx:zeros,dy:zeros,wheel:zeros,pressBefore:zeros.map(Boolean)})
const idle=plan(zeros.map(()=>[]))
const press=plan([[],[],[],[],[],['LMB']],'click_align')
const type=plan([['a'],[],['b'],[],['c'],[]])

test('local 9B control bypasses task decomposition even with a configured text model',()=>{
  assert.equal(nativeMotorJob(defaults),true)
  for(const other of [{mode:'read'},{mode:'guide'},{model:'other'},{remote:{}},{host:{}},{atomic:{}},
    {lessonReference:{}},{goal:'在飞书给小明发送消息“你好”'}])
    assert.equal(nativeMotorJob({...defaults,...other}),false)
})

async function exercise(chunks,modify=()=>{},options={}) {
  const calls=[],responses=[],metrics=[]
  const api={async runMotor(first,onChunk){
    assert.equal(first.goal,goal)
    assert.equal(first.nativeMotor,true)
    assert.equal(first.guidance,undefined)
    for(const chunk of chunks){
      const next=await onChunk({chunk,frames:responses.length+1,inferenceMs:120,cachedTokens:123})
      responses.push(next)
      if(next.stop)break
    }
    return {reason:'model_idle'}
  }}
  async function send(req) {
    calls.push(req)
    if(req.op==='motorRelease'||req.op==='motorReset')return {released:true}
    const c=req.motorChunk
    const state={nativeMotor:true,frame:String(calls.length),width:400,height:300,displayID:1,
      cursor:[1,2],jpeg:'frame',windowID:calls.length,
      ...(c&&{completed:1,dispatch:'complete',release:c.keys.at(-1).length?'held':'posted'})}
    modify(req,state,calls)
    return state
  }
  const result=await runLocal(api,send,{...defaults,motorRecord:e=>metrics.push(e),...options},new AbortController().signal)
  return {calls,responses,metrics,result}
}

test('six slices survive transport, including cross-frame release, typing and idle stop',async()=>{
  const {calls,responses,metrics,result}=await exercise([press,idle,type,idle])
  assert.deepEqual(calls.map(c=>c.op),['start','act','act','act','observe','motorRelease'])
  assert.equal(calls[0].ocr,false)
  assert.deepEqual(calls.slice(1,4).map(c=>c.motorChunk),[press,idle,type])
  assert.deepEqual(calls.slice(1,4).map(c=>c.frame),['1','2','3'])
  assert.ok(responses.every(r=>r.ack))
  assert.deepEqual(metrics.map(m=>m.action),['click','release','key','wait'])
  assert.equal(result.status,'action-issued')
  assert.equal(result.completed,3)
})
test('stale undispatched plan is discarded, re-observation resets the episode',async()=>{
  const {calls,responses,result}=await exercise([press,type],(req,s,list)=>{
    if(list.length===2)Object.assign(s,{completed:0,dispatch:'none',release:'none',stale:true})
  })
  assert.deepEqual(calls.map(c=>c.op),['start','act','observe','act','motorRelease'])
  assert.equal(responses[0].ack,false)
  assert.equal(result.completed,1)
})
test('takeover, partial dispatch or correction cannot replay input or claim success',async()=>{
  for(const error of [{takeover:true},{partialInput:true,dispatch:'partial'},{userCorrection:'停'},{release:'unknown'}]){
    const {calls,result}=await exercise([press,press],(req,s)=>{if(req.motorChunk)Object.assign(s,error)})
    assert.deepEqual(calls.map(c=>c.op),['start','act','motorRelease'])
    assert.equal(result.status,'interrupted')
  }
  const {calls,result}=await exercise([press],undefined,{turn:()=>AbortSignal.abort('takeover')})
  assert.deepEqual(calls.map(c=>c.op),['start','motorRelease'])
  assert.equal(result.completed,0)
})
test('idle is not success and a malformed reply cannot leave a held button down',async()=>{
  assert.equal((await exercise([idle,idle])).result.status,'no-progress')
  const {calls,result}=await exercise([press,null,type])
  assert.equal(result.status,'interrupted')
  assert.equal(calls.at(-1).op,'motorRelease')
  assert.equal(calls.length,3)
})

test('scene changes during a hold release the old button before the next frame',async()=>{
  let turns=0
  const {calls,responses}=await exercise([press,type],undefined,
    {turn:()=>++turns===2?AbortSignal.abort('sceneChanged'):undefined})
  assert.deepEqual(calls.map(c=>c.op),['start','act','motorReset','observe','motorRelease'])
  assert.equal(responses[1].ack,false)
})
test('a mixed chunk respects explicit input restrictions on every slice',()=>{
  const mixed=plan([['LMB'],[],[],[],[],['shift']])
  assert.equal(allowedMotorChunk('只用鼠标',mixed),false)
  assert.equal(allowedMotorChunk('只用键盘',mixed),false)
  assert.equal(allowedMotorChunk('只用鼠标',press),true)
  assert.equal(allowedMotorChunk('只用键盘',type),true)
})
test('only newly visible requested text can verify the goal',async()=>{
  const run=present=>exercise([type],(req,state)=>{
    if(present||req.op==='act')state.ocr=[{text:'操作成功'}]
  },{until:'操作成功'})
  assert.equal((await run(true)).result.status,'action-issued')
  assert.equal((await run(false)).result.status,'matched')
})
