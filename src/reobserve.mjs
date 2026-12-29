import {setTimeout as delay} from 'node:timers/promises'

// Reacquire a scoped observation, never a saved action. The caller must
// resolve targets and check its own postconditions again on the new frame.
export function notPosted(result){
  return result?.completed===0 && result.dispatch==='none' && result.release==='none' &&
    result.timing?.firstPostMs===undefined && !result.partialInput && result.userCorrection===undefined
}
export function transientFocus(error){
  return /焦点窗口不在目标屏|焦点窗口已变化|正在切换应用|观察期间窗口已移动|观察期间页面已改变|画面已过期或前台应用已变|目标窗口已移动或切换|窗口已变化，请重新观察/.test(error?.message)
}
// A native act reply already contains an observation taken after the
// input fence. Use it as the next planning frame, never as proof of success.
export function usableFrame(f,{bundle,windowID,displayID,previous}){
  return !!f?.frame && f.frame!==previous && !f.interrupted && !f.stale && !f.takeover &&
    !f.obsolete && !f.observeError && !f.partialInput && f.userCorrection===undefined &&
    f.release!=='unknown' && !['unknown','partial'].includes(f.dispatch) &&
    (!bundle || f.bundle===bundle) && (windowID==null || f.windowID===windowID) &&
    (displayID==null || f.displayID===displayID)
}
export function postFrame(result,before,scope){
  if(result?.completed!==1 || !usableFrame(result,{...scope,previous:before.frame}))return false
  if(before.capabilities?.controlRevision &&
     (result.commandRev!==before.controlRev || result.controlRev!==before.controlRev))return false
  return true
}
export async function reobserve(read,{signal,bundle,windowID,displayID,previous,timeout=18000,onWait,pause=delay}){
  const deadline=performance.now()+timeout
  let waiting=false
  for(;;){
    signal.throwIfAborted()
    let f
    try{f=await read()}catch(error){
      if(!transientFocus(error))throw error
    }
    signal.throwIfAborted()
    if(f?.partialInput || f?.release==='unknown' || ['unknown','partial'].includes(f?.dispatch))
      throw Error('控制权变化后输入结果未知，请核对现场')
    if(f?.userCorrection!==undefined)return f
    if(usableFrame(f,{previous,bundle,windowID,displayID}))return f
    if(performance.now()>=deadline)throw Error('暂未回到目标窗口，请核对当前页面')
    if(!waiting)onWait?.()
    waiting=true
    await pause(250,undefined,{signal})
  }
}

// A focus switch can finish after the original input lease was revoked.
// Reconcile only the foreground-app goal. Never replay a launch, or infer
// completion of a click, typed text, gesture, or submission this way.
export async function reconcileActivation(request,result,read,signal){
  const action=request.actions?.[0]
  if(request.op!=='act' || request.actions?.length!==1 || action?.kind!=='open' || !action.text ||
     !result.takeover || result.release!=='none' || result.userCorrection!==undefined ||
     !['partial','complete'].includes(result.dispatch) || !Number.isSafeInteger(result.commandRev) ||
     result.timing?.firstPostMs===undefined)return result
  const {image,ocr,detailed,expected}=request
  const f=await reobserve(()=>read({op:'observe',image,ocr,detailed,expected}),
    {signal,bundle:action.text,previous:request.frame})
  if(!f.windowID || !Number.isSafeInteger(f.controlRev) || f.controlRev<=result.commandRev ||
     f.userCorrection!==undefined)return result
  return {...f,completed:1,reconciled:true}
}
