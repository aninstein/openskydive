// Diagnostic scripts may capture a real desktop. Require explicit permission
// before sending any fixture, screen content or text to a provider.
import {liveConfig,withRealtime,setupLive} from '../src/realtime-client.mjs'
export const model=liveConfig()?.model
export const ready=(id=model)=>!!id && liveConfig()?.model===id
export async function withPlanner(signal,work,id=model){
  const config=liveConfig()
  if(!config||config.model!==id)throw Error(setupLive)
  if(process.env.OPENSKYDIVE_LIVE_TEST!=='1')throw Error('在线实测会提交任务和画面。确认后设置 OPENSKYDIVE_LIVE_TEST=1')
  return withRealtime(config,signal,work)
}
export const withModel=withPlanner
