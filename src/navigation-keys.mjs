// Stable intents only. No captured text, coordinates or key stream in a plan.
// Labels are receipts from the destination, never menu items used to launch it.
const commands = {
  downloads: ['下载内容','下载页','下载记录','下载项','Downloads'],
  history: ['历史记录','浏览历史','历史记录页','History'],
  settings: ['设置','设置页','偏好设置','Settings','Preferences'],
  find: ['查找','页内查找','当前文件查找','Find','Find in Page'],
  project: ['在文件中查找','在项目中查找','项目搜索','全局搜索','全仓搜索','Find in Files','Find in Path'],
  file: ['快速打开','转到文件','Quick Open','Go to File'],
  symbol: ['转到符号','Go to Symbol'],
  folder: ['前往文件夹','Go to Folder'],
  palette: ['命令面板','Command Palette'],
}
const normalize = text => text.trim().toLowerCase().replace(/[.…。]+$/u,'')
export function commandFor(goal) {
  if(typeof goal!=='string')return
  const text=normalize(goal).replace(/^(?:请)?(?:帮我|给我)?(?:打开|调出|显示|进入|查看|切到|open |show )/u,'').trim()
  return navigationLabel(text)
}
export function navigationLabel(label) {
  const text=normalize(label)
  return Object.keys(commands).find(key=>commands[key].some(title=>normalize(title)===text))
}
export function stableScene(scene) {
  return scene?.mode==='control' && !!scene.bundle && !!scene.frame && !scene.obsolete && !scene.stale &&
    !scene.observeError && !scene.partialInput && !scene.interrupted && scene.userCorrection===undefined
}
function receipt(scene, command) {
  return scene.controls?.some(c=>['AXHeading','AXStaticText','AXTextField','AXSearchField'].includes(c.role) &&
    commands[command].some(title=>normalize(title)===normalize(c.text||'')))
}
export function navigationKey(goal,scene,until) {
  if(!stableScene(scene)||!scene.keyboard || !scene.windowID || !scene.displayID) return
  const command=commandFor(goal)
  if(!command || (until && commandFor(until)!==command) || receipt(scene,command))return
  const {bindings,focus,version,layout,system}=scene.keyboard
  if(!focus || !layout || !system || !version || !Array.isArray(bindings) ||
     /terminal|password|secure|remote|shell/i.test(focus))return
  const hits=bindings.filter(b=>b.command===command)
  if(hits.length!==1)return
  const {key,modifiers,source}=hits[0]
  if(source!=='menu' || !/^(?:[a-z0-9]|[,./])$/.test(key) || ['q'].includes(key) ||
    !Array.isArray(modifiers) || !modifiers.some(m=>m==='cmd'||m==='ctrl') ||
    !modifiers.every(m=>['cmd','shift','alt','ctrl'].includes(m)) ||
    new Set(modifiers).size!==modifiers.length)return
  if(bindings.some(b=>b!==hits[0] && b.key===key && String(b.modifiers?.slice().sort())===String(modifiers.slice().sort())))return
  return {action:{kind:'key',command,key,modifiers},app:scene.bundle,
    context:{system,version,layout,focus},source}
}
export function navigationReceipt(before,after,command) {
  return stableScene(before) && stableScene(after) && before.frame!==after.frame &&
    before.bundle===after.bundle && before.displayID===after.displayID && after.windowID &&
    !receipt(before,command) && !!receipt(after,command)
}
export function inputAllowed(goal,kind) {
  if (['wait','mark'].includes(kind)) return true
  const mouseOnly=/(?:只|仅)(?:能)?(?:使用|用)?\s*鼠标|(?:不要|禁止|不用)(?:使用|用)?(?:键盘|快捷键)|mouse[ -]only/iu.test(goal)
  const keyboardOnly=/(?:只|仅)(?:能)?(?:使用|用)?\s*键盘|(?:不要|禁止|不用)(?:使用|用)?鼠标|keyboard[ -]only/iu.test(goal)
  return (!mouseOnly || ['click','doubleClick','rightClick','drag','move','scroll'].includes(kind)) &&
    (!keyboardOnly || ['key','type'].includes(kind))
}

// Enforce explicit combinations before a planner can degrade them to a plain click.
const names = {cmd:'cmd|command|⌘',shift:'shift|⇧',alt:'alt|option|⌥',ctrl:'ctrl|control|⌃'}
const mod = '(?:'+Object.values(names).join('|')+')'
const gesture = new RegExp('('+mod+'(?:[ +、和]*'+mod+')*)\\s*(?:键|key)?\\s*(?:[+＋-]|并|然后|再)?\\s*(?:(?:使用|用)?鼠标)?\\s*(双击|右键|拖动|拖拽|单击|点击|点一下|点|double[ -]?click|right[ -]?click|drag|click)','iu')
export function requestedGesture(goal) {
  const match=gesture.exec(goal)
  if (!match) return
  const kind=/双击|double/i.test(match[2])?'doubleClick':/右键|right/i.test(match[2])?'rightClick':
    /拖|drag/i.test(match[2])?'drag':'click'
  const mods=Object.keys(names).filter(m=>new RegExp(names[m],'iu').test(match[1]))
  return {kind,modifiers:mods}
}

export function allowedAction(goal,action) {
  if (!inputAllowed(goal, action.kind) || (action.modifiers?.length && !inputAllowed(goal,'key'))) return false
  if (['wait','mark','move','scroll'].includes(action.kind)) return true
  const request=requestedGesture(goal)
  if (!request) return true
  const {kind,modifiers:mods}=request
  return action.kind===kind && mods.length===action.modifiers?.length && mods.every(m=>action.modifiers.includes(m))
}

// A parameterized declaration strategy may only bind a single method that
// the current task names explicitly. Never infer it from the old lesson.
export function methodGoal(goal,method){
  if(typeof method!=='string'||typeof goal!=='string'||
     !/^[a-zA-Z_][a-zA-Z0-9_]{0,63}\((String|int|long)\)$/.test(method)||
     !/声明|定义|declaration|definition/i.test(goal)||/不要|禁止|先别|别点|不用|do not|don't|never/i.test(goal))return false
  const signatures=goal.match(/[a-zA-Z_][a-zA-Z_0-9]*\([^()]*\)/g)
  return signatures?.length===1 && signatures[0]===method
}
