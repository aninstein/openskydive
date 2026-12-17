import { mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { launchAssistant } from '../../src/assistant.mjs'
import { withModel, model } from '../../src/ollama.mjs'
import { goal, buildLab, runLab } from './run.mjs'

const out = resolve(process.argv[2] || 'bin/recording-' + Date.now())
mkdirSync(out, {recursive:true})
buildLab()
execFileSync(process.execPath,['scripts/brand.mjs','bin/ShowcaseBrand','--app'])
execFileSync('bash',['-ec', 'xcrun swiftc -swift-version 5 -target "$(uname -m)-apple-macosx15.0" -D SHOWCASE native/*.swift native/Freefall/*.swift examples/OrbitLab/Recorder.swift -o bin/Showcase'], {stdio:'inherit'})
const signal = AbortSignal.timeout(120000)
await withModel(signal, async api => {
  await (await api('chat', {model, messages:[],stream:false})).json()
  let succeeded = false
  const demo = {
    recording:out + '/board.mp4',
    async start(queue, write) {
      await sleep(800)
      queue.add({goal, kind:'long', mode:'control', until:'orbit-ready'})
      await queue.idle
      succeeded = queue.jobs[0].result === 'matched'
      console.log(queue.jobs[0].result)
      await sleep(3000)
      write({finish:true})
    },
    async run(job, abort, progress) {
      await sleep(2400)
      return runLab(api, out + '/orbit.mp4', AbortSignal.any([abort,signal]), progress)
    }
  }
  const ui = launchAssistant({ binary:resolve('bin/Showcase'), demo })
  signal.addEventListener('abort',()=>ui.stop(),{once:true})
  await ui.started
  await ui.closed
  if (!succeeded) throw Error('Could not verify all changes')
  console.log('Recorded isolated windows in', out)
})
