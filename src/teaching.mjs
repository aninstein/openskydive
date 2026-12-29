import { isDeepStrictEqual } from 'node:util'
import { fields } from './session-plan.mjs'
import { manage, saveLesson, resolveBinding, settleBinding, suggestBindings } from './lesson-store.mjs'

const id={type:'string',maxLength:36}
const version={type:'integer',minimum:1}
const step={type:'integer',minimum:0,maximum:7}
const modes=['begin','pause','continue','listen','unlisten','shortcut','note','cue','finish','discard','edit','keep','save',
  'list','suggest','preview','rollback','disable','forget']
export const teachingFields={mode:{type:'string',enum:modes},lessonId:id,revision:version,step,
  planId:id,version,note:{type:'string',maxLength:240},edit:{type:'string',enum:['delete','manual','parameter','explain']}}
export const strategySchema={type:'object',additionalProperties:false,required:['planId','version','step'],
  properties:{planId:id,version,step},description:'Explicit opt-in for one current step. Candidate trials require the independently selected action.'}

export class Teaching {
  constructor(bridge){
    if(bridge.capabilities.guidedLesson!==1)throw Error('Guided teaching unavailable')
    this.bridge=bridge
    bridge.onLesson=lesson=>{
      if(this.lesson?.id===lesson.id && lesson.revision<=this.lesson.revision)return
      this.lesson=lesson.phase==='discarded'?undefined:lesson
      this.reset()
    }
  }
  get blocked(){return !!this.lesson && this.lesson.phase!=='kept'}
  reset(){this.trial=this.progress=undefined}
  close(){this.bridge.onLesson=undefined;this.lesson=this.scene=undefined;this.reset()}
  async change(c,s,signal){
    const {mode,lessonId,revision,step,note,edit,planId,version}=c
    const lesson=this.lesson
    const ref={planId,version}
    if(c.event==='strategy'){
      if(mode==='suggest'){
        this.check(s)
        return {suggestions:suggestBindings(this.scene,s.active.step,s.sessionId,this.progress)}
      }
      if(mode==='preview'){
        const {token,...preview}=this.match({planId,version,step},s)
        return {preview}
      }
      if(mode!=='list')this.reset()
      return {strategies:manage(mode,ref)}
    }
    if(mode==='begin'){
      if(this.blocked||s.turn||s.playing||s.pendingEffect)throw Error('Resolve previous work before teaching')
      this.lesson=undefined
      s.hold()
    }else{
      if(!lesson||lesson.id!==lessonId||lesson.revision!==revision)throw Error('Stale lesson revision')
      if(['review','kept'].includes(lesson.phase)){
        if(s.active && mode==='edit')throw Error('Pause before editing a lesson')
        if(mode==='discard'){this.lesson=undefined;return}
        if(mode==='edit'){
          const row=lesson.steps[step]
          if(!Number.isInteger(step)||!row)throw Error('Unknown lesson step')
          if(edit==='delete')lesson.steps.splice(step,1)
          else if(edit==='manual'||edit==='parameter')row[edit]=true
          else if(edit==='explain' && typeof note==='string' && note.trim() && note.length<=240)row.rule=note
          else throw Error('Invalid correction')
          lesson.phase='review'
        }else if(mode==='keep'||mode==='save'){
          const saved=mode==='save'?saveLesson(lesson.steps,s.sessionId,ref):undefined
          this.lesson=undefined
          if(!saved)this.lesson={...lesson,phase:'kept',revision:revision+1}
          return {saved}
        }else throw Error('Review the finished lesson')
        lesson.revision++
        return
      }
      if(mode==='listen'&&(!s.voice||s.muted||s.playing||s.turn||lesson.phase!=='recording'||
         this.bridge.capabilities.lessonVoice!==1))throw Error('Teaching microphone unavailable')
      if(!['pause','continue','listen','unlisten','shortcut','note','cue','finish','discard'].includes(mode)||
         (['note','cue'].includes(mode)&&(typeof note!=='string'||!note.trim()||note.length>240||s.playing))||
         (mode==='continue'&&(s.turn||s.playing)))throw Error('Invalid teaching operation')
    }
    const result=await this.bridge.send({op:'guided',mode,step:revision,instanceID:lessonId,note},signal)
    if(!result.accepted)throw Error('Lesson not acknowledged')
  }
  check(s){
    if(this.blocked||!s.active||!s.ticket||!this.scene||s.observation!==this.scene.frame||
       s.bridge.panelPaused||s.pendingEffect||s.restrictions.size)throw Error('Resume and observe before using a strategy')
    if(this.progress&&(this.scene.windowID!==this.progress.windowID||this.scene.displayID!==this.progress.displayID||
       this.scene.bundle!==this.progress.bundle))throw Error('Strategy window changed')
  }
  match(ref,s){
    fields(ref,['planId','version','step'])
    this.check(s)
    return resolveBinding(ref,this.scene,s.active.step,s.sessionId,this.progress)
  }
  action(ref,s,actions){
    const trial=this.match(ref,s)
    if(actions===undefined && (trial.state!=='verified'||!trial.explicit))throw Error('Provide an independently authorized action')
    if(actions!==undefined&&!isDeepStrictEqual(actions,[trial.action]))throw Error('Strategy action mismatch')
    return trial
  }
  finish(command,current,before,result){
    const trial=this.trial
    this.reset()
    if(!trial||!current||command.outcome!=='verified'||before.scope!==result.scope||
       before.windowID!==result.windowID||before.bundle!==result.bundle||
       (trial.method ? result.methodDeclaration!==trial.action.target :
         result.controls?.filter(c=>c.text===trial.until).length!==1))return
    try{
      const next=settleBinding(trial)
      if(next)this.progress={...next,windowID:result.windowID,displayID:result.displayID,bundle:result.bundle}
    }catch{
      // A forgotten version or unavailable store must never invalidate an
      // already executed desktop command or cause a retry.
      this.learningSkipped=true
    }
  }
}
