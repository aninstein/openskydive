// Generic single-frame geometry. All positions here are window pixels, with no
// dependency on the page, language, clock, event handlers or browser runtime.
export function inside([x, y], [l, t, r, b]) {
  return x >= l && x < r && y >= t && y < b
}

export function rect({ width, height }, box) {
  return box.map((v, i) => Math.round(v * (i % 2 ? height : width)))
}

// Estimate a flat canvas colour from a sparse grid. Grow connected ink regions
// with a one-pixel gap allowance (antialiasing, thin glyphs, dotted strokes).
function regions({ data, width, height }, [left, top, right, bottom]) {
  const bg = [[], [], []]
  for (let y = top; y < bottom; y += 9)
    for (let x = left; x < right; x += 9)
      for (let k = 0; k < 3; k++) bg[k].push(data[(y * width + x) * 3 + k])
  const [r, g, b] = bg.map((c) => c.sort((a, b) => a - b)[c.length >> 1])
  const ink = new Uint8Array(width * height)
  for (let y = top; y < bottom; y++)
    for (let i = y * width + left; i < y * width + right; i++) {
      const j = i * 3
      ink[i] = Math.min(255, Math.abs(data[j] - r) + Math.abs(data[j + 1] - g) + Math.abs(data[j + 2] - b))
    }
  const seen = new Uint8Array(ink.length),
    queue = new Uint32Array(ink.length)
  const result = []
  for (let row = top; row < bottom; row++)
    for (let col = left; col < right; col++) {
      const i = row * width + col
      if (ink[i] < 96 || seen[i]) continue
      let l = col,
        t = row,
        r = col,
        b = row,
        n = 1
      seen[i] = 1
      queue[0] = i
      for (let a = 0; a < n; a++) {
        const j = queue[a],
          x = j % width,
          y = Math.floor(j / width)
        l = Math.min(l, x)
        r = Math.max(r, x)
        t = Math.min(t, y)
        b = Math.max(b, y)
        for (let v = Math.max(top, y - 2); v <= Math.min(bottom - 1, y + 2); v++)
          for (let k = v * width + Math.max(left, x - 2); k <= v * width + Math.min(right - 1, x + 2); k++)
            if (!seen[k] && ink[k] >= 96) {
              seen[k] = 1
              queue[n++] = k
            }
      }
      if (n >= 10)
        result.push({ l, t, r, b, w: r - l + 1, h: b - t + 1, point: [(l + r) / 2, (t + b) / 2], n })
      if (result.length > 512) return { ink, items: [] }
    }
  return { ink, items: result }
}

// Compare normalized colour patches instead of matching exact RGB values.
// This tolerates changes in scale between a reference and a visible object.
export function patch({ width, data }, item) {
  const out = new Float32Array(8 * 8 * 3)
  for (let y = 0; y < 16; y++)
    for (let x = 0; x < 16; x++) {
      const u = item.l + Math.floor(((x + 0.5) * item.w) / 16),
        v = item.t + Math.floor(((y + 0.5) * item.h) / 16)
      const p = (v * width + u) * 3,
        q = ((y >> 1) * 8 + (x >> 1)) * 3
      for (let k = 0; k < 3; k++) out[q + k] += data[p + k] / 4
    }
  return out
}

export function difference(a, b) {
  let sum = 0
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i])
  return sum / a.length
}

// Locate a thick handle and trace a thin continuous rail along its major
// axis. A contrasting transverse stroke can mark an earlier release point.
function trace({ width }, ink, box) {
  const vertical = box.h > box.w
  const point = (x, y) => (vertical ? [y, x] : [x, y])
  const [start, top] = point(box.l, box.t),
    [end, bottom] = point(box.r, box.b)
  const span = end - start + 1
  if (span < 48 || span < (bottom - top) * 2.1 || box.n > span * 12) return
  const line = []
  for (let x = start; x <= end; x++) {
    let ys = [],
      strong = 0
    for (let y = top; y <= bottom; y++) {
      const i = vertical ? x * width + y : y * width + x
      if (ink[i] >= 96) ys.push(y)
      if (ink[i] > 220) strong++
    }
    line.push({ x, y: ys[ys.length >> 1], weight: ys.length, strong })
  }
  if (line.filter((p) => !p.weight).length > span * 0.05) return
  const edge = Math.ceil(span * 0.18)
  const heaviest = (part) => part.reduce((a, b) => (a.weight + a.strong >= b.weight + b.strong ? a : b))
  const a = heaviest(line.slice(0, edge)),
    b = heaviest(line.slice(-edge))
  if (Math.max(a.weight, b.weight) < 7 || Math.abs(a.weight + a.strong - b.weight - b.strong) < 3) return
  if (a.weight + a.strong < b.weight + b.strong) line.reverse()
  const middle = line.slice(edge, -edge)
  const typical = middle.map((p) => p.weight).sort((a, b) => a - b)[middle.length >> 1]
  if (typical < 1 || typical > 9 || middle.filter((p) => p.weight > typical * 2 + 2).length > span * 0.1)
    return
  const handle = heaviest(line.slice(0, edge))
  const band = line
    .slice(0, edge)
    .filter((p) => p.weight > typical + 2 && Math.abs(p.x - handle.x) < handle.weight)
  if (band.length < 3) return
  const from = line.indexOf(band[Math.floor(band.length / 2)])
  const density = middle.map((p) => p.strong).sort((a, b) => a - b)[middle.length >> 1]
  const marks = middle.filter((p) => p.weight >= typical + 3 && p.strong >= density + 2)
  const tip = line.slice(-edge).filter((p) => p.weight > typical + 2 || p.strong > density)
  const target = marks.length ? marks : tip
  const to = target.length ? line.indexOf(target[target.length >> 1]) : span - 1
  const path = []
  for (let i = from; i <= to; i++) {
    if ((i - from) % Math.ceil(span / 100) && i !== to) continue
    const nearby = line
      .slice(Math.max(0, i - 2), i + 3)
      .filter((p) => p.weight)
      .map((p) => p.y)
      .sort((a, b) => a - b)
    if (nearby.length) path.push(point(line[i].x, nearby[nearby.length >> 1]))
  }
  if (path.length > 2) return path
}

// Preserve object identity while checking a learned, bounded neighbourhood.
// All pixels in the shifted crop must stay inside the actionable region.
// Test the interior separately when the training run observed a badge
// changing the border. The icon itself must still agree with both views.
function interior(a, b) {
  let sum = 0
  for (let y = 1; y < 7; y++)
    for (let x = 1; x < 7; x++)
      for (let k = 0; k < 3; k++) {
        const i = (y * 8 + x) * 3 + k
        sum += Math.abs(a[i] - b[i])
      }
  return sum / 108
}

export function trackPatch(frame, previous, sample, area, ref, radius, allowBadge = false) {
  const { crop, point } = previous
  const limit = Math.min(radius, Math.floor(Math.min(crop.w, crop.h) * 0.3))
  let best
  for (let dy = -limit; dy <= limit; dy++)
    for (let dx = -limit; dx <= limit; dx++) {
      const l = crop.l + dx,
        t = crop.t + dy,
        r = crop.r + dx,
        b = crop.b + dy
      if (
        l < area[0] ||
        t < area[1] ||
        r >= area[2] ||
        b >= area[3] ||
        (l < ref[2] && r >= ref[0] && t < ref[3] && b >= ref[1])
      )
        continue
      const feature = patch(frame, { ...crop, l, t })
      const cost = difference(sample, feature)
      const change = difference(feature, previous.feature)
      if (cost >= 22 || change >= 15) {
        if (
          !allowBadge ||
          dx ||
          dy ||
          cost > 34 ||
          change > 30 ||
          interior(feature, previous.feature) > 14 ||
          interior(feature, sample) > 21
        )
          continue
        return { point, cost, sample, feature, crop, size: crop.h, badge: true }
      }
      if (!dx && !dy) return { point, cost, sample, feature, crop, size: crop.h, shift: 0 }
      if (!best || cost < best.cost)
        best = {
          point: [point[0] + dx, point[1] + dy],
          cost,
          sample,
          feature,
          crop: { ...crop, l, t, r, b },
          size: crop.h,
          shift: Math.max(Math.abs(dx), Math.abs(dy)),
        }
    }
  return best
}

export function targets(frame, plan, history = [], policy, cue) {
  const area = rect(frame, plan.area),
    ref = plan.reference && rect(frame, plan.reference)
  const { ink, items } = regions(frame, area)
  const rails = []
  if (plan.actions.includes('trace'))
    for (const item of items) {
      const path = trace(frame, ink, item)
      if (path && !path.some((p) => ref && inside(p, ref))) rails.push(path)
    }
  const matches = []
  let hasReference = false
  if (ref && plan.actions.includes('match')) {
    // Thin reference strokes can be real samples. Only admit them when a
    // comparable component exists outside the reference on this frame.
    const thin = (o) =>
      o.h >= 2 && o.h <= 5 && o.w >= o.h * 3 && o.w >= 0.5 * (ref[3] - ref[1]) && o.w <= ref[3] - ref[1]
    const lineSample =
      policy?.strokes &&
      items.some(
        (o) =>
          inside(o.point, ref) &&
          thin(o) &&
          Math.abs(o.point[1] - (ref[1] + ref[3]) / 2) < 4 &&
          items.some(
            (other) => !inside(other.point, ref) && thin(other) && Math.abs(other.w / o.w - 1) < 0.32,
          ),
      )
    const icons = items.filter(
      (o) =>
        (lineSample && thin(o)) ||
        (o.h >= 6 && o.w >= 5 && o.w < o.h * 2 && o.h < o.w * 3 && o.h <= ref[3] - ref[1] + 2),
    )
    const refs = icons.filter(
      (o) => inside(o.point, ref) && (o.h >= 0.48 * (ref[3] - ref[1]) || (lineSample && thin(o))),
    )
    hasReference = refs.length > 0
    if (refs.length > 12) return { matches, items, hasReference }
    if (!hasReference && cue?.icons && cue.current(frame)) refs.push(...cue.icons)
    for (const source of refs) {
      const sample = source.sample ?? patch(frame, source)
      // An attached badge or hover outline can merge two components.
      // Re-check the original crop against both the sample and the last
      // verified appearance. A remembered position alone never authorizes input.
      if (plan.repeat > 1)
        for (const previous of history) {
          if (previous.kind !== 'match' || difference(previous.sample, sample) >= 12) continue
          const found = trackPatch(frame, previous, sample, area, ref, policy?.shift ?? 0, policy?.badge)
          if (found) matches.push({ ...found, tracked: previous, inferred: Boolean(source.sample) })
        }
      for (const obj of icons) {
        if (
          (obj.l < ref[2] && obj.r >= ref[0] && obj.t < ref[3] && obj.b >= ref[1]) ||
          Math.abs(obj.h / source.h - 1) > 0.36 ||
          Math.abs(obj.w / source.w - 1) > 0.36
        )
          continue
        let feature = patch(frame, obj)
        let cost = difference(sample, feature)
        const scalePct = Math.round((100 * obj.h) / source.h)
        let crop = obj
        // A consistent sample/object scale makes borderline segmentations
        // worth a one-pixel alignment check. Keep the original similarity gate.
        if (
          policy?.scalePct &&
          cost >= 21.5 &&
          cost < 26 &&
          Math.abs(scalePct - policy.scalePct) <= policy.tolerancePct
        ) {
          for (const dy of [-1, 0, 1])
            for (const dx of [-1, 0, 1]) {
              if (!dx && !dy) continue
              const l = obj.l + dx,
                t = obj.t + dy,
                r = obj.r + dx,
                b = obj.b + dy
              if (
                l < area[0] ||
                t < area[1] ||
                r >= area[2] ||
                b >= area[3] ||
                (l < ref[2] && r >= ref[0] && t < ref[3] && b >= ref[1])
              )
                continue
              const trial = { ...obj, l, t, r, b }
              const next = patch(frame, trial)
              const distance = difference(sample, next)
              if (distance < cost) {
                crop = trial
                feature = next
                cost = distance
              }
            }
        }
        if (cost < 21.5)
          matches.push({
            point: obj.point,
            cost,
            sample,
            feature,
            crop,
            size: obj.h,
            scalePct,
            aligned: crop !== obj,
            inferred: Boolean(source.sample),
          })
      }
    }
    matches.sort((a, b) => a.cost - b.cost)
  }
  return { matches, hasReference, path: rails.length === 1 ? rails[0] : undefined, items }
}
