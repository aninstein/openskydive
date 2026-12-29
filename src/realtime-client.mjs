import { AsyncLocalStorage } from 'node:async_hooks'
import {onlineMotor} from './online-motor.mjs'
import { Bridge } from './bridge.mjs'
import {usesMotor,publicSelection,protocolOf,liveConfig,setupLive} from './live-config.mjs'
export * from './live-config.mjs'
// Adapt the existing tool-specific prompts to a single text/image response.
// Never expose action tools to the socket or accept model-supplied RPC names.
export function realtimeInput({messages,format,options}) {
  const [system,...turns] = messages
  if (system?.role!=='system' || typeof system.content!=='string' || !turns.length ||
      turns.some(t=>t.role!=='user'||typeof t.content!=='string')) throw Error('Invalid Live input')
  const schema = format ? '\nOutput only valid JSON, no markdown. Schema: '+JSON.stringify(format) : ''
  return {
    instructions:system.content+schema,
    prompt:turns.map(t=>t.content).join('\n'),
    images:turns.flatMap(t=>t.images??[]),
    tokens:options?.num_predict??2048
  }
}

const sessions = new AsyncLocalStorage()

export function realtimeSession(config,connect=()=>new Bridge()) {
  config=config && publicSelection(config)
  if (!config) throw Error(setupLive)
  let bridge, busy=false, closed=false
  const close=async()=>{
    closed=true
    await bridge?.stop()
  }
  const use=async(signal,work)=>{
    signal.throwIfAborted()
    const api=async(route,body,turn)=>{
      const active=turn ? AbortSignal.any([signal,turn]) : signal
      active.throwIfAborted()
      if(closed || route!=='chat' || body.model!==config.model) throw Error('online-config')
      if(usesMotor(config))throw Error('SASH 动作模型不支持文字请求')
      const liveInput=realtimeInput(body)
      if(busy)throw Error('Live 请求尚未结束')
      if(!bridge || bridge.stopping || bridge.ended)bridge=connect()
      const current=bridge
      const request=async partial=>{
        busy=true
        try{
          const {content}=await current.send({op:'liveGenerate',liveConfig:config,liveInput},active,partial)
          active.throwIfAborted()
          if(typeof content!=='string'||!content.trim())throw Error('online-response')
          if(body.format){
            const value=JSON.parse(content)
            if(!value||typeof value!=='object')throw Error('online-format')
          }
          return content
        }catch(error){
          active.throwIfAborted()
          throw error
        }finally{busy=false}
      }
      // Only readbacks may consume deltas. Action JSON stays buffered until
      // response.done is completed and the full value has been parsed.
      if(body.stream && !body.format){
        const encoder=new TextEncoder()
        let cancelled=false
        return new Response(new ReadableStream({
          async start(controller){
            let text=''
            const emit=(content,done)=>!cancelled && controller.enqueue(encoder.encode(JSON.stringify({message:{content},done})+'\n'))
            try{
              const answer=await request(delta=>{text+=delta;emit(delta,false)})
              emit(text?'':answer,true)
              if(!cancelled)controller.close()
            }catch(error){if(!cancelled)controller.error(error)}
          },
          cancel:()=>{cancelled=true;return current.stop()}
        }))
      }
      const content=await request()
      return Response.json({done:true,message:{content}})
    }
    if(usesMotor(config))api.motor=onlineMotor(async(liveInput,turn)=>{
      const active=turn?AbortSignal.any([signal,turn]):signal
      active.throwIfAborted()
      if(busy||closed)throw Error('online-config')
      if(!bridge||bridge.ended||bridge.stopping)bridge=connect()
      busy=true
      try{
        const {content}=await bridge.send({op:'liveGenerate',liveConfig:config,liveInput},active)
        active.throwIfAborted()
        return content
      }finally{busy=false}
    })
    api.realtime=true
    return work(api)
  }
  return {config,use,close}
}

// A queue turn shares one cancellable native pipe across classification,
// planning, visual steps and repairs. Nested calls cannot switch models.
export async function withRealtime(config,signal,work,connect) {
  signal.throwIfAborted()
  const current=sessions.getStore()
  if(current){
    if(protocolOf(current.config)!==protocolOf(config) || current.config.model!==config?.model || current.config.revision!==config.revision)throw Error('online-config')
    return current.use(signal,work)
  }
  const session=realtimeSession(config,connect)
  try{return await sessions.run(session,()=>session.use(signal,work))}
  finally{await session.close()}
}

export function useRealtime(model,signal,work){
  const config=sessions.getStore()?.config??liveConfig()
  if(!config || config.model!==model)throw Error(setupLive)
  return withRealtime(config,signal,work)
}

// Keep one socket across submissions in the same floating conversation.
// Every response still uses conversation:none and an explicit history.
export function realtimeConversation(lifetime,connect) {
  let session, idle
  const close=()=>{
    clearTimeout(idle)
    const current=session
    session=undefined
    return current?.close()
  }
  lifetime.addEventListener('abort',close,{once:true})
  const run=async(config,signal,work)=>{
    const active=AbortSignal.any([lifetime,signal])
    active.throwIfAborted()
    clearTimeout(idle)
    if(session && (protocolOf(config)!==protocolOf(session.config) || config.revision!==session.config.revision || config.model!==session.config.model))await close()
    const current=session??=realtimeSession(config,connect)
    try{
      return await sessions.run(current,()=>current.use(active,work))
    }finally{
      if(session===current){
        if(active.aborted)await close()
        else idle=setTimeout(close,60000).unref()
      }
    }
  }
  return {run,close}
}
