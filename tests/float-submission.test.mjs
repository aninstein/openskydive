import assert from 'node:assert/strict'
import test from 'node:test'
import { localSubmission } from '../src/assistant.mjs'
import { personalPlan } from '../src/intent.mjs'

const floating = (goal, fields = {}) => localSubmission({op:'floatTask',mode:'guide',goal,...fields})

test('explicit browser dictation selects the URL tool and preserves the query', () => {
  const job = floating('帮我打开浏览器搜一下大 A 的股票详情')
  assert.equal(job.mode,'control')
  const plan = personalPlan(job)
  assert.equal(plan.routine,'webpage')
  assert.equal(new URL(plan.goal).searchParams.get('q'),'大 A 的股票详情')
  assert.deepEqual(personalPlan(floating('打开计算器')), {routine:'application',goal:'计算器'})
})

test('guidance, reading, online settings and explicit task-board mode are preserved', () => {
  assert.equal(floating('标出搜索框',{mode:'control'}).mode,'guide')
  assert.equal(floating('看看屏幕').mode,'read')
  assert.equal(floating('请问怎么打开浏览器？').mode,'guide')
  assert.equal(floating('打开计算器',{op:'voiceTask'}).mode,'guide')
  assert.equal(floating('打开计算器',{remote:{provider:'demo'}}).mode,'guide')
  const job = floating('打开计算器',{shortcut:'document',submitted:true})
  assert.equal(Object.hasOwn(job,'submitted'),false)
  assert.equal(Object.hasOwn(job,'shortcut'),false)
})
