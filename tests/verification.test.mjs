import test from 'node:test'
import assert from 'node:assert/strict'
import { applicationGoal,verifyApplication } from '../src/verification.mjs'
import { runLocal } from '../src/local.mjs'
import { bindPoint } from '../src/grounding.mjs'
const state={mode:'control',windowID:1,displayID:2,scope:'session',controlRev:1,frame:'old',width:500,height:400}
const click={kind:'click',x:10,y:30,modifiers:['cmd']}
const row=(text,n=0)=>({text,role:'AXStaticText',at:[10,30+n*15]})
const scene=(bundle,controls)=>({...state,bundle,controls})
const result=(before,controls)=>({...before,frame:'new',completed:1,dispatch:'complete',release:'posted',controls})

test('pure grounding binds only a requested and negotiated combination',()=>{
  const caps={gestures:{version:1,targets:['point'],kinds:['click'],modifiers:['cmd'],phasedReceipt:true}}
  const point={kind:'click',x:10,y:30}
  const bind=(goal,capabilities=caps)=>bindPoint(goal,point,{...state,capabilities})
  assert.deepEqual(bind('Command 点击'),click)
  assert.deepEqual(bind('点击'),point)
  assert.equal(bind('只用鼠标 Command 点击').kind,'blocked')
  assert.equal(bind('Command 点击',{}).kind,'blocked')
  assert.equal(bind('Shift 点击').kind,'blocked')
  assert.equal(bind('Command 双击').kind,'blocked')
})

test('IDEA correlates overload, declaration, single usage, scope, completion and previous results',()=>{
  const s='Order.get(long)', header='Find Usages '+s+' 2 usages Whole Project Finished'
  const before=scene('com.jetbrains.intellij',[row(s),row('Order.get(int)',1)])
  const plan=applicationGoal('查全部引用 '+s,before)
  const check=(...texts)=>verifyApplication(plan,before,result(before,texts.map(row)),click)
  const a='A.java:20 Call '+s,b='B.kt:33 Call '+s
  assert.deepEqual(check(header,a,b),{kind:'list',verified:true})
  assert.equal(check(header,a).verified,false)
  assert.equal(check(header,a,a).verified,false)
  assert.equal(check(header.replace('long','int'),a,b).verified,false)
  assert.equal(check(header,a,b,'Indexing').kind,'pending')
  assert.equal(check('Declaration '+s).kind,'declaration')
  assert.equal(check('Usages').verified,false)
  assert.equal(check('No usages found '+s+' Whole Project').verified,true)
  assert.equal(check('No usages found '+s).verified,false)
  assert.equal(check('1 usage '+s+' Whole Project',a).kind,'singleUsage')
  before.controls.push(row(header))
  assert.equal(check(header,a,b).verified,false)
})

test('Chrome background tabs require a new destination with the active tab retained',()=>{
  const tab=(destination,selected)=>({tab:true,selected,destination,role:'AXRadioButton',at:[5,5]})
  const link={...row('details'),role:'AXLink',destination:'details'}
  const active=tab('home',true)
  const before=scene('com.google.Chrome',[link,active])
  const plan=applicationGoal('后台打开新标签',before)
  const check=(controls,extra={})=>verifyApplication(plan,before,{...result(before,controls),...extra},click).verified
  const tabs=[active,tab('details',false)]
  assert.equal(check(tabs),true)
  assert.equal(check([active]),false)
  assert.equal(check([active,tab('other',false)]),false)
  assert.equal(check([tab('home',false),tab('details',true)]),false)
  assert.equal(check(tabs,{takeover:true}),false)
  assert.equal(check(tabs,{windowID:3}),false)
})

test('Finder verifies the exact selected set and both sides of an Option copy',()=>{
  const file=(text,selected,y=30,parentKey='root')=>({role:'AXRow',text,selected,at:[10,y],
    objectKey:parentKey+'/'+text,parentKey})
  const a=file('A',false), b=file('B',true,60), c=file('C',false,90)
  const before={...scene('com.apple.finder',[a,b,c]),completeCollection:true}
  const selected=applicationGoal('多选「A」「B」',before)
  const check=(...rows)=>verifyApplication(selected,before,result(before,rows),click).verified
  assert.equal(check({...a,selected:true},b,c),true)
  assert.equal(check({...a,selected:true},b,{...c,selected:true}),false)
  assert.equal(check({...a,selected:true},b),false)
  const plan=applicationGoal('复制 A 到 C',before)
  const action={...click,kind:'drag',modifiers:['alt'],toX:10,toY:90}
  const copy=file('A',false,120,c.objectKey)
  const verify=(...rows)=>verifyApplication(plan,before,result(before,rows),action).verified
  assert.equal(verify(a,b,c,copy),true)
  assert.equal(verify(b,c,copy),false)
  before.controls.push(copy)
  assert.equal(verify(a,b,c,copy),false)
})

test('a generic until match or model claim cannot certify an application gesture',async()=>{
  const before=scene('com.jetbrains.intellij',[row('Order.get(long)')])
  for(const step of [{kind:'done',answer:'verified'},{kind:'click',target:'Order.get(long)',modifiers:['cmd']}]){
    let calls=0
    const status=await runLocal(async()=>Response.json({message:{content:JSON.stringify(step)},done:true}),
      async req=>{
        if(req.op==='start')return before
        calls++
        return result(before,[row('Usages')])
      },{mode:'control',goal:'查全部引用 Order.get(long)',until:'Usages',rounds:2},AbortSignal.timeout(3000))
    assert.equal(status.status,'unverified')
    assert.equal(calls,step.kind==='done'?0:1)
  }
})

test('local Finder selection computes the remaining set after each action and never toggles an existing selection',async()=>{
  const file=(text,y,selected=false)=>({text,role:'AXRow',at:[10,y],objectKey:text,parentKey:'folder',selected})
  const rows=[file('A',30,true),file('B',60),file('C',90)]
  const before={...scene('com.apple.finder',rows),completeCollection:true}
  const goal='多选「A」「B」「C」'
  for(const proposed of [['B','C'],['A'],['B','B']]){
    const sent=[]
    let current=before, next=0
    const status=await runLocal(async()=>Response.json({message:{
      content:JSON.stringify({kind:'click',target:proposed[next++],modifiers:['cmd']})},done:true}),async req=>{
      if(req.op==='start')return before
      const y=req.actions[0].y
      sent.push(y)
      current={...result(current,current.controls.map(c=>c.at[1]===y?{...c,selected:true}:c)),frame:'step'+sent.length}
      return current
    },{mode:'control',goal,rounds:3},AbortSignal.timeout(2000))
    assert.deepEqual(sent,proposed[0]==='A'?[]:proposed[1]==='B'?[60]:[60,90])
    assert.equal(status.status,proposed[1]==='C'?'matched':'handoff')
  }
})

test('a stale target cannot auto-relocate onto the same label in a new document',async()=>{
  const before={...scene('test.app',[{...row('Next'),role:'AXButton'}]),capabilities:{pageIdentity:1,controlRevision:1},
    pageRev:1,pageKnown:true,viewRev:1}
  let attempts=0
  const status=await runLocal(async()=>Response.json({message:{content:'{"kind":"click","target":"Next"}'},done:true}),
    async req=>{
      if(req.op==='start')return before
      attempts++
      return {...before,pageRev:2,frame:'changed',commandRev:1,dispatch:'none',release:'none',stale:true,completed:0}
    },{mode:'control',goal:'继续操作'},AbortSignal.timeout(2000))
  assert.equal(status.status,'interrupted')
  assert.equal(attempts,1)
})
