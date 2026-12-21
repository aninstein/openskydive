import {mkdtempSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {runLocal} from '../../src/local.mjs'
import {Bridge} from '../../src/bridge.mjs'
import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const bridge=new Bridge(process.argv[3],['--service','--immediate'])
const send=r=>bridge.send({ocr:false,...r},AbortSignal.timeout(8000))
const log=()=>readFileSync(process.argv[2],'utf8')
try {
  let state=await send({op:'start',mode:'control',local:true,display:'1',goal:'打开下载内容'})
  const root=mkdtempSync(join(dirname(process.argv[2]),'strategy-'))
  async function act(action) {
    assert.equal(state.bundle,'test.opensky.fixture')
    assert.equal(state.windowID,Number(log().match(/fixture 1 (\d+)/)[1]))
    state=await send({op:'act',actions:[action],frame:state.frame})
    assert.equal(state.completed,1,state.interrupted)
  }
  const {ShortcutMemory}=await import('../../../openskydive-desktop/agent/shortcut-memory.mjs')
  for(const [index,key] of ['j','j','u'].entries()){
    const binding=state.keyboard?.bindings.find(b=>b.command==='downloads')
    assert.equal(binding?.key,key)
    const shortcuts=new ShortcutMemory(root)
    const result=await runLocal(null,async req=>{
      if(req.op==='start')return state
      if(req.op==='act')assert.equal(state.bundle,'test.opensky.fixture')
      const next=await send({...req,image:false})
      if(req.op!=='activity')state=next
      return next
    },{goal:index===1?'显示下载页':'打开下载内容',mode:'control',shortcuts},new AbortController().signal)
    assert.equal(result.status,'matched')
    assert.equal(result.route,index===1?'key-memory':'key-menu')
    console.log(result.route, key, shortcuts.list().map(({version,successes,disabled})=>({version,successes,disabled})))
    if(index===2)assert.deepEqual(shortcuts.list().map(b=>b.disabled),[0,1])
    shortcuts.close()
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
}finally{await bridge.stop()}
