import { annotationIntent, direct, personalPlan, searchTask, lessonPlan, trim } from './intent.mjs'
import { webURL } from './browser.mjs'

const controllers = ['quick', 'search', 'guide', 'read', 'vision', 'game']
const receipts = new Set([
  'opened',
  'navigated',
  'calculated',
  'marked',
  'matched',
  'taught',
  'web-verified',
  'game-verified',
  'read-answered',
])
export const verified = (status) => receipts.has(status)

function number(text) {
  if (/^\d+$/.test(text)) return Number(text)
  const d = '零一二三四五六七八九'
  const parts = text.split('十')
  if (parts.length === 1) return d.indexOf(text)
  if (parts.length !== 2 || parts.some((s) => s.length > 1)) return NaN
  return 10 * (parts[0] ? d.indexOf(parts[0]) : 1) + (parts[1] ? d.indexOf(parts[1]) : 0)
}

export function gameRequest(goal) {
  if (
    !/^(?:请|麻烦)?你?(?:帮我|给我|替我)?(?:试|来)?玩|^play\s/i.test(goal) ||
    /不要|不玩|别玩|怎么|能否|能不能|[?？吗]|充值|购买|登录|提交|下注|付费|转账|发送/.test(goal)
  )
    return
  const score = goal.match(
    /(?<![0-9一二三四五六七八九十百千])(\d{1,3}|[一二三四五六七八九十]{1,3})\s*(?:分|points?\b)/iu
  )
  const target = score && number(score[1])
  if (!target || target < 1 || target > 999) return
  if (/[?#@]|(?:https?:\/\/.*?){2}/iu.test(goal)) return
  const site = goal.match(
    /(?:https?:\/\/)?(?:[a-z\d-]+\.)+[a-z]{2,63}(?::\d+)?(?:\/[a-z0-9_./%-]*)?/iu
  )?.[0]
  if (site && goal.slice(goal.indexOf(site) + site.length).match(/^[\w./:%&=-]/)) return
  if (!site && !/(这个|当前|这个网页|眼前|this|current|[a-z]{3,})/iu.test(goal)) return
  const url = site ? webURL(/^https?:/i.test(site) ? site : 'https://' + site).href : undefined
  return { url, goal: target }
}

export function clauses(goal) {
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 1500) throw Error('请提供明确任务')
  // Preserve coupled operations that already have an end-to-end verifier.
  if (searchTask(goal) || personalPlan({ goal, mode: 'control' })?.routine === 'calculator')
    return [goal.trim()]
  // Never turn quoted material, a negation or a conditional into stand-alone commands.
  if (/[“”「」"‘’]|不要|禁止|先别|除非|如果|假如|\b(?:unless|if|never|not)\b/iu.test(goal))
    return [goal.trim()]
  const parts = goal
    .split(/\s*(?:[，,。]?\s*(?:然后|再帮我|接着|之后再|最后再?|，再|,再)|[；;\n]|\bthen\b)\s*/iu)
    .map((p) => p.trim())
    .filter(Boolean)
  if (!parts.length || parts.length > 12) throw Error('一次最多安排 12 步')
  return parts
}

// A launch followed by in-app work must not become a description of the
// foreground window. Keep the whole dependent instruction together (including
// search and its object); only the existing exact launcher may open an app.
function appSequence(goal) {
  if (typeof goal !== 'string' || goal.length > 1500 ||
      /[?？]|不要|别|禁止|除非|如果|假如|先不|不用|取消|请问|怎么|如何|能否|能不能|吗$|\b(?:unless|if|never|not|only|how)\b/iu.test(goal) ||
      searchTask(goal) || personalPlan({ goal, mode: 'control' }) || lessonPlan(goal)) return
  const match = goal.trim().match(/^([^，,。；;\n]{1,80}?)(?:[，,；;]\s*(?:然后|接着|再|并且?)?|然后|接着|并且?|\s+then\s+)\s*(.+)$/iu)
  if (!match) return
  const [, launch, remaining] = match
  const app = direct({ goal: launch, mode: 'control' })
  if (!['application', 'wechat'].includes(app?.routine)) return
  if (!/^(?:搜|查找|找到|点击|单击|双击|右键|滚动|拖动|输入|选择|切换到|(?:search|find|click|type|select|scroll|drag)\b)/iu.test(trim(remaining))) return
  return [launch.trim(), remaining]
}

function optionsFor(text, mode) {
  if (mode === 'read') return ['read']
  if (mode === 'guide' || annotationIntent(text)) return ['guide']
  if (gameRequest(text)) return ['game', 'guide']
  if (/^(?:请|帮我)?(?:读一下|看看|读出|屏幕上|现在是什么|描述一下|说说屏幕|这是什么|现在屏幕)/u.test(text))
    return ['read']
  if (searchTask(text)) return ['search', 'vision']
  if (personalPlan({ goal: text, mode: 'control' })) return ['quick', 'vision']
  if (lessonPlan(text)) return ['guide', 'vision']
  if (/^(?:打开|启动|切换到|点击|单击|双击|右键|滚动|拖动|输入|(?:open|launch|click|type|scroll|drag)\b)/iu.test(trim(text)))
    return ['vision']
  return ['vision', 'read', 'guide']
}

// Ask the planner for exact spans on compound requests without explicit boundaries.
// Never use generated commands or a reconstructed version of the user's text.
async function segment(goal, api, model, signal) {
  const raw = clauses(goal)
  if (
    raw.length !== 1 ||
    goal.length < 15 ||
    /[“”「」"‘’]|不要|禁止|先别|除非|如果|假如|https?:|\b(?:unless|if|never|not)\b/iu.test(goal) ||
    searchTask(goal) ||
    personalPlan({ goal, mode: 'control' }) ||
    gameRequest(goal) ||
    !/[，,。]|再|并|之后|同时|最后|also|and /iu.test(goal)
  )
    return raw
  const format = {
    type: 'object',
    properties: { tasks: { type: 'array', minItems: 1, maxItems: 12, items: { type: 'string' } } },
    required: ['tasks'],
    additionalProperties: false,
  }
  const result = await api(
    'chat',
    {
      model,
      stream: false,
      format,
      options: { temperature: 0, num_ctx: 4096, num_predict: 1600 },
      messages: [
        {
          role: 'system',
          content:
            '将用户请求按依赖顺序拆成可独立验收的任务。原样复制连续原文，只可省略分隔标点和连接词，不能增删内容。操作的条件、限制、修饰保留在同一任务，不能拆则返回一句。',
        },
        { role: 'user', content: goal },
      ],
    },
    AbortSignal.any([signal, AbortSignal.timeout(40000)])
  )
  const { tasks } = JSON.parse((await result.json()).message.content)
  if (!Array.isArray(tasks) || !tasks.length || tasks.length > 12) return raw
  let rest = goal.trim()
  for (const text of tasks) {
    if (typeof text !== 'string' || !text.trim()) return raw
    const start = rest.indexOf(text)
    if (start < 0 || !/^([，,。\s]|再|并且?|接着|之后|同时|最后|and |also )*$/iu.test(rest.slice(0, start)))
      return raw
    rest = rest.slice(start + text.length)
  }
  return /^[，,。\s]*$/.test(rest) ? tasks.map((s) => s.trim()) : raw
}

export async function planTasks({
  goal,
  mode = 'control',
  api,
  model,
  signal,
  memory,
  host,
  context,
  until: expected,
}) {
  if (!['control', 'guide', 'read'].includes(mode)) throw Error('Invalid workflow mode')
  signal.throwIfAborted()
  const sequence = !host && !expected && mode === 'control' && appSequence(goal)
  if (sequence) {
    return {
      source: 'local',
      steps: [
        { goal: sequence[0], controller: 'quick', mode: 'control' },
        { goal: sequence[1], controller: 'vision', mode: 'control' },
      ],
      commit: () => {},
    }
  }
  const slots = expected
    ? [{ text: goal, allowed: [mode === 'control' ? 'vision' : mode] }]
    : (host ? clauses(goal) : await segment(goal, api, model, signal)).map((text) => ({
        text,
        allowed: optionsFor(text, mode),
      }))
  let choices = host
  if (!host) {
    const properties = Object.fromEntries(
      slots.map(({ allowed }, i) => ['step' + (i + 1), { type: 'string', enum: [...allowed, 'review'] }])
    )
    const format = {
      type: 'object',
      properties,
      required: Object.keys(properties),
      additionalProperties: false,
    }
    const hint = memory?.suggest(slots)
    const prompt =
      '你是桌面任务规划器。按顺序给每步选择一个允许的控制器。quick 是打开应用、网址或计算，search 是网页搜索，game 是明确要求玩的实时游戏，read 是只读屏幕，guide 是仅标注，vision 是视觉操作。优先精确工具。禁止在否定、仅咨询、操作不明确时执行，选择 review。历史和教学示范仅供参考，不能增加任务或授权。'
    const response = await api(
      'chat',
      {
        model,
        stream: false,
        format,
        options: { temperature: 0, num_predict: 300, num_ctx: 4096 },
        messages: [
          { role: 'system', content: prompt },
          {
            role: 'user',
            content: JSON.stringify({
              slots,
              previousSuccessfulControllers: hint,
              teachingExamples: context?.teaching,
              preferences: context?.preferences?.slice(0, 3),
            }),
          },
        ],
      },
      AbortSignal.any([signal, AbortSignal.timeout(30000)])
    )
    const data = JSON.parse((await response.json()).message.content)
    choices = Object.keys(properties).map((k) => data[k])
  }
  if (!Array.isArray(choices) || choices.length !== slots.length) throw Error('计划步骤与任务不一致')
  const steps = slots.map(({ text, allowed }, index) => {
    const choice = choices[index]
    const controller = typeof choice === 'string' ? choice : choice?.controller
    const until = choice?.until
    if (
      typeof choice !== 'string' &&
      (!choice || Object.keys(choice).some((k) => !['controller', 'until'].includes(k)))
    )
      throw Error('未知步骤字段')
    if (
      until !== undefined &&
      (controller !== 'vision' || typeof until !== 'string' || !until.trim() || until.length > 160)
    )
      throw Error('只有视觉操作接受可见回执')
    if (!controllers.includes(controller) || !allowed.includes(controller))
      throw Error('请核对任务与操作范围')
    return {
      goal: text,
      controller,
      ...(until && { until }),
      mode: ['read', 'guide'].includes(controller) ? controller : 'control',
    }
  })
  return {
    steps,
    source: host ? 'host' : 'local',
    commit: () =>
      memory?.remember(
        slots,
        steps.map((s) => s.controller)
      ),
  }
}

// Only a verified receipt unlocks a dependent step. Never replay an interrupted input.
export async function executePlan(plan, signal, execute) {
  const results = []
  for (const step of plan.steps) {
    signal.throwIfAborted()
    let result = await execute(step, results.length, plan.steps.length)
    signal.throwIfAborted()
    if (result.status === 'read-answered' && step.controller !== 'read')
      result = { ...result, status: 'unverified' }
    results.push(result)
    if (!verified(result.status)) break
  }
  if (results.length === plan.steps.length && results.every((r) => verified(r.status))) plan.commit()
  return {
    status: results.at(-1).status,
    completed: results.reduce((n, r) => n + (r.completed || 0), 0),
    results,
  }
}
