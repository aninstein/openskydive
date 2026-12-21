import { verbs } from './vision.mjs'
import { outcomes } from './intent.mjs'

// Persist a small vocabulary of phases, verified actions and counts only.
// Never store the planner's prompt, input text, screen labels or an image.
const phases = {
  display:'操作屏幕',game:'核对游戏成绩',workflow:'任务规划',listen:'实时协作',utterance:'语音指令',connect:'检查环境',host:'核对结果',provision:'创建沙箱',released:'回收沙箱',
  queued:'进入队列', start:'启动执行器', observe:'观察屏幕', plan:'规划下一步',
  repair:'重新定位', act:'执行动作', verify:'检查结果', cancel:'请求停止',
  done:'已完成', review:'待核对', cancelled:'已取消', interrupted:'已中断'
}
const notes = {
  'env-error':'环境执行未完成，请查看回执','env-ok':'已核对环境回执',
  connect:'检查依赖与权限',provision:'临时实例就绪',released:'已收到释放回执',
  queued:'等待调度', start:'准备模型与桌面会话', repair:'重新读取画面',
  cancel:'等待执行器退出', restarted:'应用重启，未自动重放', timeout:'已超时',
  interrupted:'执行中断，请核对现场', cancelled:'已取消', 'user-stopped':'用户停止',
  'stopped-or-failed':'执行器已停止或调用失败', 'online-failed':'在线服务请求失败'
}
function count(n) { return Number.isSafeInteger(n) && n>=0 ? Math.min(99999,n) : 0 }

export function record(job,phase,info={}) {
  if(!Object.hasOwn(phases,phase))return
  const events=job.trace??=[]
  const prev=events.at(-1)
  const at=Math.max(Date.now(),prev?.at??job.created)
  if(prev && prev.end==null)prev.end=at
  let detail=notes[phase]??''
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
  if(phase==='repair')detail=info.waiting?'连续等待，重新规划':info.takeover?'用户接管，丢弃原计划':info.stale?'目标位置已变化，未点击，重新定位':info.repeat?'拦截重复动作，重新观察':'目标不唯一，重新观察'
  if(phase==='start'&&job.routine)detail='准备本机工具'
  const terminal=['done','cancelled','review','interrupted'].includes(phase)
  if(terminal) {
    const result=job.result
    detail=Object.hasOwn(outcomes,result)?outcomes[result]:Object.hasOwn(notes,result)?notes[result]:
      /^API \d{3}$/.test(result)?result:'请核对结果'
    job.ended=at
  }
  if(phase==='start')job.started=at
  const title=phase==='review' && /^(?:online-|API |stopped-or-failed|timeout|no-screen)/.test(job.result)?'执行失败':phases[phase]
  events.push({seq:events.length+1,phase,title,detail,step:count(info.step),at,...(terminal&&{end:at})})
}
