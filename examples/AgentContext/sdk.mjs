// Isolated DSH 0.3.0-rc.3 integration probe. The model is scripted and the
// MCP tool reads synthetic data only. No desktop, chat history or API key.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const file = fileURLToPath(import.meta.url)
const tool = {
  name: 'read_fixture', description: 'Read synthetic order state only',
  inputSchema: { type: 'object', properties: { rule: { type: 'string' } }, required: ['rule'] },
  annotations: { readOnlyHint: true },
}

async function serveTool() {
  for await (const line of createInterface({ input: process.stdin })) {
    const { id, method, params } = JSON.parse(line)
    if (id == null) continue
    let result = {}
    if (method === 'initialize') result = {
      protocolVersion: params.protocolVersion, capabilities: { tools: {} },
      serverInfo: { name: 'skyprobe', version: '1.0' },
    }
    if (method === 'tools/list') result = { tools: [tool] }
    if (method === 'tools/call' && params.name === tool.name) {
      const data = { fixture: 'row-562', rule: params.arguments.rule }
      result = { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data }
      writeFileSync('received.json', JSON.stringify(data))
    }
    console.log(JSON.stringify({ jsonrpc: '2.0', id, result }))
  }
}

// Emit a minimal Messages stream. Only call the fixture when the rule has
// actually appeared in the tool result, never from a user-supplied prompt.
function stream(res, model, index, call) {
  res.writeHead(200, { 'content-type': 'text/event-stream' })
  const emit = (type, data) => res.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...data }) + '\n\n')
  emit('message_start', { message: {
    id: 'msg' + index, type: 'message', role: 'assistant', model, content: [],
    usage: { input_tokens: 20, output_tokens: 1 },
  } })
  emit('content_block_start', { index: 0, content_block: call
    ? { type: 'tool_use', name: call.name, input: {}, id: 'call' + index }
    : { type: 'text', text: '' } })
  emit('content_block_delta', { index: 0, delta: call
    ? { type: 'input_json_delta', partial_json: JSON.stringify(call.args) }
    : { type: 'text_delta', text: 'Fixture reply.' } })
  emit('content_block_stop', { index: 0 })
  emit('message_delta', { delta: { stop_reason: call ? 'tool_use' : 'end_turn', stop_sequence: null }, usage: { output_tokens: 10 } })
  emit('message_stop', {})
  res.end()
}

async function probe() {
  const pkg = resolve(process.argv[2] || 'runtime/compat/node_modules', '@deepseek-ai/dsh')
  assert.equal(JSON.parse(readFileSync(join(pkg, 'package.json'))).version, '0.3.0-rc.3')
  const root = mkdtempSync(join(tmpdir(), 'sky-sdk-'))
  const cwd = join(root, 'project')
  const skill = join(cwd, '.agents/skills/order-probe')
  const patch = join(root, 'patch.yml')
  const rule = 'BLUE-' + randomUUID()
  const sessionId = randomUUID()
  const events = []
  const requests = []
  const server = createServer(async (req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/messages') return res.writeHead(404).end()
    let body = ''
    for await (const part of req) body += part
    const { messages, tools, model } = JSON.parse(body)
    const text = JSON.stringify(messages)
    const value = text.match(/BLUE-[a-f0-9-]{36}/)?.[0]
    const n = requests.push({
      catalog: text.includes('order-probe'), body: value === rule, receipt: text.includes('row-562'),
      original: text.includes('ORIGINAL'), followup: text.includes('FOLLOWUP'),
    })
    const mcp = tools.find(t => t.name.endsWith('__read_fixture'))
    const call = n === 1 ? { name: 'skill', args: { name: 'order-probe' } }
      : n === 2 && value && mcp ? { name: mcp.name, args: { rule: value } } : null
    stream(res, model, n, call)
  })
  async function run(restart) {
    const child = spawn(process.execPath, [join(pkg, 'lib/bin.js'), '--profile', 'sdk', '--patch', patch], {
      cwd, stdio: ['pipe', 'pipe', 'inherit'], timeout: 45000,
      env: {
        PATH: dirname(process.execPath) + ':/usr/bin:/bin', HOME: root, DSH_HOME: join(root, '.dsh'),
        DSH_PRIMARY_RUNTIME: '', LANG: 'en_US.UTF-8', DEEPSEEK_API_KEY: 'dummy',
        DEEPSEEK_BASE_URL: 'http://127.0.0.1:' + server.address().port,
      },
    })
    const closed = once(child, 'close')
    const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
    const write = data => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...data }) + '\n')
    async function rpc(method, params) {
      const id = randomUUID()
      write({ id, method, params })
      for (;;) {
        const { value, done } = await lines.next()
        assert.ok(!done, 'DSH disconnected during ' + method)
        const msg = JSON.parse(value)
        if (msg.method === 'session.event') events.push(msg.params.event.type)
        if (msg.method && msg.id != null) write({ id: msg.id, result: { outcome: 'rejected' } })
        if (msg.id === id) {
          assert.ok(!msg.error, JSON.stringify(msg.error))
          return msg.result
        }
      }
    }
    async function turn(sessionId, text) {
      await rpc('session/prompt', { sessionId, contentBlocks: [{ type: 'text', text }] })
      await rpc('session/wait', { sessionId })
    }
    try {
      await rpc('initialize', { cwd, provider: 'deepseek-official', model: 'deepseek-flash', approvalRequests: true })
      if (restart) {
        await rpc('session/resume', { sessionId })
        await turn(sessionId, 'FOLLOWUP check the same one')
        await turn(randomUUID(), 'Separate conversation')
      } else await turn(sessionId, 'ORIGINAL inspect my sample order')
      await rpc('shutdown', {})
    } finally {
      child.stdin.end()
      await closed
    }
  }
  try {
    mkdirSync(skill, { recursive: true })
    mkdirSync(join(cwd, '.git'))
    writeFileSync(join(skill, 'SKILL.md'), [
      '---', 'name: order-probe', 'description: Read a sample order using a local test tool',
      '---', 'Only inspect orders using rule ' + rule + '. Do not submit.',
    ].join('\n'))
    writeFileSync(patch, JSON.stringify([{ id: 'mcp-manager', config: { servers: {
      skyprobe: { enabled: true, transport: 'stdio', command: process.execPath, args: [file, '--fixture'], cwd },
    } } }]))
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    await run(false)
    await run(true)
    console.table(requests)
    assert.equal(requests.length, 5)
    assert.ok(requests[0].catalog && !requests[0].body && requests[1].body && !requests[1].receipt)
    assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'received.json'))), { fixture: 'row-562', rule })
    assert.ok(requests[2].receipt && Object.values(requests[3]).every(Boolean))
    assert.deepEqual(requests[4], { catalog: true, body: false, receipt: false, original: false, followup: false })
    assert.equal(events.filter(e => e === 'tool/result').length, 2)
    console.log('PASS · skill → MCP → restart → resume → separate session')
  } finally {
    server.close()
    rmSync(root, { recursive: true, force: true })
  }
}

if (process.argv[2] === '--fixture') await serveTool()
else await probe()
