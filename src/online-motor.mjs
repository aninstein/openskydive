// SASH motor action grammar. See src/official_motor/NOTICE for upstream credit.
import {readFileSync} from 'node:fs'
import {motorAction} from './motor.mjs'
import {inputAllowed} from './navigation-keys.mjs'

const template=readFileSync(new URL('./official_motor/system_prompt.txt',import.meta.url),'utf8')
const keyNames=new Map(Object.entries({
  lb:'LMB',rb:'RMB',mb:'MMB',lmb:'LMB',rmb:'RMB',mmb:'MMB',
  zero:'0',one:'1',two:'2',three:'3',four:'4',five:'5',six:'6',seven:'7',eight:'8',nine:'9',
  escape:'esc',lctrl:'ctrl',rctrl:'ctrlright',lalt:'alt',ralt:'altright',lshift:'shift',rshift:'shiftright'
}))
function key(name){
  const lower=name.toLowerCase()
  if(keyNames.has(lower))return keyNames.get(lower)
  if(/^(?:[a-z0-9]|ctrl|alt|shift|esc|space|tab|backspace|enter|pageup|pagedown|end|home|left|right|up|down)$/.test(lower))return lower
  throw Error('online-action')
}
const split=n=>Array.from({length:6},(_,i)=>Math.sign(n)*(Math.floor(Math.abs(n)/6)+(i<Math.abs(n)%6?1:0)))
export function decodeMotor(text,state,goal){
  const parts=text.trim().split('<|action_start|>')
  if(parts.length!==2||!parts[1].endsWith('<|action_end|>')||parts[0].includes('<|action_end|>'))throw Error('online-format')
  const [motion,...slices]=parts[1].slice(0,-'<|action_end|>'.length).split('<|action_sep|>')
  const numbers=motion.trim().split(/\s+/)
  if(slices.length!==6||numbers.length!==3||numbers.some(x=>!/^[-+]?\d{1,5}$/.test(x)))throw Error('online-format')
  const [x,y,w]=numbers.map(Number)
  if(Math.abs(x)>1280||Math.abs(y)>720||Math.abs(w)>120)throw Error('online-action')
  const keys=slices.map(s=>s.trim()?Array.from(new Set(s.trim().split(/\s+/).map(key))):[])
  const drag=keys.filter(k=>k.includes('LMB')).length>=3 && (x||y)
  const result=motorAction({mode:drag?'drag_start':'move_or_key',keys,wheel:split(w),
    dx:split(Math.round(x*state.width/1280)),dy:split(Math.round(y*state.height/720))},state)
  const kind=result.action.kind
  if(kind==='blocked'||result.action.modifiers?.length&&!inputAllowed(goal,'key')||!inputAllowed(goal,kind) || state.mode==='guide' && kind!=='mark')throw Error('online-action')
  return result
}

export function onlineMotor(send){
  let previous
  return async(goal,state,signal)=>{
    const {width,height,cursor,jpeg,displayID,windowID}=state
    if(!jpeg || !cursor || ![width,height,...cursor].every(Number.isSafeInteger) || cursor.length!==2 ||
       width<=0||height<=0||cursor[0]<0||cursor[1]<0||cursor[0]>=width||cursor[1]>=height ||
       !['guide','control'].includes(state.mode))throw Error('SASH 动作模型需要任务画面和指针位置，不支持文字问答。')
    const scope=JSON.stringify([goal,displayID,windowID,width,height])
    const content=await send({instructions:template.replaceAll('<instruction>',()=>goal),
      prompt:previous===scope?'continue':'reset',tokens:384,images:[jpeg],
      cursor:[Math.min(1279,Math.round(cursor[0]*1280/width)),Math.min(719,Math.round(cursor[1]*720/height))]},signal)
    const decision=decodeMotor(content,state,goal)
    previous=scope
    return decision
  }
}
