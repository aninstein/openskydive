import { setTimeout as sleep } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import { isRealtime, usesMotor, liveConfig, realtimeConversation } from './realtime-client.mjs'
import { suggest,SuggestionRetry } from './live-planner.mjs'
import { LiveInput } from './live-input.mjs'
import { budgets } from './tasks.mjs'
import { executePlan } from './workflow.mjs'
import { allowedAction, methodGoal, requestedGesture } from './navigation-keys.mjs'
import { editPlan, editsSchema, fields, ready, settled } from './session-plan.mjs'
import { Teaching, teachingFields } from './teaching.mjs'
import { saveSession } from './session-store.mjs'

const limits=budgets.conversation
const changes={
  lesson:['mode','lessonId','revision','note','edit','step','planId','version'],
  strategy:['mode','planId','version','step'],
  input:['source','text','sequence','audioToken','partial'],window:[],suggest:[],dismiss:['inputRev','basePlanRev','ranges'],
  commit:['decisionId','inputRev','basePlanRev','edits','ranges','restrictions'],halt:[],
  status:[], pause:[], mute:[], unmute:[], playbackStart:[], playbackEnd:[],
  onset:['turnId','source','audioToken','sequence','echo'],
  final:['turnId','basePlanRev','edits','restrictions'],
  recheck:['basePlanRev'],resume:['basePlanRev','nodeId'], review:['basePlanRev','nodeId','commandID','outcome','frame']
}
const id={type:'string',maxLength:36}
const revision={type:'integer',minimum:0}
export const sessionSchema={
  type:'object',additionalProperties:false,required:['event','sessionId'],
  description:'Host user events only. Use current epoch. Onset revokes control. Final edits require the same turnId and basePlanRev. Explicitly resume one ready node and observe before acting. Review only after user confirmation on a fresh frame.',
  properties:{
    ...teachingFields,event:{type:'string',enum:[...Object.keys(changes),'recover']},sessionId:id,epoch:revision,basePlanRev:revision,
    decisionId:{type:'string',maxLength:64},text:{type:'string',maxLength:1500},partial:{type:'boolean'},inputRev:revision,
    ranges:{type:'array',maxItems:24,items:{type:'object',required:['rev','start','end'],additionalProperties:false,properties:{rev:revision,start:revision,end:revision}}},
    turnId:{type:'string',maxLength:64},source:{type:'string',enum:['text','voice']},
    audioToken:id,sequence:{type:'integer',minimum:1},echo:{type:'boolean'},
    edits:editsSchema,restrictions:{type:'array',items:{type:'string',enum:['read-only','no-send']}},
    nodeId:editsSchema.items.properties.nodeId,commandID:id,frame:{type:'string'},
    outcome:{type:'string',enum:['applied','progress','not-applied']}
  }
}

const clean=s=>s?.frame && !s.stale && !s.obsolete && !s.partialInput && !s.interrupted &&
  !s.observeError && !s.takeover && s.userCorrection===undefined
const unresolved=c=>['pending','unknown'].includes(c.outcome)

// A host controls one desktop lease. A turn edits the plan, never grants
// control. Each handback needs a fresh observation and a new action ticket.
export class LiveSession {
  sessionId=randomUUID()
  epoch=0
  planRev=0
  nodes=[]
  commands=[]
  turns=new Map()
  deadline=performance.now()+limits.minutes*60000
  restrictions=new Set()
  sequence=0
  constructor(bridge,{persist=false,voice=false,teaching=false,liveInputV2=false,method}={},checkpoints) {
    if(!bridge?.capabilities?.interruptWhileBusy || !bridge.instanceID)throw Error('Native interruption unavailable')
    this.bridge=bridge
    if(checkpoints){
      this.hostPlanned=true
      this.nodes=checkpoints
      this.planRev=1
      this.nodes[0].state='active'
    }
    if(method && (!teaching||bridge.capabilities.methodLesson!==1))throw Error('Method teaching unavailable')
    if(liveInputV2){
      this.input=new LiveInput({logging:persist && process.env.OPENSKYDIVE_NO_MEMORY!=='1'})
      this.lastInput=0
      this.decisions=new Map()
    }
    this.method=method
    if(teaching)this.teaching=new Teaching(bridge)
    this.persist=persist && process.env.OPENSKYDIVE_NO_MEMORY!=='1' && process.env.OPENSKYDIVE_NO_LOG!=='1'
    this.voice=voice
    this.muted=!voice
    if(voice)this.audioToken=randomUUID()
    bridge.onTakeover=physical=>{
      if(!this.interrupting && !this.ended){
        // Physical input invalidates the desktop ticket, not an utterance
        // being transcribed or its matching plan revision.
        if(physical && this.turn){
          this.ticket=this.observation=undefined
          return
        }
        const node=physical && !this.turn && !this.teaching?.blocked && this.active
        this.hold()
        this.epoch++
        this.yielded=node?{node,epoch:this.epoch,rev:this.planRev}:undefined
        this.turn=undefined
        this.save()
      }
    }
    bridge.onPhysicalResume=()=>{
      if(this.yielded){ this.yielded.released=true;this.restoreAfterYield() }
    }
    this.save()
  }
  restoreAfterYield(){
    const y=this.yielded
    if(!y?.released || this.commands.some(c=>c.outcome==='pending'))return
    this.yielded=undefined
    if(this.ended||this.turn||this.interrupting||this.active||this.pendingEffect||
      y.epoch!==this.epoch||y.rev!==this.planRev||y.node.state!=='held'||this.teaching?.blocked)return
    // Reopen the node, never the old command, observation or action ticket.
    y.node.state='active'
    this.observation=this.ticket=undefined
    this.save()
  }
  get pendingEffect(){return this.commands.some(c=>unresolved(c)||c.outcome==='late-verified')}
  get active(){return this.nodes.find(n=>n.state==='active')}
  snapshot(){
    return {version:1,sessionId:this.sessionId,epoch:this.epoch,planRev:this.planRev,
      restrictions:[...this.restrictions],persistent:this.persist,ended:!!this.ended,
      nodes:this.nodes.map(({step,...n})=>({...n,after:[...n.after],requires:[...n.requires],controller:step.controller})),
      commands:this.commands.map(c=>({...c}))}
  }
  status(){
    const next=this.hostPlanned&&!this.ended&&!this.active&&!this.turn&&!this.pendingEffect&&!this.yielded&&
      !this.interrupting&&!this.bridge.panelPaused&&this.nodes.find(n=>ready(this.nodes,n))
    return {
      ...(next&&{nextResume:{event:'resume',nodeId:next.nodeId,sessionId:this.sessionId,epoch:this.epoch,basePlanRev:this.planRev}}),
      ...this.snapshot(),...(this.input && {inputRev:this.input.rev,lastInput:this.lastInput,planning:this.planning?.state??'idle'}),...(this.teaching && {lesson:this.teaching.lesson,learningSkipped:this.teaching.learningSkipped}),muted:this.muted,playing:!!this.playing,audioToken:this.audioToken,
      awaitingFinal:this.turn?.turnId,paused:!this.active,active:this.active?.nodeId,
      waitingForRelease:!!this.interrupting,localPause:!!this.bridge.panelPaused,
      ...(this.yielded && {yieldedNodeId:this.yielded.node.nodeId,waitingForInput:true}),
      ready:this.yielded?[]:this.nodes.filter(n=>ready(this.nodes,n)&&!(this.pendingEffect&&n.step.controller==='vision')).map(n=>n.nodeId),
      timing:this.timing && {...this.timing},
      remaining:limits.steps-this.commands.length,expired:performance.now()>=this.deadline}
  }
  save(){
    if(!this.persist)return
    try{saveSession(this.snapshot())}catch(error){
      this.ended=true
      this.hold()
      void this.bridge.stop()
      throw error
    }
  }
  hold(){
    this.teaching?.reset()
    this.ticket=undefined
    this.observation=undefined
    if(this.active)this.active.state=this.commands.some(c=>c.nodeId===this.active.nodeId&&unresolved(c))?'review':'held'
  }
  close(){
    this.planning?.abort()
    this.modelLife?.abort()
    this.decisions?.clear()
    this.input=this.preview=undefined
    this.teaching?.close()
    this.ended=true
    this.yielded=undefined
    this.hold()
    this.turn=this.audioToken=undefined
    this.bridge.onTakeover=undefined
    this.bridge.onPhysicalResume=undefined
    for(const c of this.commands)if(c.outcome==='pending')c.outcome='unknown'
    this.save()
  }
  async suspend(turn){
    this.planning?.abort()
    this.yielded=undefined
    this.hold()
    this.turn=turn
    this.epoch++
    // In-process transports can publish the takeover synchronously.
    this.interrupting=true
    const pending=this.interrupting=this.bridge.control('interrupt',this.epoch)
    try{
      const ack=await pending
      if(turn && this.turn===turn)this.timing={interruptAckMs:ack.elapsedMs}
      return {...this.status(),waitingForRelease:this.interrupting!==pending,ack}
    }finally{
      if(this.interrupting===pending)this.interrupting=undefined
      this.save()
    }
  }
  async change(change,signal,busy=false){
    const {event,sessionId,epoch,turnId,basePlanRev,nodeId}=change??{}
    if(this.ended || sessionId!==this.sessionId || typeof event!=='string' || !Object.hasOwn(changes,event))
      throw Error('Invalid session event')
    fields(change,['event','sessionId','epoch',...changes[event]])
    if(event==='status')return this.status()
    if(event==='commit' && this.input && change.decisionId!==undefined){
      if(typeof change.decisionId!=='string'||!/^[A-Za-z0-9_-]{1,64}$/.test(change.decisionId))throw Error('Invalid decision')
      const known=this.decisions.get(change.decisionId)
      if(known){
        if(known.body!==JSON.stringify(change))throw Error('Conflicting decision')
        return {...this.status(),duplicate:true,committedRev:known.rev}
      }
    }
    const seen=this.turns.get(turnId)
    if(event==='final' && seen?.revision!==undefined)return {...this.status(),duplicate:true,committedRev:seen.revision}
    if(event==='onset' && seen)return {...this.status(),duplicate:true}
    if(epoch!==this.epoch)throw Error('Stale session epoch')
    signal.throwIfAborted()
    if(event==='halt'){
      this.planning?.abort()
      this.preview=undefined
      return this.suspend()
    }
    if(event==='dismiss'){
      if(this.commands.some(c=>c.outcome==='pending'))throw Error('Wait for receipt')
      if(!this.input || this.preview || this.changing || change.inputRev!==this.input.rev || basePlanRev!==this.planRev ||
         !Array.isArray(change.ranges)||change.ranges.length!==1)throw Error('Invalid dismissal')
      const range=change.ranges[0]
      fields(range,['rev','start','end'])
      this.input.dismiss(range.rev,range.start,range.end)
      this.ticket=this.observation=undefined
      this.planRev++
      this.save()
      return this.window()
    }
    if(event==='suggest'){
      if(!this.input||this.teaching?.blocked)throw Error('Expected live input')
      if(!this.modelLife){
        const config=liveConfig()
        if(!isRealtime(config?.model)||usesMotor(config))return {unavailable:true}
        this.modelLife=new AbortController()
        const conversation=realtimeConversation(this.modelLife.signal)
        this.model={config,use:(signal,work)=>conversation.run(config,signal,work)}
        this.planning=new SuggestionRetry(active=>suggest(this,this.model.use,active),
          ()=>[this.epoch,this.lastInput,this.planRev,this.active?.nodeId,this.teaching?.blocked,this.ended].join('/'))
      }
      return this.planning.request(signal)
    }
    if(event==='input'||event==='window'||event==='commit'){
      if(!this.input)throw Error('Enable liveInputV2 on start')
      if(event==='window')return this.window()
      if(event==='input'){
        const {text,source,sequence,partial}=change
        if(!['voice','text'].includes(source)||typeof text!=='string'||!text.trim()||text.length>1500||
          (partial!==undefined && typeof partial!=='boolean')||!Number.isSafeInteger(sequence)||sequence<=0||
          (source==='voice' && (this.muted||this.playing||change.audioToken!==this.audioToken))||
          this.teaching?.blocked)throw Error('Invalid live input')
        if(sequence<=this.lastInput)return {...this.window(),duplicate:true}
        if(sequence!==this.lastInput+1)throw Error('Missing input sequence')
        if(partial)this.preview={text,source}
        else{
          this.input.append(text,source)
          this.preview=undefined
        }
        this.planning?.abort()
        this.lastInput=sequence
        return this.window()
      }
      if(busy||this.interrupting||this.changing||this.turn||this.teaching?.blocked||this.preview||
          this.commands.some(c=>c.outcome==='pending'))throw Error('Wait for stable input and receipt')
      return this.commitInput(change,signal)
    }
    if(this.input && ['onset','final'].includes(event))throw Error('Use input and commit in V2')
    if(this.input && ['mute','unmute'].includes(event)){
      if(event==='unmute'&&!this.voice)throw Error('Voice was not enabled')
      this.muted=event==='mute'
      this.audioToken=this.muted||this.playing?undefined:randomUUID()
      if(this.preview?.source==='voice')this.preview=undefined
      return this.status()
    }
    if(['mute','pause','playbackStart','playbackEnd','unmute'].includes(event)){
      if(event==='mute'||event==='pause')this.muted=true
      if(event==='unmute'){
        if(!this.voice)throw Error('Voice was not enabled')
        this.muted=false
      }
      if(event==='playbackStart')this.playing=true
      if(event==='playbackEnd'){
        this.playing=false
        if(this.stopRequested!==undefined){
          this.timing={...this.timing,hostPlaybackStopMs:Math.round(performance.now()-this.stopRequested)}
          this.stopRequested=undefined
        }
      }
      this.audioToken=this.muted||this.playing?undefined:randomUUID()
      this.sequence=0
      return this.suspend()
    }
    if(event==='onset'){
      if(typeof turnId!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(turnId)||
          !['text','voice'].includes(change.source)||this.turns.size>=512)throw Error('Invalid turn')
      const voice=change.source==='voice'
      if(voice && !this.playing && (this.muted || change.audioToken!==this.audioToken ||
          !Number.isSafeInteger(change.sequence)||change.sequence<=this.sequence))throw Error('Stale audio')
      if(voice && !this.playing)this.sequence=change.sequence
      const turn={turnId,source:change.source,started:performance.now()}
      if(this.playing)this.stopRequested??=turn.started
      this.turns.set(turnId,turn)
      return this.suspend(voice&&(this.playing||change.echo!==false)?undefined:turn)
    }
    if(busy||this.interrupting||this.changing||this.commands.some(c=>c.outcome==='pending'))throw Error('Wait for release and receipt')
    if(event==='lesson'||event==='strategy'){
      if(!this.teaching)throw Error('Teaching was not enabled')
      this.changing=true
      try{
        const changes=await this.teaching.change(change,this,signal)
        return {...this.status(),...changes}
      }finally{this.changing=false}
    }
    if(this.teaching?.blocked && event!=='final')throw Error('Finish and review the lesson first')
    if(basePlanRev!==this.planRev)throw Error('Stale plan revision')
    this.changing=true
    try{
      if(event==='final'){
        if(!this.turn||this.turn!==seen)throw Error('No matching user turn')
        const restrictions=change.restrictions??[]
        if(!Array.isArray(restrictions)||!restrictions.every(r=>['no-send','read-only'].includes(r)))throw Error('Invalid restrictions')
        const draft=await editPlan(this.nodes,change.edits,signal,{immutable:!!this.input})
        signal.throwIfAborted()
        if(this.ended||epoch!==this.epoch||this.turn!==seen)throw Error('Superseded edit')
        if(draft.filter(n=>!settled(n)).length>limits.steps-this.commands.length)throw Error('Insufficient session budget')
        this.nodes=draft
        for(const restriction of restrictions)this.restrictions.add(restriction)
        this.timing={...this.timing,hostFinalMs:Math.round(performance.now()-seen.started)}
        seen.revision=++this.planRev
        this.turn=undefined
        this.save()
        return this.status()
      }
      const node=this.nodes.find(n=>n.nodeId===nodeId)
      if(this.turn || (!node && event!=='recheck') ||
          (this.active && !(event==='review' && node===this.active)))
        throw Error('Expected a paused task and a finished turn')
      if(event==='resume'||event==='recheck'){
        if(this.yielded)return this.status()
        if(event==='resume'&&(!ready(this.nodes,node)||performance.now()>=this.deadline||this.commands.length>=limits.steps))
          throw Error('Task blocked or budget exhausted')
        if(event==='resume'&&this.pendingEffect&&node.step.controller==='vision')throw Error('Check the previous effect first')
        // Only retry an authenticated idle wait. Never retry an action,
        // a manual pause, a missing acknowledgement or a superseded turn.
        // Leave room for a response before the CLI daemon socket expires.
        const until=Math.min(this.deadline,performance.now()+180000)
        while(this.bridge.panelPaused && !this.ended && epoch===this.epoch){
          signal.throwIfAborted()
          const reply=await this.bridge.control('handback',epoch)
          if(!reply?.waitingForInput || epoch!==this.epoch || this.ended)break
          if(performance.now()>=until)return {...this.status(),waitingForInput:true}
          await sleep(120,undefined,{signal})
        }
        if(this.ended||epoch!==this.epoch||this.bridge.panelPaused||signal.aborted)throw Error('Handback interrupted')
        this.observation=this.ticket=undefined
        if(event==='resume')node.state='active'
      }else{
        this.teaching?.reset()
        if(!this.observation || change.frame!==this.observation || this.bridge.panelPaused)throw Error('Observe again before review')
        const command=this.commands.find(c=>c.commandID===change.commandID&&c.nodeId===nodeId)
        if(node.state==='review'||command){
          if(!command || !['unknown','late-verified'].includes(command.outcome) || !['applied','progress','not-applied'].includes(change.outcome))
            throw Error('Expected explicit review of the original command')
          command.outcome=change.outcome
          if(node.state!=='cancelled')node.state=change.outcome==='applied'?'confirmed':'held'
        }else{
          if(change.commandID!==undefined || change.outcome!=='applied'||(node!==this.active&&!ready(this.nodes,node)))
            throw Error('Task cannot be confirmed')
          node.state='confirmed'
        }
        this.ticket=this.observation=undefined
        this.planRev++
      }
      this.save()
      return this.status()
    }finally{this.changing=false}
  }
  window(){
    for(const node of this.nodes){
      if(this.input.nodes.get(node.nodeId)?.state!==node.state)this.input.settle(node.nodeId,node.state)
    }
    const view=this.input.view()
    const order=new Map(this.nodes.map((n,i)=>[n.nodeId,i]))
    const nodes=view.nodes.sort((a,b)=>a.order||b.order?(a.order??Infinity)-(b.order??Infinity):order.get(a.key)-order.get(b.key)).map(ref=>{
      const n=this.nodes.find(n=>n.nodeId===ref.key)
      return {...ref,goal:n.step.goal,until:n.step.until,requires:n.requires,after:n.after}
    })
    return {...this.status(),window:{...view,nodes,preview:this.preview}}
  }
  async commitInput(change,signal){
    const {inputRev,basePlanRev,edits,ranges,restrictions=[],epoch}=change
    const input=this.input
    if(!inputRev||inputRev!==input.rev||basePlanRev!==this.planRev||!Array.isArray(edits)||
        !Array.isArray(restrictions)||restrictions.some(r=>!['read-only','no-send'].includes(r)))
      throw Error('Stale or invalid input decision')
    if(ranges!==undefined&&(!Array.isArray(ranges)||ranges.length!==edits.length))throw Error('Expected one range per edit')
    if(this.active && (restrictions.length||edits.some(e=>e.op!=='add')))throw Error('Halt before changing active work')
    const targets=new Set()
    const sources=edits.map((e,i)=>{
      const original=this.nodes.find(n=>n.nodeId===e.nodeId)
      if(targets.has(e.nodeId)||original && (settled(original)||original.state==='review'))throw Error('Immutable or duplicate node')
      targets.add(e.nodeId)
      const range=ranges?ranges[i]:{rev:inputRev,start:0}
      fields(range,['rev','start','end'])
      const atoms=input.range(range.rev,range.start,range.end)
      if(atoms.some(a=>a.links.length||a.dismissed))throw Error('Input already submitted')
      return range
    })
    this.changing=true
    try{
      const draft=await editPlan(this.nodes,edits,signal)
      signal.throwIfAborted()
      if(this.ended||this.epoch!==epoch||this.planRev!==basePlanRev||this.preview||input.rev!==inputRev||
        draft.filter(n=>!settled(n)).length>limits.steps-this.commands.length)throw Error('Superseded or over budget')
      for(const n of this.nodes)if(settled(n)&&draft.find(d=>d.nodeId===n.nodeId).version!==n.version)
        throw Error('Immutable history')
      for(const [i,e] of edits.entries()){
        const node=draft.find(n=>n.nodeId===e.nodeId)
        const r=sources[i]
        input.bind(e.nodeId,r.rev,node.state,r.start,r.end,node.version)
      }
      for(const node of draft){
        const ref=input.nodes.get(node.nodeId)
        if(ref)ref.version=node.version
      }
      this.nodes=draft
      for(const r of restrictions)this.restrictions.add(r)
      this.planRev++
      if(change.decisionId){
        this.decisions.set(change.decisionId,{body:JSON.stringify(change),rev:this.planRev})
        if(this.decisions.size>128)this.decisions.delete(this.decisions.keys().next().value)
      }
      this.observation=this.ticket=undefined
      this.save()
      return this.window()
    }finally{this.changing=false}
  }
  observe(state,epoch){
    this.ticket=this.observation=undefined
    if(this.ended||epoch!==this.epoch||this.bridge.panelPaused||!clean(state))return
    if(this.teaching){
      const {frame,scope,bundle,displayID,windowID,keyboard,controls,mode}=state
      this.teaching.scene={frame,scope,bundle,displayID,windowID,keyboard,controls,mode}
    }
    this.observation=state.frame
    if(this.active && this.active.step.controller!=='read')this.ticket=randomUUID()
    return this.ticket
  }
  begin(ticket,before,action,trial,progressUntil){
    if(progressUntil!==undefined && (!this.input||this.method||trial||typeof progressUntil!=='string'||
        !progressUntil.trim()||progressUntil.length>160||!this.active?.step.until||
        progressUntil===this.active.step.until||action.kind!=='click'))throw Error('Invalid progress checkpoint')
    const node=this.active
    if(!node||this.ended||this.teaching?.blocked||this.changing||this.interrupting||!ticket||ticket!==this.ticket||
        !clean(before)||before.frame!==this.observation||this.bridge.panelPaused)throw Error('Resume and observe the current task first')
    if(performance.now()>=this.deadline||this.commands.length>=limits.steps)throw Error('Session budget exhausted')
    if(this.hostPlanned && before.controls?.some(c=>c.text===node.step.until))
      throw Error('Checkpoint already visible. Recheck the task before acting.')
    if(this.method && !['mark','wait'].includes(action.kind) &&
       (action.kind!=='click'||action.target!==this.method||String(action.modifiers)!=='cmd'||
        !methodGoal(node.step.goal,this.method)||!requestedGesture(node.step.goal)||node.step.until!=='已定位方法声明'))
      throw Error('Check current method, gesture and declaration')
    if(!allowedAction(node.step.goal,action)||node.step.controller==='read'||
        (node.step.controller==='guide' && action.kind!=='mark')||
        (this.restrictions.has('read-only') && !['mark','wait'].includes(action.kind))||
        (this.restrictions.has('no-send') && !['mark','wait','move','scroll'].includes(action.kind)))
      throw Error('Action outside session restrictions')
    this.ticket=this.observation=undefined
    if(this.teaching){
      if(trial)this.teaching.trial={...trial,until:node.step.until}
      else this.teaching.reset()
    }
    const command={commandID:randomUUID(),instanceID:this.bridge.instanceID,kind:action.kind,
      nodeId:node.nodeId,version:node.version,epoch:this.epoch,
      planRev:this.planRev,controlRev:before.controlRev,dispatch:'unknown',release:'unknown',outcome:'pending'}
    if(progressUntil)Object.defineProperty(command,'progressUntil',{value:progressUntil})
    this.commands.push(command)
    this.save()
    return command
  }
  async execute(command,before,signal,send){
    const step=this.active.step
    let result,current
    // Run only this explicitly granted step. Settle even if the caller
    // cancels while awaiting its reply. No dependent step starts here.
    await executePlan({steps:[step],commit(){}},signal,async()=>{
      result=await send()
      if(signal.aborted)this.teaching?.reset()
      current=this.finish(command,before,result)
      return {status:current && command.outcome==='verified'?'matched':'unverified',completed:result.completed}
    })
    return {result,current}
  }
  finish(command,before,result){
    const node=this.nodes.find(n=>n.nodeId===command.nodeId)
    const same=result?.commandID===command.commandID && result.commandRev===command.controlRev
    if(same){
      if(['none','partial','complete'].includes(result.dispatch))command.dispatch=result.dispatch
      if(['none','posted'].includes(result.release))command.release=result.release
    }
    const valid=same && Number.isSafeInteger(command.controlRev) && result.completed===1 && clean(result) && result.frame!==before.frame &&
      result.controlRev===command.controlRev && command.dispatch==='complete' && command.release!=='unknown'
    const until=node.step.until
    const count=s=>s.controls?.filter(c=>c.text===until).length??0
    const sameWindow=valid && before.scope && before.scope===result.scope && before.bundle && before.bundle===result.bundle &&
      before.windowID && before.windowID===result.windowID
    const newLabel=until && sameWindow && Array.isArray(before.controls) && count(before)===0 && count(result)===1
    const matched=valid && (this.hostPlanned ? newLabel && before.displayID===result.displayID &&
      (!result.verification || result.verification.verified===true) : this.method ? sameWindow && before.displayID===result.displayID &&
      command.kind==='click' && until==='已定位方法声明' && result.methodDeclaration===this.method &&
      !result.verification && before.controls?.some(c=>c.role==='AXMethodCall'&&c.text===this.method) :
      result.verification ? result.verification.verified===true : newLabel)
    const progress=command.progressUntil && !matched && sameWindow && !result.verification &&
      before.displayID===result.displayID && Array.isArray(before.controls) &&
      !before.controls.some(c=>c.text===command.progressUntil) &&
      result.controls?.filter(c=>c.text===command.progressUntil).length===1
    const current=!this.ended && command.epoch===this.epoch && node===this.active && command.planRev===this.planRev
    command.outcome=progress&&current?'progress':matched?(current?'verified':'late-verified'):same&&command.dispatch==='none'&&
      command.release==='none'&&!result.completed&&!result.partialInput?'not-dispatched':'unknown'
    if(current){
      node.state=command.outcome==='progress'?'active':command.outcome==='verified'?'verified':command.outcome==='unknown'?'review':'held'
      this.planRev++
    }else if(node.state==='review' && command.outcome==='not-dispatched')node.state='held'
    this.input?.settle(node.nodeId,node.state)
    if(this.input)this.input.record('tasks',{event:'receipt',node:this.input.nodes.get(node.nodeId)?.number,
      version:command.version,dispatch:command.dispatch,outcome:command.outcome,
      ...(Number.isSafeInteger(result?.timing?.nativeMs)&&{nativeMs:result.timing.nativeMs})})
    this.teaching?.finish(command,current,before,result)
    this.restoreAfterYield()
    this.save()
    return current
  }
}
