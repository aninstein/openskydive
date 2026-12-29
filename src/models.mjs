import {isRealtime,liveConfig,realtimeModels} from './live-config.mjs'

// Host-directed tasks carry no inference credentials or implicit model.
export const defaultModel='host'
export const market=realtimeModels.map(id=>({id,name:id}))
export const catalog=market
export const selectedModel=()=>liveConfig()?.model??defaultModel
export function checkModel(id){
  if(id!==defaultModel&&!isRealtime(id))throw Error('请通过 openskydive config 选择在线模型')
  return id
}
