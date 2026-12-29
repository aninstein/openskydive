import { DynamicEndpointing } from './vendor/livekit/endpointing.mjs'
import { cancellable } from './cancel.mjs'

// Voice edges use one monotonic native clock, never the arrival time of IPC.
// A pause suspends dispatch. Only a final command cancels a task.
export class SpeechGate {
  reset(keepHold=false){
    this.release()
    if(!keepHold)this.resume()
    this.policy=new DynamicEndpointing({minDelay:760,maxDelay:1600,alpha:0.65})
    this.last=-1
  }
  constructor(){ this.reset() }
  edge(event,at){
    if(!Number.isFinite(at)||at<this.last)return
    this.last=at
    if(event==='start'){
      this.waiting??=Promise.withResolvers()
      this.policy.onStartOfSpeech(at)
    }else if(event==='quiet')this.policy.onEndOfSpeech(at)
    else if(event==='end')this.release()
    return this.policy.minDelay
  }
  release(){
    this.waiting?.resolve()
    this.waiting=undefined
  }
  hold(){this.holding??=Promise.withResolvers()}
  resume(){
    this.holding?.resolve()
    this.holding=undefined
  }
  async wait(signal){
    while(this.waiting||this.holding){
      const gate=this.waiting??this.holding
      await cancellable(()=>gate.promise,signal)
    }
    signal.throwIfAborted()
  }
}

// Port of UFO's pending_actions / action_execution_started contract
// (MIT, see vendor/UFO-LICENSE). Consume before any asynchronous work.
export function pendingConfirmation(actions) {
  if(!actions.some(action=>action.status==='CONFIRM'))return
  let pending=structuredClone(actions)
  return decision=>{
    if(!pending)throw Error('Approval already consumed')
    if(typeof decision!=='boolean')return
    const snapshot=pending
    pending=undefined
    if(!decision)return []
    for(const action of snapshot)if(action.status==='CONFIRM')action.status='CONTINUE'
    return snapshot
  }
}

export function userControl(text,spoken=false){
  if(typeof text!=='string')return
  const value=text.trim().replace(/[。！!]+$/u,'').trim()
  if(spoken && /^(?:退出|关闭|关停)\s*open\s+skye?\s+dive$/iu.test(value))return 'quit'
  if(spoken && /^(?:听一下|听下)$/u.test(value.replace(/[，,？?]/gu,'')))return 'hold'
  if(/^(?:请|麻烦)?(?:你)?(?:帮我)?(?:(?:退出|关闭|关停|关掉)(?:一下)?\s*(?:OpenSkydive|你自己|自己|自身)|(?:把)?(?:你自己|自己|OpenSkydive)(?:关掉|退出|关停))$|^quit openskydive$/iu.test(value))return 'quit'
  if(/^(?:先别发|别发|先别发送|不要发|不要发送|取消发送|先不发)$/u.test(value))return 'no-send'
  if(/^(?:停|停停|停停停|停止|停一下|停下|先停一下|别动|暂停|取消|全部停下|结束协作|别执行了|先停下|cancel that|停止操作|取消执行|停止当前任务|取消当前任务|停止任务|不要执行了|别继续了|stop(?: now)?)$/iu.test(value))return 'halt'
}
