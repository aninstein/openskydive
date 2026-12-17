import { prepare } from '../src/ollama.mjs'
import { checkModel, selectedModel } from '../src/models.mjs'
const model = checkModel(process.argv[2] ?? selectedModel())
let last = ''
console.log('正在准备本地 Ollama 和', model)
console.log(await prepare(AbortSignal.timeout(3600000), update => {
  const percent = update.total ? Math.floor(100 * update.completed / update.total) + '%' : ''
  const status = update.status + ' ' + percent
  if (status !== last) console.log(status)
  last = status
}, model))
