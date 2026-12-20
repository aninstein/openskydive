import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { market, defaultModel } from './model-catalog.mjs'
export { market, catalog, defaultModel } from './model-catalog.mjs'
export const visionSettings = join(homedir(),'Library/Application Support/dsh-openskydive/model.json')

export function checkModel(id) {
  if (!market.some(entry => entry.id === id)) throw Error('请选择支持的本机视觉模型')
  return id
}

export function selectedModel(file = visionSettings) {
  // Retain legacy files as read-only fallbacks until the first shared selection.
  if (file === visionSettings && !existsSync(file)) {
    for (const folder of ['Desktop','Personal']) {
      try {
        const path = join(homedir(),'Library/Application Support/OpenSkydive',folder,'vision.json')
        const {model} = JSON.parse(readFileSync(path,'utf8'))
        if (market.some(item => item.id === model && item.vision)) return model
      } catch {}
    }
  }
  try { return checkModel(JSON.parse(readFileSync(file,'utf8')).model) }
  catch { return defaultModel }
}

export function selectModel(id, file = visionSettings) {
  const model = checkModel(id)
  mkdirSync(dirname(file), {recursive:true,mode:0o700})
  const temp = file + '.' + randomUUID()
  writeFileSync(temp,JSON.stringify({model}),{mode:0o600,flag:'wx'})
  renameSync(temp,file)
  return model
}
