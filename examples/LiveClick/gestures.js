function gestureName(kind) {
  return {
    straight: t('Straight', '直线'),
    bend: t('Single bend', '单弯'),
    s: t('S-curve', 'S 形'),
    precision: t('Precision', '精确停靠'),
    hold: t('Hold', '长按'),
  }[kind]
}
const secondsText = (ms) => (ms / 1000).toFixed(1) + t(' s', ' 秒')
const gestureValue = (q, value) =>
  q.kind === 'hold' ? (value / 1000).toFixed(3) + t(' s', ' 秒') : Number(value.toFixed(2)) + '%'

// The same geometry drives the drawing, the handle and the path check.
function railY(kind, fraction, height) {
  if (kind === 'bend') return height * (0.78 - 0.6 * Math.sin(Math.PI * fraction))
  if (kind === 's') return height * (0.5 - 0.36 * Math.sin(2 * Math.PI * fraction))
  return height / 2
}

// Check the segments between pointer events too. Jumping directly between
// two points on a curved path must not bypass the intervening bend.
function followsRail(kind, from, to, width, height, tolerance) {
  const steps = Math.max(1, Math.ceil(Math.min(width * 2, Math.abs(to.x - from.x)) / 4))
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps
    const y = from.y + ((to.y - from.y) * i) / steps
    const progress = Math.max(0, Math.min(1, x / width))
    if (Math.hypot(x - width * progress, y - railY(kind, progress, height)) > tolerance)
      return false
  }
  return true
}

// Each SVG segment has equal horizontal width, but a different arc length.
function railGeometry(kind, width, height) {
  const n = 150
  const dx = width / n
  const lengths = [0]
  let y = railY(kind, 0, height)
  let path = 'M0 ' + y
  for (let i = 1; i <= n; i++) {
    const next = railY(kind, i / n, height)
    lengths.push(lengths[i - 1] + Math.hypot(dx, next - y))
    path += ' L' + i * dx + ' ' + next
    y = next
  }
  return {
    path,
    percentAt(fraction) {
      const pos = fraction * n
      const i = Math.min(n - 1, Math.floor(pos))
      return (100 * (lengths[i] + (pos - i) * (lengths[i + 1] - lengths[i]))) / lengths[n]
    },
    fractionAt(percent) {
      const distance = lengths[n] * (percent / 100)
      const i = Math.max(
        1,
        lengths.findIndex((length) => length >= distance)
      )
      return (i - 1 + (distance - lengths[i - 1]) / (lengths[i] - lengths[i - 1])) / n
    },
  }
}

// Keep the full gesture, including the release feedback, inside the play area.
function placeGesture(root) {
  const goal = $('goal')
  const top =
    Math.max(
      $('progress').getBoundingClientRect().bottom,
      document.querySelector('header').getBoundingClientRect().bottom
    ) + 12
  const width = $('game').clientWidth
  const height = $('game').clientHeight
  goal.style.removeProperty('--prompt-y')
  const box = goal.getBoundingClientRect()
  const w = root.offsetWidth
  const h = root.offsetHeight
  const randomX = () => 12 + Math.random() * Math.max(0, width - w - 24)
  const lastY = height - h - 12
  let x, y
  for (let i = 0; i < 40; i++) {
    x = randomX()
    y = top + Math.random() * (lastY - top)
    if (x + w < box.left - 12 || x > box.right + 12 || y + h < box.top - 12 || y > box.bottom + 12)
      break
    // In short windows reserve one row for the instruction.
    if (i === 39) {
      goal.style.setProperty('--prompt-y', top + box.height / 2 + 'px')
      const firstY = top + box.height + 10
      y = firstY + Math.random() * Math.max(0, lastY - firstY)
    }
  }
  root.style.left = x + 'px'
  root.style.top = y + 'px'
}

// Some mouse releases dispatch lostpointercapture just before pointerup.
// A loss alone never earns points. Accept only a real, matching release,
// including one retargeted outside the handle, and otherwise cancel promptly.
function watchRelease(pad, current, release, cancel) {
  let pending
  const clear = () => {
    clearTimeout(pending)
    pending = undefined
  }
  function up(event) {
    if (event.pointerId !== current() || event.button !== 0) return
    clear()
    release(event)
  }
  function interrupted(event) {
    if (event.pointerId !== current()) return
    clear()
    cancel()
  }
  pad.onlostpointercapture = (event) => {
    if (event.pointerId !== current()) return
    if (event.pointerType !== 'mouse' || event.buttons !== 0) return interrupted(event)
    if (pending === undefined) pending = setTimeout(() => interrupted(event), 50)
  }
  window.addEventListener('pointerup', up, true)
  window.addEventListener('pointercancel', interrupted, true)
  return () => {
    clear()
    pad.onlostpointercapture = null
    window.removeEventListener('pointerup', up, true)
    window.removeEventListener('pointercancel', interrupted, true)
  }
}

function mountGesture(q, deadline, award) {
  const root = $('gesture')
  const hold = q.kind === 'hold'
  const precise = !hold && q.goal < 100
  const title = $('prompt')
  const target = hold ? secondsText(q.goal) : ''
  const display = hold
    ? t('Hold for ', '按住 ') + target
    : precise
      ? t('Drag to the dashed line', '拖到虚线处松手')
      : t('Drag to the end', '沿轨道拖到终点')
  title.textContent = display
  if (!hold) title.insertAdjacentHTML('afterbegin', q.target.art)
  hint.textContent =
    (hold
      ? t('Release within ±0.5 s', '到时松手，允许误差 ±0.5 秒')
      : precise
        ? t('Release on the line', '沿轨道移动，中心对准虚线')
        : gestureName(q.kind) + t(' · Stay on the track', ' · 沿轨道移动')) +
    ' · ' +
    q.maxPoints +
    t(' pts max', ' 分封顶')
  root.className = hold ? 'timing' : 'sliding'
  root.innerHTML = hold
    ? `
    <button class="hold-pad" hidden>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r="45" stroke="#e9dac3" />
        <circle class="sweep" cx="50" cy="50" r="45" pathLength="100" stroke-dasharray="100" stroke-dashoffset="100" />
      </svg>
      <span>${target}</span>
    </button>`
    : `
    <div class="rail">
      <svg class="rail-art" aria-hidden="true">
        <path class="rail-rim"/><path class="rail-base"/><path class="rail-filled"/><path class="rail-stitches"/>
      </svg>
      <div class="destination ${precise ? 'precision' : ''}">${precise ? '' : '✓'}</div>
      <button class="handle">${q.target.art}</button>
    </div>`
  const pad = root.querySelector('button')
  pad.setAttribute('aria-label', display)
  const readout = document.createElement('output')
  readout.className = 'gesture-status'
  readout.setAttribute('aria-live', 'off')
  root.append(readout)
  const rail = root.querySelector('.rail')
  const sweep = root.querySelector('.sweep')
  const fill = root.querySelector('.rail-filled')
  const destination = root.querySelector('.destination')
  const revealAt = deadline - (q.end - q.start) + 250 + Math.random() * 250
  let id = null,
    pressedAt,
    bounds,
    offset,
    last,
    onTrack = true,
    value = 0,
    geometry,
    tolerance

  function showPosition(fraction) {
    pad.style.left = fraction * 100 + '%'
    pad.style.top = railY(q.kind, fraction, 100) + '%'
    fill.style.clipPath = 'inset(-20px ' + (100 - fraction * 100) + '% -20px -20px)'
  }
  function drawRail() {
    const { width, height } = rail.getBoundingClientRect()
    geometry = railGeometry(q.kind, width, height)
    for (const line of rail.querySelectorAll('path')) line.setAttribute('d', geometry.path)
    const fraction = geometry.fractionAt(q.goal)
    destination.style.left = fraction * 100 + '%'
    destination.style.top = railY(q.kind, fraction, 100) + '%'
    if (precise) {
      const slope =
        (railY(q.kind, fraction + 0.001, height) - railY(q.kind, fraction - 0.001, height)) /
        (width * 0.002)
      destination.style.setProperty('--angle', Math.atan(slope) + 'rad')
    }
    showPosition(geometry.fractionAt(value))
  }
  placeGesture(root)
  if (hold) {
    readout.textContent = t('Wait for the ring', '等待圆环出现')
  } else {
    drawRail()
    readout.textContent = t('Drag the object', '按住物品开始拖动')
  }

  function updateTime(now) {
    value = Math.round(Math.max(0, now - pressedAt))
    sweep.style.strokeDashoffset = 100 * (1 - Math.min(1, value / q.goal))
    pad.classList.toggle('ready', Math.abs(value - q.goal) <= 500)
    pad.classList.toggle('late', value > q.goal + 500)
    readout.textContent = (value / 1000).toFixed(2) + t(' s', ' 秒') + ' / ' + target
  }
  function move(event) {
    if (id === null || event.pointerId !== id || !onTrack) return
    if (hold) {
      const radius = bounds.width / 2
      onTrack =
        Math.hypot(event.clientX - bounds.left - radius, event.clientY - bounds.top - radius) <=
        radius + 5
    } else {
      const next = {
        x: event.clientX - bounds.left - offset.x,
        y: event.clientY - bounds.top - offset.y,
      }
      onTrack = followsRail(q.kind, last, next, bounds.width, bounds.height, tolerance)
      last = next
      const fraction = Math.min(1, Math.max(0, next.x / bounds.width))
      value = Number(geometry.percentAt(fraction).toFixed(4))
      showPosition(fraction)
      if (!precise) root.classList.toggle('in-zone', value >= 96)
    }
    if (!onTrack) finish('outside')
  }
  function releaseCapture() {
    const pointer = id
    id = null
    if (pointer !== null && pad.hasPointerCapture(pointer)) pad.releasePointerCapture(pointer)
  }
  function finish(reason) {
    if (id === null) return
    releaseCapture()
    root.classList.remove('engaged')
    if (q.outcome !== 'missed') return
    if (reason === 'cancelled') {
      q.outcome = reason
      readout.textContent = t('Interrupted · 0 pts', '操作中断 · 0 分')
    } else {
      const delta = gradeGesture(q, value, reason !== 'outside')
      const result =
        q.outcome === 'outside'
          ? hold
            ? t('Left the ring', '移出圆环')
            : t('Off track', '偏离轨道')
          : precise
            ? t('Released', '已松手')
            : gestureValue(q, value)
      readout.textContent = result + '  ·  ' + (delta ? ' +' : '') + delta + t(' pts', ' 分')
      award(delta)
    }
    root.classList.add(q.points ? 'earned' : 'failed')
    pad.setAttribute('aria-disabled', 'true')
  }
  pad.onpointerdown = (event) => {
    if (
      id !== null ||
      event.button !== 0 ||
      !event.isPrimary ||
      q.outcome !== 'missed' ||
      performance.now() >= deadline
    )
      return
    event.preventDefault()
    id = event.pointerId
    pad.setPointerCapture(id)
    pressedAt = event.timeStamp
    root.classList.add('engaged')
    if (hold) {
      bounds = pad.getBoundingClientRect()
      updateTime(pressedAt)
    } else {
      bounds = rail.getBoundingClientRect()
      last = { x: 0, y: railY(q.kind, 0, bounds.height) }
      offset = { x: event.clientX - bounds.left, y: event.clientY - bounds.top - last.y }
      tolerance = Math.max(15, Math.min(36, bounds.height * 0.26, pad.offsetWidth * 0.6))
      readout.textContent = precise
        ? t('Aim for the line', '对准虚线')
        : t('Follow the track', '沿轨道移动')
    }
  }
  pad.onpointermove = (event) => {
    if (id !== event.pointerId) return
    for (const sample of event.getCoalescedEvents?.() || []) move(sample)
    move(event)
  }
  const interrupt = () => finish('cancelled')
  const unwatch = watchRelease(pad, () => id, (event) => {
    if (event.timeStamp >= deadline) return finish('cancelled')
    if (hold) updateTime(event.timeStamp)
    move(event)
    finish('released')
  }, interrupt)
  window.addEventListener('blur', interrupt)
  return {
    tick(now) {
      if (!hold) return
      if (pad.hidden && now >= revealAt) {
        pad.hidden = false
        readout.textContent = t('Press and hold', '按住圆环')
        beep(690)
      }
      if (id !== null) updateTime(now)
    },
    resize() {
      interrupt()
      placeGesture(root)
      if (!hold) drawRail()
    },
    destroy() {
      unwatch()
      window.removeEventListener('blur', interrupt)
      interrupt()
    },
  }
}
