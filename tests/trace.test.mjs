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
