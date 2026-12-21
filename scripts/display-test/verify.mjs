// Real MCP transport. Never issue an action outside the test app.
import assert from 'node:assert/strict'
import {spawn,execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {createInterface} from 'node:readline'
import {setTimeout as wait} from 'node:timers/promises'

const log=()=>readFileSync(process.argv[2],'utf8')
const windows=[...log().matchAll(/^fixture (\d+) (\d+)$/gm)].map(m=>Number(m[2]))
assert.ok(windows.length)
const processMcp=spawn(process.execPath,['src/cli.mjs','mcp'],{stdio:['pipe','pipe','inherit']})
const lines=createInterface({input:processMcp.stdout})[Symbol.asyncIterator]()
let id=0
async function rpc(method,params) {
  processMcp.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n')
  const data=JSON.parse((await lines.next()).value)
  assert.equal(data.id,id)
  assert.ok(data.result)
  return data.result
}
async function call(op,fields={}) {
  const result=await rpc('tools/call',{name:'openskydive',arguments:{op,...fields}})
  if(result.isError)throw Error(result.content[0].text)
  return result.structuredContent
}
function check(state,i) {
  assert.equal(state.bundle,'test.opensky.fixture')
  assert.equal(state.windowID,windows[i])
  assert.ok(state.controls?.some(c=>c.role==='AXButton' && c.text==='保存'))
}
const click=state=>call('act',{frame:state.frame,actions:[{kind:'click',target:'保存'}],ocr:false})
const timeout=setTimeout(()=>processMcp.kill(),60000+windows.length*10000)
try {
  await rpc('initialize',{protocolVersion:'2025-06-18'})
  const first=await call('start',{mode:'control',goal:'点击保存',display:'1',ocr:false})
  assert.equal(first.displays.length,windows.length)
  check(first,0)
  for(let step=1;step<=windows.length;step++) {
    const i=step%windows.length
    const view=await call('observe',{display:String(i+1),ocr:false})
    check(view,i)
    if(step===1)await assert.rejects(click(first),/Stale/)
    const r=await click(view)
    assert.equal(r.inputDisplay,view.displayID)
    assert.equal(r.completed,1)
    assert.equal(r.windowID,windows[i])
    console.log({index:i+1,display:r.inputDisplay,window:r.windowID})
  }
  await call('stop')
  for(let i=1;i<=windows.length;i++)assert.equal(log().split('\n').filter(s=>s==='clicked '+i).length,1)
  if(windows.length>1){
    const locked=await call('start',{mode:'guide',goal:'查看',display:'1',ocr:false,lockDisplay:true})
    assert.equal(locked.displays,undefined)
    await assert.rejects(call('observe',{display:'2',ocr:false}),/锁定/)
    await call('stop')
    await wait(500)
    const goal='从第1屏Fixture读取订单号，填到第'+windows.length+'屏Fixture'
    const result=JSON.parse(execFileSync(process.execPath,['src/cli.mjs','local',JSON.stringify({mode:'control',goal})],{timeout:15000}))
    assert.equal(result.status,'filled')
    assert.equal(result.submitted,false)
    await wait(700)
    const edits=new Set(log().split('\n').filter(s=>s.startsWith('filled ')))
    assert.deepEqual([...edits],['filled '+windows.length+' matched'])
  }
} finally {
  clearTimeout(timeout)
  processMcp.kill()
}
