// NAVIGATION_TEST=model bash scripts/display-test/run.sh for local inference.
// Use NAVIGATION_TEST=1 for a deterministic first decision. Both use native input.
import { mkdtempSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { withPlanner } from '../../src/visual-model.mjs'
import { ready } from '../../src/ollama.mjs'
import { selectedModel } from '../../src/models.mjs'
import { runLocal } from '../../src/local.mjs'
import { inventory } from '../../src/navigation-store.mjs'
import { Bridge, executable } from '../../src/bridge.mjs'
import assert from 'node:assert/strict'

const home = mkdtempSync(join(dirname(process.argv[2]), 'navigation-'))
const log = () => readFileSync(process.argv[2], 'utf8')
const windowID = Number(log().match(/fixture 1 (\d+)/)[1])
const bridge = new Bridge(executable, ['--service', '--immediate'])
const send = (req) => bridge.send({ ...req, ocr: false, image: false }, AbortSignal.timeout(10000))
let calls = 0,
  state
const api = async (...args) => {
  calls++
  if (process.env.NAVIGATION_TEST==='model') {
    assert.ok(ready())
    console.log('Local inference',selectedModel())
    return withPlanner(AbortSignal.timeout(45000),async plan=>{
      const response=await plan(...args)
      return new Response(await response.arrayBuffer())
    })
  }
  return Response.json({ message: { content: JSON.stringify({ kind: 'click', target: '设置' }) }, done: true })
}
function guard() {
  assert.equal(state.bundle, 'test.opensky.fixture')
  assert.equal(state.windowID, windowID)
}
try {
  state = await send({ op: 'start', mode: 'control', local: true, display: '1', goal: '打开设置' })
  for (let i = 0; i < 2; i++) {
    guard()
    console.log('target', state.controls.find((c) => c.text === '设置')?.at)
    const result = await runLocal(
      api,
      async (req) => {
        if (req.op === 'learn') return send(req)
        if (req.op === 'start') return state
        if (req.op === 'act') {
          guard()
          const button = state.controls.find((c) => c.text === '设置' && c.role === 'AXButton')
          const [a] = req.actions
          assert.equal(a.kind, 'click')
          assert.deepEqual([a.x, a.y], button.at)
        }
        state = await send(req.op === 'observe' ? { ...req, display: '1' } : req).catch((e) => {
          console.error(e.message)
          throw e
        })
        return state
      },
      {
        mode: 'control',
        goal: '打开设置',
        until: '偏好设置',
        rounds: 1,
        navigation: { home, channel: 'host' },
      },
      new AbortController().signal,
    )
    console.log(result.status, result.route, calls, inventory(home).local)
    assert.equal(result.status, 'matched')
    assert.equal(inventory(home).local.personal, 1)
    assert.equal(calls, 1)
    guard()
    if (i === 0) {
      const [x, y] = state.controls.find((c) => c.text === '重置样本').at
      state = await send({ op: 'act', actions: [{ kind: 'click', x, y }], frame: state.frame })
    } else assert.equal(result.route, 'navigation-local')
  }
  assert.equal(log().match(/settings opened/g)?.length, 2)
} finally {
  await bridge.stop()
}
