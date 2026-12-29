import { direct } from './intent.mjs'
import { plannerPrompt } from './atomic-plan.mjs'
import { editPlan } from './session-plan.mjs'
import { hints } from './live-memory.mjs'

// One complete submission can authorize several derived nodes. Bind each
// proposal to that frozen input revision, without inventing substring offsets.
export async function propose(view,nodes,api,model,signal,notes=[]){
  const fragment=view.segments.find(s=>s.state==='unsubmitted')
  if(!fragment)return {pending:false}
  const ids=nodes.filter(n=>['held','active'].includes(n.state)).map(n=>n.nodeId)
  const allowed=['append','clarify','noAction',...ids.flatMap(id=>['cancel:'+id,'replace:'+id])]
  const format={type:'object',additionalProperties:false,required:['updates'],properties:{
    updates:{type:'array',minItems:1,items:{type:'object',additionalProperties:false,required:['relation','goal'],
      properties:{relation:{type:'string',enum:allowed},goal:{type:'string'}}}}}}
  const system=plannerPrompt+'\n本次只返回增量 updates。对当前 user_request 推导原子目标 goal 并逐项选择 relation。append 新任务，replace:编号 修改未完成目标，cancel:编号 取消，noAction 闲聊，clarify 无法确定。取消或闲聊时 goal 留空。不要重复创建已完成的效果。window 和 notes 只供理解上下文。'
  const response=await api('chat',{model,think:false,stream:false,format,options:{num_predict:2048,temperature:0},
    messages:[{role:'system',content:system},{role:'user',content:JSON.stringify({user_request:fragment.text,window:view,notes})}]},signal)
  const reply=await response.json()
  signal.throwIfAborted()
  if(reply.error||reply.done_reason==='length')throw Error('Incomplete relation plan')
  const result=JSON.parse(reply.message.content)
  if(!Array.isArray(result?.updates)||!result.updates.length||Object.keys(result).length!==1)throw Error('Incomplete relation plan')
  let next=1
  const edits=[],ranges=[],used=new Set(nodes.map(n=>n.nodeId))
  for(const update of result.updates){
    const {relation,goal}=update??{}
    if(!allowed.includes(relation)||typeof goal!=='string'||Object.keys(update).length!==2)throw Error('Invalid relation')
    if(relation==='clarify'||relation==='noAction')return {clarify:relation==='clarify'||result.updates.length>1,noAction:relation==='noAction'&&result.updates.length===1}
    const [op,target]=relation.split(':')
    while(used.has('T'+next))next++
    const nodeId=target??'T'+next
    used.add(nodeId)
    if(edits.some(e=>e.nodeId===nodeId))return {clarify:true}
    const original=nodes.find(n=>n.nodeId===nodeId)
    edits.push(op==='cancel'?{op,nodeId}:{op:op==='append'?'add':op,nodeId,goal,
      controller:original?.step.controller??'vision',...(op==='append' && edits.at(-1)?.op==='add'?{after:[edits.at(-1).nodeId]}:{})})
    ranges.push({rev:fragment.rev,start:fragment.start,end:fragment.end})
  }
  // Panel controllers include native tools. Relation proposals are advisory,
  // only the host session applies the session editor's controller protocol.
  if(nodes.every(n=>['vision','read','guide'].includes(n.step?.controller)))await editPlan(nodes,edits,signal)
  return {edits,ranges,requiresHalt:!!nodes.some(n=>n.state==='active') && edits.some(e=>e.op!=='add')}
}

export async function suggest(session,use,signal){
  const {window,epoch,planRev,sessionId,lastInput}=session.window()
  const nodes=session.nodes
  if(window.preview)return {pending:true}
  const request=window.segments.find(s=>s.state==='unsubmitted')
  if(!request)return {pending:false}
  const model=session.model?.config?.model
  if(!model)return {unavailable:true}
  const local=AbortSignal.any([signal,AbortSignal.timeout(12000)])
  const notes=await hints(request.text)
  for(let attempt=0;attempt<2;attempt++){
    try{
      const proposal=await use(local,api=>propose(window,nodes,api,model,local,notes.map(n=>n.text)))
      local.throwIfAborted()
      if(session.ended||session.lastInput!==lastInput||session.epoch!==epoch||session.planRev!==planRev)
        throw Error('Superseded suggestion')
      return {sessionId,epoch,inputRev:window.inputRev,basePlanRev:planRev,proposal}
    }catch{
      signal.throwIfAborted()
      if(session.ended||session.lastInput!==lastInput||session.epoch!==epoch||session.planRev!==planRev)return {superseded:true}
      if(local.aborted||attempt)return {pending:true,retryable:true}
    }
  }
}

// A correction may arrive while the previous verified step is finishing.
// Only a not-yet-started suffix can be stopped here. A different goal must
// go through the original submission/permission checks as its own job.
export function planBoundary(turn,next,steps,index,model,use,signal,online=false){
  const nodes=steps.map((step,i)=>({nodeId:'T'+(i+1),version:1,step,requires:[],after:[],state:i<index?'verified':'held'}))
  let view=turn.input.view()
  view.nodes=nodes.map(({nodeId,state,step})=>({key:nodeId,state,goal:step.goal}))
  const relevant=view.segments.filter(s=>s.rev===next.rev)
  if(!relevant.length)return Promise.resolve('review')
  const correction=relevant.map(s=>s.text).join('').trim()
  if(online&&turn.liveRevision!==next.liveRevision)return 'review'
  const match=/^(?:取消|跳过)第([一二三四五六七八九十]|\d{1,2})步[。!]?$|^第([一二三四五六七八九十]|\d{1,2})步改成(.+)$/u.exec(correction)
  if(match){
    const value=match[1]??match[2]
    const at=(Number(value)||'零一二三四五六七八九十'.indexOf(value))-1
    if(at<index || at>=steps.length)return 'review'
    if(!match[3])return {op:'cancel',index:at,explicit:true}
    const goal=match[3].trim()
    if(!['application','wechat','iterm'].includes(direct({mode:'control',goal})?.routine))return {op:'replace',index:at,correction}
    return {op:'replace',index:at,goal,explicit:true}
  }
  // Keep other unsubmitted turns as context only.
  view.segments=view.segments.map(s=>s.rev!==next.rev&&s.state==='unsubmitted'?{...s,state:'deferred'}:s)
  if(online){
    // Scope online corrections to the current plan and new submission.
    view={segments:view.segments.filter(s=>s.rev===next.rev),nodes:view.nodes}
  }
  const active=AbortSignal.any([signal,AbortSignal.timeout(online?15000:8000)])
  return use(active,api=>propose(view,nodes,api,model,active)).then(plan=>{
    active.throwIfAborted()
    if(plan.noAction||plan.edits?.every(e=>e.op==='add'))return 'continue'
    if(plan.edits?.length!==1)return 'review'
    const edit=plan.edits[0]
    if(edit.op!=='cancel'&&edit.op!=='replace')return 'review'
    return {index:nodes.findIndex(n=>n.nodeId===edit.nodeId),op:edit.op,correction}
  }).catch(()=>{signal.throwIfAborted();return 'review'})
}

// Recompute proposals only. Never repeat a desktop command and never keep
// ownership of a host request while waiting for an unavailable model.
export class SuggestionRetry {
  constructor(run,version,baseMs=1000){
    this.run=run
    this.version=version
    this.baseMs=baseMs
  }
  abort(){
    clearTimeout(this.timer)
    this.control?.abort()
    this.control=this.timer=this.result=this.running=undefined
  }
  get state(){
    if(!this.control||this.stamp!==this.version())return 'idle'
    return this.result?'ready':this.timer?'backoff':this.running?'generating':'idle'
  }
  async request(signal){
    signal.throwIfAborted()
    if(this.state==='ready')return structuredClone(this.result)
    if(this.state!=='idle')return {pending:true,retryable:true}
    this.abort()
    this.stamp=this.version()
    const control=this.control=new AbortController()
    let failures=0
    const run=async active=>{
      if(control!==this.control||this.stamp!==this.version())return {superseded:true}
      this.timer=undefined
      this.running=true
      let result
      try{result=await this.run(active)}
      finally{if(control===this.control)this.running=false}
      active.throwIfAborted()
      if(control!==this.control||this.stamp!==this.version())return {superseded:true}
      if(!result.retryable){
        if(result.proposal)this.result=structuredClone(result)
        return result
      }
      const retryAfterMs=Math.min(30000,this.baseMs*2**Math.min(failures++,5))
      this.timer=setTimeout(()=>run(control.signal).catch(()=>{}),retryAfterMs)
      this.timer.unref()
      return {...result,retryAfterMs}
    }
    return run(AbortSignal.any([signal,control.signal]))
  }
}
