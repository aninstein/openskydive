import {mkdtempSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {runLocal} from '../../src/local.mjs'
import {Bridge} from '../../src/bridge.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const preferences=process.env.KEY_FEEDBACK_OFF==='1'?['-float.showKeys','NO']:[]
const bridge=new Bridge(process.argv[3],['--service','--immediate',...preferences])
const send=r=>bridge.send({ocr:false,...r},AbortSignal.timeout(8000))
const log=()=>readFileSync(process.argv[2],'utf8')
try {
  let state=await send({op:'start',mode:'control',local:true,display:'1',goal:'打开下载内容'})
  assert.equal(state.bundle,'test.opensky.fixture')
  assert.equal(state.windowID,Number(log().match(/fixture 1 (\d+)/)[1]))
  const root=mkdtempSync(join(dirname(process.argv[2]),'strategy-'))
  async function act(action) {
    assert.equal(state.bundle,'test.opensky.fixture')
    assert.equal(state.windowID,Number(log().match(/fixture 1 (\d+)/)[1]))
    state=await send({op:'act',actions:[action],frame:state.frame})
    assert.equal(state.completed,1,state.interrupted)
  }
  if(process.env.INTERRUPT_TEST){
    assert.equal(state.capabilities.interruptWhileBusy,true)
    const [x,y]=state.controls.find(c=>c.text==='拖动样本').at
    const drag={kind:'drag',x,y,toX:x+50,toY:y,modifiers:['shift']}
    const old=state.frame
    const pending=send({op:'act',frame:old,actions:[drag]})
    for(let i=0;i<400 && !log().includes('stop-ready');i++)await new Promise(r=>setTimeout(r,4))
    assert.match(log(),/stop-ready/)
    const ack=await bridge.control('interrupt',1)
    const result=await pending
    assert.equal(ack.controlRev,2)
    assert.equal(result.release,'posted')
    assert.equal(result.dispatch,'partial')
    assert.equal(result.takeover,true)
    assert.equal(result.frame,undefined)
    await assert.rejects(send({op:'act',frame:old,actions:[drag]}),/重新观察/)
    await new Promise(resolve=>setTimeout(resolve,100))
    assert.match(log(),/drag true/)
    assert.ok(Number(log().match(/steps (\d+)/)[1])<24)
    if(process.env.INTERRUPT_TEST==='physical'){
      assert.match(log(),/physical during pause/)
      await assert.rejects(bridge.control('handback',1),/本机交回/)
      assert.equal(bridge.panelPaused,true)
      console.log('External movement during pause blocked host handback')
      bridge.panel('resume')
    }else await bridge.control('handback',1)
    state=await send({op:'observe'})
    assert.equal(state.controlRev,3)
    assert.notEqual(state.frame,old)
    console.log('Verified in-flight interruption and explicit handback, ack ms',ack.elapsedMs)
  }
  if(process.env.TAKEOVER_TEST==='1'){
    assert.equal(state.controlRev,1)
    assert.notEqual(state.learnable,true,'legacy clients must not enter teaching automatically')
    const [x,y]=state.controls.find(c=>c.text==='拖动样本').at
    const drag={kind:'drag',x,y,toX:x+50,toY:y,modifiers:['shift']}
    const old=state.frame
    const result=await send({op:'act',actions:[drag],frame:old})
    assert.equal(result.takeover,true)
    assert.equal(result.dispatch,'partial')
    assert.equal(result.release,'posted')
    assert.equal(result.completed,0)
    assert.equal(result.frame,undefined)
    await assert.rejects(send({op:'act',actions:[drag],frame:old}),/重新观察/)
    await new Promise(resolve=>setTimeout(resolve,150))
    assert.match(log(),/external move/)
    assert.match(log(),/drag true/)
    assert.ok(Number(log().match(/steps (\d+)/)[1])<24)
    // Resume only after our own fixture generated the interruption.
    bridge.panel('resume')
    state=await send({op:'observe'})
    assert.equal(state.controlRev,3)
    assert.notEqual(state.frame,old)
    console.log('Verified external movement interrupts Shift-drag and invalidates the old frame')
  }
  for(const [index,key] of ['j','j','u'].entries()){
    const binding=state.keyboard?.bindings.find(b=>b.command==='downloads')
    assert.equal(binding?.key,key)
    const result=await runLocal(null,async req=>{
      if(req.op==='start')return state
      if(req.op==='act')assert.equal(state.bundle,'test.opensky.fixture')
      const next=await send({...req,image:false})
      if(req.op!=='activity')state=next
      return next
    },{goal:index===1?'显示下载页':'打开下载内容',mode:'control',navigation:{home:root,channel:'fixture'}},new AbortController().signal)
    assert.equal(result.status,'matched')
    assert.equal(result.route,index===1?'key-memory':'key-menu')
    console.log(result.route, key)
    if(index<2){
      const [x,y]=state.controls.find(c=>c.text===(index?'选择样本':'重置样本')).at
      await act({kind:'click',modifiers:['shift'],x,y})
      assert.match(log(),/modified true/)
    }
  }
  assert.equal(log().match(/key downloads/g).length,3)
  await act({kind:'key',modifiers:['cmd'],key:'k',then:{key:'f',modifiers:['cmd']}})
  assert.match(log(),/chord k\nchord f/)
  const [x,y]=state.controls.find(c=>c.text==='拖动样本').at
  await act({kind:'drag',x,y,toX:x+50,toY:y,modifiers:['shift']})
  assert.match(log(),/drag true/)
  const project=await runLocal(null,async req=>{
    if(req.op==='start')return state
    if(req.op==='act'){
      assert.equal(state.bundle,'test.opensky.fixture')
      assert.equal(req.actions[0].command,'project')
      assert.equal(req.actions[0].key,'p')
      assert.deepEqual(req.actions[0].modifiers,['cmd','alt'])
    }
    state=await send({...req,image:false})
    return state
  },{goal:'调出项目搜索',mode:'control',shortcutsOnly:true},new AbortController().signal)
  assert.equal(project.status,'matched')
  assert.match(log(),/project opened/)
  await act({kind:'type',text:'sampleFunction'})
  await new Promise(resolve=>setTimeout(resolve,600))
  assert.match(log(),/search received/)
  console.log('Verified custom project search binding and text delivery to the search field')
  console.log('Verified menu keys, strategy reuse, rebinding, Shift-click, two-stroke keys and Shift-drag')
  if(process.env.TAKEOVER_TEST==='1'){
    const before=log()
    assert.equal(state.bundle,'test.opensky.fixture')
    assert.equal(state.windowID,Number(before.match(/fixture 1 (\d+)/)[1]))
    const [x,y]=state.controls.find(c=>c.text==='拖动样本').at
    const stopped=assert.rejects(send({op:'act',frame:state.frame,
      actions:[{kind:'drag',x,y,toX:x+50,toY:y,modifiers:['shift']}]}),/已停止/)
    const delta=()=>log().slice(before.length)
    for(let i=0;i<400 && !delta().includes('stop-ready');i++)await new Promise(r=>setTimeout(r,5))
    await bridge.stop()
    await stopped
    await new Promise(r=>setTimeout(r,100))
    assert.match(delta(),/stop-ready/)
    assert.match(delta(),/drag true/)
    assert.ok(Number(delta().match(/steps (\d+)/)[1])<24)
    console.log('Verified SIGTERM releases a held drag before its endpoint')
  }
}finally{await bridge.stop()}
