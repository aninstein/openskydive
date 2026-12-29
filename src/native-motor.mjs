// The upstream runner owns timing, action parsing, history and stopping.
// This transport binds one model chunk to one observed macOS frame.
import { randomUUID } from 'node:crypto'
import {liveMotor} from './live-config.mjs'
import { annotationIntent, lessonPlan } from './intent.mjs'
import { transferRequest } from './displays.mjs'
import { requestsMessage } from './message.mjs'
import { inputAllowed } from './navigation-keys.mjs'
import { matched } from './actions.mjs'
import { packet } from './motor-loop.mjs'
import { notPosted, usableFrame } from './reobserve.mjs'

// The selected motor model owns the whole local action sequence. Explicit
// workflows, lessons and bound sends keep their own receipts and scopes.
export function nativeMotorJob(job) {
  return !!job.goal?.trim() && !job.dockOnly && job.mode==='control' && job.model===liveMotor &&
    !job.remote && !job.host && !job.controller && !job.boundTransaction && !job.atomic &&
    !job.shortcut && !job.duplex && !job.allowMessage && !job.conversationAnchor &&
    !job.lessonReference && !lessonPlan(job.goal) && !annotationIntent(job.goal) &&
    !transferRequest(job) && !requestsMessage(job.goal)
}

function describe(chunk, held) {
  if (!chunk) return 'blocked'
  if (held && !chunk.keys.some(keys => keys.length) && !chunk.dx.some(Boolean) &&
      !chunk.dy.some(Boolean) && !chunk.wheel.some(Boolean)) return 'release'
  if (chunk.mode === 'click_align') return 'click'
  if (chunk.mode.startsWith('drag_')) return 'drag'
  if (chunk.keys.some(keys => keys.length)) return 'key'
  if (chunk.wheel.some(Boolean)) return 'scroll'
  if (chunk.dx.some(Boolean) || chunk.dy.some(Boolean)) return 'move'
  return held ? 'release' : 'wait'
}

export function allowedMotorChunk(goal, chunk) {
  const mouse = ['LMB','RMB','MMB']
  const keys = chunk.keys.flat()
  return (inputAllowed(goal,'key') || keys.every(k => mouse.includes(k))) &&
    (inputAllowed(goal,'move') || (!keys.some(k => mouse.includes(k)) &&
      ![...chunk.dx,...chunk.dy,...chunk.wheel].some(Boolean)))
}

export async function runNativeMotor(api, send, options, signal, progress = () => {}) {
  const { goal, model, until, rounds = 8, trace = () => {}, turn, motorRecord, onAnswer } = options
  if (!api?.runMotor) throw Error('当前引擎无法运行动作模型')
  const capture = { image: true, ocr: !!until }
  let state = await send({ op: 'start', goal, mode: 'control', local: true, nativeMotor: true,
    realtime: true, video: options.video !== false, ...capture })
  if (!state.nativeMotor) throw Error('请更新并重新启动本机鼠键执行器')
  const { displayID, width, height } = state
  const ready = previous => usableFrame(state, { displayID, previous }) && state.nativeMotor &&
    width === state.width && height === state.height && packet(state)
  let completed = 0, step = 0, held = false, status
  const stop = reason => { status = reason; return { stop: true } }
  try {
    if (state.obsolete && !state.takeover && !state.interrupted && state.userCorrection === undefined)
      state = await send({ op: 'observe', ...capture })
    if (!ready()) return { status: 'no-screen', completed }
    const alreadyVisible = until && matched(state, until)
    const start = performance.now()
    const result = await api.runMotor({ ...packet(state), goal, nativeMotor: true, limit: rounds, seconds: 120 },
      async ({ chunk, inferenceMs, frames, cachedTokens = 0 }) => {
        signal.throwIfAborted()
        const action = describe(chunk, held)
        const commandID = randomUUID()
        const event = { model, step: ++step, action, inferenceMs, frames, cachedTokens,
          elapsedMs: Math.round(performance.now() - start), status: 'not-posted' }
        trace('plan', { commandID, step })
        trace.decision?.({ commandID, kind: action, motor: event })
        const began = performance.now()
        const { frame, cursor } = state
        try {
          const current = turn?.()
          if (current?.aborted && current.reason !== 'sceneChanged') return stop('interrupted')
          let ack = !current?.aborted && !!chunk
          if (!ack || action === 'wait') {
            if (held) {
              if (!chunk || !(await send({ op: 'motorReset' })).released) return stop('interrupted')
              held = false
            }
            state = await send({ op: 'observe', ...capture })
          } else {
            if (!allowedMotorChunk(goal, chunk)) return stop('input-blocked')
            trace('act', { commandID, action, step })
            state = await send({ op: 'act', ...capture, frame, commandID, motorOrigin: cursor,
              motorChunk: chunk, actions: [{ kind: 'motor' }] })
            if (state.stale && !held && !state.takeover && notPosted(state)) {
              trace('repair', { step, stale: true })
              state = await send({ op: 'observe', ...capture })
              ack = false
            } else {
              if (state.dispatch === 'complete' && state.completed === 1) {
                event.status = 'dispatched'
                progress(++completed, action)
              } else if (state.dispatch !== 'none') event.status = 'unknown'
              trace('verify', { commandID, step, completed, dispatch: state.dispatch, release: state.release,
                commandRev: state.commandRev, timing: state.timing, interrupted: !!state.interrupted,
                takeover: !!state.takeover, partialInput: !!state.partialInput, observeError: !!state.observeError })
              if (state.obsolete && state.release !== 'held' && state.completed === 1 &&
                  usableFrame({ ...state, obsolete: false }, { displayID, previous: frame })) {
                const fresh = await send({ op: 'observe', ...capture })
                state = { ...fresh, completed: state.completed, dispatch: state.dispatch, release: state.release }
              }
              if (!usableFrame(state, { displayID, previous: frame }) || state.completed !== 1 ||
                  !['complete','none'].includes(state.dispatch)) return stop('interrupted')
              held = state.release === 'held'
              if (held !== !!chunk.keys.at(-1).length) return stop('interrupted')
            }
          }
          if (!ready(frame)) return stop('interrupted')
          if (completed && !held && until && !alreadyVisible && matched(state, until)) return stop('matched')
          return { ...packet(state), ack }
        } finally {
          event.dispatchMs = Math.round(performance.now() - began)
          motorRecord?.(event)
          if (process.env.OPENSKYDIVE_MOTOR_METRICS === '1') console.error(JSON.stringify({ motor: event }))
        }
      }, signal)
    status ??= ['time_limit', 'step_limit'].includes(result.reason) ? 'step-limit' :
      ['model_idle', 'model_done'].includes(result.reason) ? (completed ? 'action-issued' : 'no-progress') : 'interrupted'
    const answer = status === 'action-issued' ? `9B 已派发 ${completed} 组鼠键动作，任务结果尚未核实。` : undefined
    if (answer) onAnswer?.(answer)
    return { status, completed }
  } finally {
    if (!signal.aborted && !(await send({ op: 'motorRelease' })).released) throw Error('鼠键释放未确认')
  }
}
