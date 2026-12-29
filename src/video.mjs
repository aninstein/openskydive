import { compatibleFrames, viewKey, capturedAt } from './page-state.mjs'

// A native stream is not a sequence of RPC replies. Keep only recent changed
// frames, never action tokens. This is the local model adapter boundary.
export class VideoWindow {
  frames = []
  clear() {
    this.frames.length = 0
  }

  push(frame) {
    const { scope, sequence, revision, captured, jpeg } = frame
    if (
      !scope ||
      !Number.isSafeInteger(sequence) ||
      !Number.isSafeInteger(revision) ||
      !Number.isFinite(captured) ||
      typeof jpeg !== 'string' ||
      !jpeg ||
      jpeg.length > 512_000
    )
      return
    const last = this.frames.at(-1)
    const at=capturedAt(frame)
    if (!viewKey(frame)) {this.clear();return}
    if (performance.now()-at>2000) return
    if (scope===last?.scope && sequence<=last.sequence) return
    if (viewKey(frame) !== viewKey(last)) this.clear()
    else if (sequence <= last.sequence || revision <= last.revision || captured <= last.captured) return
    this.frames.push({scope,sequence,revision,captured,jpeg,words:frame.words,at,
      pageRev:frame.pageRev,viewRev:frame.viewRev})
    while (this.frames.length > 8 || captured - this.frames[0].captured > 2) this.frames.shift()
    return true
  }

  prior(scene) {
    if (!scene.scope || !scene.jpeg || scene.obsolete || scene.userCorrection !== undefined) return []
    return this.frames.filter(
      (f) =>
        compatibleFrames(f,scene) && performance.now()-f.at<=2000,
    )
  }
}

// Ollama accepts images, not a native video tensor. Bound visual tokens and
// keep the full-resolution decision frame last, even under backpressure.
export function localVideo(scene) {
  if (!scene.jpeg) return {}
  const prior = scene.video?.filter(f=>compatibleFrames(f,scene) && performance.now()-f.at<=2000).slice(-2) ?? []
  const images = [...prior.map((f) => f.jpeg), scene.jpeg]
  const timeline = prior.length
    ? {
        offsetsMs: [...prior.map((f) => Math.round((f.captured - scene.captured) * 1000)), 0],
        instruction:
          'Oldest to newest. Earlier thumbnails are context only. Use only the last image and current controls for actions.',
      }
    : undefined
  return { images, timeline }
}
