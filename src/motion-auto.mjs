import { ready, withModel } from './ollama.mjs'
import { selectedModel, checkModel } from './models.mjs'
import { webURL } from './browser.mjs'
import { runMotion } from './motion-native.mjs'
import { calibrate, chooseStrategy, image, pixels, readGame, readScore } from './motion-vision.mjs'

// Compare with the best verified trial. If more lead hurt, try less.
// Expand the observation budget only when a scored trial ran out of time.
export function nextTrial(history, goal) {
  const best = history.reduce((a, b) => (b.score > a.score ? b : a))
  const last = history.at(-1)
  const direction = last.score < best.score ? -1 : 1
  const delta = Math.min(28, Math.max(6, Math.round(25 * (1 - last.score / goal))))
  const lead = Math.max(0, Math.min(120, best.lead + direction * delta))
  const seconds =
    last.status === 'duration' && last.score > 0
      ? Math.min(60, Math.ceil(last.seconds * Math.min(2, (goal + 1) / last.score)))
      : last.seconds
  return { lead, seconds }
}

export async function playGame(options, io = {}) {
  const { url, goal, attempts = 3 } = options
  if (
    Object.keys(options).some((k) => !['url', 'goal', 'attempts'].includes(k)) ||
    !Number.isInteger(goal) ||
    goal < 1 ||
    goal > 999 ||
    !Number.isInteger(attempts) ||
    attempts < 1 ||
    attempts > 4
  )
    throw Error('Expected a game URL, positive score goal and optional attempts (1–4)')
  webURL(url)
  const {
    model = selectedModel(),
    signal = new AbortController().signal,
    report = () => {},
    save = () => {},
  } = io
  checkModel(model)
  if (!ready(model)) throw Error('请先安装本机视觉模型')
  const trials = []
  const play = async (api) => {
    let tuning = { seconds: 30, lead: 18 }
    for (let n = 1; n <= attempts; n++) {
      signal.throwIfAborted()
      await report('start', { n, ...tuning })
      let game,
        settings,
        screen,
        score = null
      const vision = { api, model, signal }
      const perceive = async (frame) => {
        game = await readGame(vision, frame)
        if (!game.ready || !game.rule?.trim()) throw Error('未识别到可以开始的游戏')
        const plan = await chooseStrategy(vision, game.rule)
        settings = calibrate(frame, game, plan)
        screen = pixels(frame, game.scene)
        await save(n, 'start', image(frame, screen, 2))
        await report('plan', { rule: game.rule, mode: settings.mode })
        return { ...settings, lead: tuning.lead }
      }
      const review = async (frame) => {
        const png = image(frame, screen, 2)
        await save(n, 'result', png)
        score = await readScore(vision, png)
      }
      const result = await runMotion(
        { url, seconds: tuning.seconds, inspect: 2600 },
        {
          ...io,
          signal,
          perceive,
          review,
          trace: io.trace ?? (() => {}),
        }
      )
      const { status, completed, frames, durationMs, scroll } = result
      const trial = {
        n,
        ...tuning,
        rule: game.rule,
        mode: settings.mode,
        scroll,
        status,
        completed,
        frames,
        durationMs,
        score,
      }
      trials.push(trial)
      await report('result', trial)
      if (
        score === null ||
        score >= goal ||
        completed === 0 ||
        !['duration', 'target-lost'].includes(status)
      )
        break
      tuning = nextTrial(trials, goal)
    }
    const scores = trials.map((t) => t.score).filter(Number.isInteger)
    const best = scores.length ? Math.max(...scores) : null
    return { model, goal, best, reached: best !== null && best >= goal, trials }
  }
  return io.api ? play(io.api) : withModel(signal, play)
}
