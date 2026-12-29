import { isRealtime, useRealtime } from './realtime-client.mjs'
// One request at a time. No conversation store, profile or assistant lifecycle.
import { Bridge } from './bridge.mjs'

export async function infer({ model, remote, think }, signal, run) {
  if(isRealtime(model))return useRealtime(model,signal,api=>run(async(instructions,prompt,format)=>{
    const result=await api('chat',{model,format,stream:false,messages:[
      {role:'system',content:instructions},{role:'user',content:prompt}
    ]})
    return (await result.json()).message.content
  }))
  if (remote) {
    const bridge = new Bridge()
    try {
      return await run(
        async (instructions, prompt) =>
          (await bridge.send({ op: 'chat', instructions, prompt, remote, ...(think===false && {think:false}) }, signal)).content,
      )
    } finally {
      await bridge.stop()
    }
  }
  throw Error('请配置在线 Live 模型')
}
