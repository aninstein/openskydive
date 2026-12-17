import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { Bridge } from '../../src/bridge.mjs'
import { withModel, ready, model } from '../../src/ollama.mjs'
import { runLocal } from '../../src/local.mjs'

export const goal = '依次点击「9 瓣」「青瓷」「光带」，更新图案。'
export function buildLab() {
  if (!ready(model)) throw Error('请先运行 npm run setup:local')
  execFileSync('xcrun', ['swiftc','-swift-version','5','-target',process.arch + '-apple-macosx15.0',
    ...['Recorder','Canvas','Lab'].map(name => 'examples/OrbitLab/' + name + '.swift'), '-o', 'bin/OrbitLab'],
    {stdio:'inherit'})
}
export async function runLab(api, file, signal, progress = () => {}) {
  const lab = new Bridge(resolve('bin/OrbitLab'), file ? [file] : [])
  const send = async req => {
    const state = await lab.send(req, signal)
    if (req.op === 'act') {
      const {x,y} = req.actions[0]
      const hit = state.controls.find(item => item.at?.[0] === x && item.at?.[1] === y)
      console.log('Selected', hit?.text)
    }
    return state
  }
  try {
    const result = await runLocal(api, send, {goal, model, mode:'control', rounds:5, until:'orbit-ready'}, signal, progress)
    const check = await send({op:'finish',ok:result.status === 'matched'})
    if (!check.ok) throw Error('Demo did not complete: ' + result.status)
    return result
  } finally { await lab.stop() }
}
if (process.argv[1] === import.meta.filename) {
  buildLab()
  const signal = AbortSignal.timeout(120000)
  await withModel(signal, async api => {
    await (await api('chat', {model, messages:[],stream:false})).json()
    console.log(await runLab(api, process.argv[2], signal))
  })
}
