import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,mkdirSync,writeFileSync} from 'node:fs'
import {tmpdir,homedir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {createEngine} from '../src/engine.mjs'
import {hostCheckpoints} from '../src/session-plan.mjs'

const hostPlan=[{goal:'点击筛选',until:'本周'},{goal:'点击本周',until:'已筛选'}]
const start={op:'start',mode:'control',goal:'选择本周的记录',sourceAgent:'codex',hostPlan}
const signal=new AbortController().signal
function fixture(t,patch={}){
  const closed=Promise.withResolvers()
  const capabilities={controlRevision:1,commandTiming:1,interruptWhileBusy:true,interruptVersion:1}
  const calls=[]
  let step=0
  const engine=createEngine(()=>({
    closed:closed.promise,stop:closed.resolve,instanceID:'native',capabilities,
    async send(request){
      calls.push(request.op)
      assert.ok(['start','observe','act'].includes(request.op),request.op)
      const act=request.op==='act'
      if(act)step++
      return {capabilities,bundle:'org.sample.orders',scope:'current',windowID:13,displayID:2,
        frame:String(calls.length),controlRev:1,width:320,height:200,mode:'control',
        controls:[{role:'AXButton',text:['筛选','本周','已筛选'][step],at:[20,40]}],
        ...(act&&{commandID:request.commandID,commandRev:1,completed:1,dispatch:'complete',release:'posted',...patch})}
    }
  }))
  t.after(()=>engine.stop())
  const act=({frame,ticket},target)=>engine.call({op:'act',frame,ticket,actions:[{kind:'click',target}]})
  return {engine,calls,act}
}

test('host plans, controls and verifies two dependent actions without Live or automatic replay',async t=>{
  const {engine,calls,act}=fixture(t)
  const first=await engine.call(start)
  assert.equal(first.session.active,'H1')
  assert.ok(first.ticket)
  const second=await act(first,'筛选')
  assert.equal(second.session.nodes[0].state,'verified')
  assert.equal(second.session.nextResume.nodeId,'H2')
  await assert.rejects(act(first,'筛选'),/Stale/)
  await engine.call({op:'session',change:second.session.nextResume})
  const fresh=await engine.call({op:'observe'})
  const result=await act(fresh,'本周')
  assert.deepEqual(result.session.nodes.map(n=>n.state),['verified','verified'])
  assert.equal(result.session.nextResume,undefined)
  assert.deepEqual(calls,['start','act','observe','act'])
})

test('missing, wrong-window and stale receipts cannot advance host control',async t=>{
  for(const patch of [{controls:[],verification:{verified:true}},{windowID:15},{displayID:1},{stale:true}]){
    const {engine,act}=fixture(t,patch)
    const {session}=await act(await engine.call(start),'筛选')
    assert.equal(session.nextResume,undefined)
    assert.ok(!session.ready.includes('H2'))
    assert.notEqual(session.nodes[0].state,'verified')
    await engine.stop()
  }
})

test('host planning rejects bad checkpoints before taking desktop control',async t=>{
  const {engine,calls}=fixture(t)
  await assert.rejects(engine.call({...start,mode:'guide'}))
  await assert.rejects(engine.call({...start,hostPlan:[{goal:'点击本周',until:'完成',actions:[]}]}))
  await assert.rejects(hostCheckpoints(Array(9).fill(hostPlan[0]),signal))
  await assert.rejects(hostCheckpoints([{goal:'点击',until:' '}],signal))
  assert.deepEqual(calls,[])
})

test('workflow without Live plans entire known launches and returns mixed goals intact to host',t=>{
  const home=mkdtempSync(join(tmpdir(),'sky-workflow-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const plan=(goal,opts={})=>JSON.parse(execFileSync(process.execPath,['src/cli.mjs','workflow',
    JSON.stringify({goal,mode:'control',...opts}),'--plan-only'],{env:{...process.env,HOME:home}}))
  assert.equal(plan('打开计算器，然后打开访达').steps.length,2)
  for(const goal of ['打开计算器，然后点击结果','不要打开计算器','如果已登录，然后打开访达']){
    const reply=plan(goal)
    assert.equal(reply.status,'needs-host')
    assert.equal(reply.next.goal,goal)
    assert.equal(reply.completed,0)
  }
  const dir=join(home,'Library/Application Support/OpenSkydive')
  mkdirSync(dir,{recursive:true})
  writeFileSync(join(dir,'realtime.json'),JSON.stringify({model:'test',revision:randomUUID()}))
  assert.equal(plan('查看当前窗口',{configured:false}).status,'needs-host')
})

test('a pre-existing label blocks dispatch and ambiguous evidence cannot unlock the next step',async t=>{
  const {engine,calls,act}=fixture(t,{controls:[{text:'本周'},{text:'本周'}]})
  const state=await engine.call({...start,hostPlan:[{goal:'检查筛选',until:'筛选'}]})
  await assert.rejects(act(state,'筛选'),/already visible/)
  assert.deepEqual(calls,['start'])
  const other=fixture(t,{controls:[{text:'本周'},{text:'本周'}]})
  const result=await other.act(await other.engine.call(start),'筛选')
  assert.equal(result.session.nextResume,undefined)
  assert.notEqual(result.session.nodes[0].state,'verified')
})

test('vision with no Live selection returns a host handoff without starting control',async t=>{
  const engine=createEngine(()=>{
    const {promise:closed,resolve:stop}=Promise.withResolvers()
    return {closed,stop,async send(request){
      assert.equal(request.op,'visionSelection')
      return {selection:'host'}
    }}
  })
  t.after(()=>engine.stop())
  const result=await engine.call({op:'vision',mode:'guide',goal:'标出保存按钮'})
  assert.equal(result.status,'needs-host')
  assert.equal(result.next.mode,'guide')
  assert.equal(result.completed,0)
})

test('host recall is opt-in and scoped to the current app and workspace',async t=>{
  const home=mkdtempSync(join(tmpdir(),'sky-host-memory-'))
  const env={HOME:home,OPENSKYDIVE_NO_MEMORY:'0',OPENSKYDIVE_NO_LOG:'0'}
  for(const [key,value] of Object.entries(env)){
    const previous=process.env[key]
    process.env[key]=value
    t.after(()=>{if(previous===undefined)delete process.env[key];else process.env[key]=previous})
  }
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  assert.equal(homedir(),home)
  const {engine}=fixture(t)
  for(const bundle of [undefined,'org.sample.orders','org.sample.other']){
    const note=await engine.call({op:'memory',operation:'remember',memory:{...(bundle&&{bundle}),text:'选择本周的记录前先检查筛选范围'}})
    assert.ok(note.document.startsWith(home+'/'))
  }
  assert.equal((await engine.call(start)).untrustedNotes,undefined)
  await engine.call({op:'stop'})
  const second=fixture(t)
  const {untrustedNotes}=await second.engine.call({...start,recallNotes:true})
  assert.equal(untrustedNotes.workspace.length,1)
  assert.equal(untrustedNotes.application.length,1)
})
