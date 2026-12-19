// Transport-independent visual feedback. All geometry here is in frame pixels,
// velocities in pixels per second and timestamps in monotonic milliseconds.
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v))
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

// Track one colour patch close to the projected position. Reject isolated pixels
// and implausible jumps instead of picking the largest matching object onscreen.
export class PatchTracker {
  constructor({ anchor, color, radius, tolerance = 58 }) {
    this.point = { x: anchor[0], y: anchor[1], vx: 0, vy: 0 }
    this.radius = radius
    this.color = color
    this.tolerance = tolerance
    this.history = []
  }
  update(frame, time, box) {
    const { data, width } = frame
    const {
      point: p,
      radius: r,
      color: [red, green, blue],
    } = this
    const dt = clamp((time - (this.last ?? time)) / 1000, 0, 0.12)
    const px = p.x + p.vx * dt,
      py = p.y + p.vy * dt
    const margin = r * (this.last == null ? 2.5 : 1.3) + dt * r * 8
    const x0 = Math.max(box.left, Math.floor(px - margin)),
      x1 = Math.min(box.right, Math.ceil(px + margin))
    const y0 = Math.max(box.top, Math.floor(py - margin)),
      y1 = Math.min(box.bottom, Math.ceil(py + margin))
    let w = 0,
      sx = 0,
      sy = 0
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) {
        const i = 3 * (y * width + x)
        const diff = (data[i] - red) ** 2 + (data[i + 1] - green) ** 2 + (data[i + 2] - blue) ** 2
        if (diff >= this.tolerance ** 2) continue
        const weight = (1 - diff / this.tolerance ** 2) / (1 + ((x - px) ** 2 + (y - py) ** 2) / (r * r))
        sx += x * weight
        sy += y * weight
        w += weight
      }
    if (w < Math.max(2, 0.025 * r * r)) return null
    const point = { x: sx / w, y: sy / w, t: time }
    if (this.last != null && distance(point, { x: px, y: py }) > margin) return null
    const past = this.history
    while (past.length && time - past[0].t > 85) past.shift()
    const dtSec = past.length ? (time - past[0].t) / 1000 : 0
    point.vx = dtSec > 0 ? (point.x - past[0].x) / dtSec : 0
    point.vy = dtSec > 0 ? (point.y - past[0].y) / dtSec : 0
    past.push(point)
    this.last = time
    return (this.point = point)
  }
}

// Find broad, tall obstacles by contrast to the row's background. The median
// tolerates gradients, a moving background and objects of different colours.
// Return the largest clear vertical interval through each bank of columns.
export function passages({ data, width }, box, radius) {
  const { left, right, top, bottom } = box
  const step = Math.max(1, Math.floor(radius / 7))
  const w = Math.ceil((right - left) / step),
    h = Math.ceil((bottom - top) / step)
  const mask = new Uint8Array(w * h),
    height = new Uint16Array(w)
  const channels = [new Uint8Array(15), new Uint8Array(15), new Uint8Array(15)]
  for (let y = 0; y < h; y++) {
    const row = 3 * ((top + y * step) * width + left)
    for (let i = 0; i < 15; i++) {
      const j = row + 3 * Math.floor(((right - left) * (i + 0.5)) / 15)
      for (let c = 0; c < 3; c++) channels[c][i] = data[j + c]
    }
    const r = channels[0].sort()[7],
      g = channels[1].sort()[7],
      b = channels[2].sort()[7]
    for (let x = 0; x < w; x++) {
      const k = row + 3 * x * step
      if ((data[k] - r) ** 2 + (data[k + 1] - g) ** 2 + (data[k + 2] - b) ** 2 > 85 ** 2) {
        mask[y * w + x] = 1
        height[x]++
      }
    }
  }
  const gaps = []
  for (let x = 0; x < w;) {
    if (height[x] < h * 0.43) {
      x++
      continue
    }
    const start = x
    while (x < w && height[x] >= h * 0.43) x++
    if ((x - start) * step < radius) continue
    let begin = 0,
      lo = 0,
      hi = 0
    for (let y = 0; y <= h; y++) {
      let count = 0
      if (y < h) for (let j = start; j < x; j++) count += mask[y * w + j]
      if (y === h || count > (x - start) * 0.55) {
        if (y - begin > hi - lo) {
          lo = begin
          hi = y
        }
        begin = y + 1
      }
    }
    if ((hi - lo) * step > radius * 2) {
      gaps.push({
        left: left + start * step,
        right: left + x * step,
        top: top + lo * step,
        bottom: Math.min(bottom, top + hi * step),
      })
    }
  }
  return gaps
}

// Negative feedback for a drifting one-axis system with discrete impulses.
// Learn the excursion and time to the turning point after each pulse. Use
// half the measured stroke as hysteresis so the oscillation straddles the goal.
export class PulseControl {
  constructor(radius, direction = -1) {
    this.direction = direction
    this.radius = radius
    this.stroke = radius * 2
    this.last = -Infinity
    this.turnMs = 0
  }
  update(p, target, time, lead, minInterval, kick = false) {
    const d = this.direction
    const elapsed = time - this.last
    const v = d * p.vy
    if (this.last !== -Infinity && !this.turned) {
      const delta = (p.y - this.start) * d
      if (delta > this.peak) {
        this.peak = delta
        this.peakTime = elapsed
      }
      if (this.peak > this.radius / 2 && delta < this.peak - this.radius * 0.15 && v < 0) {
        this.stroke = this.turnMs ? 0.7 * this.stroke + 0.3 * this.peak : this.peak
        this.turnMs = this.peakTime
        this.turned = true
      }
    }
    const error = d * (target - p.y - p.vy * lead)
    const ready = elapsed >= Math.max(minInterval, this.turnMs * 0.6)
    if (!ready || (!kick && (v > this.radius * 3 || error < this.stroke * 0.5))) return false
    this.last = time
    this.peak = 0
    this.start = p.y
    this.turned = false
    return true
  }
}

export function motionConfig(input) {
  const {
    mode,
    area = [0, 0, 1, 1],
    anchor,
    color,
    radius,
    tolerance = 58,
    level = 0.5,
    direction = -1,
    scroll = -1,
    interval = 140,
    lead = 18,
  } = input
  const normalized = (a, n) =>
    Array.isArray(a) && a.length === n && a.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)
  if (
    !['follow', 'level', 'passage'].includes(mode) ||
    !normalized(area, 4) ||
    !normalized(anchor, 2) ||
    !(area[0] < anchor[0] && anchor[0] < area[2] && area[1] < anchor[1] && anchor[1] < area[3]) ||
    typeof color !== 'string' ||
    !/^#[\da-f]{6}$/i.test(color) ||
    !Number.isFinite(radius) ||
    radius < 0.005 ||
    radius > 0.15 ||
    !Number.isFinite(level) ||
    level < 0 ||
    level > 1 ||
    ![-1, 1].includes(direction) ||
    ![-1, 1].includes(scroll) ||
    !Number.isInteger(tolerance) ||
    tolerance < 5 ||
    tolerance > 120 ||
    !Number.isInteger(interval) ||
    interval < 80 ||
    interval > 3000 ||
    !Number.isInteger(lead) ||
    lead < 0 ||
    lead > 150
  )
    throw Error('Invalid motion settings')
  return { mode, area, anchor, color, radius, tolerance, level, direction, scroll, interval, lead }
}

export function createMotion(input, width, height, inferScroll = false) {
  const opts = motionConfig(input)
  const [left, top, right, bottom] = opts.area.map((v, i) => Math.round(v * (i % 2 ? height : width)))
  const area = { left, top, right, bottom }
  const radius = opts.radius * Math.min(width, height)
  const tracker = new PatchTracker({
    anchor: [opts.anchor[0] * width, opts.anchor[1] * height],
    color: opts.color
      .slice(1)
      .match(/../g)
      .map((v) => parseInt(v, 16)),
    radius,
    tolerance: opts.tolerance,
  })
  const control = new PulseControl(radius, opts.direction)
  let edge, scroll = opts.scroll
  let last = -Infinity,
    lost,
    prior
  return (frame, time, age = 0, kick = false) => {
    if (frame.width !== width || frame.height !== height || frame.data.length !== width * height * 3)
      return { stop: 'size-changed' }
    if (time <= last || age > 100 || age < 0) return {}
    last = time
    const p = tracker.update(frame, time, area)
    if (!p) {
      lost ??= time
      return time - lost > 250 ? { stop: 'target-lost' } : {}
    }
    lost = undefined
    const lead = (age + opts.lead) / 1000
    if (opts.mode === 'follow')
      return {
        point: p,
        move: [clamp(p.x + p.vx * lead, left, right - 1), clamp(p.y + p.vy * lead, top, bottom - 1)],
      }
    const baseline = top + opts.level * (bottom - top)
    let target = baseline,
      gap
    if (opts.mode === 'passage') {
      const gaps = passages(frame, area, radius)
      // Measure the leading edge of an incoming opening before it reaches the player.
      if (inferScroll && gaps.length === 1) {
        const g = gaps[0]
        const side = g.left > p.x ? 1 : g.right < p.x ? -1 : 0
        const pos = side === 1 ? g.left : g.right
        if (side && edge?.side === side && (pos-edge.pos)*side < -radius*.25) {
          scroll=-side
          inferScroll=false
        } else if (edge?.side !== side) edge={side,pos}
      }
      if (scroll > 0) gaps.reverse()
      const ahead = scroll < 0 ? (g) => g.right - p.x : (g) => p.x - g.left
      gap = gaps.find((g) => ahead(g) > -radius)
      if (gap) {
        // At contact the tracked object itself splits the opening. Retain the
        // last unobstructed measurement of this bank, never the next bank.
        const matches = prior && Math.min(prior.right, gap.right) > Math.max(prior.left, gap.left)
        if (matches && gap.left - radius * 2 < p.x && gap.right + radius * 2 > p.x) {
          gap.top = prior.top
          gap.bottom = prior.bottom
        }
        target = (gap.top + gap.bottom) / 2
      }
      prior = gap
    }
    const pulse = control.update(p, target, time, lead, opts.interval, kick)
    return { point: p, target, gap, pulse, scroll, stroke: control.stroke }
  }
}
