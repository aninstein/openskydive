import test from 'node:test'
import assert from 'node:assert/strict'
import {runLocal} from '../src/local.mjs'
import {prepareStep} from '../src/vision.mjs'
import {commandFor,navigationKey,navigationReceipt,inputAllowed} from '../src/navigation-keys.mjs'

function scene(system='macOS',key='j') {
  return {frame:'a',bundle:'sample.editor',windowID:2,displayID:3,mode:'control',controls:[],
    keyboard:{system,focus:'editor',layout:'one',version:'11',bindings:[
      {command:'downloads',source:'menu',key,modifiers:[system==='macOS'?'cmd':'ctrl','shift']}
    ]}}
}
test('read the active binding per system, never infer a Ctrl translation or let ambiguity choose',()=>{
  for(const [os,key] of [['macOS','j'],['Windows','u'],['Linux','x']]){
    const state=scene(os,key)
    const {action}=navigationKey('打开下载内容',state)
    assert.equal(action.key,key)
    assert.deepEqual(prepareStep(action,state),action)
    assert.throws(()=>prepareStep({...action,key:'k'},state))
    state.keyboard.bindings.push({...state.keyboard.bindings[0],command:'history'})
    assert.equal(navigationKey('打开下载内容',state),undefined)
  }
})
test('compound tasks, restrictions, existing receipts and guide mode do not trigger single-step navigation',()=>{
  const state=scene()
  assert.equal(commandFor('调出项目搜索'),'project')
  assert.equal(commandFor('打开设置再发送消息'),undefined)
  assert.equal(inputAllowed('只用鼠标打开设置','key'),false)
  assert.equal(inputAllowed('只用键盘调出下载页','click'),false)
  for(const extra of [{mode:'guide'},{stale:true},{controls:[{role:'AXHeading',text:'下载内容'}]}])
    assert.equal(navigationKey('打开下载内容',{...state,...extra}),undefined)
  assert.equal(navigationKey('打开下载内容',state,'设置'),undefined)
})
test('a receipt needs fresh content on the intended display and application',()=>{
  const before=scene()
  const after={...before,frame:'b',controls:[{role:'AXHeading',text:'下载内容'}]}
  assert.ok(navigationReceipt(before,after,'downloads'))
  for(const change of [{frame:'a'},{displayID:9},{bundle:'other.app'},{partialInput:true},{userCorrection:''}])
    assert.ok(!navigationReceipt(before,{...after,...change},'downloads'))
})
test('unverified shortcut never replays, counts as a failed verification and does not persist',async()=>{
  let calls=0,record
  const shortcuts={begin:()=>({finish:e=>{record=e}})}
  const result=await runLocal(null,async req=>{
    if(req.op==='act')calls++
    return {...scene(),frame:req.op,completed:req.op==='act'?1:0}
  },{goal:'打开下载内容',mode:'control',shortcuts},new AbortController().signal)
  assert.equal(result.status,'unverified')
  assert.equal(record.verified,0)
  assert.equal(calls,1)
})
test('an empty menu on launch gets one read-only refresh in the same window',async()=>{
  for(const changed of [false,true]){
    const first=scene()
    first.keyboard.bindings=[]
    const calls=[]
    const result=await runLocal(null,async req=>{
      calls.push(req.op)
      if(req.op==='start')return first
      if(req.op==='observe')return {...scene(),frame:'b',windowID:changed?3:2}
      assert.equal(req.frame,'b')
      return {...scene(),frame:'c',completed:1,controls:[{role:'AXHeading',text:'下载内容'}]}
    },{goal:'打开下载内容',mode:'control',shortcutsOnly:true},new AbortController().signal)
    assert.equal(result.status,changed?'interrupted':'matched')
    assert.deepEqual(calls,changed?['start','observe']:['start','observe','act'])
  }
})
test('limit repeat and multi-stroke to a single bounded action',()=>{
  const state=scene()
  const step={kind:'key',key:'tab',modifiers:['cmd'],repeats:2}
  assert.deepEqual(prepareStep(step,state),step)
  assert.throws(()=>prepareStep({...step,repeats:9},state))
  assert.throws(()=>prepareStep({...step,then:{key:'q',modifiers:['cmd']}},state))
})
