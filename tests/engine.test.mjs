import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, writeFileSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { createEngine } from '../src/engine.mjs'
import { install, cli } from '../src/install.mjs'
import { downloadWeights, verifyWeights, installed, weights, weightInfo } from '../src/weights.mjs'

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'sky-engine-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  return dir
}

test('host questions invalidate the current frame and keep context local', async () => {
  const calls = []
  const { call } = createEngine(() => {
    const { promise: closed, resolve: stop } = Promise.withResolvers()
    return {
      closed,
      stop,
      async send(request) {
        calls.push(request)
        if (request.op === 'hostQuestion') return { answer: 'Blue' }
        return {
          frame: String(calls.length),
          mode: calls.findLast((c) => c.op === 'start').mode,
          width: 1280,
          height: 720,
          controls: ['Details', 'Delete', 'Order', 'Order'].map((text, i) => ({
            text,
            at: [100 + 100 * i, 100],
          })),
          completed: request.actions?.length ?? 0,
        }
      },
    }
  })
  const start = await call({ op: 'start', goal: 'Inspect', source: 'skill v1', context: 'blue' })
  assert.equal(start.source, 'skill v1')
  assert.equal(calls[0].context, undefined)
  const action = (kind, frame = '1', target = 'Details') =>
    call({ op: 'act', frame, actions: [{ kind, target }] })
  await assert.rejects(action('click'))
  await assert.rejects(call({ op: 'ask', question: '密码？' }))
  assert.equal((await call({ op: 'ask', question: 'Which color?', options: ['Blue'] })).answer, 'Blue')
  await assert.rejects(action('mark'), /Stale/)
  await call({ op: 'observe' })
  await assert.rejects(action('mark', '3', 'Order'), /同名/)
  assert.equal((await action('mark', '3')).dispatched, 1)
  assert.deepEqual(calls.at(-1).actions, [{ kind: 'mark', x: 100, y: 100 }])
  await call({ op: 'stop' })
  await assert.rejects(call({ op: 'observe' }))
  await call({ op: 'start', mode: 'control', goal: 'Inspect' })
  await assert.rejects(action('click', '5', 'Delete'), /接管/)
  await call({ op: 'stop' })
})

test('agent registration is project scoped, repeatable and preserves conflicts', (t) => {
  for (const host of ['claude', 'codex', 'opencode', 'dsh', 'trae']) {
    const root = temp(t)
    const plan = install(host, root, true)
    assert.deepEqual(readdirSync(root), [])
    install(host, root)
    assert.ok(existsSync(plan.skill))
    const before = readFileSync(plan.config, 'utf8')
    assert.match(before, /openskydive|cli.mjs/)
    install(host, root)
    assert.equal(readFileSync(plan.config, 'utf8'), before)
    writeFileSync(plan.skill, 'user skill')
    assert.throws(() => install(host, root))
    assert.equal(readFileSync(plan.skill, 'utf8'), 'user skill')
  }
})

test('clean home lists seven ranked downloads, no installed models and only one default', (t) => {
  const cwd = temp(t)
  const run = (...args) =>
    JSON.parse(execFileSync(process.execPath, [cli, ...args], { cwd, env: { ...process.env, HOME: cwd } }))
  const info = run('models', 'list')
  assert.deepEqual(info.installed, [])
  assert.ok(!info.available.some((m) => m.id === 'openskydive-9b'))
  assert.deepEqual(info.available.filter((m) => m.recommended).map((m) => m.id), ['openskydive-9b-preview'])
  assert.equal(info.selected, 'qwen3-vl:4b-instruct')
  assert.deepEqual(
    info.available.slice(0, 7).map((x) => x.id),
    [
      'swooplet-omni-2b',
      'dexter-1-0.8b',
      'openskydive-9b-preview',
      'holo-3.1-0.8b',
      'ui-tars-1.5-7b',
      'northcua-nano-9b',
      'valen-decision-1.5-0.8b',
    ],
  )
  for (const w of weights) {
    assert.match(w.revision, /^[a-f0-9]{40}$/)
    assert.ok(weightInfo(w.id).files.some(([name]) => /\.(gguf|safetensors)$/.test(name)))
    for (const [name, size, digest] of weightInfo(w.id).files) {
      assert.ok(!name.includes('..') && !name.startsWith('/') && size > 0)
      assert.match(digest, /^[a-f0-9]{40}([a-f0-9]{24})?$/)
    }
  }
  const plan = run('install', '--codex', '--dry-run')
  assert.equal(plan.defaultModel, info.selected)
  assert.ok(plan.download)
  assert.deepEqual(readdirSync(cwd), [])
})

test('failed or truncated downloads never count and a verified reinstall recovers', async (t) => {
  const root = temp(t)
  const path = join(root, 'revision')
  const data = 'ok'
  const entry = {
    name: 'test',
    repo: 'test/model',
    revision: 'revision',
    files: [
      [
        'README.md',
        2,
        createHash('sha1')
          .update('blob 2\0' + data)
          .digest('hex'),
      ],
      ['nested/model', 2, createHash('sha256').update(data).digest('hex')],
    ],
  }
  const load = (second, signal = new AbortController().signal) =>
    downloadWeights(
      entry,
      signal,
      () => {},
      path,
      async (url) => new Response(url.endsWith('model') ? second : data),
    )
  await assert.rejects(load('no'), /校验/)
  await assert.rejects(load('ok', AbortSignal.abort()))
  assert.deepEqual(readdirSync(root), [])
  await load(data)
  assert.equal(installed(entry, path), true)
  writeFileSync(join(path, 'nested/model'), 'no')
  await assert.rejects(
    verifyWeights(entry, new AbortController().signal, () => {}, path),
    /校验/,
  )
  assert.equal(installed(entry, path), false)
  await load(data)
  writeFileSync(join(path, 'nested/model'), '')
  assert.equal(installed(entry, path), false)
  await load(data)
  assert.equal(installed(entry, path), true)
})

test('CLI transport keeps the same run across processes and closes on stop', { timeout: 10000 }, async (t) => {
  const { fork } = await import('node:child_process')
  const { once } = await import('node:events')
  const { runCommand } = await import('../src/daemon.mjs')
  const file = join(temp(t), 'server.mjs')
  writeFileSync(
    file,
    `import {daemon} from '${new URL('../src/daemon.mjs', import.meta.url)}'
    import {randomUUID} from 'node:crypto'
    const run=randomUUID()
    await daemon({async call({op}){return {run,op}},async stop(){}})`,
  )
  const child = fork(file, [], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] })
  t.after(() => {
    if (child.exitCode === null) child.kill()
  })
  const closed = once(child, 'exit')
  child.send({ op: 'start' })
  const [
    {
      value: { run },
    },
  ] = await once(child, 'message')
  child.disconnect()
  assert.deepEqual(await runCommand(run, { op: 'observe' }), { run, op: 'observe' })
  await assert.rejects(runCommand(run, { op: 'local' }))
  await runCommand(run, { op: 'stop' })
  await closed
  await assert.rejects(runCommand(run, { op: 'observe' }))
})

test('named actions require a unique control and native review support for sensitive buttons', async () => {
  const actions = []
  const engine = createEngine(() => {
    const {promise:closed,resolve:stop} = Promise.withResolvers()
    return {closed,stop,async send(req) {
      if (req.actions) actions.push(...req.actions)
      return {mode:'control',frame:'current',width:1600,height:1000,sensitiveReview:true,
        controls:[
          {role:'AXRadioButton',text:'效果',at:[568,286]},
          {role:'AXRadioButton',text:'开发者',at:[568,552]},
          {role:'AXButton',text:'删除',at:[100,100]},
          {role:'AXButton',text:'高级',at:[200,200]},
          {role:'AXButton',text:'高级',at:[500,500]},
        ],ocr:[{text:'效果',at:[522,286]},{text:'Send',at:[800,800]}]}
    }}
  })
  for (const field of ['submitted','sensitiveReview','immediate','review']) {
    await assert.rejects(engine.call({op:'start',mode:'control',goal:'检查设置',[field]:true}),/Invalid field/)
  }
  await engine.call({op:'start',mode:'control',goal:'检查设置'})
  const click = target => engine.call({op:'act',frame:'current',actions:[{kind:'click',target}]})
  try {
    await assert.rejects(click('高级'),/同名/)
    await assert.rejects(click('Send'),/接管/)
    await click('效果')
    await click('开发者')
    await click('删除')
    assert.deepEqual(actions,[{kind:'click',x:568,y:286},{kind:'click',x:568,y:552},{kind:'click',x:100,y:100}])
  } finally { await engine.stop() }
})
