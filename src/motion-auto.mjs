import { withTaskIndicator } from './bridge.mjs'
import { visualPlan, visualRun } from './visual-control.mjs'
import { withVisualModel } from './visual-model.mjs'
import { validName } from './visual-executor.mjs'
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
  const { url, goal, attempts = 3, audio = false, discover } = options
  const visual = options.visual === undefined ? undefined : visualPlan(options.visual)
  if (discover !== undefined) {
    if (visual || audio || io.demo) throw Error('Discovery needs an independent visual run')
    if (discover !== true && !validName(discover)) throw Error('Expected discover=true')
  }
  if (visual && audio) throw Error('Choose one of visual or audio')
  if (
    Object.keys(options).some(
      (k) => !['url', 'goal', 'attempts', 'audio', 'visual', 'discover'].includes(k),
    ) ||
    typeof audio !== 'boolean' ||
    !Number.isInteger(goal) ||
    goal < 1 ||
    goal > 999 ||
    !Number.isInteger(attempts) ||
    attempts < 1 ||
    attempts > 4
  )
    throw Error('Expected a game URL, positive score goal and optional attempts (1–4)')
  webURL(url)
  const controls = visual && visualRun(visual, 105, io.trace)
  const {
    model = selectedModel(),
    signal = new AbortController().signal,
    report = () => {},
    save = () => {},
  } = io
  checkModel(model)
  if (!ready(model)) throw Error('请先安装本机视觉模型')
  const run = (active,phase) => runTrials({url,goal,attempts,audio,discover,visual,controls,model,report,save,io},active,phase)
  return io.api || io.makeHelper ? run(signal) : withTaskIndicator('model', signal, run)
}

async function runTrials({url,goal,attempts,audio,discover,visual,controls,model,report,save,io},signal,phase) {
  const trials = []
  const play = async (api) => {
    // Load the on-device model while Chrome opens. Never wait for a warm-up
    // to send input and never send a frame in this request.
    if ((discover || visual) && !io.api) {
      void api('generate', { model, stream: false, prompt: '', options: { num_ctx: 4096 } }, signal).catch(
        () => {},
      )
    }
    let tuning = { seconds: visual || discover ? 105 : 30, lead: 18 }
    for (let n = 1; n <= attempts; n++) {
      signal.throwIfAborted()
      await phase?.(visual || discover ? 'warmup' : 'browser')
      await report('start', { n, ...tuning })
      let game,
        settings,
        screen,
        score = null
      const vision = { api, model, signal }
      const perceive = async (frame, teaching) => {
        vision.teaching =
          teaching && io.teaching ? { before: io.teaching, current: teaching } : (teaching ?? io.teaching)
        if (discover) {
          const { discoverRun } = await import('./visual-discovery.mjs')
          settings = { mode: 'discover' }
          await save(n, 'start', image(frame))
          return discoverRun({
            vision,
            save: (stage, png) => save(n, stage, png),
            trace: io.trace,
            report: async (phase, info) => {
              if (phase === 'rules') game = { rule: info.model.rule }
              await report(phase, info)
            },
          })
        }
        if (visual) {
          game = { rule: visual.actions.join(' + ') }
          settings = { mode: 'visual' }
          await save(n, 'start', image(frame))
          await report('plan', { rule: game.rule, mode: settings.mode })
          return { ...controls, run: (inputs) => controls.run({ ...inputs, vision }) }
        }
        if (audio) {
          const { readActivity, chooseCue, playSound } = await import('./sound-control.mjs')
          const png = image(frame)
          const task = await readActivity(vision, png)
          if (!task.rule?.trim()) throw Error('Game rules unclear')
          const plan = await chooseCue(vision, task.rule)
          if (plan.mode === 'unsupported') throw Error('No supported controller for this activity')
          if (['pitch', 'onset'].includes(plan.mode)) {
            game = task
            settings = plan
            await save(n, 'start', png)
            await report('plan', { rule: task.rule, mode: plan.mode })
            return {
              run: async (controls) => {
                const outcome = await playSound({
                  ...controls,
                  vision,
                  plan,
                  task,
                  first: frame,
                  report,
                  save: (stage, png) => save(n, stage, png),
                })
                score = outcome.score
                return outcome
              },
            }
          }
        }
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
        await phase?.('review')
        const png = image(frame, screen, 2)
        await save(n, 'result', png)
        score = await readScore({ ...vision, teaching: undefined }, png)
      }
      const result = await runMotion(
        { url, seconds: tuning.seconds, inspect: 2600 },
        {
          ...io,
          signal,
          perceive,
          warming: !!(visual || discover),
          // The motion helper owns the foreground from prepare through review.
          // When it closes, the outer model session only has teardown left.
          onPresented: () => phase?.('cleanup'),
          review,
          trace: io.trace ?? (() => {}),
        },
      )
      const { status, completed, frames, durationMs, scroll } = result
      const trial = {
        n,
        ...(result.discovery && { discovery: result.discovery }),
        ...(result.timing && { timing: result.timing }),
        ...(!result.discovery && result.events && { events: result.events }),
        ...(typeof discover === 'string' && { warning: 'legacy-calibration-ignored' }),
        logId: result.logId,
        nativeInputs: result.nativeInputs,
        ...(result.counts
          ? { counts: result.counts, stale: result.stale, iterations: result.iterations }
          : result.detected !== undefined
            ? { detected: result.detected, ignored: result.ignored }
            : tuning),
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
        result.counts ||
        result.detected !== undefined ||
        score === null ||
        score >= goal ||
        completed === 0 ||
        !['duration', 'target-lost'].includes(status)
      )
        break
      tuning = nextTrial(trials, goal)
    }
    const scores = trials.map((t) => t.score).filter(Number.isFinite)
    const best = scores.length ? Math.max(...scores) : null
    return { model, goal, best, reached: best !== null && best >= goal, trials }
  }
  return io.api
    ? play(io.api)
    : visual || discover
      ? withVisualModel(signal, play, model)
      : withModel(signal, play)
}
