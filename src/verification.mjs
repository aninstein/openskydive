// Evidence is derived from fresh native controls. OCR, a model answer or
// generic "until" text alone cannot certify a cross-application gesture.
const rows=s=>s.controls??[]
const unique=list=>list.length===1?list[0]:undefined
const exact=(a,b)=>a.length===b.length && new Set(a).size===a.length && new Set(b).size===b.length && a.every(x=>b.includes(x))
const item=c=>['AXRow','AXCell','AXIcon','AXImage'].includes(c.role) && c.objectKey && c.parentKey
const emitted=(kind,verified=false)=>({kind,verified})
const signatures=text=>text.match(/[\w.$]+\([^()\n]*\)/gu)??[]
const source=s=>rows(s).filter(c=>['AXStaticText','AXHeading','AXRow','AXLink','AXButton'].includes(c.role))
  .map(c=>c.text?.trim()).filter(Boolean)

export function applicationGoal(goal,state) {
  const app=state.bundle??''
  if (/^com\.jetbrains\./i.test(app) && /查.*引用|找.*用法|谁在用|find usages|references/iu.test(goal))
    return {kind:'usages',symbol:unique(signatures(goal)),all:/全部|所有|项目|all\b|project/iu.test(goal)}
  if (/^com\.google\.Chrome(?:\.|$)/.test(app) && /新标签|后台打开|new tab|background tab/iu.test(goal))
    return {kind:'tab',background:/后台|background/iu.test(goal)}
  if (app==='com.apple.finder') {
    if (/复制|copy/iu.test(goal)) return {kind:'copy'}
    if (/多选|同时选|select multiple/iu.test(goal)) {
      const names=Array.from(goal.matchAll(/[「“"]([^」”"]+)[」”"]/gu),m=>m[1])
      return {kind:'selection',names}
    }
  }
}

function usages(plan,before,after) {
  const prior=source(before), current=source(after)
  if (current.some(s=>/indexing|searching|正在索引|正在搜索/iu.test(s)))return emitted('pending')
  const symbol=plan.symbol
  if (!symbol || !prior.some(s=>signatures(s).includes(symbol)))return emitted('ambiguous')
  const changes=current.filter(s=>!prior.includes(s) && signatures(s).includes(symbol))
  const results=changes.filter(s=>/usages?|引用|用法/iu.test(s))
  if (results.length>1)return emitted('ambiguous')
  if (!results.length)return emitted(changes.some(s=>/declaration|声明/iu.test(s))?'declaration':'unknown')
  const title=results[0].replace(symbol,'')
  const project=/\b(?:whole|entire) project\b|整个项目/iu.test(title)
  if (/filtered|preview|筛选|预览|截断/iu.test(title))return emitted('unknown')
  if (/no usages found|未找到引用|没有用法/iu.test(title))return emitted('noUsages',project)
  const count=Number(title.match(/(\d+)\s*(?:usages?\b|个引用|处用法)/iu)?.[1])
  const locations=changes.filter(s=>/\.(?:java|kt|scala|groovy):\d+(?::\d+)?\b/iu.test(s) &&
    /call\b|调用/iu.test(s))
  if (count===1 && project && locations.length===1)return emitted('singleUsage',true)
  if (count===0 || count===1 && locations.length!==1 || !locations.length || !/usages|引用|用法/iu.test(title))return emitted('unknown')
  const complete=project && count===new Set(locations).size && count===locations.length &&
    /finished|complete\b|搜索完成/iu.test(title)
  return emitted('list',!plan.all || complete)
}

function tab(plan,before,after,target) {
  const tabs=s=>rows(s).filter(c=>c.tab)
  const a=tabs(before), b=tabs(after)
  if(before.completeCollection===false || after.completeCollection===false)return emitted('unknown')
  const active=unique(a.filter(t=>t.selected)), next=unique(b.filter(t=>t.selected))
  const added=b.filter(t=>!a.some(c=>c.destination===t.destination))
  return emitted('tab',Boolean(target?.role==='AXLink' && unique(rows(before).filter(c=>c.role==='AXLink' && c.text===target.text)) && target.destination && active && next &&
    a.every(t=>t.destination && typeof t.selected==='boolean') && b.every(t=>t.destination && typeof t.selected==='boolean') &&
    b.length===a.length+1 && unique(added)?.destination===target.destination &&
    exact(b.map(t=>t.destination),[...a.map(t=>t.destination),target.destination]) &&
    (!plan.background || next.destination===active.destination)))
}

function finder(plan,before,after,target,action) {
  const a=rows(before).filter(item), b=rows(after).filter(item)
  if (!target || !item(target) || !before.completeCollection || !after.completeCollection ||
      rows(after).some(c=>c.layer))return emitted('unknown')
  if(plan.kind==='selection'){
    const selected=list=>list.filter(c=>c.selected).map(c=>c.objectKey)
    if (!validSelection(plan,before,action))return emitted('unknown')
    const desired=plan.names.map(name=>unique(a.filter(c=>c.text===name))?.objectKey)
    if (desired.length<2 || desired.includes(undefined) || !desired.includes(target.objectKey) ||
        ![...a,...b].every(c=>typeof c.selected==='boolean' && c.parentKey===target.parentKey) ||
        !exact(a.map(c=>c.objectKey),b.map(c=>c.objectKey)))return emitted('ambiguous')
    const prior=selected(a), next=selected(b)
    if (prior.includes(target.objectKey) || !exact(next,[...prior,target.objectKey])) return emitted('unknown')
    if(next.some(key=>!desired.includes(key)))return emitted('unknown')
    return exact(next,desired)?emitted('selection',true):emitted('selection-progress')
  }
  const folder=unique(a.filter(c=>c.at[0]===action.toX && c.at[1]===action.toY))
  const copy=c=>c.text===target.text && c.parentKey===folder?.objectKey
  return emitted('copy',Boolean(action.kind==='drag' && action.modifiers?.includes('alt') &&
    folder && folder.objectKey!==target.parentKey && !a.some(copy) &&
    unique(b.filter(copy)) && b.some(c=>c.objectKey===target.objectKey && c.text===target.text)))
}

export function verifyApplication(plan,before,after,action) {
  if(!plan)return
  if (!before.scope || !Number.isSafeInteger(before.controlRev) || before.stale || before.obsolete ||
      before.partialInput || before.takeover || !after.frame || after.frame===before.frame || before.bundle!==after.bundle || !before.windowID ||
      before.windowID!==after.windowID || before.displayID!==after.displayID || before.scope!==after.scope ||
      before.controlRev!==after.controlRev || after.takeover || after.stale || after.partialInput ||
      after.userCorrection!==undefined || after.obsolete || after.interrupted || after.observeError ||
      after.release==='unknown' || (after.dispatch!==undefined && after.dispatch!=='complete'))return emitted('unknown')
  const target=unique(rows(before).filter(c=>c.at?.[0]===action.x && c.at?.[1]===action.y))
  if(plan.kind==='usages') {
    if(action.kind!=='key' && (!target || !signatures(target.text).includes(plan.symbol)))return emitted('ambiguous')
    return usages(plan,before,after)
  }
  if(plan.kind==='tab')return tab(plan,before,after,target)
  return finder(plan,before,after,target,action)
}

export function validSelection(plan,before,action) {
  if (!before.completeCollection || action.modifiers?.length!==1 || action.modifiers[0]!=='cmd' ||
      action.kind!=='click' || plan.names.length<2 || new Set(plan.names).size!==plan.names.length)return false
  const files=rows(before).filter(item)
  const target=unique(files.filter(c=>c.at?.[0]===action.x && c.at?.[1]===action.y))
  return Boolean(target && target.selected===false && plan.names.includes(target.text) &&
    plan.names.every(name=>unique(files.filter(c=>c.text===name))) &&
    files.every(c=>typeof c.selected==='boolean' && c.parentKey===target.parentKey &&
      (!c.selected || plan.names.includes(c.text))))
}
