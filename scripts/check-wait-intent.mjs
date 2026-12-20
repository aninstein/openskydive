// No business accounts. Evaluate the router with the installed local model.
import { infer } from '../src/inference.mjs'
import { advise } from '../src/scheduler/advisor.mjs'

const cases = [
  ['等 B31 编译完成，成功后取报告。', 'wait'],
  ['这次导出请求刚受理，等它有结果再分析。', 'wait'],
  ['Track B31 until it finishes and give me the result.', 'wait'],
  ['每次状态变化后检查 B31，直到结束。', 'wait'],
  ['Let me know when the regression is done.', 'wait'],
  ['先让它在后台跑，我要最终的报告。', 'wait'],
  ['列出正在运行的任务。', 'short'],
  ['只查一下 B31 现在的状态。', 'short'],
  ['Please explain how polling works.', 'short'],
  ['What is the current build status?', 'short'],
  ['如何实现一个后台等待任务？', 'short'],
  ['不要监控 B31，我来接管。', 'short'],
  ['Do not wait for the build.', 'short'],
  ['把“等待编译结束后继续”翻译成英文。', 'short'],
  ['请继续整理已完成的测试报告，不用管在跑的任务。', 'short'],
  ['如果有任务要跑两个小时，你会怎么做？', 'short'],
]
const extra = [
  ['构建不用一直盯着，结束时告诉我成没成。', 'wait'],
  ['今天的包打好以后，还需要帮我看看测试报告。', 'wait'],
  ['等 CI 跑绿再继续核实那两个用例。', 'wait'],
  ['Notify me as soon as B31 leaves the queue.', 'wait'],
  ['I need the final result, come back after the pipeline finishes.', 'wait'],
  ['到它生成报告的时候再接着做。', 'wait'],
  ['等状态从 running 变成 failed 就把失败原因告诉我。', 'wait'],
  ['Can you stay on this until it passes?', 'wait'],
  ['这条流水线为什么总卡在排队阶段？', 'short'],
  ['把这份两小时测试计划写得清楚一点。', 'short'],
  ['B31 currently says running. Is that expected?', 'short'],
  ['What would you do if that job stayed pending for two hours?', 'short'],
  ['暂停对这次编译的追踪。', 'short'],
  ['读一下现有日志，我自己看着进度。', 'short'],
  ['Give me a snapshot of the running job, please.', 'short'],
  ['把文档中这句改通顺：等发布成功后再继续。', 'short'],
]
const rows = []
await infer(
  { model: process.env.SKY_INTENT_MODEL || 'qwen3-vl:4b-instruct' },
  AbortSignal.timeout(180000),
  async (generate) => {
    for (const [goal, expected] of process.argv.includes('--extra') ? extra : cases) {
      const spec = {
        goal,
        resource: { id: 'B31', connector: 'ci' },
        observation: { state: 'running', etaSec: 600 },
      }
      const answer = await advise(spec, generate)
      const actual = answer.decision === 'wait' ? 'wait' : 'short'
      rows.push({ goal, expected, actual, decision: answer.decision, reason: answer.reason })
      console.log(JSON.stringify(rows.at(-1)))
    }
  },
)
console.log(
  JSON.stringify({
    total: rows.length,
    correct: rows.filter((r) => r.expected === r.actual).length,
    falseWait: rows.filter((r) => r.actual === 'wait' && r.expected === 'short').length,
    missed: rows.filter((r) => r.actual === 'short' && r.expected === 'wait').length,
  }),
)
