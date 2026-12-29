// Convert the official protocol's six *held* sets to native, scoped gestures.
// A model displacement never implies a press. Unrepresentable chords fail closed.
const blocked = () => ({action:{kind:'blocked'}})
const inside = (x,y,s) => Number.isInteger(x) && Number.isInteger(y) && x>=0 && y>=0 && x<s.width && y<s.height
const modifiers = new Map([['ctrl','cmd'],['ctrlright','cmd'],['shift','shift'],['shiftright','shift'],['alt','alt'],['altright','alt']])
export function motorAction(plan,state){
  if(!Array.isArray(state.cursor) || state.cursor.length!==2 || !inside(...state.cursor,state) || !['guide','control'].includes(state.mode))return blocked()
  if(![plan.dx,plan.dy,plan.wheel,plan.keys].every(a=>Array.isArray(a)&&a.length===6) ||
      ![...plan.dx,...plan.dy,...plan.wheel].every(Number.isSafeInteger) || !plan.keys.every(Array.isArray))return blocked()
  let [x,y]=state.cursor, wheel=0
  const path=[], edges=[], mods=new Set()
  for(let i=0;i<6;i++){
    x+=plan.dx[i];y+=plan.dy[i];wheel+=plan.wheel[i]
    if(!inside(x,y,state))return blocked()
    path.push([x,y])
    for(const k of plan.keys[i]){
      if(modifiers.has(k))mods.add(modifiers.get(k))
      else if(!plan.keys[i-1]?.includes(k))edges.push(k)
    }
  }
  const moved=x!==state.cursor[0] || y!==state.cursor[1]
  if(state.mode==='guide')return moved || edges.includes('LMB') ? {action:{kind:'mark',x,y}}:blocked()
  const button=edges[0]
  const chord=mods.size ? {modifiers:[...mods]} : {}
  const request={pointerOnly:true,motorOrigin:state.cursor}
  if(mods.size && !button)return blocked()
  if(wheel && (edges.length || Math.abs(wheel)>120))return blocked()
  if(plan.mode==='drag_start'){
    if(edges.length!==1 || button!=='LMB' || !moved)return blocked()
    return {request,action:{kind:'drag',x:state.cursor[0],y:state.cursor[1],toX:x,toY:y,...chord}}
  }
  let kind
  if(edges.length===2 && edges.every(b=>b==='LMB'))kind='doubleClick'
  else if(edges.length>1)return blocked()
  else if(button==='LMB')kind='click'
  else if(button==='RMB')kind='rightClick'
  else if(button){
    if(moved || button==='MMB' || typeof button!=='string')return blocked()
    return {request,action:{kind:'key',key:button,...chord}}
  }else if(wheel)kind='scroll'
  else if(moved)kind='move'
  else return {action:{kind:'wait',ms:80}}
  return {request:{...request,motorPath:path},action:{kind,x,y,...chord,...(wheel && {dy:-Math.sign(wheel)*Math.min(2000,Math.abs(wheel)*38)})}}
}
