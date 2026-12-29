import { isRealtime } from './realtime-client.mjs'
import {issues} from './recovery.mjs'
import { market } from './models.mjs'
import { verbs } from './vision.mjs'
import { outcomes } from './intent.mjs'

// Persist a small vocabulary of phases, verified actions and counts only.
// Never store the planner's prompt, input text, screen labels or an image.
const phases = {
  replan:'调整剩余步骤',speech:'语音转文字',planning:'规划任务步骤',prepare:'准备桌面会话',human:'用户操作',receipt:'操作回执',route:'指令分流',intent:'核对输入意图',display:'操作屏幕',game:'核对游戏成绩',workflow:'任务规划',listen:'实时协作',utterance:'语音指令',connect:'检查环境',host:'核对结果',provision:'创建沙箱',released:'回收沙箱',
  queued:'进入队列', start:'启动执行器', observe:'观察屏幕', plan:'规划下一步',
  recover:'正在重新分析', repair:'重新定位', act:'执行动作', verify:'检查结果', cancel:'请求停止',
  done:'已完成', review:'未完成', cancelled:'已取消', interrupted:'已中断'
}
const notes = {
  'env-error':'环境执行未完成，请查看回执','env-ok':'已核对环境回执',
  prepare:'连接本机执行器，等待首帧',connect:'检查依赖与权限',provision:'临时实例就绪',released:'已收到释放回执',
  queued:'等待调度', start:'准备模型与桌面会话', repair:'重新读取画面',
  cancel:'等待执行器退出', restarted:'应用重启，未自动重放', timeout:'已超时',
  interrupted:'执行中断，未完成剩余操作', cancelled:'已取消', 'user-stopped':'用户停止',
  'stopped-or-failed':'执行器已停止或调用失败', 'online-failed':'在线服务请求失败'
}
function count(n) { return Number.isSafeInteger(n) && n>=0 ? Math.min(99999,n) : 0 }

export function resultDetail(result,done=false) {
  return Object.hasOwn(outcomes,result)?outcomes[result]:Object.hasOwn(notes,result)?notes[result]:
    /^API \d{3}$/.test(result)?result:done?'已完成':'未获得有效的完成回执'
}

// Relative native timestamps are all measured from the same RPC entry.
// Missing events stay absent (an AXPress, for example, has no mouse-up).
export function commandTrace(phase, info) {
  if (!['observe','plan','act','verify'].includes(phase) ||
      typeof info.commandID !== 'string' ||
      !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(info.commandID)) return {}
  const fields = { commandID: info.commandID }
  if (phase !== 'verify') return fields
  if (Number.isSafeInteger(info.commandRev) && info.commandRev > 0) fields.commandRev = info.commandRev
  if (['none','partial','complete','unknown'].includes(info.dispatch)) fields.dispatch = info.dispatch
  if (['none','posted','held','unknown'].includes(info.release)) fields.release = info.release
  for (const key of ['partialInput','stale','observeError','interrupted','takeover'])
    if (info[key] === true) fields[key] = true
  fields.outcome = info.release==='unknown' || info.dispatch==='unknown' ? 'unknown' :
    info.partialInput ? 'partial' : info.observeError ? 'unknown' : info.takeover ? 'interrupted' :
    info.stale ? 'stale' : info.interrupted ? 'interrupted' : 'returned'
  const timing = commandTiming(info.timing)
  return timing ? { ...fields, timing } : fields
}

export function commandTiming(t) {
  if (!Number.isSafeInteger(t?.nativeMs) || t.nativeMs < 0 || t.nativeMs > 3600000) return
  const timing = {}
  let previous = 0
  for (const key of ['firstPostMs','lastUpMs','observeStartMs','nativeMs']) {
    if (t[key] === undefined) continue
    if (!Number.isSafeInteger(t[key]) || t[key] < previous ||
        (key === 'lastUpMs' && t.firstPostMs === undefined)) return
    timing[key] = previous = t[key]
  }
  return timing
}

// Only a closed vocabulary of choices may enter the log. A proposal is
// not evidence of dispatch, and a screen change does not identify its author.
const decisions = {...verbs,ask:'询问用户',blocked:'未找到可执行动作',done:'判断目标已达成',
  search:'定位搜索框',query:'输入查询',contacts:'筛选联系人',choose:'选择联系人',
  compose:'定位编辑器',send:'请求发送'}
const humanActions = {cancel:'在任务面板取消',physical:'检测到键鼠接管',correction:'修改任务指令',answer:'回复澄清问题',
  revise:'修改后续步骤',skip:'取消后续步骤',demo:'提供操作示范'}
export function describeDecision(job,{kind,id,instant,commandID,guideOnly,motor}){
  const plan=job.trace?.findLast(e=>e.phase==='plan' && e.commandID===commandID)
  if(!plan)return
  plan.actor=instant || guideOnly ? 'system':'ai'
  const action=Object.hasOwn(decisions,kind)?decisions[kind]:'未识别的操作'
  if(motor){
    plan.decision='本机 9B · '+action+' · '+count(motor.frames)+' 帧 · 推理 '+count(motor.inferenceMs)+' ms · 总计 '+count(motor.elapsedMs)+' ms'+(motor.cachedTokens?' · 复用 '+count(motor.cachedTokens)+' tokens':'')
    return
  }
  plan.decision=guideOnly?'当前模型仅支持屏幕标注':
    (instant?'本机匹配 · ':'建议 · ')+action+(Number.isSafeInteger(id)?' · 控件 #'+count(id):'')
}

export function record(job,phase,info={}) {
  if(!Object.hasOwn(phases,phase) || (phase==='human' && !Object.hasOwn(humanActions,info.action)))return
  const events=job.trace??=[]
  const prev=events.at(-1)
  const at=Math.max(Date.now(),prev?.at??job.created)
  if(prev && prev.end==null)prev.end=at
  let detail=notes[phase]??''
  if(phase==='speech')detail=({system:'本机',moss:'MOSS',doubao:'豆包'})[info.source]+' · 已收到转写文本'
  if(phase==='replan')detail='保留前 '+count(info.step-1)+' 步，调整后共 '+count(info.total)+' 步'
  if(phase==='planning')detail=isRealtime(info.model)?'Live · '+info.model:'本机规划 · '+(market.find(m=>m.id===info.model)?.name??'自动选择')
  if(phase==='human')detail=humanActions[info.action]
  const classifier=phase==='route' && market.find(item=>item.id===info.classifier)
  if(phase==='route'){
    const routes={control:'操作电脑',read:'读取画面',guide:'标注目标',help:'功能说明',board:'屏幕画板',
      host:'需要宿主处理',offline:'无可用意图模型',permission:'请求控制权限',clarify:'需要补充目标',unavailable:'当前模型不可用',answer:'文字回复'}
    detail=Object.hasOwn(routes,info.intent)?routes[info.intent]:'转交对话处理'
    if(isRealtime(info.classifier))detail+=' · Live '+info.classifier
    else if(classifier)detail+=' · '+classifier.name
    else if(info.exact)detail+=' · 本机规则'
  }
  if(phase==='receipt')detail=info.receipt.label
  if(phase==='display'){
    const reason=({transfer:'跨屏填写',floating:'悬浮窗',primary:'主屏',requested:'指定屏幕',locked:'锁定屏幕',drag:'手动换屏',dock:'程序坞点击','app-search':'应用搜索','unique-window':'唯一匹配窗口','opened-window':'启动后窗口'})[info.displayReason]??'当前屏'
    detail=reason+(info.sourceDisplay?' · 来源 ID '+count(info.sourceDisplay):'')+(info.displayID?' · 观察 ID '+count(info.displayID):'')+(info.inputDisplay?' · 输入 ID '+count(info.inputDisplay):'')+(info.windowID?' · 窗口 '+count(info.windowID):'')
  }
  if(phase==='game')detail=Number.isInteger(info.score)?'最高 '+count(info.score)+' 分 · 目标 '+count(info.target)+' 分':'未核实本局分数'
  if(phase==='workflow')detail='第 '+count(info.step)+' / '+count(info.total)+' 步 · '+({quick:'快捷操作',game:'实时控制',vision:'视觉操作',read:'读取画面',guide:'指引',search:'网页搜索'}[info.controller]??'核对目标')
  if(phase==='listen')detail=info.recording?'已载入本机语音 · 麦克风关闭':'本机收音中，可随时打断'
  if(phase==='utterance')detail=(info.early?'先执行已识别的启动或标注指令':'收到新指令')+' · 视觉模型已读 '+count(info.frames)+' 帧'
  if(phase==='host')detail='目标 '+count(info.step)+(info.ok?' · 成功':' · 需核对')
  if(phase==='start'&&job.execution)detail=job.execution.engine
  if(phase==='observe')detail=(info.live?'实时帧 '+count(info.sequence)+' · ':'')+'控件 '+count(info.controls)+' · 文字区域 '+count(info.ocr)+(info.image?' · 有截图':'')
  if(phase==='plan')detail=info.instant?'本机匹配唯一目标，跳过模型':info.check?'核对目标是否达到':'根据当前画面选择动作'
  if(phase==='act')detail=Object.hasOwn(verbs,info.action)?verbs[info.action]:'操作'
  if(phase==='verify')detail=info.interrupted?'未能确认动作结果':info.switched?'前台应用已切换':
    '已执行 '+count(info.completed)+' 个动作 · 新增可见标签 '+count(info.changes)
  if(phase==='repair')detail=info.focus?'等待目标窗口，重新获取画面':info.waiting?'连续等待，重新规划':info.takeover?'控制权发生变化，丢弃原计划':info.stale?'目标位置已变化，未点击，重新定位':info.repeat?'拦截重复动作，重新观察':'目标不唯一，重新观察'
  if(phase==='start'&&job.composer)detail='理解指令'
  if(phase==='intent')detail=({guide:'屏幕指引',read:'读取画面',control:'操作电脑'})[info.mode]
  if(phase==='start'&&job.textOnly)detail='处理文字问题'
  if(phase==='start'&&job.routine)detail='准备本机工具'
  if(phase==='recover')detail=(Object.hasOwn(issues,info.reason)?issues[info.reason]:'检查现场')+' · 第 '+count(info.attempt)+' 次重新分析'
  const terminal=['done','cancelled','review','interrupted'].includes(phase)
  if(terminal) {
    const result=job.result
    detail=resultDetail(result,phase==='done')
    job.ended=at
  }
  if(phase==='start')job.started=at
  const title=phase==='review' && /^(?:text-|local-model-|online-|API |stopped-or-failed|timeout|no-screen)/.test(job.result)?'执行失败':phase==='review' && job.composer?'需核对':phases[phase]
  const event = {seq:(prev?.seq??0)+1,phase,title,detail,step:count(info.step),at,...(terminal&&{end:at}),
    actor:phase==='human'?'user':phase==='act'||phase==='receipt'&&info.receipt.state==='dispatched'?'executor':
      classifier || phase==='planning' || phase==='replan' || (phase==='route'&&info.classifier) || (phase==='plan'&&!info.instant)?'ai':'system',
    ...(phase==='receipt'&&{receipt:info.receipt}),...commandTrace(phase, info)}
  events.push(event)
  if (phase === 'act' && event.commandID) job.lastCommand = { id:event.commandID, outcome:'unknown' }
  if (phase === 'verify' && event.commandID && job.lastCommand?.id === event.commandID)
    job.lastCommand.outcome = event.outcome
}
