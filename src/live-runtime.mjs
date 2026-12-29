import {randomUUID} from 'node:crypto'
import {cancellable} from './cancel.mjs'
export async function sampleImage(color){
  const {PNG}=await import('pngjs')
  const png=new PNG({width:192,height:192})
  for(let i=0;i<png.data.length;i+=4)png.data.writeUInt32BE(color,i)
  return PNG.sync.write(png).toString('base64')
}

// Only the embedding process can supply this adapter. No source paths,
// callbacks or model capabilities are accepted from CLI/MCP parameters.
export function validDescription(text){
  return typeof text==='string' && !!text.trim() && text.length<=2048 && !/^[\[{]/.test(text.trim())
}

export async function qualifyLive(runtime,model,signal){
  signal.throwIfAborted()
  if(!runtime)return
  const active=AbortSignal.any([signal,AbortSignal.timeout(12000)])
  const call=work=>cancellable(work,active)
  try{
    const description=await call(()=>runtime.describe({model,signal:active}))
    if(description?.version!==1 || description.local!==true ||
      !['continuousFrames','cancel','close'].every(k=>description[k]===true))return
    const events=description.systemAudioEvents===true
    const reset=description.reset===true
    // Use only generated solid colors. Exercise a fresh session after
    // cancellation and disconnection. Never reuse either probe session.
    const samples=await Promise.all([sampleImage(0xff0000ff),sampleImage(0x0000ffff)])
    for(const reconnect of [false,true]){
      active.throwIfAborted()
      const lifetime=new AbortController()
      const scope={model,scope:'probe',pageRev:1,viewRev:1,turnId:randomUUID()}
      const session=runtime.openLive({...scope,signal:AbortSignal.any([active,lifetime.signal])})
      const frame=n=>({...scope,sequence:n,captured:n/4,jpeg:samples[n%2],format:'png',words:[]})
      try{
        for(const n of [1,2]){
          if(events && n===2 && await call(()=>session.sendAudio({...scope,sequence:n,hz:440,midi:69,confidence:1,offsetMs:-10},active))!==true)return
          const text=await call(()=>session.sendFrame(frame(n),active))
          if(!validDescription(text))return
        }
        if(reset && await call(()=>session.reset(active))!==true)return
        if(!reconnect){
          const stop=new AbortController()
          const pending=Promise.resolve(session.sendFrame(frame(3),AbortSignal.any([active,stop.signal])))
          stop.abort()
          // The adapter itself must reject cancellation, not just our wrapper.
          if(!await call(()=>pending.then(()=>false,error=>error?.name==='AbortError')))return
        }
      }finally{
        lifetime.abort()
        const closed=session.close()
        await call(()=>closed)
      }
    }
    return {continuousFrames:true,systemAudioEvents:events,cancel:true,close:true,reset}
  }catch{signal.throwIfAborted()}
}

// Drop raw and unrecognized fields. The native screen and audio helpers
// share system uptime, not the relative clocks of their individual sessions.
export function alignedEvent(event,timing,firstMs,frameMs){
  const {hz,midi,confidence}=event??{}
  const start=timing?.startMs
  if(![firstMs,frameMs,start,confidence].every(Number.isFinite) ||
    start<firstMs || start>frameMs || frameMs-start>250 || confidence<0 || confidence>1 ||
    !(hz===null && midi===null || Number.isFinite(hz)&&hz>0&&hz<=24000&&Number.isFinite(midi)))return
  return {hz,midi,confidence,offsetMs:Math.round(start-frameMs)}
}
