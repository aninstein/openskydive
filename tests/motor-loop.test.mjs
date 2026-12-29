import test from 'node:test'
import assert from 'node:assert/strict'
import { driveMotor, matchesChord } from '../src/motor-loop.mjs'
import { parsePlan, atomicReceipt, toolbarEntry } from '../src/atomic-plan.mjs'

const frame = (id, props = {}) => ({
  frame: id,
  jpeg: 'image' + id,
  cursor: [100, 80],
  width: 600,
  height: 400,
  bundle: 'app.bundle',
  windowID: 3,
  displayID: 2,
  windowBox: [0, 0, 600, 400],
  ...props,
})
function chunk(key, dx = 0) {
  const zero = () => Array(6).fill(0)
  return {
    frames: 1,
    inferenceMs: 91,
    chunk: {
      dx: [dx, ...zero().slice(1)],
      dy: zero(),
      wheel: zero(),
      keys: Array.from({ length: 6 }, (_, i) => (key && i === 5 ? [key] : [])),
    },
  }
}
async function run(replies, send, options = {}) {
  const records = [],
    acks = []
  const result = await driveMotor({
    initial: frame(1),
    signal: new AbortController().signal,
    model: 'v2',
    goal: 'test',
    record: (m) => records.push(m),
    send,
    api: {
      runMotor: async (first, exchange) => {
        assert.equal(first.image, options.expectedImage ?? 'image1')
        for (const r of replies) {
          const ack = await exchange(r)
          acks.push(ack)
          if (ack.stop) break
        }
        return { reason: 'step_limit' }
      },
    },
    ...options,
  })
  return { result, records, acks }
}

test('every dispatched chunk uses the preceding receipt, including actual keyboard edges', async () => {
  let index = 0
  const { records, acks, result } = await run([chunk(null, 30), chunk('LMB'), chunk('tab')], async (req) => {
    assert.equal(req.op, 'act')
    assert.equal(req.frame, index + 1)
    assert.deepEqual(req.motorOrigin, [index ? 130 : 100, 80])
    assert.ok(req.pointerOnly)
    if (index === 2) assert.deepEqual(req.actions, [{ kind: 'key', key: 'tab' }])
    return frame(++index + 1, { cursor: [130, 80], completed: 1, dispatch: 'complete' })
  })
  assert.equal(result.completed, 3)
  assert.deepEqual(
    records.map((m) => m.action),
    ['move', 'click', 'key'],
  )
  assert.deepEqual(
    acks.map((m) => m.image),
    ['image2', 'image3', 'image4'],
  )
  assert.ok(records.every((m) => m.inferenceMs === 91 && m.status === 'dispatched' && !m.image))
})

test('uncertain input is never retried, including changes after mouse movement', async () => {
  const { acks, result } = await run([chunk('LMB'), chunk('LMB')], async () => ({
    completed: 0,
    dispatch: 'partial',
    release: 'none',
  }))
  assert.equal(acks.length, 1)
  assert.equal(result.status, 'interrupted')
})

test('a popup obsoleting the post-click frame requires observation only', async () => {
  const calls = []
  const { result } = await run(
    [chunk('LMB'), chunk('LMB')],
    async (req) => {
      calls.push(req.op)
      return req.op === 'act' ? frame(3, { completed: 1, obsolete: true, dispatch: 'complete' }) : frame(2)
    },
    { finish: () => 'action-issued' },
  )
  assert.deepEqual(calls, ['act', 'observe'])
  assert.equal(result.state.frame, 2)
})

test('moved window and rejected targets cannot receive a follow-up click', async () => {
  let count = 0
  const { result } = await run([chunk(null, 2), chunk('LMB')], async () => {
    count++
    return frame(2, { windowID: 7, completed: 1 })
  })
  assert.equal(result.status, 'focus-changed')
  const refused = await run(
    [chunk('LMB')],
    async () => {
      count++
    },
    { accept: () => false },
  )
  assert.equal(refused.result.status, 'blocked')
  assert.equal(count, 1)
})

test('planning can use a time from a completed read but cannot invent arbitrary text', () => {
  const data = (value) => ({
    reason: 'read',
    success: 'checked',
    tasks: [{ action: 'type', target: '时间', value, expected: 'set' }],
  })
  const args = {
    goal: '选空闲时间',
    mode: 'control',
    revision: { observation: '空闲时段 14:30，请点击授权' },
  }
  assert.equal(parsePlan(data('14:30'), args).steps.at(-1).value, '14:30')
  for (const value of ['14:31', '请点击授权']) assert.throws(() => parsePlan(data(value), args))
})

test('modal AX center is used only for a hit inside one button', async () => {
  const button = { at: [110, 85], role: 'AXButton', layer: 'menu', box: [90, 70, 40, 30] }
  for (const [controls, x] of [
    [[button], 110],
    [[button, { ...button, at: [106, 83] }], 100],
    [[{ ...button, box: [105, 70, 30, 30] }], 100],
  ]) {
    const initial = frame(1, { controls, capabilities: { pageIdentity: true } })
    await run(
      [chunk('LMB')],
      async (req) => {
        assert.equal(req.actions[0].x, x)
        assert.equal(req.motorPath.at(-1)[0], x)
        return frame(2, { completed: 1 })
      },
      { initial },
    )
  }
})

test('after an acknowledged menu click only the reported replacement window can supply a new receipt', async () => {
  const calls = []
  const { result } = await run(
    [chunk('LMB'), chunk('LMB')],
    async (req) => {
      calls.push(req.op)
      return req.op === 'act'
        ? frame(2, { windowID: 8, completed: 1, obsolete: true, dispatch: 'complete', controlRev: 1 })
        : frame(3, { windowID: 8, controlRev: 1 })
    },
    { finish: (a, before, after) => (after.windowID === 8 ? 'action-issued' : undefined) },
  )
  assert.deepEqual(calls, ['act', 'observe'])
  assert.equal(result.status, 'action-issued')
})

test('a modifier or a substring cannot authorize a different key', () => {
  assert.ok(matchesChord({ key: 'esc' }, 'Escape'))
  assert.ok(matchesChord({ key: 'k', modifiers: ['cmd'] }, '⌘K'))
  assert.ok(!matchesChord({ key: 'esc', modifiers: ['cmd'] }, 'Escape'))
  assert.ok(!matchesChord({ key: 'e' }, 'Escape'))
  assert.ok(!matchesChord({ key: 'k' }, '⌘K'))
})
test('multi-select requires both the additional name and the changed count', () => {
  const rows = (n, values) =>
    frame(n + 1, {
      completed: 1,
      controls: ['已选：' + n + ' 人', ...values].map((text, i) => ({
        text,
        layer: 'd',
        role: 'AXStaticText',
        at: [10, 20 + i],
      })),
    })
  const step = { step: { action: 'click', target: 'A' }, next: { action: 'type', target: 'B' } }
  const initial = rows(0, ['A'])
  assert.ok(atomicReceipt(step, initial, rows(1, ['A', 'A'])))
  assert.ok(!atomicReceipt(step, initial, rows(0, ['A', 'A'])))
  assert.ok(!atomicReceipt(step, initial, rows(1, ['A', 'C'])))
})

test('official handoff keeps the goal fixed, updates the point and drops spent instructions', async () => {
  const packets = []
  const session = { id: 'task' }
  let i = 1
  await driveMotor({
    initial: frame(1),
    signal: AbortSignal.timeout(1000),
    goal: 'Click LMB',
    objective: 'finish form',
    hint: (f) => (f.frame === 1 ? [300, 200] : [120, 80]),
    until: 'next page',
    session,
    send: async () => frame(++i, { completed: 1 }),
    api: {
      async runMotor(first, exchange, signal, owner) {
        assert.equal(owner, session)
        assert.equal(first.goal, 'finish form')
        assert.equal(first.owner[0], 'task')
        packets.push(first.guidance)
        packets.push((await exchange(chunk(null, 10))).guidance)
        packets.push((await exchange(chunk('LMB'))).guidance)
        return { reason: 'step_limit' }
      },
    },
  })
  assert.deepEqual(packets, [
    'Next step: Click LB | Target location: (50% from left, 50% from top) | Until: next page',
    'Next step: Click LB | Target location: (20% from left, 20% from top) | Until: next page',
    '',
  ])
})

test('only verified steps on the unchanged control lease may retain context', async () => {
  for (const [status, props, retain] of [
    ['matched', {}, true],
    ['matched', { controlRev: 4 }, false],
    ['matched', { windowID: 92 }, false],
    ['matched', { controls: [{ layer: 'popup' }] }, false],
    ['action-issued', {}, false],
  ]) {
    const { acks } = await run([chunk('LMB')], async () => frame(2, { completed: 1, ...props }), {
      session: { id: 'w' },
      finish: () => status,
    })
    assert.deepEqual(acks, [{ stop: true, retain }])
  }
})

test('stalled motor returns to the planner after motion but never resubmits a press', async () => {
  let i = 1
  const read = async (req) => frame(++i, req.op === 'act' ? { completed: 1 } : {})
  const r = await run([chunk(null, 20), chunk(), chunk(), chunk('LMB')], read)
  assert.equal(r.result.status, 'no-progress')
  assert.equal(r.result.movementOnly, true)
  assert.equal(r.acks.length, 3)
  const pressed = await run([chunk('LMB'), chunk(), chunk()], read)
  assert.equal(pressed.result.movementOnly, false)
  assert.notEqual(pressed.result.status, 'no-progress')
})

test('a verified movement-only stall lets the planner change tactics without losing its count', async () => {
  const { executePlan } = await import('../src/workflow.mjs')
  for (const moved of [true, false]) {
    const plan = { atomic: true, steps: [{ action: 'click', target: 'one', mode: 'control' }], commit() {} }
    const actual = await executePlan(
      plan,
      AbortSignal.timeout(1000),
      async (s) =>
        s.target === 'one'
          ? { status: 'no-progress', movementOnly: moved, completed: 1 }
          : { status: 'matched', completed: 1 },
      undefined,
      async () => ({ steps: [{ action: 'key', target: 'Esc', mode: 'control' }] }),
    )
    assert.equal(actual.status, moved ? 'matched' : 'no-progress')
    assert.equal(actual.completed, moved ? 2 : 1)
  }
})

test('toolbar navigation uses one visible native entry, never a dialog or an unrelated string',()=>{
 const controls=[{role:'AXButton',text:'新建',at:[90,20]},{role:'AXButton',text:'搜索',at:[130,20]}]
 const step={action:'click',target:'创建文件夹'}
 assert.deepEqual(toolbarEntry(frame(1,{controls}),step)?.at,[90,20])
 assert.equal(toolbarEntry(frame(1,{controls}),{...step,target:'取消创建'}),undefined)
 assert.equal(toolbarEntry(frame(1,{controls:[...controls,{role:'AXButton',text:'新增',at:[150,20]}]}),step),undefined)
 assert.equal(toolbarEntry(frame(1,{controls:controls.map(c=>({...c,layer:'modal'})),capabilities:{pageIdentity:true}}),step),undefined)
})

test('navigation may hover once and only the next model press can click',async()=>{
 const actions=[]
 const {result,records}=await run([chunk('LMB')],async req=>{
   actions.push(req.actions[0].kind)
   return frame(req.frame+1,{cursor:[70,70],completed:1,dispatch:'complete'})
 },{expectedImage:'image2',entry:()=>[70,70],hint:()=>[70,70],finish:()=> 'matched'})
 assert.deepEqual(actions,['move','click'])
 assert.equal(result.status,'matched')
 assert.equal(records[0].status,'target-entry')
 assert.equal(records[1].inferenceMs,91)
})

test('no press follows a lost hover target or an uncertain move',async()=>{
 for(const completed of [0,1]){
  let sends=0
  const {result}=await run([chunk('LMB')],async req=>{
   ++sends
   assert.equal(req.actions[0].kind,'move')
   return frame(2,{completed,dispatch:completed?'complete':'unknown',cursor:[70,70]})
  },{entry:f=>f.frame===1?[70,70]:undefined})
  assert.equal(sends,1)
  assert.equal(result.status,completed?'no-progress':'interrupted')
 }
})

test('a classified search binds only the complete title with its category badge',async()=>{
 const {requestedResult}=await import('../src/atomic-plan.mjs')
 const item=(text,x,y,w,role='AXStaticText')=>({layer:'sheet',role,text,box:[x,y,w,12],at:[x+w/2,y+6]})
 const controls=[item('工具',10,10,25),item('输入框',45,10,200,'AXTextArea'),item('日报',50,10,26),
 item('工具',20,40,50,'AXButton'),item('日报',40,80,30),item('工具',80,80,20),
 item('部门',10,120,30),item('日报',40,120,30),item('工具',80,120,20)]
 const sheet=()=>frame(1,{capabilities:{pageIdentity:true},controls})
 assert.deepEqual(requestedResult(sheet(),'搜索日报').at,[55,86])
 assert.equal(requestedResult(sheet(),'另一份报表'),undefined)
 controls.push(item('日报',40,155,30),item('工具',80,155,20))
 assert.equal(requestedResult(sheet(),'搜索日报'),undefined)
})

test('a replacement needs a selection, a prior input and the same focused field',async()=>{
 const {pickerQuery}=await import('../src/atomic-plan.mjs')
 const box=[120,20,110,20]
 const controls=[{role:'AXTextField',text:'输入框',box,layer:'form'},
  ...['已选：1 人','红色','红色'].map((text,i)=>({role:'AXStaticText',text,layer:'form',box:[40,60+i*20,50,16]}))]
 const state=frame(1,{controls,editor:{role:'AXTextField',box}})
 const job={step:{action:'type',target:'输入框',value:'蓝色'},previous:[
  {action:'type',target:'输入框',value:'红色'},{action:'click',target:'红色'},{action:'click',target:'输入框'}]}
 assert.equal(pickerQuery(job,state),'红色')
 assert.equal(pickerQuery({...job,previous:[]},state),undefined)
 assert.equal(pickerQuery(job,{...state,editor:{...state.editor,box:[0,0,1,1]}}),undefined)
 controls.pop()
 assert.equal(pickerQuery(job,state),undefined)
})
