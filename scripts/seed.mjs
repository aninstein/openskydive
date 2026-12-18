import { importModel, complete } from '../src/model-store.mjs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { defaultModel } from '../src/models.mjs'
const from = ['OpenSkydive/Personal', 'MySkydive', 'OpenSkydive', 'dsh-spacedive', 'dsh-openskydive']
  .map((k) => join(homedir(), 'Library/Caches', k, 'models'))
  .find((path) => complete(path, defaultModel))
if (!from) throw Error('请先准备默认模型')
await importModel(from, process.argv[2], defaultModel)
