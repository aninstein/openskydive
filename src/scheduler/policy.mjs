// Promotion is a decision about a blocked step, not the complexity of the goal.
// Only a registered source may prove the result. Model estimates are hints.
export const terminal = new Set(['succeeded', 'failed', 'cancelled', 'timed_out', 'delivered'])
const yes = ['success', 'succeeded', 'completed', 'done', 'passed', 'finished']
const no = ['failure', 'failed', 'cancelled', 'canceled', 'error', 'rejected']
const pending = ['pending', 'queued', 'running', 'processing', 'accepted', 'in_progress', 'building', 'scheduled']
export function outcome(state, spec = {}) {
  if (typeof state !== 'string') return
  const value = state.toLowerCase()
  if ((spec.failure ?? no).includes(value)) return 'failed'
  if ((spec.success ?? yes).includes(value)) return 'succeeded'
}

export function timerIntent(text) {
  if (typeof text !== 'string' || /[?“”"'？]|不要|取消|如何|怎么|示例|解释|代码|don't|example|explain/i.test(text))
    return
  const match = text
    .trim()
    .match(
      /^(?:请|帮我|请帮我)?(?:在)?(\d+)\s*(秒|分钟|小时|天)(?:之)?后(?:提醒我|通知我|再检查|再看看)(.{0,180})$/u,
    )
  if (match)
    return { type: 'after', seconds: Number(match[1]) * { 秒: 1, 分钟: 60, 小时: 3600, 天: 86400 }[match[2]] }
  const en = text.trim().match(/^remind me in (\d+) (seconds?|minutes?|hours?|days?)\b/i)
  if (en)
    return { type: 'after', seconds: Number(en[1]) * { s: 1, m: 60, h: 3600, d: 86400 }[en[2][0].toLowerCase()] }
}

export function sourcesFor(spec) {
  if (spec.sources !== undefined) return spec.sources
  if (spec.resource?.connector) return [{ type: 'poll' }]
  const timer = timerIntent(spec.goal)
  return timer ? [timer] : []
}

// Quoted content is not an instruction. A question about the current state
// or a hypothetical should never inherit a nearby pending operation.
function requestOnly(text) {
  if (!text) return false
  const goal = text.replace(/[“「"'‘][^”」"'’]*[”」"'’]/gu, '').trim()
  if (!goal) return true
  if (
    /(?:翻译|改写|举例|写.{0,8}(?:文档|教程|代码)|不用管|无需等待|不必等|自行接管)|\b(?:translate|rewrite|documentation|example|no need to wait)\b/iu.test(
      goal,
    )
  )
    return true
  if (
    /^(?:请|请问|帮我)?(?:如何|怎么|怎样|为什么|假如|假设|如果.{0,60}(?:会|吗|怎么|如何))|^(?:what if|how (?:do|can|to))/iu.test(
      goal,
    )
  )
    return true
  if (/^(?:请|帮我|请帮我)?(?:解释|介绍|说明)|^(?:please )?explain\b/iu.test(goal)) return true
  if (
    /(?:后再|之后|直到|持续|等到|完成后|结束后|再提醒|until|when (?:it|the)|once (?:it|the)|wait for)/iu.test(goal)
  )
    return false
  return /解释|\bexplain\b|^(?:请|帮我)?(?:列出|查询|查看|显示|告知|只(?:看|查|需要))|(?:当前|现在|进度|状态).{0,12}[吗呢？?]|^(?:just check|list |show |what |is |check the current)/iu.test(
    goal,
  )
}

// Route explicit monitoring requests before entering a foreground desktop
// controller. A match is not permission to register a wait.
export function deferredIntent(text) {
  if (timerIntent(text)) return true
  if (typeof text !== 'string' || requestOnly(text)) return false
  return /(?:等|跟踪|监控|盯|持续检查|轮询).{0,60}(?:构建|编译|流水线|回归|作业|请求|导出|任务|报告|[A-Z]+\d+).{0,60}(?:完成|结束|成功|失败|结果|状态|跑完|通知|告诉)|(?:wait for|monitor|track).{0,60}(?:build|pipeline|regression|request|job|export|[A-Z]+\d+)\b/iu.test(
    text,
  )
}

export function decide(spec, explicit = false) {
  const o = spec.observation ?? {}
  const state = String(o.state ?? '').toLowerCase()
  const sources = sourcesFor(spec)
  const reply = (decision, reason) => ({ decision, reason })
  if (
    !explicit &&
    /不要(?:继续)?(?:等|轮询|监控)|(?:暂停|停止|取消).{0,20}(?:监控|等待|追踪|跟踪|轮询)|\b(?:do not|don't|stop|cancel|pause) (?:wait|monitor|poll|track)/i.test(
      spec.goal ?? '',
    )
  )
    return reply('stop', 'explicit-stop')
  if (o.cancelled || o.paused || o.takeover || o.stopped) return reply('stop', 'user-control')
  if (o.unknownWrite || o.needsApproval || o.unauthorized || [401, 403].includes(o.httpStatus))
    return reply('review', 'authority-or-effect-unknown')
  if (o.resourceId && o.resourceId !== spec.resource?.id) return reply('review', 'different-resource')
  if (o.httpStatus !== 202 && outcome(state, spec)) return reply('verify', 'already-terminal')
  if (o.interactive || o.activeInput) return reply('continue', 'foreground-interaction')
  if (!explicit && requestOnly(spec.goal)) return reply('continue', 'no-monitoring-intent')
  if (!Array.isArray(sources)) throw Error('Expected sources')
  const timed = sources.some((s) => ['after', 'at', 'cron', 'interval'].includes(s.type))
  const blocked = pending.includes(state) || o.httpStatus === 202 || o.blocked === true
  if (!sources.length)
    return blocked ||
      deferredIntent(spec.goal) ||
      /(?:持续监控|等.{0,20}(?:结束|完成|成功)后|每隔|定时检查|wait for .* to finish)/i.test(spec.goal ?? '')
      ? reply('needs_source', 'no-verifiable-wake-source')
      : reply('continue', 'no-wait-condition')
  if (explicit) return reply('wait', 'explicit-wait')
  if (timed) return reply('wait', 'requested-time')
  if (o.httpStatus === 202 && !spec.resource?.id && !o.subscribed)
    return reply('needs_source', 'missing-operation-id')
  if (o.httpStatus === 202 && spec.resource?.id) return reply('wait', 'accepted-operation')
  if (o.subscribed && sources.some((s) => s.type === 'event')) return reply('wait', 'subscribed-dependency')
  if (!blocked) return reply('inspect', 'obtain-current-receipt')
  const budget = Math.min(30, Math.max(0, (o.remainingSec ?? 60) - 5))
  if (budget === 0 || o.retryAfterSec > budget || o.etaSec > budget || o.elapsedSec >= budget)
    return reply('wait', 'inline-budget')
  if (o.unchanged >= 2 && o.elapsedSec >= 5) return reply('wait', 'repeated-pending')
  if (o.background === true || o.exclusiveResource === true) return reply('wait', 'release-executor')
  return reply('inline', 'short-bounded-check')
}

export const taskHelp =
  'For deferred work use op=task, command=auto with spec={goal,resource:{id,connector},observation:{state,httpStatus,etaSec},sources:[{type:"poll"}]}. Use only a registered connector. Pass spec.intent=local for optional on-device intent classification. Set spec.resume=agent for original-host continuation or local for a read-only local assessment. Or sources:[{type:"after",seconds:60}] or [{type:"event",source,topic,key}]. Use command=decide to preview, status/check/pause/resume/cancel with spec={taskId}. Use schedule for cron/interval. Use plan with ordered steps and requires for independent branches. No credentials. Read resumeMode. Stop desktop first. Never repeat a possibly submitted write.'
export const taskFields = {
  command: {
    type: 'string',
    enum: [
      'decide',
      'auto',
      'wait',
      'plan',
      'list',
      'status',
      'check',
      'pause',
      'resume',
      'cancel',
      'history',
      'emit',
      'schedule',
      'edit',
      'preview',
      'connectors',
      'claim',
      'ack',
      'renew',
    ],
  },
  spec: {
    type: 'object',
    description:
      'Task spec, event or {taskId}. Times are ISO 8601 with offset. resume="agent" requests a follow-up. No executable commands.',
  },
}
