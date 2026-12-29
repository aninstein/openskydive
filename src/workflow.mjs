import {atomicPlan} from './atomic-plan.mjs'
import { annotationIntent, direct, personalPlan, searchTask, lessonPlan, trim } from './intent.mjs'
import { webURL } from './browser.mjs'

const controllers = ['quick', 'search', 'guide', 'read', 'vision', 'game']
const receipts = new Set([
  'opened',
  'message-visible',
  'draft-verified',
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

// Some dictation engines omit punctuation on a series of verbs. Only
// separate bare 再 when *every* span is independently an exact launch.
export function launchSteps(goal) {
  if(typeof goal!=='string'||goal.length>1500||/[“”「」"‘’？?]/u.test(goal))return
  const parts=goal.trim().split(/\s*(?:[，,。]?\s*(?:然后再?|再帮我|接着|之后再|最后再?|再(?=\s*(?:打开|启动|切换到)))|[；;\n]|\bthen\b)\s*/iu)
  if(parts.length<2)return
  if(parts.every(text=>['application','wechat','iterm'].includes(direct({goal:text,mode:'control'})?.routine)))return parts
}

// Compatibility adapter for callers supplying a parallel controllers array.
export function clauses(goal) {
  if (typeof goal !== 'string' || !goal.trim() || goal.length > 1500) throw Error('请提供明确任务')
  // Preserve coupled operations that already have an end-to-end verifier.
  if (searchTask(goal) || personalPlan({ goal, mode: 'control' })?.routine === 'calculator')
    return [goal.trim()]
  // Never turn quoted material, a negation or a conditional into stand-alone commands.
  if (/[“”「」"‘’]|不要|禁止|先别|除非|如果|假如|\b(?:unless|if|never|not)\b/iu.test(goal))
    return [goal.trim()]
  const launches=launchSteps(goal)
  if(launches)return launches
  const parts = goal
    .split(/\s*(?:[，,。]?\s*(?:然后|再帮我|接着|之后再|最后再?|，再|,再)|[；;\n]|\bthen\b)\s*/iu)
    .map((p) => p.trim())
    .filter(Boolean)
  if (!parts.length) throw Error('请提供明确任务')
  return parts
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

export async function planTasks({
  goal,
  mode = 'control',
  api,
  model,
  signal,
  revision,
  host,
  context,
  until: expected,
  onCandidates,
}) {
  if (!['control', 'guide', 'read'].includes(mode)) throw Error('Invalid workflow mode')
  signal.throwIfAborted()
  if(typeof goal!=='string'||!goal.trim())throw Error('请提供明确任务')
  if(!Array.isArray(host)){
    if(!host&&!api)throw Error('未配置文本规划模型')
    const plan=await atomicPlan({goal,mode,until:expected,model,api,signal,context,host,revision,game:gameRequest(goal)})
    signal.throwIfAborted()
    onCandidates?.(plan.steps,context?.notes?.length??0)
    return {...plan,source:host?'host':'local',atomic:true,commit(){}}
  }
  // Legacy explicit controllers have no action descriptions. Only this adapter
  // needs to pair them with spans. No model ever receives those spans.
  const slots=(expected?[goal]:clauses(goal)).map(text=>({text,allowed:optionsFor(text,mode)}))
  const choices=host
  if(choices.length!==slots.length)throw Error('计划步骤与任务不一致')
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
  return {steps,source:'host',commit(){}}
}

// A revision replaces only the unexecuted suffix. Never replay a possibly
// delivered input or call a planner on the user's stop path.
const recoverable=new Set(['blocked','target-missing','unstable','focus-changed','no-progress','open-failed','target-obscured','editor-missing'])
const identity=step=>JSON.stringify([step.action,step.target,step.value])
export async function executePlan(plan,signal,execute,onResult,repair){
  const results=[],failures=[],attempts=new Set()
  let diagnosticOnly=false, repositioned=0
  let index=0
  while(index<plan.steps.length){
    signal.throwIfAborted()
    let result=await execute(plan.steps[index],index,plan.steps.length)
    const step=plan.steps[index]
    signal.throwIfAborted()
    if(result.status==='read-answered' && step.controller!=='read')result={...result,status:'unverified'}
    if(diagnosticOnly && result.status==='read-answered' && index===plan.steps.length-1)
      result={...result,status:'unverified'}
    const canRepair=repair && plan.atomic && recoverable.has(result.status) &&
      (!result.completed || (result.movementOnly===true && result.status==='no-progress')) && !result.partialInput && !result.interrupted && !result.uncertain &&
      (!result.dispatch || result.dispatch==='none')
    if(canRepair){
      const key=JSON.stringify([index,identity(step),result.status,result.environment])
      if(!attempts.has(key)){
        attempts.add(key)
        failures.push({step:index+1,action:step.action,target:step.target,status:result.status})
        const prefix=plan.steps.slice(0,index)
        const revised=await repair({index,completed:prefix,pending:plan.steps.slice(index),
          failures:failures.slice(-6),environment:result.environment})
        signal.throwIfAborted()
        if(revised?.steps?.length){
          const blocked=new Set(prefix.filter(s=>!['open','read','scroll'].includes(s.action)).map(identity))
          if(!revised.steps.some(s=>blocked.has(identity(s))) &&
             (identity(revised.steps[0])!==identity(step)||result.status==='unstable')){
            repositioned+=result.completed||0
            diagnosticOnly=plan.steps.slice(index).some(s=>s.mode==='control') &&
              revised.steps.every(s=>s.controller==='read')
            plan.steps=[...prefix,...revised.steps]
            plan.changed?.(index,plan.steps,revised.reason)
            continue
          }
        }
      }
    }
    const {environment,uncertain,...receipt}=result
    results.push(receipt)
    onResult?.(index,result.status,verified(result.status))
    index++
    if(plan.method==='sequence' && result.status==='skipped-by-user')continue
    if(!verified(result.status))break
  }
  if(results.length===plan.steps.length && results.every(r=>verified(r.status)))plan.commit()
  return {
    status:plan.method==='sequence' && results.length===plan.steps.length &&
      results.some(r=>r.status==='skipped-by-user') && results.every(r=>r.status==='skipped-by-user'||verified(r.status))
      ? 'changed-plan':results.at(-1).status,
    completed:results.reduce((n,r)=>n+(r.completed||0),repositioned),results,
    ...(failures.length&&{replans:failures.length})
  }
}

// Never reduce a mixed instruction to a prefix that can run independently.
// Only complete known launch requests can be executed without a planner.
export function hostRoute(goal,mode='guide'){
  if(!['control','guide','read'].includes(mode))throw Error('Invalid workflow mode')
  const parts=clauses(goal)
  const safe=mode==='control' && parts.length<=8 &&
    (parts.length===1 || launchSteps(goal)) &&
    parts.every(text=>['application','wechat','iterm'].includes(direct({goal:text,mode})?.routine))
  if(safe)return {controllers:parts.map(()=>'quick')}
  return {status:'needs-host',planner:'host',completed:0,
    instruction:'由当前宿主根据完整原文和最新画面规划。仅在授权范围内用 start、observe、act、stop 逐步执行。可在 control 下提交 hostPlan，每步指定 goal 和新出现的回执文字 until。',
    next:{op:'start',goal,mode:mode==='control'?'control':'guide'}}
}
