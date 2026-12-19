import test from 'node:test'
import assert from 'node:assert/strict'
import { recognize } from '../src/navigation-intent.mjs'

const candidate = (target, until) => ({ bound: { steps: [{ controller: 'click', target, until }] } })
const vote = (token) => Response.json({ message: { content: token }, logprobs: [{ token, logprob: 0 }] })
const signal = new AbortController().signal

test('ambiguous outcomes and changed numbers block even a confident route', async () => {
  for (const [goal, choices] of [
    ['展示第3区', [candidate('区域2', '区域2详情')]],
    ['查看详情', [candidate('活动', '详情'), candidate('照片', '详情')]],
  ]) {
    let calls = 0
    const answer = await recognize(async () => vote(++calls === 1 ? 'A' : 'Y'), 'local', goal, choices, signal)
    assert.equal(answer, undefined)
    assert.equal(calls, 1)
  }
})

test('an interruption between the two decisions prevents verification', async () => {
  const controller = new AbortController()
  let calls = 0
  const run = recognize(
    async () => {
      calls++
      controller.abort()
      return vote('A')
    },
    'local',
    'Browse colors',
    [candidate('Palette', 'Palette settings')],
    controller.signal,
  )
  await assert.rejects(run, { name: 'AbortError' })
  assert.equal(calls, 1)
})

test('the second check sees the full path of multi-step navigation, without other alternatives', async () => {
  const first = candidate('Marine', 'Marine page')
  first.bound.steps.push({ controller: 'click', target: 'Maps', until: 'Coastal waters' })
  const answer = await recognize(
    async (_, body) => {
      const input = JSON.parse(body.messages[1].content)
      if (input.pages) return vote('A')
      assert.deepEqual(input.label, { controls: ['Marine', 'Maps'], outcome: 'Coastal waters' })
      return vote('N')
    },
    'local',
    'View land maps',
    [first, candidate('Mountain', 'Mountain page')],
    signal,
  )
  assert.equal(answer, undefined)
})
