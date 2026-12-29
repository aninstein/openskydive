import {randomUUID} from 'node:crypto'
export const hosts=['codex','dsh','trae','claude-code','opencode']
export const originHelp='新建任务必须由模型显式填写 sourceAgent（codex、dsh、trae、claude-code、opencode）。来源不提供操作或分享权限。'
const starts=['start','local','vision','assistant','assist','motion','play','workflow','float','handoff']
const creates=['auto','wait','plan','schedule']
export const sourceField={type:'string',enum:hosts,description:originHelp}

export function originSchema(schema,task=false){
  const deferred={properties:{command:{enum:creates}},required:['command']}
  const condition=task?deferred:{anyOf:[
    {properties:{op:{enum:starts}},required:['op']},
    {properties:{op:{const:'web'}},required:['op','url']},
    {...deferred,properties:{...deferred.properties,op:{const:'task'}},required:['op','command']}
  ]}
  return {...schema,properties:{...schema.properties,sourceAgent:sourceField},
    allOf:[...schema.allOf??[],{if:condition,then:{required:['sourceAgent']}}]}
}

export function originFor({op,command,url,sourceAgent},{required=false,expected}={}){
  const fresh=starts.includes(op)||(op==='web'&&url!==undefined)||(op==='task'&&creates.includes(command))
  if(sourceAgent===undefined && !(required&&fresh))return
  if(sourceAgent==null||typeof sourceAgent==='string'&&!sourceAgent.trim())throw Error('SOURCE_AGENT_REQUIRED '+originHelp)
  if(!hosts.includes(sourceAgent))throw Error('SOURCE_AGENT_INVALID '+originHelp)
  if(expected && expected!==sourceAgent)throw Error('SOURCE_AGENT_MISMATCH')
  if(!fresh)throw Error('SOURCE_AGENT_REBIND')
  return Object.freeze({sourceAgent,originId:randomUUID(),issuedAt:Date.now()})
}
