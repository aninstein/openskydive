import {randomUUID,createHash} from 'node:crypto'
import {openSync,closeSync,fstatSync,readFileSync,constants,realpathSync,mkdirSync,lstatSync} from 'node:fs'
import {createServer,createConnection} from 'node:net'
import {once} from 'node:events'
import {createInterface} from 'node:readline'
import {sourceField,originFor} from './task-origin.mjs'
import {cancellable} from './cancel.mjs'

const bundles={codex:'com.openai.codex',dsh:'com.deepseek.dsh',trae:'cn.trae.app'}
export const targetBundle=name=>Object.hasOwn(bundles,name)?bundles[name]:undefined

// This capability is provisioned outside chat by the host adapter. The local
// task ID, project title, agent name and visible handoff ID are not credentials.
export function binding(role,agent,file=process.env.OPENSKYDIVE_HANDOFF_BINDING){
  if(!file)return
  const fd=openSync(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try{
    const stat=fstatSync(fd)
    if(!stat.isFile() || stat.uid!==process.getuid() || stat.mode&0o077 || stat.nlink!==1 || stat.size>4096)throw Error('Unsafe binding file')
    const b=JSON.parse(readFileSync(fd,'utf8'))
    if(!targetBundle(agent)||b.agent!==agent||b.role!==role||b.workspace!==realpathSync('.')||
       ![b.instance,b.session,b.project,b.account].every(v=>typeof v==='string'&&v.trim()&&v.length<=128)||
       !Number.isSafeInteger(b.expires)||b.expires<=Date.now()||b.expires>Date.now()+3600000||
       typeof b.secret!=='string'||!/^[0-9a-f]{64}$/.test(b.secret))throw Error('Host binding expired or mismatched')
    const root='/tmp/openskydive-'+process.getuid()
    mkdirSync(root,{recursive:true,mode:0o700})
    const dir=lstatSync(root)
    if(!dir.isDirectory()||dir.uid!==process.getuid()||dir.mode&0o077)throw Error('Unsafe host directory')
    const digest=createHash('sha256').update(JSON.stringify([agent,b.secret,b.workspace,b.project,b.instance,b.account])).digest('hex')
    return Object.freeze({path:root+'/h-'+digest.slice(0,40),agent,project:b.project,account:b.account,session:b.session,expires:b.expires})
  }finally{closeSync(fd)}
}

export const handoffTool={
  name:'openskydive_handoff',description:'受限的新会话。先 claim，分析后 submit。不得发起桌面操作。decisionId 复用原值可核对同一提交。',
  inputSchema:{type:'object',additionalProperties:false,required:['sourceAgent','handoffId','command'],properties:{
    sourceAgent:sourceField,handoffId:{type:'string',format:'uuid'},command:{type:'string',enum:['claim','submit']},
    revision:{type:'integer',minimum:1},decisionId:{type:'string',maxLength:64},
    type:{type:'string',enum:['analysis','clarification','plan']},summary:{type:'string',maxLength:4000},
    steps:{type:'array',maxItems:12,items:{type:'string',maxLength:256}}
  }}
}
function checkRequest(q){
  originFor({op:'handoff',sourceAgent:q.sourceAgent},{required:true})
  const keys=['sourceAgent','handoffId','command']
  if(q.command==='submit'){
    keys.push('revision','decisionId','type','summary','steps')
    if(!Number.isSafeInteger(q.revision)||typeof q.decisionId!=='string'||!/^[\w-]{1,64}$/.test(q.decisionId)||
        !['analysis','clarification','plan'].includes(q.type)||typeof q.summary!=='string'||!q.summary.trim()||q.summary.length>4000||
        (q.type==='plan'? !Array.isArray(q.steps)||!q.steps.length||q.steps.length>12||
          q.steps.some(s=>typeof s!=='string'||!s.trim()||s.length>256):q.steps!==undefined))throw Error('Invalid proposal')
  }else if(q.command!=='claim')throw Error('Invalid command')
  if(Object.keys(q).some(k=>!keys.includes(k))||typeof q.handoffId!=='string'||q.handoffId.length!==36)throw Error('Invalid handoff')
}

export async function receive(q,signal,threadId){
  checkRequest(q)
  const b=binding('receiver',q.sourceAgent)
  if(!b)throw Error('Missing receiver binding')
  // Codex shares configured servers across conversations. Use the host's
  // request metadata, never a session identifier supplied in tool arguments.
  if(b.agent==='codex' && threadId!==b.session)throw Error('Wrong Codex conversation')
  const socket=createConnection({path:b.path,signal})
  const disconnected=()=>Error('No active handoff. Do not resend the prompt.')
  try{
    await once(socket,'connect')
    socket.setTimeout(3000,()=>socket.destroy(disconnected()))
    socket.write(JSON.stringify({session:b.session,q})+'\n')
    let data=''
    for await(const chunk of socket)data+=chunk
    if(!data)throw disconnected()
    const result=JSON.parse(data)
    if(!result.ok)throw Error('Handoff rejected or expired')
    return result
  }catch(error){
    if(error.code)throw disconnected()
    throw error
  }finally{socket.destroy()}
}

export async function openHandoff(agent,revision,signal){
  const b=binding('origin',agent)
  if(!b)return
  const handoffId=randomUUID(),reply=Promise.withResolvers()
  const deadline=AbortSignal.timeout(Math.min(180000,Math.max(1,b.expires-Date.now())))
  const active=AbortSignal.any([signal,deadline])
  let sent=false,claimant,accepted,closed=false
  function handle({session,q}){
    active.throwIfAborted()
    checkRequest(q)
    const current=binding('origin',agent)
    if(closed||!sent||current?.path!==b.path||current.session!==b.session||q.handoffId!==handoffId||q.sourceAgent!==agent||
      typeof session!=='string'||!session||session===b.session||claimant&&claimant!==session)throw Error()
    if(q.command==='claim'){
      claimant=session
      return {ok:true,revision,scope:'proposal-only'}
    }
    if(!claimant||q.revision!==revision)throw Error()
    const {type,summary,steps,decisionId}=q
    const snapshot=JSON.stringify({type,summary,steps,decisionId})
    if(accepted && accepted!==snapshot)throw Error()
    if(!accepted){
      accepted=snapshot
      reply.resolve({type,summary,steps})
    }
    return {ok:true,revision,decisionId,executed:false}
  }
  const server=createServer(socket=>{
    socket.setTimeout(3000,()=>socket.destroy())
    socket.on('error',()=>socket.destroy())
    let length=0
    socket.on('data',data=>{if((length+=data.length)>36000)socket.destroy()})
    createInterface({input:socket}).once('line',line=>{
      try{socket.end(JSON.stringify(handle(JSON.parse(line))))}
      catch{socket.end('{"ok":false}')}
    })
  })
  active.throwIfAborted()
  server.listen(b.path)
  await once(server,'listening')
  const close=()=>{if(!closed){closed=true;server.close();active.removeEventListener('abort',close)}}
  active.addEventListener('abort',close,{once:true})
  if(active.aborted){close();active.throwIfAborted()}
  return {handoffId,project:b.project,account:b.account,signal:active,close,
    dispatched(){sent=true},wait:()=>cancellable(()=>reply.promise,active)}
}
