import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export const catalog = [
  { id:'qwen3-vl:2b-instruct', name:'Qwen3-VL 2B', size:'1.9 GB' },
  { id:'qwen3-vl:4b-instruct', name:'Qwen3-VL 4B', size:'3.3 GB' },
  { id:'qwen3-vl:8b-instruct', name:'Qwen3-VL 8B', size:'6.2 GB' }
]
export const market = [...catalog.map(m=>({...m,vision:true})),
  {id:'qwen3:1.7b',name:'Qwen3 1.7B',size:'1.4 GB',vision:false},
  {id:'qwen3:4b',name:'Qwen3 4B',size:'2.5 GB',vision:false},
  {id:'gemma3:1b',name:'Gemma 3 1B',size:'815 MB',vision:false},
  {id:'llama3.2:3b',name:'Llama 3.2 3B',size:'2.0 GB',vision:false}]
export const defaultModel = catalog[1].id
const settings = join(homedir(),'Library/Application Support/dsh-openskydive/model.json')

export function checkModel(id) {
  if (!market.some(entry => entry.id === id)) throw Error('请选择支持的本机视觉模型')
  return id
}

export function selectedModel(file = settings) {
  try { return checkModel(JSON.parse(readFileSync(file,'utf8')).model) }
  catch { return defaultModel }
}

export function selectModel(id, file = settings) {
  const model = checkModel(id)
  mkdirSync(dirname(file), {recursive:true,mode:0o700})
  const temp = file + '.' + randomUUID()
  writeFileSync(temp,JSON.stringify({model}),{mode:0o600,flag:'wx'})
  renameSync(temp,file)
  return model
}
