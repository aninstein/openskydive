import test from 'node:test'
import assert from 'node:assert/strict'
import { clauses, planTasks, executePlan, gameRequest } from '../src/workflow.mjs'
import { liveGame } from '../src/live-game.mjs'
import { nextTrial, playGame } from '../src/motion-auto.mjs'
import { calibrate, image, readScore } from '../src/motion-vision.mjs'
const signal = new AbortController().signal
const task = { goal: '打开计算器，然后打开备忘录，接着标出新建按钮', mode: 'control', signal }
const reply = (data) => Response.json({ message: { content: JSON.stringify(data) } })
test('host plans cannot add an action, raise permission or execute quoted text', async () => {
  assert.equal(clauses('标出“打开然后发送”按钮').length, 1)
  assert.equal(clauses('如果找到，然后打开计算器').length, 1)
  await assert.rejects(planTasks({ ...task, host: ['quick', 'quick', 'vision'] }))
  await assert.rejects(planTasks({ ...task, host: ['quick'] }))
  await assert.rejects(planTasks({ ...task, host: ['quick', 'quick', 'guide'], mode: 'guide' }))
  const plan = await planTasks({ ...task, host: ['quick', 'quick', 'guide'] })
  assert.equal(plan.source, 'host')
  const abort = new AbortController()
  await assert.rejects(
    executePlan(plan, abort.signal, async () => {
      abort.abort()
      return { status: 'opened' }
    }),
    { name: 'AbortError' }
  )
})
test('spoken scores and public page references require a clear instruction', async () => {
  assert.deepEqual(gameRequest('帮我玩这个网页游戏拿到十分'), { url: undefined, goal: 10 })
  assert.deepEqual(gameRequest('玩 https://example.org/ 目标二十五分'), {
    url: 'https://example.org/',
    goal: 25,
  })
  for (const goal of [
    '不要玩这个游戏拿到10分',
    '请问怎么玩这个游戏拿到10分',
    '玩这个游戏',
    '玩这个游戏得分10分吗',
  ])
    assert.equal(gameRequest(goal), undefined)
  await assert.rejects(playGame({ url: 'https://example.com', goal: 10, color: '#ff22dd' }))
  const result = await liveGame(
    { goal: '玩这个游戏拿到十分', request: async () => ({ url: 'https://example.org/' }) },
    async (opts) => {
      assert.deepEqual(opts, { url: 'https://example.org/', goal: 10 })
      return { goal: 10, trials: [{}], best: null, reached: false }
    }
  )
  assert.equal(result.status, 'game-review')
})
test('automatic calibration handles a different scene, rejects ungrounded boxes and adapts after misses', async () => {
  const frame = { width: 200, height: 120, data: Buffer.alloc(200 * 120 * 3, 200) }
  for (let y = 48; y < 60; y++)
    for (let x = 30; x < 40; x++) frame.data.set([30, 66, 164], 3 * (y * 200 + x))
  const screen = { scene: [0, 0, 1000, 1000], player: [150, 400, 200, 500], ready: true, impulse: 'down' }
  const plan = { mode: 'level', scroll: 'right' }
  const config = calibrate(frame, screen, plan)
  assert.equal(config.color, '#1e42a4')
  assert.equal(config.direction, 1)
  assert.throws(() => calibrate(frame, { ...screen, player: [200, 2, 300, 70] }, plan))
  const trial = { status: 'duration', seconds: 30, lead: 18, score: 5 }
  const next = nextTrial([trial], 10)
  assert(next.seconds > 30 && next.lead > 18)
  assert(nextTrial([trial, { ...next, score: 3 }], 10).lead < 18)
  assert.equal(
    await readScore({ api: async () => reply({ finished: false, score: 60 }), signal }, image(frame)),
    null
  )
})
test('spoken sequencing, compound search and explicit visual receipts are preserved', async () => {
  assert.deepEqual(clauses('打开计算器，再打开备忘录，最后标出搜索框'), [
    '打开计算器',
    '打开备忘录',
    '标出搜索框',
  ])
  assert.equal(
    clauses('用 Chrome 打开 example.org，搜索 atlas，然后打开第一条搜索结果，边操作边讲解。').length,
    1
  )
  const r = await planTasks({
    goal: '点击筛选，然后标出结果',
    signal,
    host: [{ controller: 'vision', until: '筛选结果' }, 'guide'],
  })
  assert.equal(r.steps[0].until, '筛选结果')
  await assert.rejects(planTasks({ goal: '点击筛选', signal, host: [{ controller: 'vision', x: 100 }] }))
  await assert.rejects(
    planTasks({ goal: '打开计算器', signal, host: [{ controller: 'quick', until: 'anything' }] })
  )
  assert(!gameRequest('玩 https://example.org/foo?token=secret 目标10分'))
  assert(!gameRequest('玩这个游戏拿到1000分'))
})
const atom=(action,target,expected=target,value='')=>({action,target,value,expected})
const response=(...tasks)=>reply({success:'目标已实现',tasks})

test('reject invalid planner commands and unrelated apps rather than implicitly executing a fallback',async()=>{
  const goal='请在这里查看项目列表，打开备忘录'
  for(const tasks of [['打开微信','删除项目'],[atom('open','微信')],[atom('type','输入框','已填写','虚构的内容')]]){
    await assert.rejects(planTasks({goal,signal,api:async()=>response(...tasks)}))
  }
})

test('an explicit app launch precedes in-app work and does not consume its goal', async () => {

  for (const [launch, remaining] of [
    ['帮我打开备忘录', '搜会议记录，点击第一条'],
    ['启动日历', '点击今天按钮'],
    ['打开邮件', '搜索“项目进度”'],
    ['打开飞书', '搜联系人，给他发你好'],
  ]) {
    const goal = launch + '，' + remaining
    const app=launch.replace(/^(?:帮我)?(?:打开|启动)/,'')
    const api=async(_,body)=>{
      assert.equal(JSON.parse(body.messages[1].content).user_request,goal)
      return response(atom('open',app),atom('click','搜索框'))
    }
    const plan = await planTasks({ goal, signal, api })
    assert.deepEqual(plan.steps.map(s=>s.controller),['quick','vision'])
    const seen = []
    const run = await executePlan(plan, signal, async (step) => {
      seen.push(step.goal)
      return seen.length === 1 ? { status: 'opened', completed: 1 } : { status: 'read-answered' }
    })
    assert.deepEqual(seen, ['打开'+app,'点击搜索框'])
    assert.equal(run.status, 'unverified')
    const failed = await executePlan(plan, signal, async () => ({ status: 'open-failed' }))
    assert.equal(failed.results.length, 1)
  }
})
test('read-only modes, questions, negated commands and explicit receipts retain their limits', async () => {
  const goal = '打开备忘录，点击新建按钮'
  for (const mode of ['read', 'guide']) {
    const plan = await planTasks({ goal, signal, mode, api: async () => response(atom(mode,goal)) })
    assert.equal(plan.steps[0].mode, mode)
  }
  for (const text of ['不要' + goal, '如果' + goal, goal + '吗？', '请解释“' + goal + '”']) {
    const plan = await planTasks({ goal:text,signal,api:async(_,body)=>{
      assert.equal(JSON.parse(body.messages[1].content).user_request,text)
      return response(atom('clarify','请明确目标'))
    }})
    assert.equal(plan.steps[0].controller,'clarify')
  }
  await assert.rejects(planTasks({ goal, signal, host: ['read'] }))
  const expected = await planTasks({goal,signal,until:'新建完成',api:async()=>response(atom('open','备忘录'),atom('click','新建'))})
  assert.equal(expected.steps.length,2)
  assert.equal(expected.steps[1].until,'新建完成')
  await assert.rejects(planTasks({goal,mode:'read',signal,api:async()=>response(atom('click','新建'))}))
})

test('a continuous utterance binds the second instruction to the verified application',async()=>{
  const {runLocal}=await import('../src/local.mjs')
  const plan=await planTasks({goal:'打开备忘录搜索会议记录',signal,api:async()=>response(atom('open','备忘录'),atom('type','搜索框','搜索结果','会议记录'))})
  assert.deepEqual(plan.steps.map(s=>s.goal),['打开备忘录','点击搜索框','在搜索框输入“会议记录”'])
  const requests=[]
  const outcome=await runLocal(()=>assert.fail('do not plan on a different app'),async request=>{
    requests.push(request.op)
    return {frame:'1',bundle:'org.example.other'}
  },{...plan.steps[1],requiredBundle:'org.example.notes'},signal)
  assert.equal(outcome.status,'focus-changed')
  assert.deepEqual(requests,['start'])
})

test('local memory is advisory at segmentation and cannot create new goals', async()=>{
  const goal='请在这里查看项目列表，打开备忘录'
  const notes=['打开日历']
  const calls=[]
  let preview
  const api=async(_,body)=>{
    calls.push(JSON.parse(body.messages[1].content))
    return response(atom('read','项目列表'),atom('open','备忘录'))
  }
  const plan=await planTasks({goal,signal,api,context:{notes},onCandidates:(steps,count)=>{preview={steps,count}}})
  assert.equal(calls.length,1)
  assert.equal(calls[0].user_request,goal)
  assert.deepEqual(calls[0].referenceOnly,notes)
  assert.deepEqual(preview,{steps:plan.steps,count:1})
  assert.deepEqual(plan.steps.map(s=>s.goal),['读出项目列表','打开备忘录'])
})

test('speech without punctuation keeps every launch, protected content stays intact',async()=>{
  const {launchSteps}=await import('../src/workflow.mjs')
  const goal='打开飞书再打开日历再打开访达然后再打开谷歌浏览器'
  const parts=['打开飞书','打开日历','打开访达','打开谷歌浏览器']
  assert.deepEqual(launchSteps(goal),parts)
  assert.deepEqual(clauses(goal),parts)
  for(const input of ['不要打开飞书再打开日历','输入“打开飞书再打开日历”','打开飞书再打开日历吗？','如果打开飞书再打开日历','打开访达再打开下载目录'])
    assert.equal(launchSteps(input),undefined)
  const plan=await planTasks({goal,signal,api:async(_,body)=>{
    assert.equal(JSON.parse(body.messages[1].content).user_request,goal)
    return response(...parts.map(part=>atom('open',part.slice(2))))
  }})
  assert.deepEqual(plan.steps.map(s=>s.goal),parts)
})
