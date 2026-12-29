import {originFor,originSchema,originHelp} from './task-origin.mjs'
import {deferredIntent} from './scheduler/policy.mjs'
import { apply as registerPanelTool } from './index.mjs'
import { createEngine } from './engine.mjs'

export { name, inject, createTool } from './index.mjs'

// Keep DSH's embedded panel, attachments, flow and one-shot assist authorizations.
// Other operations use the same controllers as the stdio server.
export function apply(ctx) {
  registerPanelTool(ctx, { adapt: adaptTool })
}

export function adaptTool(ctx, board, native) {
  const engine = createEngine(undefined, { get: (key) => ctx.get(key) })
  const shared = engine.definition.inputSchema.properties
  const original = native.parameters.properties
  const operations = new Set(original.op.enum)
  const op = { type: 'string', enum: [...new Set([...operations, ...shared.op.enum])] }
  let owner,
    pending,
    browser = false

  async function stop() {
    const current = pending
    current?.abort()
    try {
      await engine.stop()
      await current?.done
    } finally {
      browser = false
      owner = undefined
    }
  }
  for (const event of ['agent/turn-stopping', 'agent/disposed']) {
    ctx.on(event, ({ agent }) => {
      if (agent === owner) return stop()
    })
  }
  ctx.effect(() => stop)

  return {
    ...native,
    description: originHelp+' '+native.description + ' ' + engine.definition.description,
    parameters: originSchema({ ...native.parameters, properties: { ...shared, ...original, op } }),
    async execute(args, exec) {
      const { agent, signal } = exec
      signal.throwIfAborted()
      if (!agent || (owner && owner !== agent)) throw Error('需要独占的 DSH Agent 会话')
      const origin=originFor(args,{required:true,expected:'dsh'})
      if (owner && args.op === 'stop') {
        await stop()
        return { stopped: true }
      }
      if (owner && args.op === 'status') return { active: true, embedded: true }
      if (operations.has(args.op) && !(args.op === 'local' && args.goal?.trim() && !args.spec && !deferredIntent(args.goal))) {
        if (owner) throw Error('请先结束已有任务')
        const {sourceAgent,...fields}=args
        const response=await native.execute(fields, exec)
        return origin?{...response,origin}:response
      }
      if (board.coop.turns.has(agent)) throw Error('协同任务只能使用已授权的 assist')
      if (native.isActive() || pending || (browser && args.op !== 'web')) throw Error('请先结束已有任务')
      if (
        (args.mode === 'control' || args.op === 'play' || args.op === 'web') &&
        ctx.get('cuaInputPreference')?.blocked.get()
      )
        throw Error('DSH 已禁止系统键鼠操作')
      owner = agent
      const request = (pending = new AbortController())
      const result = engine.call(args, AbortSignal.any([signal, request.signal]))
      request.done = result.catch(() => {})
      try {
        const data = await result
        browser = args.op === 'web'
        return data
      } catch (error) {
        if (args.op === 'web') {
          browser = false
          await engine.stop()
        }
        throw error
      } finally {
        pending = undefined
        if (!browser) owner = undefined
      }
    },
  }
}
