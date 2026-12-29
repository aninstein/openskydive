import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Bridge } from '../src/bridge.mjs'
import { negotiate } from '../src/capabilities.mjs'
import { resolveActions } from '../src/actions.mjs'
import { createEngine } from '../src/engine.mjs'
import { createTool } from '../src/index.mjs'
import { runLocal } from '../src/local.mjs'
import { TaskQueue } from '../src/tasks.mjs'
import { record } from '../src/trace.mjs'

const offer = { commandTiming: 1, interruptWhileBusy: true, secret: 'private', gestures: {
  version: 1, kinds: ['click','doubleClick','rightClick','drag','hover'],
  modifiers: ['cmd','shift','unknown'], targets: ['point','label'], phasedReceipt: true,
}}
const frame = { mode:'control', frame:'f1', width:320, height:240,
  controls:[{text:'样本甲乙',role:'AXButton',at:[10,20]}] }
const click = { kind:'click', target:'样本甲乙', modifiers:['shift'] }
const start = { op:'start', goal:'样本甲乙', mode:'control' }

test('offers are reduced to the transport and mode, never new authorization', () => {
  for (const [mode, entry] of [['guide','dsh'],['read','local'],['control','online']])
    assert.equal(negotiate(offer, mode, entry).gestures, null)
  const caps = negotiate(offer, 'control', 'host')
  assert.deepEqual(caps.gestures, { version:1, kinds:['click','doubleClick','rightClick'],
    modifiers:['cmd','shift'], targets:['label'], phasedReceipt:false })
  assert.equal(caps.interruptWhileBusy, false)
  assert.ok(!JSON.stringify(caps).includes('private'))
  assert.throws(() => caps.gestures.kinds.push('drag'))
  for (const invalid of [null, {}, {gestures:{...offer.gestures,version:2}},
    {gestures:{...offer.gestures,modifiers:'cmd'}}]) {
    const state = { ...frame, capabilities:negotiate(invalid,'control') }
    assert.throws(() => resolveActions(state, [click]), /组合手势/)
    assert.equal(resolveActions(state,[{kind:'click',target:click.target}])[0].x,10)
  }
})

test('legacy observations retain explicit gestures but reject unknown fields before resolving', () => {
  assert.equal(negotiate(undefined,'control'),undefined)
  const legacy = negotiate(undefined,'control','host')
  assert.deepEqual(legacy,{legacy:true,interruptWhileBusy:false})
  assert.deepEqual(resolveActions({...frame,capabilities:legacy},[click]),resolveActions(frame,[click]))
  assert.deepEqual(resolveActions(frame,[click]),[{kind:'click',x:10,y:20,modifiers:['shift']}])
  for (const modifiers of ['shift', ['shift','shift'], ['meta'], null])
    assert.throws(() => resolveActions(frame,[{...click,modifiers}]), /组合手势/)
  for (const action of [{...click, holdAcrossCalls:true},
    {kind:'key', key:'k', modifiers:['cmd'], then:{key:'c', modifiers:['cmd'], hold:true}}])
    assert.throws(() => resolveActions(frame,[action]), /未知动作字段/)
})

function fixture() {
  const calls = []
  const make = () => {
    const {promise:closed, resolve:stop} = Promise.withResolvers()
    return { closed, stop, async send(request) {
      calls.push(request)
      return {...frame, frame:'f'+calls.length, capabilities:offer, completed:request.actions?.length ?? 0}
    }}
  }
  return {calls, make}
}

test('CLI/MCP and DSH keep distinct input surfaces against the same helper', async t => {
  const a = fixture()
  const engine = createEngine(a.make)
  t.after(() => engine.stop())
  const result = await engine.call(start)
  assert.deepEqual(result.capabilities.gestures.targets,['label'])
  const act = action => engine.call({op:'act', frame:'f1', actions:[action]})
  await assert.rejects(act({...click,kind:'drag'}), /takeover/)
  await assert.rejects(act({...click,modifiers:['ctrl']}), /组合手势/)
  assert.equal(a.calls.length,1)
  await act(click)
  assert.deepEqual(a.calls[1].actions,[{kind:'click', x:10, y:20, modifiers:['shift']}])
  await engine.stop()

  const b = fixture()
  const tool = createTool({get(){},on(){},effect(){}},b.make)
  const caller = {agent:{},signal:AbortSignal.timeout(5000)}
  const initial = await tool.execute(start,caller)
  assert.ok(initial.capabilities.gestures.kinds.includes('drag'))
  await tool.execute({op:'act',frame:'f1',actions:[{kind:'drag',x:1,y:1,toX:5,toY:5,modifiers:['cmd']}]},caller)
  assert.equal(b.calls[1].actions[0].kind,'drag')
  await tool.execute({op:'stop'},caller)
})

test('transport isolates a delayed reply, unhandled events and capability expiry', async t => {
  const script = `
    const send = x => console.log(JSON.stringify(x))
    const io = require('node:readline').createInterface({input:process.stdin})
    let last
    io.on('line', line => {
      const r=JSON.parse(line)
      if(r.op==='start') return send({frame:'a',capabilities:${JSON.stringify(offer)}})
      if(r.op==='observe') return send({frame:'c',capabilities:{gestures:{version:9}}})
      send({event:'speech',frame:'bogus'})
      send({event:'future',capabilities:{}})
      send({frame:'unscoped',capabilities:{}})
      send({commandID:last||'stale',frame:'late',capabilities:{}})
      last=r.commandID
      setTimeout(()=>{
        send({commandID:r.commandID,frame:'b'})
        send({commandID:r.commandID,frame:'duplicate',capabilities:{}})
      },10)
    })
  `
  const bridge = new Bridge(process.execPath,['-e',script])
  t.after(() => bridge.stop())
  const signal = AbortSignal.timeout(5000)
  await bridge.send(start,signal)
  const first = bridge.send({op:'act'},signal)
  await assert.rejects(bridge.send({op:'observe'},signal), /尚未结束/)
  const reply = await first
  assert.equal(reply.frame,'b')
  assert.equal(reply.capabilities.gestures.version,1)
  const second = await bridge.send({op:'act'},signal)
  assert.notEqual(second.commandID,reply.commandID)
  assert.equal(second.capabilities.gestures.version,1)
  assert.equal((await bridge.send({op:'observe'},signal)).capabilities.gestures,null)
  await bridge.stop()
  assert.equal(bridge.capabilities,undefined)
})

test('a native attempt has one id across observation, planning, dispatch and outcome', async () => {
  const timing = {firstPostMs:5,lastUpMs:12,observeStartMs:28,nativeMs:90}
  const ids = []
  const queue = new TaskQueue({update(){}, run:(job,signal,progress,trace) =>
    runLocal(null, async request => {
      if (request.op === 'start') return frame
      ids.push(request.commandID)
      return { ...frame, commandID:request.commandID, timing:{...timing, raw:'private'},
        frame:'private-frame', completed:1, controls:[{text:'完成'}] }
    },{...job,trace,rounds:1},signal,progress)})
  queue.add({mode:'control',goal:'点击样本甲乙',until:'完成'})
  await queue.idle
  const job=queue.jobs[0]
  assert.equal(job.state,'done')
  assert.equal(ids.length,1)
  const attempt=job.trace.filter(e => e.commandID===ids[0])
  assert.deepEqual(attempt.map(e=>e.phase),['observe','plan','act','verify'])
  assert.deepEqual(attempt.at(-1).timing,timing)
  assert.deepEqual(job.lastCommand,{id:ids[0],outcome:'returned'})
  assert.doesNotMatch(JSON.stringify(job.trace),/private|样本甲乙/)
})

test('malformed times and late receipts cannot overwrite the pending command', () => {
  const job={created:1}
  const old=randomUUID(), current=randomUUID()
  record(job,'act',{commandID:old})
  record(job,'act',{commandID:current})
  record(job,'verify',{commandID:old,timing:{firstPostMs:40,lastUpMs:5,nativeMs:70}})
  assert.equal(job.trace.at(-1).timing,undefined)
  assert.deepEqual(job.lastCommand,{id:current,outcome:'unknown'})
  record(job,'verify',{commandID:current,partialInput:true,stale:true,interrupted:'private'})
  assert.equal(job.lastCommand.outcome,'partial')
  assert.equal(job.trace.at(-1).stale,true)
  record(job,'verify',{commandID:'private',timing:{nativeMs:5}})
  assert.doesNotMatch(JSON.stringify(job),/private/)
})

test('legacy helper replies without ids while explicit actions still use the same frame', async t => {
  const bridge = new Bridge(process.execPath,['-e',`
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const r=JSON.parse(line)
      console.log(JSON.stringify(r.op==='start'?{frame:'a'}:{frame:'b',completed:1}))
    })
  `])
  t.after(()=>bridge.stop())
  const signal = AbortSignal.timeout(5000)
  const initial = await bridge.send(start,signal)
  assert.equal(initial.capabilities,undefined)
  const actions = resolveActions({...frame,...initial},[click])
  assert.deepEqual(await bridge.send({op:'act',frame:initial.frame,actions},signal),{frame:'b',completed:1})
})

test('remote proposals cannot drop modifiers or dispatch via legacy helpers',async()=>{
  for (const capabilities of [undefined,offer]) {
    const calls=[]
    const result=await runLocal(null,async request=>{
      calls.push(request.op)
      if(request.op==='start')return {...frame,capabilities}
      if(request.op==='plan')return {content:JSON.stringify(click)}
      throw Error('unexpected action')
    },{mode:'control',goal:'选择样本甲乙',remote:{model:'fixture'},rounds:1},AbortSignal.timeout(5000))
    assert.deepEqual(calls,['start','plan'])
    assert.equal(result.status,'handoff')
  }
})

test('restart preserves the pending command and never replays an uncertain input',t=>{
  const dir=mkdtempSync(join(tmpdir(),'sky-restart-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file=join(dir,'jobs.json')
  const job={created:1,state:'running'}
  const commandID=randomUUID()
  record(job,'act',{commandID,action:'click'})
  writeFileSync(file,JSON.stringify([job]))
  for(let i=0;i<2;i++){
    const queue=new TaskQueue({file,update(){},run:()=>assert.fail('replayed')})
    assert.equal(queue.jobs[0].state,'interrupted')
    assert.deepEqual(queue.jobs[0].lastCommand,{id:commandID,outcome:'unknown'})
    assert.equal(queue.jobs[0].trace.length,2)
  }
})

// Exercise the real CLI daemon, its socket, and stdio JSON-RPC. Only native
// input is replaced. No installed application or real screen is involved.
function transportFixture(t) {
  const home=mkdtempSync(join(tmpdir(),'sky-protocol-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const env={...process.env,HOME:home,OPENSKYDIVE_NO_LOG:'0'}
  delete env.CFFIXED_USER_HOME
  cpSync('src',join(home,'src'),{recursive:true})
  cpSync('package.json',join(home,'package.json'))
  symlinkSync(join(process.cwd(),'node_modules'),join(home,'node_modules'),'dir')
  const bin=join(home,'bin/compat/OpenSkydive.app/Contents/MacOS')
  mkdirSync(bin,{recursive:true})
  writeFileSync(join(bin,'OpenSkydive'),`#!/usr/bin/env node
    import('node:readline').then(({createInterface})=>{
      const send = data=>console.log(JSON.stringify(data))
      const base = ${JSON.stringify(frame)}
      let rev=1, guarded=false
      createInterface({input:process.stdin}).on('line',line=>{
        const r=JSON.parse(line)
        if (r.op==='start' && r.goal==='guarded') {
          guarded=true
          Object.assign(base,{scope:'screen',pageKnown:true,pageRev:1,viewRev:1})
          return send({...base,controlRev:rev,capabilities:{...${JSON.stringify(offer)},controlRevision:1,pageIdentity:1}})
        }
        if (guarded) {
          if (r.op==='observe') {
            Object.assign(base,{pageRev:2,viewRev:2})
            return send({...base,frame:'fresh',controlRev:rev})
          }
          if (!r.commandID || r.controlRev!==rev) return send({error:'stale input',commandID:r.commandID})
          const reply={...base,frame:'late',controlRev:rev,commandRev:rev,commandID:r.commandID,
                       dispatch:'complete',release:'posted',completed:1}
          if (rev===1) {
            send({event:'panelPaused'})
            send({event:'takeover',controlRev:++rev})
            send({event:'panelResumed'})
            rev++
          }
          return setTimeout(()=>send(reply),10)
        }
        if(r.op==='start')return send({...base,capabilities:${JSON.stringify(offer)}})
        if(r.op==='observe')return send({...base,frame:'second'})
        if(r.frame!=='second'||r.actions?.[0]?.x!==10||r.actions[0].modifiers?.[0]!=='shift')
          return send({commandID:r.commandID,error:'unexpected input'})
        send({event:'future',frame:'fake'})
        send({frame:'stale',commandID:'old'})
        send({...base,frame:'receipt',completed:1,commandID:r.commandID,
          timing:{firstPostMs:8,lastUpMs:16,nativeMs:20,notes:'private'}})
      })
    })
  `,{mode:0o700})
  return {env,cwd:home}
}

function checkReceipt(result) {
  assert.equal(result.frame,'receipt')
  assert.equal(result.dispatched,1)
  assert.deepEqual(result.timing,{firstPostMs:8,lastUpMs:16,nativeMs:20})
  const trace=readFileSync(result.logPath,'utf8').trim().split('\n').map(line=>JSON.parse(line))
    .filter(e=>e.event==='command')
  assert.deepEqual(trace.map(e=>e.phase),['act','verify'])
  assert.ok(result.commandID)
  assert.ok(trace.every(e=>e.commandID===result.commandID))
  assert.deepEqual(trace[1].timing,{firstPostMs:8,lastUpMs:16,nativeMs:20})
  assert.doesNotMatch(JSON.stringify(trace),/private|样本甲乙|receipt/)
}

test('CLI start, observe, act and stop keep the negotiated limits across processes',t=>{
  const options=transportFixture(t)
  const cli=(...args)=>JSON.parse(execFileSync(process.execPath,['src/cli.mjs',...args],
    {...options,encoding:'utf8',timeout:8000,stdio:'pipe'}))
  const initial=cli('start',JSON.stringify({goal:start.goal,mode:'control'}))
  try {
    assert.deepEqual(initial.capabilities.gestures.targets,['label'])
    const {frame,capabilities}=cli('observe',initial.run)
    assert.deepEqual(capabilities,initial.capabilities)
    const act=action=>cli('act',initial.run,JSON.stringify({frame,actions:[action]}))
    assert.throws(()=>act({...click,modifiers:['ctrl']}),/组合手势/)
    checkReceipt(act(click))
  } finally { cli('stop',initial.run) }
  const guarded=cli('start',JSON.stringify({goal:'guarded',mode:'control'}))
  try {
    assert.equal(guarded.capabilities.pageIdentity,1)
    const act=frame=>cli('act',guarded.run,JSON.stringify({frame,actions:[click]}))
    const late=act(guarded.frame)
    assert.equal(late.takeover,true)
    assert.equal(late.frame,undefined)
    assert.throws(()=>act(guarded.frame),/Stale frame/)
    const fresh=cli('observe',guarded.run)
    assert.equal(fresh.pageRev,2)
    assert.equal(act(fresh.frame).commandRev,3)
  } finally {cli('stop',guarded.run)}
})

test('MCP stdio mirrors CLI restrictions, receipts and redacted command log',{timeout:10000},async t=>{
  const options=transportFixture(t)
  const child=spawn(process.execPath,['src/cli.mjs','mcp'],options)
  t.after(()=>{child.stdin.end();child.kill()})
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let seq=0
  async function rpc(method,params) {
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++seq,method,params})+'\n')
    const response=JSON.parse((await lines.next()).value)
    assert.equal(response.id,seq)
    return response.result
  }
  await rpc('initialize',{})
  const call=args=>rpc('tools/call',{name:'openskydive',arguments:args})
  const {structuredContent:initial}=await call(start)
  assert.deepEqual(initial.capabilities.gestures.targets,['label'])
  const {structuredContent:observed}=await call({op:'observe'})
  const act=action=>call({op:'act',frame:observed.frame,actions:[action]})
  assert.equal((await act({...click,modifiers:['ctrl']})).isError,true)
  checkReceipt((await act(click)).structuredContent)
  assert.equal((await call({op:'stop'})).structuredContent.stopped,true)
  const guarded=(await call({...start,goal:'guarded'})).structuredContent
  assert.equal(guarded.capabilities.pageIdentity,1)
  const guardedAct=frame=>call({op:'act',frame,actions:[click]})
  const late=(await guardedAct(guarded.frame)).structuredContent
  assert.equal(late.takeover,true)
  assert.equal(late.frame,undefined)
  assert.equal((await guardedAct(guarded.frame)).isError,true)
  const fresh=(await call({op:'observe'})).structuredContent
  assert.equal(fresh.pageRev,2)
  assert.equal((await guardedAct(fresh.frame)).structuredContent.commandRev,3)
  assert.equal((await call({op:'stop'})).structuredContent.stopped,true)
})

test('host rejects a missing modifier or a keyboard bypass before native dispatch', async t=>{
  for (const [goal, action] of [
    ['只用鼠标点击样本甲乙', click],
    ['按住 Shift 点击样本甲乙', {kind:'click',target:click.target}],
    ['只用键盘', {kind:'click',target:click.target}],
  ]) {
    const {make,calls}=fixture()
    const engine=createEngine(make)
    t.after(()=>engine.stop())
    const initial=await engine.call({...start,goal})
    assert.equal(!!calls[0].pointerOnly,goal.includes('只用鼠标'))
    await assert.rejects(engine.call({op:'act',frame:initial.frame,actions:[action]}),/指定的键鼠/)
    assert.equal(calls.length,1)
    await engine.stop()
  }
})

test('a mouse-only correction also disables AXPress on the next host action',async t=>{
  const {calls,make}=fixture()
  const native=make()
  const send=native.send
  native.send=async request=>({
    ...await send(request),
    ...(request.op==='observe' && {userCorrection:'只用鼠标点击样本甲乙'})
  })
  const engine=createEngine(()=>native)
  t.after(()=>engine.stop())
  await engine.call(start)
  const fresh=await engine.call({op:'observe'})
  await engine.call({op:'act',frame:fresh.frame,actions:[{kind:'click',target:click.target}]})
  assert.equal(calls[0].pointerOnly,undefined)
  assert.equal(calls[2].pointerOnly,true)
})
