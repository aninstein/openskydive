// Numbered displays are 1-based, ordered by horizontal and then vertical centre.
// Absolute labels are different from a relative direction (which may be ambiguous).
export const displayFields = {
  display: {type:'string',maxLength:24,description:'Target display for local, start or observe: main, leftmost, rightmost, middle, left, right, above, below, 1-based number or id:N. On changes use the new frame.'},
  lockDisplay: {type:'boolean',description:'Restrict the entire session to the initial display, including Dock input.'},
  dockOnly: {type:'boolean',description:'Local app launch only. Require an actual Dock click and foreground verification. No launcher fallback.'},
  highResolution: {type:'boolean',description:'Use backing pixels on the selected display for small text.'},
  captureRegion: {type:'array',minItems:4,maxItems:4,items:{type:'integer',minimum:0},description:'Crop in display-local logical points, [left,top,width,height]. Coordinates returned for actions are relative to this image.'}
}
const directions = {主:'main',左:'leftmost',右:'rightmost',最左:'leftmost',最右:'rightmost',中:'middle',中间:'middle',上:'above',下:'below',左边:'left',右边:'right',上方:'above',下方:'below'}
const numeral = s => /^\d+$/.test(s) ? s : String('零一二三四五六七八九十'.indexOf(s))
const selector = /^(?:请|麻烦)?(?:帮我)?\s*(只(?:操作|使用|看|在)|仅(?:操作|使用|在))?(?:去|到|在|切换到|切到|使用)?\s*(主|最左|最右|左边|右边|中间|左|右|中|上方|下方|上|下|第?([1-9]\d{0,8}|[一二三四五六七八九十])[号块个]?)的?(?:显示器|屏幕|屏)(?:上)?[，,：:\s]*/u

export function displayIntent(goal, options={}) {
  const scope = {}
  for (const k of Object.keys(displayFields)) if (options[k] !== undefined) scope[k]=options[k]
  for(const key of Object.keys(scope)){
    const type=displayFields[key].type
    if(type==='array' ? !Array.isArray(scope[key]) : typeof scope[key]!==type) throw Error('无效屏幕参数 '+key)
  }
  if (scope.display !== undefined && !/^(?:main|leftmost|rightmost|middle|left|right|above|below|(?:id:)?[1-9]\d{0,9})$/.test(scope.display))
    throw Error('请指定有效的显示器编号或方向')
  if (scope.captureRegion && (scope.captureRegion.length!==4 || !scope.captureRegion.every((v,i)=>Number.isInteger(v)&&v>=(i<2?0:1)&&v<=100000)))
    throw Error('请指定屏内截图区域 [x,y,width,height]')
  const match=typeof goal==='string' && goal.trim().match(selector)
  if(match){
    const target=match[3] ? numeral(match[3]) : directions[match[2]]
    if(scope.display && scope.display!==target) throw Error('操作屏与指定屏幕冲突')
    scope.display=target
    if(match[1]) scope.lockDisplay=true
    goal=goal.trim().slice(match[0].length)
    if(!goal || (scope.lockDisplay && selector.test(goal)))throw Error('请明确单屏内要执行的操作')
  }
  const dock=typeof goal==='string' && goal.trim().match(/^(?:请)?(?:帮我)?(?:通过|从|用)?(?:鼠标)?(?:点击)?(?:程序坞|Dock)(?:中|上|里)?的?(?:点击|打开|启动)?\s*([\p{L}\p{N} ._-]{2,48})[。！!]?$/iu)
  if(dock && !/不要|禁止|怎么|如何|吗|然后|再|并且/u.test(goal)){
    goal='打开'+dock[1].trim()
    scope.dockOnly=true
  }
  return {goal,scope}
}

export function displayRequest(request,scope) {
  if(scope.captureRegion){
    const {captureRegion,...rest}=scope
    scope={...rest,region:captureRegion}
  }
  if (['start','routine','duplex','webStart','observe'].includes(request.op)) return {...request,...scope}
  if (request.op==='liveGoal' || request.op==='liveOpen') {
    const intent=displayIntent(request.goal)
    return {...request,...intent.scope,goal:intent.goal}
  }
  return request
}

// Only a complete user instruction can select this path. The value is handled
// within the native helper and does not pass through the planner or clipboard.
export function transferRequest({goal, mode, until, remote, duplex, dockOnly}) {
  if(mode!=='control'||until||remote||duplex||dockOnly||typeof goal!=='string')return
  const match=goal.trim().match(/^(?:请)?(?:帮我)?从([\p{L}\p{N} ]{2,64}?)读取([\p{L}\p{N}]{1,20}(?:号|编码|ID))[，,\s]*(?:再)?填(?:写)?(?:入|到|至)([\p{L}\p{N} ]{2,64}?)(?:[，,]不提交)?[。！!]?$/u)
  if(!match)return
  const endpoint=text=>{
    const {goal:app,scope}=displayIntent(text)
    if(scope.lockDisplay||scope.dockOnly||!app.trim())throw Error('请指定来源和目标应用')
    return {app:app.trim(),...scope}
  }
  const transfer={source:endpoint(match[1]),field:match[2],destination:endpoint(match[3])}
  return {op:'start',local:true,image:false,ocr:false,mode,goal,transfer}
}

// A launcher can be on a different screen from the application it activated.
// Follow the verified window, unless the user constrained the capture.
export function followWindow(job,displayID) {
  if (!job.display && !job.lockDisplay && !job.captureRegion &&
      Number.isSafeInteger(displayID) && displayID>0) return {display:'id:'+displayID}
  return {}
}
