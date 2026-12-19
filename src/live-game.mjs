import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { playGame } from './motion-auto.mjs'
import { gameRequest } from './workflow.mjs'

export async function gameEvidence(enabled) {
  if (!enabled) return {}
  const dir = join(homedir(), '.openskydive', 'recordings')
  await mkdir(dir, { recursive: true, mode: 0o700 })
  const path = await mkdtemp(join(dir, 'game-'))
  return {
    save: (n, stage, png) => writeFile(join(path, n + '-' + stage + '.png'), png, { mode: 0o600 }),
    receipt: (trial) =>
      writeFile(join(path, trial.n + '.json'), JSON.stringify(trial, null, 2), { mode: 0o600 }),
  }
}

export async function liveGame(
  { goal, teaching, lesson, api, model, signal, request, send, epoch, status, evidence, page },
  play = playGame
) {
  const input = gameRequest(goal)
  if (!input) throw Error('请说清游戏网址和目标分数')
  if (!input.url) input.url = page ?? (await request({ op: 'livePage' })).url
  const files = await gameEvidence(evidence)
  const result = await play(input, {
    api,
    model,
    signal,
    teaching,
    lesson,
    save: files.save,
    makeHelper: () => {
      let closed = false
      return {
        send: (motion) => request({ op: 'liveMotion', motion }),
        stop: async () => {
          if (closed) return
          closed = true
          await send({ op: 'liveMotionEnd', epoch })
        },
      }
    },
    report: async (phase, data) => {
      if (phase === 'start') await status('第 ' + data.n + ' 局 · 正在观察游戏，目标 ' + input.goal + ' 分')
      if (phase === 'plan') await status('已选择策略 · ' + data.rule.slice(0, 110))
      if (phase === 'result') {
        await files.receipt?.(data)
        await status(
          data.score === null ? '未能核实结算成绩' : '第 ' + data.n + ' 局 · ' + data.score + ' 分'
        )
      }
    },
  })
  return gameReceipt(result)
}

export function gameReceipt({ best, goal, reached, trials }) {
  const answer =
    best === null
      ? '未能核实游戏结算成绩。'
      : '共 ' +
        trials.length +
        ' 局，最高 ' +
        best +
        ' 分，' +
        (reached ? '已达到' : '未达到') +
        '目标 ' +
        goal +
        ' 分。'
  return { status: reached ? 'game-verified' : 'game-review', completed: 1, answer, best, target: goal }
}
