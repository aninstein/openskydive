import { boardTool, callBoard } from './board.mjs'
import {taskHelp,taskFields} from './scheduler/policy.mjs'
import pkgInfo from '../package.json' with { type: 'json' }
import { createInterface } from 'node:readline'
import { createEngine } from './engine.mjs'
import { cliBridge } from './bridge.mjs'

export async function serveMcp(input = process.stdin, output = process.stdout, engine = createEngine(cliBridge)) {
  const deferred={name:'openskydive_task',description:taskHelp,
    inputSchema:{type:'object',required:['command'],additionalProperties:false,properties:taskFields}}
  const pending = new Map()
  const write = (msg) => output.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n')
  let initialized = false
  async function handle(line) {
    let q
    try {
      q = JSON.parse(line)
    } catch {
      return write({ id: null, error: { code: -32700, message: 'Parse error' } })
    }
    const { id, method, params } = q ?? {}
    const fail = (code, message) => write({ id: id ?? null, error: { code, message } })
    if (q?.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'Invalid request')
    if (id == null) {
      if (method === 'notifications/cancelled') pending.get(params?.requestId)?.abort()
      return
    }
    const ok = (result) => write({ id, result })
    if (method === 'initialize') {
      initialized = true
      const versions = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05']
      return ok({
        protocolVersion: versions.includes(params?.protocolVersion) ? params.protocolVersion : versions[0],
        serverInfo: { name: 'openskydive', version: pkgInfo.version },
        capabilities: { tools: {} },
      })
    }
    if (method === 'ping') return ok({})
    if (!initialized) return fail(-32600, 'Initialize first')
    if (method === 'tools/list') return ok({ tools: [engine.definition, deferred, boardTool] })
    if (method !== 'tools/call') return fail(-32601, 'Method not found')
    if (![engine.definition.name,deferred.name,boardTool.name].includes(params?.name) || pending.has(id))
      return fail(-32602, 'Invalid tool or duplicate request')
    const controller = new AbortController()
    pending.set(id, controller)
    try {
      const result = params.name===boardTool.name ? await callBoard(params.arguments,controller.signal) : await engine.call(params.name===deferred.name?{...params.arguments,op:'task'}:params.arguments, controller.signal)
      ok({ content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result })
    } catch (e) {
      ok({ isError: true, content: [{ type: 'text', text: e.message }] })
    } finally {
      pending.delete(id)
    }
  }
  const lines = createInterface({ input })
  try {
    for await (const line of lines) void handle(line).catch(() => lines.close())
  } finally {
    for (const ctrl of pending.values()) ctrl.abort()
    await engine.stop()
  }
}
