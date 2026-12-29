import { pageKey, activeLayer } from './page-state.mjs'
import { visibleLabels } from './visual-locator.mjs'
import { resolveActions,matched } from './actions.mjs'

const pointer=new Set(['click','doubleClick','rightClick','mark','move','scroll','drag'])
const highRisk=/^(发送|确认付款|立即支付|删除|允许|同意授权|转账|购买|确认购买|send|pay|delete|allow|purchase|transfer)$/iu
const sensitiveApp=/terminal|iterm|scripteditor|keychainaccess|passwords/iu

// IDs only live for one observation. Never resolve a guessed ID against an earlier frame.
export function targets(state){
  const layer=state.capabilities?.pageIdentity && activeLayer(state)
  const controls=state.controls??[]
  // Only native controls can prove membership of an overlay. OCR rows
  // can come from a covered window or from the page underneath.
  return visibleLabels(layer?controls.filter(t=>t.layer===layer):controls,
    layer?[]:state.ocr??[], state.live === true)
}

export function prepareStep(proposal,state){
  const {id,answer,...step}=proposal
  if(step.kind==='key' && typeof step.key==='string'){
    const key=step.key.toLowerCase()
    step.key=key==='escape'?'esc':key==='return'?'enter':key
  }
  if(state.mode==='guide' && step.kind!=='mark')throw Error('仅指引模式禁止输入')
  if(step.kind==='open'){
    const apps=state.applications||{}
    const bundle=Object.hasOwn(apps,step.text)?apps[step.text]:step.text
    if(typeof bundle!=='string'||sensitiveApp.test(bundle))throw Error('请手动接管')
    if(state.bundle && state.bundle===bundle)throw Error('重复动作')
    if(!Object.values(apps).includes(bundle) && Object.keys(apps).length)throw Error('没有找到指定目标')
    if(!/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$/.test(bundle))throw Error('没有找到指定目标')
    return {kind:'open',text:bundle}
  }
  if(step.kind==='type' && (typeof step.text!=='string'||/[\r\n\u0000-\u001f]/.test(step.text)))throw Error('请手动接管')
  if(step.kind==='key'&&step.modifiers?.includes('cmd')&&['q','delete','backspace'].includes(step.key))throw Error('请手动接管')
  if(pointer.has(step.kind)){
    if(step.target){
      if(step.kind==='mark' && state.jpeg && !matched(state,step.target) &&
        Number.isInteger(step.x)&&Number.isInteger(step.y))delete step.target
      else {delete step.x;delete step.y}
    }else if(id!==undefined){
      const item=targets(state).find(t=>t.id===id)
      if(!item)throw Error('没有找到指定目标')
      ;[step.x,step.y]=item.at
    }else if(!state.jpeg)throw Error('没有找到指定目标')
  }
  const [action]=resolveActions(state,[step])
  if(pointer.has(step.kind)){
    if(!Number.isInteger(action.x)||!Number.isInteger(action.y)||action.x<0||action.y<0||
      action.x>=state.width||action.y>=state.height)throw Error('没有找到指定目标')
    // Only a named host action with native mandatory review can reach a sensitive button.
    // Local planners, pixel guesses and older helpers still hand off.
    const reviewed = state.sensitiveReview === true && step.target && highRisk.test(step.target.trim()) &&
      state.controls?.some(t => t.text.trim() === step.target.trim() && t.at[0] === action.x && t.at[1] === action.y)
    if(!reviewed && !['move','mark','scroll'].includes(step.kind) && targets(state).some(t=>
      highRisk.test(t.text.trim())&&Math.hypot(t.at[0]-action.x,t.at[1]-action.y)<24))throw Error('请手动接管')
  }
  return action
}

export const verbs={release:'松开鼠键',click:'点击',doubleClick:'双击',rightClick:'右键',move:'定位',drag:'拖动',scroll:'滚动',
  type:'输入文字',key:'按键',wait:'等待',open:'打开应用',mark:'标注'}

export function feedback(before,after){
  const old=new Set(targets(before).map(t=>t.text))
  return {app:after.app,newLabels:targets(after).filter(t=>!old.has(t.text)).slice(0,8).map(t=>t.text.slice(0,64))}
}

export function identity(action,state){
  const labels=pointer.has(action.kind)?targets(state).filter(t=>Math.hypot(t.at[0]-action.x,t.at[1]-action.y)<5):[]
  const item=labels.find(t=>t.role!=='OCR')??labels[0]
  const unique=item && targets(state).filter(t=>t.role===item.role && t.text===item.text).length===1
  return {...action,owner:state.bundle||state.app,page:pageKey(state) ?? state.page?.id,label:item?.text,role:item?.role,unique}
}

export function sameAction(last,action){
  if(!last||last.kind!==action.kind||['scroll','wait'].includes(action.kind))return false
  if(last.owner!==action.owner || (last.page && action.page && last.page!==action.page))return false
  if(pointer.has(action.kind)){
    if(String(last.modifiers||[])!==String(action.modifiers||[]))return false
    if(last.label&&action.label)return last.label===action.label &&
      (Math.hypot(action.x-last.x,action.y-last.y)<5 ||
        (last.unique && action.unique && last.role===action.role && ['AXButton','AXLink','AXHeading'].includes(action.role)))
    return Math.hypot(action.x-last.x,action.y-last.y)<5
  }
  if(action.kind==='key')return last.key===action.key&&String(last.modifiers||[])===String(action.modifiers||[]) && last.repeats===action.repeats && JSON.stringify(last.then)===JSON.stringify(action.then)
  return last.text===action.text
}
