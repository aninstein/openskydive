import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { join, resolve } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
const root = resolve(process.argv[2] ?? '../openskydive-desktop/bin/OpenSkydive Desktop.app', 'Contents')
const home = await mkdtemp(join(tmpdir(), 'openskydive-smoke-'))
const child = spawn(join(root, 'Helpers/node'), ['--no-warnings', join(root, 'Resources/worker.mjs')], {
  env: { ...process.env, HOME: home },
  stdio: ['pipe', 'pipe', 'inherit'],
})
const output = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
const timeout = setTimeout(() => child.kill(), 180000)
const send = (c) => child.stdin.write(JSON.stringify(c) + '\n')
async function until(test) {
  while (true) {
    const { value, done } = await output.next()
    if (done) throw Error('Worker exited before next expected event')
    const v = JSON.parse(value)
    if (v.error || v.personal?.warning) throw Error(v.error || v.personal.warning)
    if (v.harness?.message && !v.harness.busy) console.log(v.harness.message)
    if (test(v)) return v
  }
}
try {
  send({ op: 'ready' })
  const state = await until((v) => v.harness && !v.harness.busy && v.harness.message)
  assert.match(state.harness.message, /试推理通过/)
  assert.equal(state.harness.models.filter((m) => m.ready).length, 1)
  send({ op: 'remember', text: '我喜欢简短的中文回复', pinned: true })
  await until((v) => v.personal?.memories.length === 1)
  send({ op: 'ask', text: '请计算 128 × 36' })
  const used = await until((v) => v.used)
  assert.equal(used.used.length, 1)
  const result = await until((v) => v.personal?.messages.at(-1)?.role === 'assistant' && !v.personal.status)
  console.log('Agent:', result.personal.messages.at(-1).text.slice(0, 120))
  assert.match(result.personal.messages.at(-1).text, /4,?608/)
  send({ op: 'ask', text: '把这部分沉淀成 skills' })
  const draft = await until((v) => v.draft)
  send({ op: 'skillCreate', text: draft.draft })
  await until((v) => v.harness?.skills[0]?.name.startsWith('self-evolving-'))
  send({
    op: 'environment',
    action: 'disk',
    profile: { kind: 'mac', id: 'mac', name: 'Local', account: 'local' },
  })
  const receipt = await until((v) =>
    v.jobs?.some((j) => j.execution && !['running', 'queued'].includes(j.state)),
  )
  const run = receipt.jobs.at(-1)
  assert.equal(run.state, 'done', run.answer)
  assert.ok(run.answer.includes('%') && run.trace.some((e) => e.phase === 'host'))
  send({ op: 'ask', text: '把这部分沉淀成 skills' })
  const capture = await until((v) => v.draft)
  assert.match(capture.draft, /self-evolving-disk-/)
  assert.equal(capture.task, run.id)
  assert.ok(!capture.draft.includes('localhost'))
  console.log('Passed fresh install, model, memory, chat, local Ansible, task trace and skill capture')
} finally {
  clearTimeout(timeout)
  child.stdin.end()
  if (child.exitCode === null && !child.signalCode) await new Promise((r) => child.once('close', r))
  await rm(home, { recursive: true, force: true })
}
