import { spawn } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { Bridge, executable } from './bridge.mjs'
import { webURL } from './browser.mjs'
import { createMotion, motionConfig } from './motion.mjs'
import { learnPlan } from './learning.mjs'
import { visualPlan, visualRun } from './visual-control.mjs'
import { ready as modelReady, withLazyModel } from './ollama.mjs'
import { withVisualModel } from './visual-model.mjs'
import { selectedModel } from './models.mjs'
import { journal } from './journal.mjs'

// Use a new Chrome process. No debugging port, extensions, stored credentials,
// DOM access, scripted browser input or game-state integration.
export async function runMotion(opts, io = {}) {
  if (opts.visual === undefined || !visualPlan(opts.visual).actions.includes('match'))
    return session(opts, io)
  const model = selectedModel()
  if (!modelReady(model)) return session(opts, io)
  const signal = io.signal ?? new AbortController().signal
  return withLazyModel(
    signal,
    (api) => session(opts, { ...io, signal }, { api, model }),
    (active, work) => withVisualModel(active, work, model),
  )
}

async function session(
  opts,
  {
    signal = new AbortController().signal,
    ready,
    finished,
    perceive,
    review,
    makeHelper,
    demo = false,
    warming = false,
    onPresented,
    lesson,
    trace = () => {},
  } = {},
  vision,
) {
  let {
    url,
    seconds = 30,
    kick = false,
    settle,
    inspect = 2000,
    offset = [0, 0],
  } = opts
  if (opts.visual !== undefined) {
    if (
      perceive ||
      Object.keys(opts).some((k) => !['url', 'seconds', 'visual', 'settle', 'inspect'].includes(k))
    )
      throw Error('Unexpected visual motion option')
    const plan = visualPlan(opts.visual)
    const decision = visualRun(plan, seconds, trace)
    perceive = async () => decision
  }
  let settings = perceive ? null : motionConfig(opts)
  const dest = webURL(url)
  // Remote redirects can change the title and invalidate the native lock.
  // Only a loopback exercise can default to the shorter startup delay.
  if (settle === undefined)
    settle = opts.visual && ['localhost', '127.0.0.1', '[::1]'].includes(dest.hostname) ? 950 : 5000
  if (
    !Number.isInteger(seconds) ||
    seconds < 1 ||
    seconds > 120 ||
    !Number.isInteger(settle) ||
    settle < 0 ||
    settle > 15000 ||
    !Number.isInteger(inspect) ||
    inspect < 0 ||
    inspect > 10000 ||
    !Array.isArray(offset) ||
    offset.length !== 2 ||
    offset.some((v) => !Number.isFinite(v) || Math.abs(v) > 0.2) ||
    typeof kick !== 'boolean' ||
    opts.headless ||
    opts.key
  )
    throw Error('Invalid native motion settings')
  signal.throwIfAborted()
  const log = journal()
  const input = { route: 'motion', action: 'native-mouse' }
  log.write('begin', { ...input, origin: dest.origin })
  const profile = await mkdtemp(join(tmpdir(), 'openskydive-motion-'))
  const chrome = spawn(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    [
      '--user-data-dir=' + profile,
      '--no-first-run',
      '--no-default-browser-check',
      '--start-maximized',
      dest.href,
    ],
    { stdio: 'ignore' },
  )
  const abort = new AbortController()
  const closed = new Promise((resolve) =>
    chrome.once('close', () => {
      abort.abort()
      resolve()
    }),
  )
  chrome.on('error', () => abort.abort())
  const active = AbortSignal.any([signal, abort.signal])
  let helper,
    completed = 0,
    moves = 0,
    frames = 0,
    maxAge = 0
  try {
    // A shared Desktop session owns its own panel and transport. Standalone
    // CLI and MCP runs announce themselves even during browser startup.
    helper = makeHelper ? makeHelper() : new Bridge(executable, ['--service', '--motion'])
    if (!makeHelper) {
      helper.closed.then(() => {
        if (!helper.stopping) abort.abort()
      })
      const entry =
        process.argv[2] === 'mcp'
          ? 'mcp'
          : process.argv[1]?.endsWith('/cli.mjs') || process.argv[1]?.endsWith('/openskydive')
            ? 'cli'
            : undefined
      await helper.send({ op: 'prepare', demo, entry }, active)
      await onPresented?.()
    }
    const progress = (op) => (makeHelper ? undefined : helper.send({ op }, active))
    const phase = (note) => (makeHelper ? undefined : helper.send({op:'phase',note},active))
    if (vision || warming) await phase('warmup')
    // Start loading during browser startup, before the first instruction.
    // No screenshot is needed and label/sample matching never waits for it.
    if (vision)
      void vision
        .api(
          'generate',
          { model: vision.model, prompt: '', stream: false, options: { num_ctx: 4096 } },
          active,
        )
        .catch(() => {})
    await sleep(settle, undefined, { signal: active })
    await ready?.(active)
    active.throwIfAborted()
    const { width, height } = await helper.send(
      { op: 'init', pid: chrome.pid, ...(demo && { demo }) },
      active,
    )
    const decode = (frame) => ({
      width,
      height,
      observedMs: frame.observedMs,
      data: Buffer.from(frame.rgb, 'base64'),
    })
    let seq = 0
    if (perceive) {
      const initial = await helper.send({ op: 'step', frame: 0 }, active)
      seq = initial.frame
      const teach = demo ? (fields) => helper.send({ op: 'lesson', ...fields }, active) : lesson
      await phase(teach ? 'learn' : 'analyze')
      const decision = teach
        ? await learnPlan({
            signal: active,
            topic: '阅读页面规则，选择操作方式 · 可点击或语音教学',
            request: teach,
            plan: async (teaching) => {
              const frame = teaching
                ? await helper.send({ op: 'snapshot' }, active)
                : initial
              return perceive(decode(frame), teaching)
            },
          })
        : await perceive(decode(initial))
      await phase('execute')
      if (typeof decision.run === 'function') {
        // Sound callbacks and focus checks must share a single native frame sequence.
        let queue = Promise.resolve()
        const serial = (fn) => {
          const next = queue.then(fn)
          queue = next.catch(() => {})
          return next
        }
        const step = async (action = {}) => {
          const out = await helper.send({ op: 'step', frame: seq, sampleIdle: true, ...action }, active)
          seq = out.frame
          frames++
          maxAge = Math.max(maxAge, out.age)
          return out
        }
        const press = ([px, py], verify, pageDown = false, trail = false) => {
          const requested = performance.now()
          return serial(async () => {
            const fresh = decode(await step())
            if (!verify(fresh)) throw Error('Target changed before input')
            if (performance.now() - requested > 100) throw Error('Expired sound or input target')
            const result = await step({
              x: px / width,
              y: py / height,
              click: !pageDown,
              pageDown,
              ...(trail && { trail }),
              ...(decision.visual && { flight: true }),
            })
            if (!pageDown && !result.clicked) throw Error('Native input expired')
            return result.downMs
          })
        }
        const snapshot = (recognizing = false) =>
          serial(async () => {
            const frame = await helper.send(
              { op: 'snapshot', ...(recognizing && { note: 'recognize' }) },
              active,
            )
            frames++
            return decode(frame)
          })
        const gesture = (points, durationMs, verify) =>
          serial(async () => {
            const fresh = decode(await step())
            if (!verify(fresh)) throw Error('Target changed before input')
            const out = await helper.send(
              {
                op: 'gesture',
                frame: seq,
                durationMs,
                points: points.map(([x, y]) => [x / width, y / height]),
              },
              active,
            )
            if (!out.performed) throw Error('Native gesture failed')
            return out.downMs
          })
        const labels = () =>
          serial(async () => {
            const data = await helper.send({ op: 'labels' }, active)
            return data.labels.map(({ text, at }) => ({
              text,
              point: [(at[0] * width) / data.width, (at[1] * height) / data.height],
            }))
          })
        const presentation = demo
          ? {
              announce: (note, point, label) =>
                serial(() =>
                  helper.send(
                    {
                      op: 'present',
                      note,
                      ...(point && { x: point[0] / width, y: point[1] / height, label }),
                    },
                    active,
                  ),
                ),
              labels,
            }
          : undefined
        const outcome = await decision.run({
          phase,
          press,
          gesture,
          labels,
          snapshot,
          signal: active,
          presentation,
          vision,
        })
        if (outcome.counts) {
          await progress('review')
          await sleep(inspect, undefined, { signal: active })
          if (review) await review(await snapshot())
        }
        completed = outcome.completed
        const receipt = await progress('finish')
        const info = { ...input, ...outcome, frames, maxAge, nativeInputs: receipt?.inputs }
        log.write('result', info)
        await helper.stop()
        if (finished) await finished(active)
        return { ...info, ...log.info }
      }
      settings = motionConfig(decision)
      kick = decision.kick
      offset = decision.offset
    }
    const control = createMotion(settings, width, height, !!perceive)
    let scroll = settings.scroll
    const start = performance.now()
    const [left, top, right, bottom] = settings.area
    let request = { op: 'step', frame: seq },
      status = 'duration',
      lastMove = 0
    while (performance.now() - start < seconds * 1000) {
      const frame = await helper.send(request, active)
      if (frame.clicked) completed++
      const now = performance.now()
      const result = control(decode(frame), frame.time, frame.age, kick && completed === 0)
      scroll = result.scroll ?? scroll
      trace({ elapsed: now - start, age: frame.age, ...result })
      frames++
      maxAge = Math.max(maxAge, frame.age)
      if (result.stop) {
        status = result.stop
        break
      }
      request = { op: 'step', frame: frame.frame }
      if (!result.point) continue
      if (!result.pulse && now - lastMove < 25) continue
      const [px, py] = result.move ?? [result.point.x, result.point.y]
      const x = px / width + offset[0],
        y = py / height + offset[1]
      if (x < left || x >= right || y < top || y >= bottom) {
        status = 'outside-area'
        break
      }
      request = { ...request, x, y, click: result.pulse === true }
      lastMove = now
      moves++
    }
    const durationMs = Math.round(performance.now() - start)
    let endFrame
    if (review) {
      await progress('review')
      await sleep(inspect, undefined, { signal: active })
      endFrame = decode(
        await helper.send({ op: 'snapshot' }, active),
      )
    }
    if (review) await review(endFrame)
    await progress('finish')
    await helper.stop()
    const info = { ...input, status, completed, moves, frames, maxAge, durationMs, scroll }
    log.write('result', info)
    if (!review && inspect) await sleep(inspect, undefined, { signal: active })
    if (finished) await finished(active)
    return { ...info, ...log.info }
  } catch (error) {
    log.write('result', { ...input, status: active.aborted ? 'aborted' : 'failed', completed })
    throw error
  } finally {
    await helper?.stop().catch(() => {})
    if (chrome.exitCode === null && !chrome.signalCode) chrome.kill('SIGTERM')
    if (await Promise.race([closed.then(() => true), sleep(3000, false, { ref: false })]))
      await rm(profile, { recursive: true, force: true, maxRetries: 2 })
    log.write('stop')
  }
}
