import test from 'node:test'
import assert from 'node:assert/strict'
import {
  cpSync,
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { runLocal } from '../src/local.mjs'
import { inventory } from '../src/navigation-store.mjs'
import { startNavigation } from '../src/navigation-learning.mjs'
import { validateLibrary } from '../src/navigation-library.mjs'
import { approve, checkLibrary, checkPayload, compile } from '../scripts/navigation-library.mjs'

function folder(t) {
  const path = mkdtempSync(join(tmpdir(), 'sky-navigation-'))
  t.after(() => rmSync(path, { recursive: true, force: true }))
  return path
}
const db = (home) => join(home, '.openskydive/strategies/navigation.sqlite')
const signal = new AbortController().signal
const button = (text, x = 12) => ({ text, at: [x, 40], role: 'AXButton' })
function frame(controls, props = {}) {
  return {
    frame: '1',
    mode: 'control',
    displayID: 2,
    windowID: 1,
    bundle: 'com.google.Chrome',
    width: 800,
    height: 900,
    keyboard: { system: 'macOS', version: '1', focus: 'AXWebArea', layout: 'us', bindings: [] },
    controls,
    ...props,
  }
}
async function visit(
  home,
  {
    label = '设置',
    goal = '打开设置',
    until = '偏好设置',
    channel = 'host',
    layout = 'us',
    bundle,
    menu = false,
    x = 12,
    after = {},
    missing = false,
    key = false,
    source,
    context,
    run = runLocal,
  } = {},
) {
  const before = frame([button(menu ? '菜单' : label, x)])
  if (bundle) before.bundle = bundle
  before.keyboard.layout = layout
  if (key) before.keyboard.bindings = [{ source: 'menu', command: 'settings', key: ',', modifiers: ['cmd'] }]
  const actions = []
  let calls = 0
  const api = async () => {
    const target = menu && !calls ? '菜单' : label
    calls++
    return Response.json({ message: { content: JSON.stringify({ kind: 'click', target }) }, done: true })
  }
  const send = async (req) => {
    if (req.op === 'start' || req.op === 'observe') return before
    assert.equal(req.op, 'act')
    actions.push(req.actions[0])
    const end = !menu || actions.length === 2
    const controls = end
      ? [{ role: 'AXHeading', text: missing ? '其他' : until, at: [24, 90] }]
      : [button(label, 37)]
    return { ...before, controls, completed: 1, frame: String(1 + actions.length), ...after }
  }
  const result = await run(
    api,
    send,
    { goal, until, mode: 'control', source, context, rounds: 2, navigation: { home, channel, bundled: run !== runLocal } },
    signal,
  )
  return { result, actions, calls }
}

test('learn, deduplicate synonyms, verify in two environments, approve, reuse in fresh package', async (t) => {
  const home = folder(t)
  const base = folder(t)
  mkdirSync(join(base, 'resources'))
  writeFileSync(join(base, 'resources/navigation-reviewed.json'), '[]\n')
  cpSync('src', join(base, 'src'), { recursive: true })
  const first = await visit(home)
  assert.equal(first.result.status, 'matched')
  assert.equal(first.calls, 1)
  const second = await visit(home, { goal: '显示偏好设置', x: 110 })
  assert.equal(second.calls, 0)
  assert.equal(second.actions[0].x, 110)
  assert.equal(second.result.route, 'navigation-local')
  assert.equal(statSync(db(home)).mode & 0o777, 0o600)
  let { candidates } = inventory(home)
  assert.equal(candidates.length, 1)
  assert.equal(candidates[0].eligible, false)
  await assert.rejects(approve(candidates[0].id, base, home))
  await visit(home, { layout: 'de' })
  await visit(home, { layout: 'de' })
  const [item] = inventory(home).candidates
  assert.equal(item.eligible, true)
  assert.equal(item.wins, 4)
  await approve(item.id, base, home)
  await approve(item.id, base, home)
  checkLibrary(base)
  checkPayload(join(base, 'src'))
  const fresh = folder(t)
  const { runLocal: run } = await import(pathToFileURL(join(base, 'src/local.mjs')))
  const packaged = await visit(fresh, { run, layout: 'new-layout' })
  assert.equal(packaged.result.route, 'navigation-official')
  assert.equal(packaged.calls, 0)
  assert.equal((await visit(fresh, { run, missing: true })).result.status, 'unverified')
  assert.equal((await visit(fresh, { run })).calls, 1)
  writeFileSync(join(base, 'src/navigation-library.json'), '[]\n')
  assert.throws(() => checkLibrary(base))
})
test('private labels, host source, unknown apps and actual key bindings stay local', async (t) => {
  const home = folder(t)
  const privateTask = { goal: '打开「我的合同」', label: '我的合同', until: '我的合同详情' }
  await visit(home, privateTask)
  assert.equal((await visit(home, privateTask)).calls, 0)
  await visit(home, { source: 'internal project' })
  await visit(home, { bundle: 'io.private.tool' })
  await visit(home, { key: true })
  assert.deepEqual(inventory(home).local, { personal: 3, environment: 1, blocked: 0 })
  assert.equal(inventory(home).candidates.length, 0)
  assert.doesNotMatch(readFileSync(db(home), 'utf8'), /我的合同|internal project|io.private.tool|cmd|AXWebArea/)
})
test('two-step navigation requires new intermediate and final receipts, then suspends on failure', async (t) => {
  const home = folder(t)
  await visit(home, { menu: true })
  const second = await visit(home, { menu: true })
  assert.equal(second.calls, 0)
  assert.equal(second.result.verified, 2)
  assert.deepEqual(
    second.actions.map((a) => a.x),
    [12, 37],
  )
  const failure = await visit(home, { menu: true, missing: true })
  assert.equal(failure.result.status, 'unverified')
  assert.equal(failure.calls, 0)
  assert.equal(failure.actions.length, 2)
  assert.equal(inventory(home).local.blocked, 1)
  assert.equal((await visit(home, { menu: true })).calls, 2)
  assert.equal(inventory(home).candidates[0].eligible, false)
})
test('never learns from failed, interrupted, preexisting, private, remote, guide or disabled runs', async (t) => {
  const home = folder(t)
  for (const after of [
    { windowID: 3 },
    { displayID: 9 },
    { bundle: 'org.other.app' },
    { stale: true },
    { frame: '1' },
    { partialInput: true },
    { userCorrection: 'new' },
    { interrupted: true },
  ])
    await visit(home, { after })
  await visit(home, { missing: true })
  const args = { goal: '打开设置', mode: 'control', navigation: { home, channel: 'test' } }
  for (const extra of [
    { mode: 'guide' },
    { remote: true },
    { goal: '打开发送' },
    { goal: '打开设置然后删除' },
    { goal: '只用鼠标打开设置' },
  ])
    assert.equal(startNavigation({ ...args, ...extra }, frame([button('设置')])), undefined)
  assert.equal(startNavigation(args, frame([{ role: 'AXHeading', text: '设置' }])), undefined)
  for (const flag of ['OPENSKYDIVE_NO_LOG', 'OPENSKYDIVE_NO_MEMORY']) {
    const old = process.env[flag]
    try {
      process.env[flag] = '1'
      await visit(home)
    } finally {
      if (old === undefined) delete process.env[flag]
      else process.env[flag] = old
    }
  }
  assert.equal(existsSync(db(home)), false)
})
test('global requires two supported apps and never exports a custom token or raw evidence', async (t) => {
  const home = folder(t)
  for (const bundle of ['com.google.Chrome', 'com.apple.Safari']) {
    await visit(home, { bundle })
    await visit(home, { bundle })
  }
  const global = inventory(home).candidates.find((c) => c.route.app === '*')
  assert.ok(global.eligible)
  const plan = global.route
  assert.throws(() => validateLibrary([plan, plan]))
  for (const extra of [
    { app: 'io.secret.project' },
    { command: 'delete' },
    { steps: ['internal name', 'settings'] },
    { x: 71 },
  ])
    assert.throws(() => validateLibrary([{ ...plan, ...extra }]))
  assert.throws(() => compile([{ ...global, environments: 1 }]))
  const dir = folder(t)
  for (const file of ['SelfTest.swift','simulator.test.mjs','display-test','fixtures']) {
    const path = folder(t)
    writeFileSync(join(path, file), 'sample')
    assert.throws(() => checkPayload(path), /Test material/)
  }
  writeFileSync(join(dir, 'cache.bin'), 'SQLite format 3\0')
  assert.throws(() => checkPayload(dir))
})

test('menu, settings and appearance must each expose the next destination', async (t) => {
  const home = folder(t)
  const options = {
    goal: '打开外观',
    mode: 'control',
    until: 'Appearance',
    navigation: { home, channel: 'panel', bundled:false },
  }
  for (const repeat of [false, true]) {
    const steps = ['菜单', '设置', '外观']
    let sent = 0,
      planned = 0
    const api = async () => {
      const target = steps[planned++]
      return Response.json({ message: { content: JSON.stringify({ kind: 'click', target }) }, done: true })
    }
    const result = await runLocal(
      api,
      async (req) => {
        if (req.op === 'act') sent++
        const next = steps[sent]
        return frame(next ? [button(next)] : [{ role: 'AXHeading', text: 'Appearance', at: [30, 20] }], {
          frame: String(sent + 1),
          completed: sent ? 1 : 0,
        })
      },
      options,
      signal,
    )
    assert.equal(result.status, 'matched')
    assert.equal(sent, 3)
    assert.equal(planned, repeat ? 0 : 3)
  }
  assert.deepEqual(inventory(home).candidates[0].route.steps, ['menu', 'settings', 'appearance'])
})

test('explicit host clicks can teach locally but cannot count as planner evidence', async (t) => {
  const home = folder(t)
  const previous = process.env.HOME
  process.env.HOME = home
  t.after(() => {
    process.env.HOME = previous
  })
  const { createTool } = await import('../src/index.mjs')
  const { promise: closed, resolve: stop } = Promise.withResolvers()
  const ctx = { on() {}, effect() {}, get() {} }
  const agent = {}
  const tool = createTool(ctx, () => ({
    closed,
    stop,
    send: async (req) =>
      req.op === 'start'
        ? frame([button('设置')])
        : frame([{ role: 'AXHeading', text: '偏好设置', at: [80, 50] }], { frame: '2', completed: 1 }),
  }))
  const call = (args) => tool.execute(args, { agent, signal, navigationChannel: 'host' })
  await call({ op: 'start', goal: '打开设置', mode: 'control', until: '偏好设置' })
  await call({ op: 'act', frame: '1', actions: [{ kind: 'click', target: '设置' }] })
  await call({ op: 'stop' })
  const repeat = await visit(home)
  assert.equal(repeat.calls, 0)
  assert.equal(inventory(home).candidates[0].environments, 0)
})

test('ambiguous controls, unsafe storage and source changes do not replay', async (t) => {
  const home = folder(t)
  await visit(home)
  const args = { goal: '打开设置', mode: 'control', navigation: { home, channel: 'host' } }
  const ambiguous = startNavigation(args, frame([button('设置'), button('设置', 200)]))
  assert.equal(await ambiguous.replay({ turn: () => undefined, rounds: 2, signal }), undefined)
  assert.equal((await visit(home, { source: 'second' })).calls, 1)
  const other = folder(t)
  mkdirSync(join(other, '.openskydive'), { mode: 0o755 })
  assert.equal((await visit(other)).result.status, 'matched')
  assert.equal(existsSync(db(other)), false)
})

test('verified menu bindings are reused only for the same shortcut and keyboard', t => {
  const home = folder(t)
  const options = { goal: '打开下载内容', mode: 'control', navigation: { home, channel: 'cli' } }
  const binding = (key, layout = 'us') => {
    const scene = frame([], { bundle: 'test.opensky.fixture' })
    scene.keyboard.layout = layout
    return startNavigation(options, scene, { action: { command:'downloads', key, modifiers:['cmd'] } })
  }
  assert.equal(binding('j').reused, false)
  binding('j').shortcut('matched')
  assert.equal(binding('j').reused, true)
  assert.equal(binding('u').reused, false)
  assert.equal(binding('j', 'fr').reused, false)
})
