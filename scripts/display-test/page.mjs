import {readFileSync} from 'node:fs'
import assert from 'node:assert/strict'
import {Bridge} from '../../src/bridge.mjs'

const bridge=new Bridge(process.argv[3],['--service','--immediate'])
const hits=()=>readFileSync(process.argv[2],'utf8')
async function send(request){
  const state=await bridge.send({ocr:true,image:true,...request},AbortSignal.timeout(12000))
  assert.equal(state.bundle,'test.opensky.fixture')
  assert.equal(state.windowID,Number(hits().match(/fixture 1 (\d+)/)[1]))
  assert.equal(state.live,true)
  assert.ok(state.jpeg && state.ocr?.length)
  assert.ok(state.pageKnown && state.pageRev && state.scope)
  assert.equal(state.capabilities.pageIdentity,1)
  return state
}
try {
  const first=await send({op:'start',mode:'control',local:true,realtime:true,video:true,display:'1',goal:'打开下载内容'})
  const steady=await send({op:'observe'})
  assert.equal(first.scope,steady.scope)
  assert.equal(first.pageRev,steady.pageRev)
  const key=steady.keyboard.bindings.find(b=>b.command==='downloads')
  assert.equal(key.key,'j')
  const last=await send({op:'act',frame:steady.frame,actions:[{kind:'key',command:key.command,key:key.key,modifiers:key.modifiers}]})
  assert.match(hits(),/key downloads/)
  assert.equal(last.completed,1)
  assert.equal(last.scope,first.scope)
  assert.ok(last.pageRev>steady.pageRev)
  assert.ok(last.captured>steady.captured)
  assert.ok(last.timing.observeStartMs>=last.timing.lastUpMs)
  assert.ok(last.controls.some(c=>c.text==='下载内容'))
  assert.equal(last.video.length,0)
  console.log('Verified live OCR, same-window document change, post-release observation and empty old history')
} finally {await bridge.stop()}
