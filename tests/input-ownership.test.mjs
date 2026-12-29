import {test} from 'node:test'
import assert from 'node:assert/strict'
import { Bridge } from '../src/bridge.mjs'
import { allowedAction } from '../src/navigation-keys.mjs'
import { canRelocate } from '../src/realtime.mjs'
import { runLocal } from '../src/local.mjs'

const start={op:'start',goal:'继续操作',mode:'control'}
const frame={mode:'control',frame:'old',width:640,height:480,learnable:true,
  capabilities:{controlRevision:1,commandTiming:1},controlRev:1,
  controls:[{text:'按钮',role:'AXButton',at:[10,30]}]}
const click={kind:'click',target:'按钮'}
const act={op:'act',frame:'old',actions:[click]}
const response=step=>new Response(JSON.stringify({message:{content:JSON.stringify(step)},done:true}))

test('explicit mouse, keyboard and gesture constraints survive planning',()=>{
  for (const action of [{kind:'key'}, {kind:'type'}, {...click,modifiers:['cmd']}, {kind:'open'}])
    assert.equal(allowedAction('只用鼠标操作',action),false)
  assert.equal(allowedAction('只用键盘且不要鼠标',click),false)
  assert.equal(allowedAction('只用鼠标，只用键盘',click),false)
  assert.equal(allowedAction('只用鼠标，只用键盘',{kind:'key'}),false)
  assert.equal(allowedAction('只用鼠标',click),true)
  for (const goal of ['按住 Command 点击方法','⌘+单击','cmd-click']) {
    assert.equal(allowedAction(goal,click),false)
    assert.equal(allowedAction(goal,{...click,modifiers:['cmd']}),true)
    assert.equal(allowedAction(goal,{...click,modifiers:['cmd','shift']}),false)
  }
  assert.equal(allowedAction('Shift+拖动',{kind:'drag',modifiers:['shift']}),true)
  assert.equal(allowedAction('按住 Ctrl 和 Shift 双击',{kind:'doubleClick',modifiers:['shift','ctrl']}),true)
})

function helper(t,body) {
  const script=`
    const send=x=>console.log(JSON.stringify(x))
    const frame=${JSON.stringify(frame)}
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const req=JSON.parse(line)
      if(req.op==='start')return send(frame)
      ${body}
    })`
  const bridge=new Bridge(process.execPath,['-e',script])
  t.after(()=>bridge.stop())
  return bridge
}

test('a stale observation cannot reopen the lease after panel resume', async t=>{
  const b=helper(t,`send({event:'panelPaused'});send({event:'takeover',controlRev:2})
    send({event:'panelResumed'});send({...frame,frame:'different'})`)
  const signal=AbortSignal.timeout(5000)
  await b.send(start,signal)
  await assert.rejects(b.send({op:'observe'},signal),/控制版本/)
  assert.equal(b.authority,undefined)
})

test('stop bypasses the pending native reply, leaves no usable authority',async t=>{
  const b=helper(t,`send({event:'takeover',controlRev:2});send({event:'panelPaused'})`)
  const signal=AbortSignal.timeout(5000)
  await b.send(start,signal)
  const pending=assert.rejects(b.send(act,signal),/已停止/)
  await new Promise(resolve=>b.turn.signal.addEventListener('abort',resolve,{once:true,signal}))
  await b.stop()
  await pending
  assert.equal(b.authority,undefined)
})

test('release conflict or mismatched command revision cannot issue another frame',async t=>{
  for(const fields of [{release:'unknown'}, {commandRev:7}, {dispatch:'invalid'}, {dispatch:'partial'}]){
    const b=helper(t,`send({...frame,commandID:req.commandID,commandRev:1,
      release:'posted',dispatch:'complete',...${JSON.stringify(fields)}})`)
    const signal=AbortSignal.timeout(5000)
    await b.send(start,signal)
    const result=await b.send(act,signal)
    assert.ok(result.interrupted)
    assert.equal(result.frame,undefined)
    await assert.rejects(b.send(act,signal),/重新观察/)
  }
})

test('only stale, unposted, same-revision actions can relocate',()=>{
  const stale={...frame,stale:true,completed:0,commandRev:1,dispatch:'none',release:'none'}
  assert.equal(canRelocate(stale),true)
  for(const change of [{takeover:true},{release:'unknown'},{release:'posted'},{dispatch:'partial'},
    {dispatch:undefined},{controlRev:undefined,commandRev:undefined},{commandRev:2},{timing:{firstPostMs:0}},{observeError:true},{partialInput:true}])
    assert.equal(canRelocate({...stale,...change}),false)
})

test('guarded local planning consumes an explicit demonstration only on a new frame',async()=>{
  let turn=new AbortController(), calls=0
  const notes=[{click:[12,34]}]
  const result=await runLocal(async (_,body)=>{
    calls++
    if(calls===1){
      turn.abort('takeover')
      return response(click)
    }
    const data=JSON.parse(body.messages[1].content)
    assert.deepEqual(data.referenceData.teaching.observations,notes)
    return response({kind:'blocked'})
  }, async req=>{
    if(req.op==='start'){assert.ok(req.manualLesson);return frame}
    assert.equal(req.op,'observe')
    turn=new AbortController()
    return {...frame,controlRev:3,frame:'fresh',teaching:notes}
  },{...start,turn:()=>turn.signal},AbortSignal.timeout(5000))
  assert.equal(calls,2)
  assert.equal(result.status,'blocked')
})

test('partial dispatch and takeover never replay a local gesture',async()=>{
  for(const fields of [{takeover:true},{partialInput:true},{release:'unknown'}]){
    let sent=0
    const result=await runLocal(async()=>response(click),async req=>{
      if(req.op==='start')return frame
      assert.equal(req.op,'act')
      sent++
      return {...frame,frame:'new',completed:0,stale:true,...fields}
    },start,AbortSignal.timeout(5000))
    assert.equal(sent,1)
    assert.equal(result.status,'interrupted')
  }
})

test('a definitely unposted action gets a fresh local observation and decision after physical input',async()=>{
  let plans=0,actions=0
  const base={...frame,bundle:'fixture',windowID:42}
  const result=await runLocal(async()=>response(++plans===1?click:{kind:'blocked'}),async req=>{
    if(req.op==='start')return base
    if(req.op==='observe')return {...base,frame:'new',controlRev:3}
    assert.equal(req.op,'act')
    actions++
    return {completed:0,takeover:true,dispatch:'none',release:'none'}
  },start,AbortSignal.timeout(5000))
  assert.equal(result.status,'blocked')
  assert.equal(plans,2)
  assert.equal(actions,1)
})

test('live plan loses focus, ignores another app and sibling window and resolves the new button',async()=>{
  const base={...frame,bundle:'fixture',windowID:42,displayID:1}
  const events=[]
  const views=[{bundle:'second'}, {windowID:99}, {controls:[{...base.controls[0],at:[420,200]}]}]
  let plans=0
  const result=await runLocal(async()=>response(++plans<3?click:{kind:'done'}),async req=>{
    if(req.op==='start')return base
    if(req.op==='observe'){
      const change=views.shift()
      return {...base,...change,controlRev:3,frame:'read-'+views.length}
    }
    events.push([req.frame,req.actions[0].x])
    return events.length===1?{completed:0,dispatch:'none',release:'none',takeover:true}:
      {completed:0,dispatch:'unknown',release:'none',interrupted:true}
  },{...start,liveTurn:{}},AbortSignal.timeout(5000))
  assert.deepEqual(events,[['old',10],['read-0',420]])
  assert.equal(result.status,'interrupted')
})

test('reacquisition is cancellable, never retries an uncertain dispatch or a partial gesture',async()=>{
  const {reobserve,notPosted}=await import('../src/reobserve.mjs')
  const result={completed:0,dispatch:'none',release:'none'}
  for(const change of [{timing:{firstPostMs:0}},{release:'unknown'},{partialInput:true},{dispatch:'partial'},{dispatch:'complete'}])
    assert.equal(notPosted({...result,...change}),false)
  let calls=0,waits=0
  const control=new AbortController()
  await assert.rejects(reobserve(async()=>{
    if(++calls===1)throw Error('正在切换应用，请重新观察')
    return {...frame,bundle:'other'}
  },{signal:control.signal,bundle:'fixture',onWait:()=>waits++,pause:async()=>{if(calls===2)control.abort()}}),{name:'AbortError'})
  assert.equal(calls,2)
  assert.equal(waits,1)
})

test('only an app activation can be reconciled by a new foreground window after takeover',async()=>{
  const {reconcileActivation}=await import('../src/reobserve.mjs')
  const signal=AbortSignal.timeout(1000)
  const result={takeover:true,dispatch:'partial',release:'none',commandRev:1,partialInput:true,timing:{firstPostMs:10}}
  const request={op:'act',actions:[{kind:'open',text:'example'}],frame:'old'}
  const read=async r=>{
    assert.equal(r.op,'observe')
    return {frame:'new',windowID:1,bundle:'example',controlRev:3}
  }
  const fresh=await reconcileActivation(request,result,read,signal)
  assert.equal(fresh.reconciled,true)
  assert.equal(fresh.frame,'new')
  for(const kind of ['click','type','key','drag']){
    assert.equal(await reconcileActivation({...request,actions:[{kind,text:'example'}]},result,assert.fail,signal),result)
  }
  const lost={...result,release:'unknown'}
  assert.equal(await reconcileActivation(request,lost,assert.fail,signal),lost)
})
