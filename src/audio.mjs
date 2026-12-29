import { AudioClock } from './audio-clock.mjs'
import { createInterface } from 'node:readline'
import { withTaskIndicator } from './bridge.mjs'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'

const rate = 48000
const helper = fileURLToPath(new URL('../bin/compat/openskydive-audio', import.meta.url))

// YIN difference function on 12 kHz mono. Prefer the first periodic minimum
// over a louder harmonic. A noisy onset can exist without a reliable pitch.
function pitch(x) {
  const d = new Float64Array(202)
  let sum = 0
  for (let lag = 1; lag < d.length; lag++) {
    let diff = 0
    for (let i = 0; i < x.length - d.length; i++) diff += (x[i] - x[i + lag]) ** 2
    sum += diff
    d[lag] = sum ? (diff * lag) / sum : 1
  }
  for (let i = 6; i <= 200; i++) {
    if (d[i] > 0.17 || d[i] > d[i - 1] || d[i] >= d[i + 1]) continue
    const shift = (d[i - 1] - d[i + 1]) / (2 * (d[i - 1] + d[i + 1] - 2 * d[i]))
    const hz = rate / 4 / (i + shift)
    return {
      hz: +hz.toFixed(2),
      midi: Math.round(69 + 12 * Math.log2(hz / 440)),
      confidence: +(1 - d[i]).toFixed(3),
    }
  }
  return { hz: null, midi: null, confidence: 0 }
}

// Fixed storage, independent of session length and native pipe chunk boundaries.
export function createDetector(emit) {
  const block = new Float32Array(rate / 200)
  const window = new Float32Array((12 * block.length) / 4)
  let pos = 0,
    time = 0,
    quiet = 100,
    last = -Infinity,
    peak = 0,
    used = 0,
    level = 0
  return (samples) => {
    for (const s of samples) {
      block[pos++] = s
      if (pos < block.length) continue
      pos = 0
      let rms = 0
      for (const v of block) rms += v * v
      rms = Math.sqrt(rms / block.length)
      if (rms > 0.002 && (quiet >= 25 || rms > level * 5) && time - last >= 120) {
        last = time
        used = peak = 0
      }
      level = Math.max(rms, level * 0.88)
      quiet = rms > 0.001 ? 0 : quiet + 5
      if (time - last < 60) {
        peak = Math.max(peak, rms)
        for (let i = 0; i < block.length; i += 4)
          window[used++] = (block[i] + block[i + 1] + block[i + 2] + block[i + 3]) / 4
        if (used === window.length) emit({ onsetMs: last, peakRms: +peak.toFixed(5), ...pitch(window) })
      }
      time += 5
    }
  }
}

export async function withAudio(signal, onEvent, task, timed=false) {
  signal.throwIfAborted()
  const controller = new AbortController()
  const active = AbortSignal.any([signal, controller.signal])
  const clock=timed ? new AudioClock(onEvent,createDetector):null
  const tap = spawn(helper, timed ? ['--clock-v1']:[], { stdio: ['ignore', 'pipe', 'pipe',timed?'pipe':'ignore'] })
  const closed = new Promise((resolve) => tap.once('close', resolve))
  const fail = (err) => controller.abort(err)
  tap.on('error', () => fail(Error('Audio capture unavailable. Run npm run build:audio')))
  tap.on('exit', () => fail(Error('System audio stopped. Check macOS Screen Recording permission')))
  tap.stdout.on('error', fail)
  tap.stderr.resume()
  const detect = createDetector(onEvent)
  let tail = Buffer.alloc(0)
  try {
    await new Promise((resolve, reject) => {
      const timeout = AbortSignal.any([active, AbortSignal.timeout(6000)])
      const cancel = () => reject(timeout.reason)
      timeout.addEventListener('abort', cancel, { once: true })
      const ready=()=>{timeout.removeEventListener('abort',cancel);resolve()}
      if(clock) {
        const metadata=tap.stdio[3]
        metadata.on('error',fail)
        metadata.on('end',()=>fail(Error('Audio clock unavailable')))
        createInterface({input:metadata}).on('line',line=>{
          if(active.aborted)return
          try {if(clock.metadata(JSON.parse(line)))ready()} catch(err){fail(err)}
        })
      }
      tap.stdout.on('data', (chunk) => {
        if (active.aborted) return
        if(clock){
          try {if(clock.pcm(chunk))ready()}catch(err){fail(err)}
          return
        }
        const data = tail.length ? Buffer.concat([tail, chunk]) : chunk
        const bytes = data.length - (data.length % 4)
        tail = data.subarray(bytes)
        if (!bytes) return
        timeout.removeEventListener('abort', cancel)
        resolve()
        const aligned = data.byteOffset % 4 ? Buffer.from(data) : data
        try {
          detect(new Float32Array(aligned.buffer, aligned.byteOffset, bytes / 4))
        } catch (err) {
          fail(err)
        }
      })
    })
    return await task(active)
  } catch (err) {
    throw active.aborted ? active.reason : err
  } finally {
    controller.abort()
    tap.kill()
    await closed
  }
}

export async function listen(seconds, signal, emit) {
  if (!Number.isInteger(seconds) || seconds < 1 || seconds > 60) throw Error('Expected 1–60 seconds')
  const events = []
  await withTaskIndicator('listen', signal, taskSignal => withAudio(
    taskSignal,
    (event) => {
      events.push(event)
      emit?.(event)
    },
    (active) => sleep(seconds * 1000, undefined, { signal: active }),
  ))
  return { seconds, events }
}
