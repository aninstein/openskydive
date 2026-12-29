import test from 'node:test'
import assert from 'node:assert/strict'
import {displayRequest,displayIntent,transferRequest} from '../src/displays.mjs'
import {createEngine} from '../src/engine.mjs'

test('user display constraints remain separate from action text',()=>{
  assert.deepEqual(displayIntent('请去右屏打开浏览器'),{goal:'打开浏览器',scope:{display:'rightmost'}})
  assert.deepEqual(displayIntent('只操作左边的显示器，点击保存').scope,{display:'left',lockDisplay:true})
  assert.deepEqual(displayIntent('最左屏点击保存').scope,{display:'leftmost'})
  assert.deepEqual(displayIntent('在第十二屏操作').scope,{})
  assert.equal(displayIntent('第102屏点击保存').scope.display,'102')
  assert.equal(displayIntent('切到第2块屏幕，点击保存').scope.display,'2')
  assert.equal(displayIntent('在上方显示器点击保存').scope.display,'above')
  assert.equal(displayIntent('请在消息中输入「右屏」').scope.display,undefined)
  assert.throws(()=>displayIntent('只操作主屏，去右屏打开计算器'))
  assert.throws(()=>displayIntent('右屏打开计算器',{display:'main',lockDisplay:true}))
  assert.throws(()=>displayIntent('点击保存',{captureRegion:[0,0,-20,10]}))
  assert.throws(()=>displayIntent('点击保存',{lockDisplay:'false'}))
})

test('cross-window transfer requires explicit local control and preserves each screen',()=>{
  const goal='从左屏飞书读取订单号，填到右屏浏览器'
  const input={goal,mode:'control'}
  assert.deepEqual(transferRequest(input).transfer,{
    source:{app:'飞书',display:'leftmost'},destination:{app:'浏览器',display:'rightmost'},field:'订单号'
  })
  assert.equal(transferRequest({...input,mode:'guide'}),undefined)
  assert.equal(transferRequest({...input,remote:{}}),undefined)
  assert.equal(transferRequest({...input,goal:goal+'，再提交'}),undefined)
  assert.equal(transferRequest({...input,goal:'从飞书读取订单号，填到浏览器'}).transfer.destination.display,undefined)
})

test('CLI and MCP engine passes native screens, leaving web scroll region intact',async()=>{
  const requests=[]
  const engine=createEngine(()=>({
    closed:new Promise(()=>{}),stop:async()=>{},
    send:async request=>{
      requests.push(request)
      if(request.op==='routine')return {status:'opened',completed:1}
      return {frame:'frame',controls:[],displayID:55}
    }
  }))
  assert.equal(engine.definition.inputSchema.properties.region.type,'integer')
  assert.equal(engine.definition.inputSchema.properties.captureRegion.type,'array')
  await engine.call({op:'start',goal:'查看',display:'id:55',lockDisplay:true,ocr:false})
  assert.equal(requests.at(-1).display,'id:55')
  assert.equal(requests.at(-1).lockDisplay,true)
  await engine.call({op:'observe',captureRegion:[5,8,128,64],highResolution:true})
  assert.deepEqual(requests.at(-1).region,[5,8,128,64])
  assert.equal(requests.at(-1).highResolution,true)
  await assert.rejects(engine.call({op:'observe',lockDisplay:false}))
  await engine.stop()
  await engine.call({op:'local',goal:'通过鼠标点击程序坞的飞书',mode:'control'})
  assert.ok(requests.some(r=>r.op==='routine'&&r.goal==='飞书'&&r.dockOnly===true))
  assert.equal(displayRequest({op:'act',frame:'latest'},{display:'2'}).display,undefined)
})

test('subsequent operations follow a verified application window without overriding display constraints',async()=>{
  const {followWindow}=await import('../src/displays.mjs')
  assert.deepEqual(followWindow({},4),{display:'id:4'})
  for(const scope of [{display:'main'},{lockDisplay:true},{captureRegion:[0,0,30,30]}])
    assert.deepEqual(followWindow(scope,4),{})
  assert.deepEqual(followWindow({},undefined),{})
})
