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
  if(/(?:只|仅)(?:能)?(?:使用|用)?鼠标|(?:不要|禁止|不用)(?:使用|用)?(?:键盘|快捷键)|mouse only/iu.test(goal))
    return ['click','doubleClick','rightClick','drag','move','scroll','wait','mark'].includes(kind)
  if(/(?:只|仅)(?:能)?(?:使用|用)?键盘|(?:不要|禁止|不用)(?:使用|用)?鼠标|keyboard only/iu.test(goal))return ['key','type','wait','mark'].includes(kind)
  return true
}
