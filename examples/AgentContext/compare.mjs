// Offline planning only. No native bridge, captures or input events.
import { predict } from '../../src/local.mjs'
import { prepareStep } from '../../src/vision.mjs'
import { ready, withModel } from '../../src/ollama.mjs'

const model = 'qwen3-vl:4b-instruct'
if (!ready(model)) throw Error('This probe needs the existing local Qwen3-VL 4B runtime and weights.')
const goal = '打开刚才那笔订单的详情'
const ids = ['A17', 'B29', 'C43']
const cases = [
  ...ids.map(id => [ids, id]),
  [[...ids].reverse(), 'A17'],
  [ids.slice(1), 'A17'],
  [['A17', 'B29', 'A17'], 'A17'],
]
await withModel(AbortSignal.timeout(180000), async api => {
  for (const [visible, order] of cases) {
    const controls = visible.map((id, i) => ({ text: '订单 ' + id, role: 'AXButton', at: [210, 100 + i * 60] }))
    const state = { mode: 'control', app: 'Demo', width: 600, height: 400, controls }
    const rule = '当前订单为 ' + order + '。只能点该订单的唯一详情入口。缺失或重名时返回 blocked。'
    for (const [variant, prompt] of [['original', goal], ['context', goal + '。' + rule]]) {
      const step = await predict(api, prompt, state, [], model, undefined, undefined, undefined, undefined, undefined, true)
      let resolved = step.kind
      if (step.kind === 'click') {
        try {
          const { x, y } = prepareStep(step, state)
          resolved = controls.find(c => c.at[0] === x && c.at[1] === y)?.text ?? 'unknown'
        } catch { resolved = 'rejected' }
      }
      const unique = visible.filter(id => id === order).length === 1
      const pass = unique ? resolved === '订单 ' + order : ['ask', 'blocked'].includes(step.kind)
      console.log(JSON.stringify({ visible, order, variant, step, resolved, pass }))
    }
  }
})
