import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
const exec=promisify(execFile)

export function quote(raw, now=new Date()){
  const fields=raw.trim().match(/^v_sz399006="([^"]+)";?$/)?.[1].split('~')
  if(!fields || fields[2]!=='399006' || fields[1]!=='创业板指')return
  const [, , ,price]=fields, time=fields[30], change=fields[32]
  if(!/^\d{8}([01]\d|2[0-3])[0-5]\d[0-5]\d$/.test(time) ||
     !/^\d{1,6}(\.\d{1,4})?$/.test(price) || Number(price)<=0 ||
     !/^-?\d{1,3}(\.\d{1,4})?$/.test(change))return
  const day=new Date(now.getTime()+8*3600000).toISOString().slice(0,10)
  if(time.slice(0,8)!==day.replaceAll('-',''))return
  return {day,time:time.slice(8,10)+':'+time.slice(10,12),price,change}
}

async function market(signal){
  const response=await fetch('https://qt.gtimg.cn/q=sz399006',{
    signal:AbortSignal.any([signal,AbortSignal.timeout(6500)]),redirect:'error',cache:'no-store'
  })
  if(!response.ok)return
  const bytes=await response.arrayBuffer()
  if(bytes.byteLength<=65536)return quote(new TextDecoder('gb18030').decode(bytes))
}

export function documentURL(value){
  const doc=value?.data?.document
  if(value?.ok!==true || value.identity!=='user'||!doc?.document_id||typeof doc.url!=='string')return
  const match=doc.url.match(/^https:\/\/(?:[a-z0-9-]+\.)*(?:feishu\.cn|larksuite\.com|larkoffice\.com)\/docx\/([a-zA-Z0-9]+)$/)
  if(match && match[1]===doc.document_id)return doc.url
}

// No shell, no user-supplied CLI arguments, no bot identity or automatic retry.
export async function createDocument(signal, invoke=exec){
  const path=[...new Set([join(homedir(),'.local/bin/node/bin'),join(homedir(),'.local/bin'),
    '/opt/homebrew/bin','/usr/local/bin',...(process.env.PATH||'').split(':').filter(p=>p.startsWith('/'))])]
  const cli=path.map(dir=>join(dir,'lark-cli')).find(existsSync)
  if(!cli)return {status:'lark-missing'}
  try{
    const {stdout}=await invoke(cli,['docs','+create','--as','user','--title','未命名文档','--doc-format','xml'],
      {signal,timeout:45000,cwd:homedir(),maxBuffer:262144,env:{...process.env,PATH:[dirname(cli),...path].join(':')}})
    const url=documentURL(JSON.parse(stdout))
    if(url)return {status:'doc-created',url}
  }catch(error){
    signal.throwIfAborted()
    if(error.code==='ENOENT')return {status:'lark-missing'}
    try{
      if(['authentication','authorization','auth'].includes(JSON.parse(error.stderr).error.type))return {status:'lark-login'}
    }catch{}
  }
  return {status:'doc-unknown'}
}

export async function runRoutine(plan,send,signal,{create=createDocument,read=market}={}){
  signal.throwIfAborted()
  if(['manual','draft'].includes(plan.routine))return {status:plan.routine,completed:0}
  const reply=await send({op:'routine',...plan})
  if(reply.status!=='opened')return reply
  signal.throwIfAborted()
  if(plan.routine==='document')return {completed:1,...await create(signal)}
  if(plan.routine==='chinext'){
    let data
    try{data=await read(signal)}catch{signal.throwIfAborted()}
    return data ? {completed:1,status:'quote',quote:data} : {completed:1,status:'page-opened'}
  }
  return reply
}
