// Real, time-spaced regression runs against a checkout. The agent is a separate client.
// node scripts/soak-producer.mjs PRIVATE_OUTPUT [minutes=120] [intervalMinutes=5]
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { appendFileSync, renameSync, writeFileSync, mkdirSync, existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
const out = resolve(process.argv[2])
const duration = Number(process.argv[3] ?? 120) * 60000
const interval = Number(process.argv[4] ?? 5) * 60000
if (!(duration >= interval && interval >= 1000)) throw Error('Invalid sampling period')
process.umask(0o077)
mkdirSync(out, { recursive: true })
const state = { id: randomUUID(), started: Date.now(), revision: 0, state: 'running', failures: 0, requests: 0 }
function save() {
  writeFileSync(join(out, 'state.tmp'), JSON.stringify(state))
  renameSync(join(out, 'state.tmp'), join(out, 'state.json'))
}
const server = createServer((req, res) => {
  if (req.method !== 'GET' || req.url !== '/' + state.id) return res.writeHead(404).end()
  state.requests++
  res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(state))
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
state.port = server.address().port
save()
for (let target = 0; ; target = Math.min(duration, target + interval)) {
  await sleep(Math.max(0, state.started + target - Date.now()))
  const start = Date.now()
  const files = ['tasks', 'workflow', 'cooperate', 'trace']
  if (existsSync('tests/scheduler.test.mjs')) files.push('scheduler')
  const test = spawn(
    process.execPath,
    ['--test', '--test-reporter=tap', ...files.map((f) => 'tests/' + f + '.test.mjs')],
    {
      env: { ...process.env, HOME: out },
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 120000,
    },
  )
  let data = ''
  for (const pipe of [test.stdout, test.stderr]) pipe.on('data', (b) => (data += b))
  const [code] = await once(test, 'close')
  const passed = Number(data.match(/^# pass (\d+)/m)?.[1] || 0)
  if (code !== 0 || !passed) state.failures++
  state.revision++
  state.passed = (state.passed || 0) + passed
  writeFileSync(join(out, 'run-' + state.revision + '.tap'), data)
  appendFileSync(
    join(out, 'samples.jsonl'),
    JSON.stringify({ start, stop: Date.now(), code, passed, revision: state.revision, requests: state.requests }) +
      '\n',
  )
  if (target === duration) {
    state.state = state.failures ? 'failed' : 'succeeded'
    state.ended = Date.now()
  }
  save()
  console.log(state)
  if (state.ended) break
}
await sleep(300000)
server.close()
