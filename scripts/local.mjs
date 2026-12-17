import { Bridge } from '../src/bridge.mjs'
import { runLocal } from '../src/local.mjs'
import { ready, withModel } from '../src/ollama.mjs'

import { checkModel, selectedModel } from '../src/models.mjs'
const args = process.argv.slice(2)
const model = args[0] === '--model' ? checkModel(args.splice(0,2)[1]) : selectedModel()
if (!ready(model)) {
  console.error('请先用 npm run setup:local 准备模型。')
  process.exitCode = 1
} else {
  const mode = args[0] === '--control' ? 'control' : 'guide'
  if (mode === 'control') args.shift()
  const bridge = new Bridge()
  const stop = new AbortController()
  const signal = AbortSignal.any([stop.signal, AbortSignal.timeout(600000)])
  bridge.closed.then(() => stop.abort())
  process.once('SIGINT', () => stop.abort())
  try {
    const send = request => bridge.send(request, signal)
    console.log(await withModel(signal, api => runLocal(api, send, { goal: args.join(' '), mode, model }, signal)))
  } catch (err) {
    if (stop.signal.aborted) console.log('已停止')
    else throw err
  } finally {
    await bridge.stop()
  }
}
