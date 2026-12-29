import { readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

export const liveMotor = 'openskydive-9b-preview'
// Suggestions for the picker, never an allow-list.
export const realtimeModels = Object.freeze(['gpt-realtime-2.1-mini','gpt-realtime-2.1',liveMotor])
export const transports = Object.freeze(['realtime','chat','responses','sash'])
export const isRealtime = id => typeof id==='string' && id!=='host' && id.length>0 &&
  id.length<=256 && id.trim()===id && !/\p{Cc}/u.test(id)
export const protocolOf = config => config?.transport ?? (config?.model===liveMotor?'sash':'realtime')
export const usesMotor = config => protocolOf(config)==='sash'
export const setupLive = '请运行 openskydive config 配置 Live 模型。'

// CLI and queued jobs carry only the model, transport and opaque selection
// revision. The native service reads the endpoint and key on each dispatch.
export function publicSelection({model,revision,transport}){
  if(!isRealtime(model)||!(/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(revision))||
     (transport!=null&&!transports.includes(transport)))return
  return {model,revision,...(transport!=null&&{transport})}
}
export function liveConfig(file = join(homedir(),'Library/Application Support/OpenSkydive/realtime.json')) {
  try {
    const raw=JSON.parse(readFileSync(file,'utf8'))
    const selected=publicSelection(raw)
    if(!selected)return
    const kind=protocolOf(selected)
    if(raw.endpoint!=null){
      if(typeof raw.endpoint!=='string'||raw.endpoint.length>=2048||/[\\\s?#]/u.test(raw.endpoint))return
      const url=new URL(raw.endpoint)
      if(url.username||url.password||!url.hostname||!(url.protocol==='https:'||kind==='realtime'&&url.protocol==='wss:'))return
    }else if(kind!=='realtime')return
    return selected
  } catch {}
}
export function liveInventory(){
  const selection=liveConfig()
  const transport=selection?protocolOf(selection):null
  const recommended=realtimeModels.map(id=>({id,provider:id===liveMotor?'SASH HTTPS':'OpenAI Realtime',requiresKey:true,recommended:true}))
  const available=selection && !realtimeModels.includes(selection.model)
    ? [{id:selection.model,transport,requiresKey:true,recommended:false},...recommended] : recommended
  return {selected:selection?.model??null,transport,host:{available:true,requiresKey:false,operations:['start','observe','act','session','stop','memory'],maxCheckpoints:8},setup:'openskydive config',custom:true,transports,recommended,available}
}
