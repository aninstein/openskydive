import test from 'node:test'
import assert from 'node:assert/strict'
import { runLocal } from '../src/local.mjs'
import { TaskQueue } from '../src/tasks.mjs'
import { Cooperation } from '../src/cooperate.mjs'
import { defaultModel } from '../src/models.mjs'

test('visual queue traces real phases with bounded fields and no screen or model content',async()=>{
  const api=async()=>new Response(JSON.stringify({message:{content:'{"kind":"mark","target":"private label"}'},done:true}))
  const state={mode:'guide',frame:'secret frame',jpeg:'secret pixels',ocr:[{text:'private label',at:[42,58]}]}
  const queue=new TaskQueue({update:()=>{},run:(job,signal,progress,trace)=>
    runLocal(api,async()=>({...state,completed:1}),{...job,trace},signal,progress)})
  const id=queue.add({goal:'找按钮'})
  await queue.idle
  const j=queue.jobs[0]
  assert.equal(j.traceId,id)
  assert.deepEqual(j.trace.map(e=>e.phase),['queued','start','observe','plan','act','verify','done'])
  assert.equal(j.trace[4].detail,'标注')
  assert.ok(j.trace.every((e,i)=>e.seq===i+1 && e.end>=e.at && (!i||e.at===j.trace[i-1].end)))
  assert.doesNotMatch(JSON.stringify(j),/private label|secret/)
})

test('failed attempts, retries and cancellation keep separate immutable timelines and a shared id',async()=>{
  const queue=new TaskQueue({update:()=>{},run:async()=>({status:'need-access',completed:0})})
  const id=queue.add({goal:'检查权限'})
  await queue.idle
  assert.equal(queue.jobs[0].trace.at(-1).phase,'review')
  const original=JSON.stringify(queue.jobs[0])
  queue.command({op:'hold'})
  const retry=queue.command({op:'retry',id})
  queue.command({op:'cancel',id:retry})
  assert.equal(queue.jobs[1].retryOf,id)
  assert.equal(queue.jobs[1].traceId,id)
  assert.equal(queue.jobs[1].trace.at(-1).phase,'cancelled')
  assert.equal(JSON.stringify(queue.jobs[0]),original)
  const next=queue.command({op:'retry',id:retry})
  assert.notEqual(next,retry)
  assert.equal(queue.jobs[2].traceId,id)
  assert.equal(queue.jobs[2].retryOf,retry)
})

test('DSH records stage changes only in the issuing session and excludes authorization internals',()=>{
  const coop=new Cooperation()
  const t=coop.prepare({client:'test',sessionId:'a',goal:'检查',mode:'read',model:defaultModel,receiver:'model',desktop:'private'})
  const agent={session:{id:'a'}}
  coop.settle({client:'test',sessionId:'a',id:t.id,accepted:true})
  coop.claim({agent,turn:1,message:{content:[{type:'text',text:t.prompt}]}})
  const grant=coop.take(agent)
  grant.desktopId='child'
  grant.phase='returned'
  coop.finish({agent,turn:1},'ended')
  const [record]=coop.list('test','a')
  assert.deepEqual(record.history.map(e=>e.phase),['pending','sent','thinking','desktop','returned','ended'])
  assert.equal(record.desktopId,'child')
  assert.doesNotMatch(JSON.stringify(record),/private|prompt/)
  assert.deepEqual(coop.list('test','b'),[])
})

test('panel receives the complete live plan before dispatch and only verified results advance it',async()=>{
  const {executePlan}=await import('../src/workflow.mjs')
  const views=[]
  let queue
  const steps=['打开应用','点击搜索','输入关键词'].map(goal=>({goal,controller:'vision'}))
  queue=new TaskQueue({update:()=>{if(queue?.currentPlan)views.push(structuredClone(queue.currentPlan))},
    run:async(job,signal,progress,trace)=>{
      trace.candidates(steps,2)
      trace.planned(steps,'planner')
      return executePlan({steps},signal,async(step,i)=>{
        trace('workflow',{step:i+1,total:3,controller:step.controller})
        trace.references(1)
        progress(5+i,'click')
        return {completed:5,status:i===0?'opened':'read-answered'}
      },trace.settled)
    }})
  const id=queue.add({goal:'原始目标'})
  await queue.idle
  assert.ok(views.some(p=>p.id===id&&p.source==='planner'&&p.steps.every(s=>s.state==='waiting')))
  assert.ok(views.some(p=>p.steps[1]?.state==='running'&&p.steps[0]?.state==='done'))
  const plan=queue.currentPlan
  assert.deepEqual(plan.steps.map(s=>s.goal),steps.map(s=>s.goal))
  assert.deepEqual(plan.steps.map(s=>s.state),['done','incomplete','skipped'])
  assert.equal(plan.rules,2)
  assert.equal(plan.steps[1].notes,1)
  assert.equal(queue.jobs[0].state,'review')
  assert.equal(queue.jobs[0].trace.at(-1).title,'未完成')
  assert.doesNotMatch(JSON.stringify(queue.jobs),/点击搜索|输入关键词|原始目标.*请核对结果/)
  queue.endConversation()
  assert.equal(queue.currentPlan,undefined)
})

test('unapproved candidates never become running steps and a new attempt replaces the entire view',async()=>{
  const queue=new TaskQueue({update:()=>{},run:async(job,signal,progress,trace)=>{
    if(!job.retryOf){
      trace.candidates([{goal:'打开应用'},{goal:'输入密码 123456'}],0)
      trace.planFailed(true)
      throw Error('controller rejected')
    }
    trace.planned([{goal:'单个已绑定目标',controller:'quick'}],'single')
    return {status:'unknown-response',completed:1}
  }})
  const id=queue.add({goal:'用户输入'})
  await queue.idle
  assert.equal(queue.jobs[0].result,'plan-invalid')
  assert.ok(queue.currentPlan.steps.every(s=>s.state==='skipped'))
  assert.doesNotMatch(JSON.stringify(queue.currentPlan),/123456/)
  const retry=queue.command({op:'retry',id})
  await queue.idle
  assert.equal(queue.currentPlan.id,retry)
  assert.equal(queue.currentPlan.steps.length,1)
  assert.equal(queue.currentPlan.steps[0].state,'incomplete')
  assert.equal(queue.jobs[1].trace.at(-1).detail,'未获得有效的完成回执')
})

test('cancellation retains verified prefix and distinguishes cancelled from never dispatched',async()=>{
  let q
  q=new TaskQueue({update:()=>{},run:async(job,signal,progress,trace)=>{
    trace.planned(['前','中','后'].map(goal=>({goal,controller:'quick'})),'sequence')
    trace('workflow',{step:1,total:3})
    trace.settled(0,'opened',true)
    trace('workflow',{step:2,total:3})
    q.command({op:'cancel',id:job.id})
    trace.settled(1,'opened',true)
    signal.throwIfAborted()
  }})
  q.add({goal:'三步请求'})
  await q.idle
  assert.deepEqual(q.currentPlan.steps.map(s=>s.state),['done','cancelled','skipped'])
})

test('log separates a proposal, rejected dispatch, observation, physical intervention and retries',async()=>{
  const queue=new TaskQueue({update:()=>{},run:async(job,signal,progress,trace)=>{
    trace.planned([{goal:'step',controller:'vision'}],'single')
    const commandID='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
    trace('plan',{step:1,commandID})
    trace.decision({commandID,kind:'click',id:5,text:'private model text'})
    trace('act',{commandID,step:1,action:'click'})
    trace('verify',{commandID,step:1,dispatch:'none',stale:true})
    trace.human('physical')
    trace.human('untrusted text')
    trace('repair',{step:1,stale:true})
    trace.checkpoint(0,'页面已更新','observed',{windowID:5,jpeg:'private pixels'},230)
    return {status:'unverified',completed:0}
  }})
  queue.add({goal:'检查'})
  await queue.idle
  const {trace}=queue.jobs[0]
  assert.deepEqual(trace.slice(2,-1).map(e=>e.actor),['ai','executor','system','user','system','system'])
  assert.match(trace[2].decision,/点击.*5/)
  assert.equal(trace[4].dispatch,'none')
  assert.equal(trace.at(-2).receipt.ms,230)
  assert.doesNotMatch(JSON.stringify(trace),/private|untrusted/)
})

test('history retains the beginning of long retry sequences',async()=>{
  const {record}=await import('../src/trace.mjs')
  const job={created:Date.now()}
  record(job,'queued')
  for(let i=1;i<=300;i++)record(job,'recover',{reason:'blocked',attempt:i})
  assert.equal(job.trace.length,301)
  assert.equal(job.trace[1].seq,2)
  assert.match(job.trace.at(-1).detail,/300/)
})

test('the configured visual model cannot take credit for intent or a rejected control',async()=>{
  const {record,describeDecision}=await import('../src/trace.mjs')
  const job={created:Date.now(),model:'openskydive-9b'}
  record(job,'route',{intent:'control',classifier:'gpt-realtime-2.1-mini'})
  record(job,'plan')
  describeDecision(job,{guideOnly:true,kind:'blocked'})
  assert.match(job.trace[0].detail,/Live gpt-realtime-2.1-mini/)
  assert.equal(job.trace[0].actor,'ai')
  assert.equal(job.trace[1].actor,'system')
  assert.match(job.trace[1].decision,/仅支持屏幕标注/)
})
