import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

export const catalog = [
  { id:'qwen3-vl:2b-instruct', name:'Qwen3-VL 2B', size:'1.9 GB' },
  { id:'qwen3-vl:4b-instruct', name:'Qwen3-VL 4B', size:'3.3 GB' },
  { id:'qwen3-vl:8b-instruct', name:'Qwen3-VL 8B', size:'6.2 GB' }
]
export const defaultModel = catalog[1].id
const settings = join(homedir(),'Library/Application Support/dsh-openskydive/model.json')

export function checkModel(id) {
  if (!catalog.some(entry => entry.id === id)) throw Error('请选择支持的本机视觉模型')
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
