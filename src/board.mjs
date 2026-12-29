import {homedir} from 'node:os'
import { usesMotor, isRealtime, liveConfig, setupLive } from './realtime-client.mjs'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { inkIntent, planInk } from './ink.mjs'

export const boardPath = join(homedir(),'Library/Application Support/OpenSkydive/board.json')
const defaults = {background:5,elements:15}
function validateSettings(value) {
  for (const [key,min,max] of [['background',5,30],['elements',0,60]]) {
    const v=value[key]
    if (!Number.isInteger(v)||v<min||v>max||v%5) throw Error(key+' 应为 '+min+' 到 '+max+' 之间的 5 的倍数')
  }
  return {background:value.background,elements:value.elements}
}
export function boardConfig(patch={},path=boardPath) {
  let current
  try { current=JSON.parse(readFileSync(path,'utf8')) }
  catch(e) { if(e.code!=='ENOENT') throw Error('无法读取画板配置 '+path) }
  const values=validateSettings({...(current??defaults),...patch})
  if(current===undefined||Object.keys(patch).length){
    mkdirSync(dirname(path),{recursive:true,mode:0o700})
    const tmp=path+'.'+randomUUID()
    try {
      writeFileSync(tmp,JSON.stringify(values,null,2)+'\n',{mode:0o600,flag:'wx'})
      renameSync(tmp,path)
    } finally {rmSync(tmp,{force:true})}
  }
  return {...values,path}
}

const charts=['line','bar','pie','ring','radar','timeline','gantt','lis']
const scalar={type:'number',minimum:0,maximum:1}
const str=maxLength=>({type:'string',minLength:1,maxLength})
const obj=(properties,required=[])=>({type:'object',additionalProperties:false,properties,required})
const list=(items,maxItems,minItems=1)=>({type:'array',items,minItems,maxItems})
const series=list({type:'number',minimum:0,maximum:9999},8,2)
const position={x:scalar,y:scalar,label:str(42)}
const item=obj({
  id:str(32),type:{type:'string',enum:['circle','rect','square','text','underline','ringmark',...charts]},
  ...position,tone:{type:'integer',minimum:0,maximum:5},w:{type:'number',minimum:36,maximum:2000},
  h:{type:'number',minimum:12,maximum:1500},data:series,labels:list(str(6),8,2),starts:series,
  frames:list(obj({...position,ms:{type:'integer',minimum:1,maximum:120000}},['ms']),32)
},['type','x','y'])
export const boardTool={
  name:'openskydive_board',
  description:'Draw directly on the Mac desktop. Use open for an editable transparent board, show for your own animated scene, explain for a Chinese request using the selected online model, status or close. For an explicit current-code request, explain with goal 讲解当前代码 reads the focused editor selection or visible text and shares it with the selected provider. Only with user authorization, save captures the board display including other visible apps to a local PNG and returns the path. show replaces the board. Item centers x,y are fractions from top left, w,h in points. Edges are pairs of IDs. Frames use increasing milliseconds. Provide data for charts. Optional speech plays aloud in Chinese. config reads opacity or updates it when explicitly requested.',
  inputSchema:obj({
    command:{type:'string',enum:['open','show','explain','close','status','save','config']},
    goal:str(1500),items:list(item,32),edges:list(list(str(32),2,2),64,0),
    speech:list(str(96),5),dark:{type:'boolean'},pass:{type:'boolean'},
    background:{type:'integer',minimum:5,maximum:30,multipleOf:5},
    elements:{type:'integer',minimum:0,maximum:60,multipleOf:5}
  },['command'])
}

// Apply the same bounds at both ends of the local socket, even for non-MCP callers.
function check(v,s,key='board'){
  const fail=()=>{throw Error('Invalid board field: '+key)}
  if(s.type==='object'){
    if(!v||typeof v!=='object'||Array.isArray(v)||s.required.some(k=>!Object.hasOwn(v,k)))fail()
    for(const [k,value] of Object.entries(v)){
      if(!Object.hasOwn(s.properties,k))fail()
      check(value,s.properties[k],k)
    }
  }else if(s.type==='array'){
    if(!Array.isArray(v)||v.length<s.minItems||v.length>s.maxItems)fail()
    for(const x of v)check(x,s.items,key)
  }else if(s.type==='string'){
    if(typeof v!=='string'||!v.trim()||v.length>s.maxLength||s.enum&&!s.enum.includes(v)||/[\x00-\x1f<>]/.test(v))fail()
  }else if(s.type==='boolean'){if(typeof v!=='boolean')fail()}
  else if(!Number.isFinite(v)||v<s.minimum||v>s.maximum||s.type==='integer'&&!Number.isInteger(v)||s.multipleOf&&v%s.multipleOf)fail()
}
export function boardRequest(args){
  check(args,boardTool.inputSchema)
  const {command,items,edges=[],goal}=args
  const allowed={show:['items','edges','speech','dark','pass'],explain:['goal'],config:['background','elements']}
  if(Object.keys(args).some(k=>k!=='command'&&!allowed[command]?.includes(k)))throw Error('Unexpected arguments for '+command)
  if(command==='show'){
    if(!items)throw Error('Missing items')
    const ids=new Set()
    for (const o of items){
      if(o.id&&ids.has(o.id))throw Error('Duplicate ID')
      if(o.id)ids.add(o.id)
      if(charts.includes(o.type)&&!o.data||o.labels&&o.labels.length!==o.data?.length||o.starts&&o.starts.length!==o.data?.length)throw Error('Invalid chart series')
      let last=0
      for(const f of o.frames??[]){
        if(f.ms<=last)throw Error('Frame times must increase')
        last=f.ms
      }
    }
    for(const [a,b] of edges)if(a===b||!ids.has(a)||!ids.has(b))throw Error('Invalid edge')
    if(JSON.stringify(args).length>36000)throw Error('Scene too large')
  }
  if(command==='explain'&&(!goal||['open','close','save'].includes(inkIntent(goal))))throw Error('请输入要讲解的内容')
  return args
}
export async function explainBoard(text,signal,model=liveConfig()?.model){
  if(usesMotor(liveConfig()))throw Error('SASH 动作模型不支持文字分析和讲解')
  if(!isRealtime(model))throw Error(setupLive)
  const {infer}=await import('./inference.mjs')
  const goal=inkIntent(text)?text:'在屏幕上讲解'+text
  return infer({model},signal,g=>planInk(goal,g))
}
export async function callBoard(args,signal){
  boardRequest(args)
  const {command,...options}=args
  if(command==='config')return boardConfig(options)
  const {presentBoard}=await import('./result.mjs')
  return presentBoard(args,signal)
}
