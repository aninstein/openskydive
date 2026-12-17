import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { executable } from '../src/bridge.mjs'
import { withModel } from '../src/ollama.mjs'
import { predict, runLocal } from '../src/local.mjs'

const signal = AbortSignal.timeout(150000)
const fixture = JSON.parse(execFileSync(executable, ['--self-test', '--fixture'], {maxBuffer: 5000000}))
await withModel(signal, async api => {
  const app = 'Example'
  const state = { app, mode: 'guide', frame: '1', width: 900, height: 680, controls: [
    {role:'AXButton',text:'打开',at:[120,240]}, {role:'AXButton',text:'保存',at:[280,240]}
  ] }
  const sent = []
  const result = await runLocal(api, async request => {
    sent.push(request)
    return { ...state, completed: 1 }
  }, {mode:'guide',goal:'请标注保存按钮，不要点击。'},signal)
  console.log('控件定位',result,sent[1]?.actions)
  assert.equal(result.status,'marked')
  assert.equal(sent[1].actions[0].x,280)
  assert.equal(sent[1].actions[0].y,240)
  const {applications}=fixture
  delete fixture.applications
  assert.equal(applications['计算器'],'com.apple.calculator')
  const step = await predict(api, '打开计算器应用', {...state,applications,mode:'control'}, [])
  console.log('启动应用计划',step)
  assert.equal(step.kind,'open')
  assert.equal(step.text,'com.apple.calculator')
  const visual = await predict(api, 'Point at the text OPENSKYDIVE 2026. Use x,y in screenshot pixels.', {app,...fixture,mode:'guide'}, [])
  console.log('纯图片定位',visual,'画面尺寸',fixture.width,fixture.height)
  assert.equal(visual.kind,'mark')
  assert.ok(visual.x > 20 && visual.x < 520 && visual.y > fixture.height - 180 && visual.y < fixture.height)
})
