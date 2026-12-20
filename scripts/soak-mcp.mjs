// Open one genuine stdio MCP process per invocation. Use an isolated scheduler
// directory and the same workspace for registration and later receipt delivery.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
const [op, input, expected] = process.argv.slice(2)
assert.ok(process.env.OPENSKYDIVE_SCHEDULER_DIR, 'Use an isolated scheduler directory')
assert.ok(
  input && ['start', 'status', 'finish'].includes(op),
  'Use start SPEC_FILE, status ID or finish ID PASS_COUNT',
)
const child = spawn(process.execPath, [fileURLToPath(new URL('../src/cli.mjs', import.meta.url)), 'mcp'], {
  stdio: ['pipe', 'pipe', 'inherit'],
})
const done = once(child, 'close')
const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
let id = 0
async function rpc(method, params) {
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, id: ++id, params }) + '\n')
  const result = JSON.parse((await lines.next()).value)
  assert.equal(result.id, id)
  assert.ok(!result.error && !result.result.isError, result.error?.message || result.result?.content?.[0]?.text)
  return result.result
}
async function task(command, spec) {
  return (await rpc('tools/call', { name: 'openskydive_task', arguments: { command, spec } })).structuredContent
}
try {
  await rpc('initialize', {
    protocolVersion: '2025-11-25',
    capabilities: {},
    clientInfo: { name: 'regression', version: '1' },
  })
  child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
  if (op === 'start') {
    const result = await task('auto', JSON.parse(readFileSync(input)))
    assert.ok(result.taskId)
    console.log(JSON.stringify(result))
  } else {
    const status = await task('status', { taskId: input })
    console.log(JSON.stringify(status))
    if (op === 'finish') {
      assert.equal(status.state, 'ready')
      assert.equal(status.resumeMode, 'notify_only')
      assert.equal(status.outcome, 'succeeded')
      assert.equal(status.receipt.fields.passed, Number(expected))
      assert.equal(status.receipt.fields.failures, 0)
      const { lease, dispatchId } = await task('claim', { taskId: input })
      assert.equal(dispatchId, status.dispatchId)
      const result = await task('ack', { taskId: input, lease })
      assert.equal(result.state, 'delivered')
      console.log(JSON.stringify(result))
    }
  }
} finally {
  child.stdin.end()
  await done
}
