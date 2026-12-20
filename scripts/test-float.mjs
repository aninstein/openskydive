// Exercise the packaged service's control pipe without granting screen/input access.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { executable } from '../src/bridge.mjs'

const binary = process.argv[2] ? resolve(process.argv[2]) : executable
const home = await mkdtemp(join(tmpdir(), 'sky-float-'))
const helper = spawn(binary, ['--service'], {
  env: { HOME: home, CFFIXED_USER_HOME: home, PATH: '/usr/bin:/bin' },
  stdio: ['pipe', 'pipe', 'inherit'],
})
const closed = once(helper, 'close')
const deadline = setTimeout(() => helper.kill(), 12000)
const stream = createInterface({ input: helper.stdout })[Symbol.asyncIterator]()
function send(value) {
  helper.stdin.write(JSON.stringify(value) + '\n')
}
async function event() {
  const { value, done } = await stream.next()
  assert.ok(!done, 'unexpected service exit')
  const data = JSON.parse(value)
  assert.ok(!data.error, data.error)
  assert.ok(data.event, 'a hidden control message completed the pending session')
  return data
}
try {
  const panel = {
    x: 600, top: 600, speed: 1, expanded: false, recording: false, review: true,
    recognitionRate: 2, autoSend: false, hidden: true, ball: false,
  }
  // External screenshot sharing still needs consent, even with a connected panel.
  send({ op: 'start', mode: 'guide', goal: "等待屏幕共享授权", image: true, panel })
  const state = await event()
  assert.equal(state.mode, 'state')
  assert.equal(state.panel.review, false)
  assert.equal(state.panel.hidden, true)
  assert.equal(state.panel.autoSend, false)
  assert.equal(state.panel.recognitionRate, 2)
  assert.equal((await event()).event, 'panelPaused')
  send({ op: 'panel', mode: 'resume' })
  send({ op: 'panel', mode: 'hide' })
  assert.equal((await event()).event, 'panelPaused')
  console.log('Hidden helper kept authorization pending, preserved preferences and ignored resume')
} finally {
  helper.stdin.end()
  await closed
  clearTimeout(deadline)
  await rm(home, { recursive: true, force: true })
}
