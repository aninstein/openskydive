import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, statSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TaskQueue } from '../src/tasks.mjs'
import { launchAssistant } from '../src/assistant.mjs'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'

const update = () => {}
const success = { status:'matched', completed:1 }
const drain = async queue => { while (queue.active) await queue.idle }

test('one executor, FIFO scheduling, legacy request limits remain binding', async () => {
  const order = []
  let concurrent = 0
  const queue = new TaskQueue({update, async run(job, signal, progress) {
    assert.equal(++concurrent,1)
    progress(1)
    assert.equal(job.limit, job.kind === 'short' ? 4 : 24)
    await Promise.resolve()
    order.push(job.goal)
    concurrent--
    return success
  }})
  queue.command({op:'hold'})
  for (const goal of ['l1','s1','s2','s3','s4','l2']) queue.add({goal,kind:goal[0]==='l'?'long':'short'})
  assert.equal(queue.active,undefined)
  queue.command({op:'hold'})
  await drain(queue)
  assert.deepEqual(order,['l1','s1','s2','s3','s4','l2'])
  assert.ok(queue.jobs.every(job => job.state === 'done'))
})

test('cancel waits for the current helper and holds subsequent work', async () => {
  const queue = new TaskQueue({ update, run:(_, signal) => new Promise((resolve,reject) => {
    signal.addEventListener('abort',()=>reject(signal.reason))
  })})
  const current = queue.add({goal:'first'})
  const waiting = queue.add({goal:'next'})
  queue.command({op:'cancel',id:current})
  await queue.idle
  assert.equal(queue.held,true)
  assert.deepEqual(queue.jobs.map(j=>j.state),['cancelled','queued'])
  queue.command({op:'cancel',id:waiting})
  queue.command({op:'remove',id:waiting})
  assert.equal(queue.jobs.length,1)
  const id=queue.command({op:'retry',id:current})
  assert.notEqual(id,current)
  assert.equal(queue.jobs.at(-1).state,'queued')
})

test('interrupted work is not replayed after restart and history has private permissions', async t => {
  const dir=mkdtempSync(join(tmpdir(),'openskydive-test-'))
  t.after(()=>rmSync(dir,{recursive:true}))
  const file=join(dir,'tasks.json')
  const pending=Promise.withResolvers()
  const original=new TaskQueue({file, update,run:()=>pending.promise})
  original.add({goal:'read a label'})
  original.add({goal:'do not repeat'})
  const restarted=new TaskQueue({file,update,run:()=>assert.fail('replay')})
  assert.deepEqual(restarted.jobs.map(j=>j.state),['interrupted','interrupted'])
  assert.equal(statSync(file).mode & 0o777,0o600)
  pending.resolve({...success,jpeg:'RAW_SCREEN_CONTENT'})
  original.stop()
  await original.idle
  assert.doesNotMatch(readFileSync(file,'utf8'),/RAW_SCREEN_CONTENT/)
})

test('a model assertion alone requires user review', async () => {
  const q=new TaskQueue({update,run:async()=>({completed:2,status:'model-reports-done'})})
  assert.throws(()=>q.add({goal:' ',kind:'short'}))
  assert.throws(()=>q.add({goal:'x',kind:'other'}))
  q.add({goal:'submit a draft'})
  await q.idle
  assert.equal(q.jobs[0].state,'review')
  assert.equal(q.held,false)
  q.add({goal:'another manual request'})
  await q.idle
  assert.equal(q.jobs[1].state,'review')
})

test('native exit cancels the active helper and closes without starting pending work', { timeout: 3000 }, async () => {
  const ui = new EventEmitter()
  ui.stdout = new PassThrough()
  ui.stdin = new PassThrough()
  const running = Promise.withResolvers()
  let queue
  const app = launchAssistant({
    transport: ui,
    demo: {
      start(q) {
        queue = q
        q.add({ goal: 'active' })
        q.add({ goal: 'pending' })
      },
      run(job, signal) {
        assert.equal(job.goal, 'active')
        running.resolve()
        return new Promise((_, reject) => {
          signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        })
      },
    },
  })
  ui.stdout.write('{"op":"ready"}\n')
  await app.started
  await running.promise
  ui.stdout.end()
  ui.emit('close')
  await app.closed
  assert.equal(queue.active, undefined)
  assert.deepEqual(queue.jobs.map(j => j.state), ['cancelled', 'queued'])
})

test('new conversational instructions survive a failed turn while manual stop cancels the backlog',async()=>{
  const turn=goal=>({goal,kind:'conversation',composer:'floatTask'})
  const seen=[]
  const queue=new TaskQueue({update,async run(job,signal){
    seen.push(job.goal)
    if(job.goal==='fail')throw Error('failure')
    if(job.goal==='pending')await new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)))
    return success
  }})
  queue.add(turn('fail'))
  queue.add(turn('continue'))
  await drain(queue)
  assert.deepEqual(seen,['fail','continue'])
  assert.equal(queue.held,false)
  queue.add(turn('pending'))
  queue.add(turn('never'))
  await Promise.resolve()
  queue.endConversation()
  await drain(queue)
  assert.deepEqual(seen,['fail','continue','pending'])
  assert.deepEqual(queue.jobs.slice(-2).map(j=>j.state),['cancelled','cancelled'])
  queue.add(turn('new'))
  await drain(queue)
  assert.equal(seen.at(-1),'new')
})
