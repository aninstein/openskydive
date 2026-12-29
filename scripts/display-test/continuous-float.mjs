// Test-only scope guard. Only the current card can be authorized, once.
// Speech goes to the local model unchanged and is never printed.
import {readFileSync,writeFileSync} from 'node:fs'
import {launchAssistant} from '../../src/assistant.mjs'
import {model,ready,withModel} from '../live-client.mjs'
import {inferIntent} from '../../src/floating-answer.mjs'
import {spokenDecision} from '../../src/voice-launch.mjs'
if(!ready(model))throw Error('No model')
const stage=process.env.HOME+'/stage'
const targets=['打开计算器','打开访达','打开Chrome','打开iTerm2，然后进入下载目录']
const app=launchAssistant({entry:'float',resolveIntent:async({goal,signal,spoken})=>{
  if(!spoken&&goal!=='你有哪些功能？')return {intent:'clarify'}
  const i=readFileSync(stage,'utf8').trim()
  if(spoken&&!Object.hasOwn(targets,i))return {intent:'clarify'}
  const decision=await withModel(signal,api=>inferIntent(api,model,goal,signal,spoken))
  if(!spoken)return decision.intent==='help'?decision:{intent:'clarify'}
  const {launch}=spokenDecision(goal,decision)
  const correction=i!=='2' || /计算器.*(?:不对|改成|说错了|我是说).*浏览器/u.test(goal)
  const match=!!launch && targets[i]===launch && correction && readFileSync(stage,'utf8').trim()===i
  console.log('local decision',i,decision.intent,'authorized',match,'repair',correction)
  if(!match)return {intent:'clarify'}
  writeFileSync(stage,'-1')
  return decision
}})
process.on('SIGINT',()=>app.stop())
await app.closed
