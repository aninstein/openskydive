// Explicit, visible microphone test. Only approved tasks derived from a final
// utterance can run. No human transcript logging or application contents.
import {spawn,execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {createInterface} from 'node:readline'
import {setTimeout as sleep} from 'node:timers/promises'
import {withModel,model,ready} from '../live-client.mjs'
import {inferIntent} from '../../src/floating-answer.mjs'
import {spokenDecision} from '../../src/voice-launch.mjs'
import {clauses} from '../../src/workflow.mjs'
import {direct} from '../../src/intent.mjs'
import {inkIntent} from '../../src/ink.mjs'

const focus=process.env.APP_SPEECH_FOCUS
const cases=focus==='terminal'?[['打开 iTerm2，然后进入下载目录。','itermDownloads']]:focus==='repair'?[
  ['打开飞叔。','飞书'],
  ['打开计算器，不对，打开谷歌浏览器。','Chrome'],
  ['打开 iTerm2，然后进入下载目录。','itermDownloads']
]:[
  ['打开谷歌浏览器。','Chrome'],
  ['打开屏幕画板。','open'],
  ['关闭屏幕画板。','close'],
  ['打开飞书。','飞书'],
  ['打开访达，然后打开计算器。','访达','计算器'],
  ['打开飞书，然后打开谷歌浏览器。','飞书','Chrome'],
  ['打开 iTerm2，然后进入下载目录。','itermDownloads']
]
const bundles=new Map(Object.entries({Chrome:'com.google.Chrome',飞书:'com.electron.lark',
  访达:'com.apple.finder',计算器:'com.apple.calculator',itermDownloads:'com.googlecode.iterm2'}))

function resolve(goal,intent){
  const board=inkIntent(goal)
  if(['control','board'].includes(intent)&&['open','close'].includes(board))return [{key:board}]
  if(intent!=='control')return []
  const plan=goal=>direct({goal,mode:'control'})
  return (plan(goal)?[goal]:clauses(goal)).map(goal=>{
    const action=plan(goal)
    const key=action?.routine==='application'?action.goal:action?.routine
    return {goal,key:bundles.has(key)?key:null}
  })
}
const human=process.env.COMMAND_HUMAN==='1'
const binary=process.env.APP_SPEECH_BINARY
if(!binary||!ready(model))throw Error('Build AppSpeech and prepare the local model first')
const env={...process.env,OPENSKYDIVE_NO_MEMORY:'1',OPENSKYDIVE_NO_LOG:'1'}
function channel(file,args){
  const child=spawn(file,args,{env,timeout:260000,stdio:['pipe','pipe','ignore']})
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  return {end:()=>child.stdin.end(),async next(data){
    if(data)child.stdin.write(JSON.stringify(data)+'\n')
    const line=await lines.next()
    if(line.done)throw Error('Helper exited')
    return JSON.parse(line.value)
  }}
}
const mcp=channel(process.execPath,['src/cli.mjs','mcp'])
let id=0,owned=false,passed=0,guide
async function rpc(method,params={}){
  const packet=await mcp.next({jsonrpc:'2.0',id:++id,method,params})
  if(packet.id!==id||packet.error||packet.result.isError)throw Error(human?'MCP call failed':packet.result?.content?.[0]?.text??'MCP call failed')
  return packet.result.structuredContent
}
async function call(useMcp,op,args){
  const board=op==='board'
  if(useMcp)return rpc('tools/call',{name:board?'openskydive_board':'openskydive',arguments:board?args:{op,...args}})
  const {stdout}=await promisify(execFile)(process.execPath,['src/cli.mjs',op,board?args.command:JSON.stringify(args)],{env,timeout:35000})
    .catch(error=>{throw Error(human?'CLI call failed':error.stderr)})
  return JSON.parse(stdout)
}
async function execute({key,goal,raw},useMcp){
  if(!goal){
    const board=command=>call(useMcp,'board',{command})
    const open=key==='open'
    if(owned===open||(await board('status')).displayed!==owned)return false
    await board(key)
    await sleep(250)
    const state=await board('status')
    console.log(key,'displayed',state.displayed)
    if(state.displayed!==open)return false
    owned=open
    return true
  }
  const r=await call(useMcp,'local',{mode:'control',goal:raw??goal,...(raw&&{voiceLaunch:true})})
  console.log(key,r.status,r.completed,r.bundle,r.verifiedBy,r.route)
  return r.status==='opened'&&r.completed===1&&r.bundle===bundles.get(key)&&
    (key==='itermDownloads'?r.verifiedBy==='new-shell-downloads':['foreground-window','foreground-app'].includes(r.verifiedBy))
}
try{
  await rpc('initialize')
  await withModel(AbortSignal.timeout(240000),async api=>{
    guide=channel(binary,[human?'--human':'--file'])
    if((await guide.next()).event!=='ready')throw Error('Microphone unavailable')
    for(const [i,[prompt,...expected]] of cases.entries()){
      const title=(i+1)+' / '+cases.length+'    ·    '+(i%2?'MCP':'CLI')
      console.log(title)
      if(expected[0]==='close'&&!owned)continue
      let actions
      for(let attempt=0;attempt<(human?2:1);attempt++){
        const response=await guide.next({title:attempt?title+'    ·    没听清，请再念一次':title,prompt,first:i===0&&!attempt})
        if(response.event!=='final')return
        const goal=response.text.trim()
        if(human&&!goal&&attempt)return
        if(!human)console.log('file ASR',goal)
        const decision=goal?spokenDecision(goal,await inferIntent(api,model,goal,AbortSignal.timeout(12000),true)):{}
        const {intent,launch}=decision
        const plan=goal?resolve(launch??goal,intent):[]
        // Verify scope before sending the original utterance through the
        // public resolver. A compound request is dispatched per clause.
        if(launch&&plan.length===1&&plan[0].goal)plan[0].raw=goal
        console.log('intent',intent||'silent','targets',plan.map(a=>a.key))
        if(plan.length===expected.length&&plan.every((a,j)=>a.key===expected[j])){actions=plan;break}
      }
      let count=0
      for(const action of actions??[]){
        if(!await execute(action,!!(i%2)))break
        count++
      }
      const ok=count===expected.length
      if(ok)passed++
      const detail=expected.map(k=>({open:'画板已显示',close:'画板已关闭',itermDownloads:'iTerm2 新会话已进入下载目录'})[k]??k+' 已到前台').join('  →  ')
      await guide.next({title:title+(ok?'    ·    完成':'    ·    未通过'),prompt:ok?detail:actions?'已核对 '+count+' 步，停止本条任务':'口令不匹配，未执行',result:'麦克风已关闭    ·    累计通过 '+passed+' 项'})
    }
  })
}finally{
  guide?.end()
  if(owned)await call(false,'board',{command:'close'}).catch(()=>console.error('Check board status'))
  mcp.end()
  console.log('Verified',passed,'/',cases.length)
  if(passed!==cases.length)process.exitCode=1
}
