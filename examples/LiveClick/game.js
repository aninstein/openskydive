'use strict'

const $ = (id) => document.getElementById(id)
if (!en) {
  document.title = 'LiveClick · 实时模型鼠标点击测试'
  $('lang').href = '?lang=en'
  $('close').setAttribute('aria-label', '关闭')
  $('audio').setAttribute('aria-label', '关闭音效')
}
const columns = { dolls: 3, outfits: 3, toys: 4, upper: 7, lower: 7, hanzi: 10 }
const tile = (sheet, i) => `--x:${i % columns[sheet]};--y:${Math.floor(i / columns[sheet])}`
const sprite = (sheet, i) =>
  `<span aria-hidden="true" class="sprite ${sheet}" style="${tile(sheet, i)}"></span>`

const dolls = ['黄衣小兔', '蓝衣小熊', '红衣小猫', '绿衣熊猫', '紫衣小狗', '橙衣小鸭']
const outfits = ['蓝衣小兔', '黄衣小熊', '绿衣小猫', '红衣熊猫', '橙衣小狗', '紫衣小鸭']
const toys = [
  '老虎',
  '狮子',
  '大象',
  '长颈鹿',
  '金鱼',
  '小老鼠',
  '乌龟',
  '绵羊',
  '西瓜',
  '葡萄',
  '草莓',
  '苹果',
  '香蕉',
  '梨',
  '橘子',
  '樱桃',
]
const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ']
const sets = { dolls, outfits, toys, upper: letters, lower: letters.map((c) => c.toLowerCase()), hanzi }
function makeItem(sheet, i) {
  const name = sets[sheet][i]
  let label = name
  if (sheet === 'dolls' || sheet === 'outfits') label = '穿' + name[0] + '衣服的玩偶'
  if (sheet === 'upper' || sheet === 'lower')
    label = (sheet === 'upper' ? '大' : '小') + '写字母 ' + name
  if (sheet === 'hanzi') label = '汉字「' + name + '」'
  return { sheet, i, name, label, art: sprite(sheet, i) }
}
const items = Object.fromEntries(
  Object.entries(sets).map(([s, arr]) => [s, arr.map((_, i) => makeItem(s, i))])
)
const dressedToys = [...items.dolls, ...items.outfits]
const matches = (item, target) => item.label === target.label
const groups = [
  items.toys.slice(0, 8),
  items.toys.slice(8),
  dressedToys,
  items.upper,
  items.lower,
  items.hanzi,
]
function shuffle(list) {
  const result = list.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}
const pick = (array) => array[Math.floor(Math.random() * array.length)]

// Decorative pieces have independent desktop and portrait positions.
const decor = [
  ['dolls', 0, 19, 27, 17, -14, 18, 22],
  ['toys', 10, 36, 15, 9, 15, 44, 15],
  ['upper', 26, 56, 17, 5.5, 13, 60, 20],
  ['toys', 2, 78, 24, 15, 11, 82, 19],
  ['upper', 0, 91, 43, 8.6, 15, 89, 30],
  ['toys', 8, 10, 55, 11, -13, 11, 67],
  ['upper', 4, 23, 73, 8.6, -13, 22, 79],
  ['dolls', 1, 77, 74, 17, 12, 78, 79],
  ['toys', 9, 61, 86, 10, 12, 53, 89],
  ['toys', 0, 38, 87, 12, -10, 24, 92],
  ['lower', 26, 9, 82, 5.8, 18],
  ['upper', 27, 90, 84, 5.8, -14, 91, 93],
  ['lower', 27, 12, 41, 4.7, -18],
  ['lower', 26, 65, 11, 4.8, 18],
  ['upper', 26, 26, 48, 3.8, 15],
  ['upper', 26, 70, 55, 4.3, -19],
  ['lower', 27, 48, 86, 4.2, 22, 42, 76],
  ['upper', 27, 87, 61, 4, 11],
]
for (const [sheet, i, x, y, size, r, mx, my] of decor) {
  const piece = document.createElement('span')
  piece.className = `float sprite decor-${sheet}-${i} ${sheet}`
  piece.style.cssText = `${tile(sheet, i)};--left:${x}%;--top:${y}%;--s:${size};--r:${r}deg`
  if (mx) {
    piece.style.setProperty('--mx', mx + '%')
    piece.style.setProperty('--my', my + '%')
  } else piece.classList.add('hide')
  $('scene').append(piece)
}
for (const key in columns) new Image().src = 'assets/' + key + '.webp'

const ROUND = 6000,
  COUNT = 10
const field = $('field')
let active = false,
  questions,
  step,
  started,
  score,
  lastClick,
  frame
let slots,
  wave,
  size,
  sound = true,
  audio
function beep(frequency, delay = 0, duration = 0.12) {
  if (!sound || !window.AudioContext) return
  audio ||= new AudioContext()
  if (audio.state === 'suspended') audio.resume()
  const o = audio.createOscillator(),
    gain = audio.createGain(),
    t = audio.currentTime + delay
  o.frequency.value = frequency
  gain.gain.setValueAtTime(0.001, t)
  gain.gain.exponentialRampToValueAtTime(0.085, t + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.001, t + duration)
  o.connect(gain).connect(audio.destination)
  o.start(t)
  o.stop(t + duration)
}
$('audio').onclick = () => {
  sound = !sound
  $('audio')
    .querySelector('use')
    .setAttribute('href', sound ? '#vol' : '#mute')
  $('audio').setAttribute(
    'aria-label',
    sound ? t('Mute sound', '关闭音效') : t('Enable sound', '打开音效')
  )
  beep(720)
}

function newQuestions() {
  const [animals, fruit, , upper, lower, chinese] = groups.map(shuffle)
  const dressed = shuffle(items.dolls).slice(0, 3)
  const extra = shuffle([animals[1], fruit[1], chinese[1]]).slice(0, 2)
  const targets = shuffle([animals[0], fruit[0], upper[0], lower[0], chinese[0], ...extra])
  // Keep the mix of prompt formats comparable across runs.
  const textOnly = new Set([
    pick(targets.filter((item) => item.sheet === 'toys')),
    pick(targets.filter((item) => item.sheet !== 'toys')),
    pick(dressed),
  ])
  // Space the three two-condition prompts out across the minute.
  for (const pos of [2, 5, 8]) targets.splice(pos + Math.floor(Math.random() * 2), 0, dressed.pop())
  return targets.map((target) => newQuestion(target, textOnly.has(target)))
}

// Randomly sample one point per cell. Keep the header and central prompt clear.
function layout() {
  const width = field.clientWidth,
    height = field.clientHeight
  size = Math.max(28, Math.round(Math.min(height * 0.052, width * 0.12)))
  field.style.setProperty('--size', size + 'px')
  const top =
    Math.max(
      $('progress').getBoundingClientRect().bottom,
      document.querySelector('header').getBoundingClientRect().bottom
    ) + 10
  const pad = Math.max(16, Math.min(height, width) * 0.035)
  const rect = $('goal').getBoundingClientRect()
  const cols = Math.max(1, Math.floor((width - 2 * pad) / (size * 1.46)))
  const rows = Math.max(1, Math.floor((height - top - pad) / (size * 1.46)))
  const dx = (width - 2 * pad) / cols,
    dy = (height - top - pad) / rows
  const spots = []
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++) {
      const x = pad + (c + 0.5) * dx - size / 2 + (Math.random() - 0.5) * (dx - size) * 0.76
      const y = top + (r + 0.5) * dy - size / 2 + (Math.random() - 0.5) * (dy - size) * 0.76
      if (
        x + size > rect.left - 12 &&
        x < rect.right + 12 &&
        y + size > rect.top - 12 &&
        y < rect.bottom + 12
      )
        continue
      spots.push({ x, y })
    }
  slots = shuffle(spots)
}
function populate(index) {
  field.replaceChildren()
  step = index
  const { target, textOnly } = questions[index]
  const versions = dressedToys.filter((t) => matches(t, target))
  const instruction = t('Click ', '点击') + targetLabel(target)
  $('prompt').textContent = instruction
  if (!textOnly) {
    const preview = versions.length ? versions.map((t) => t.art).join('') : target.art
    $('prompt').insertAdjacentHTML('afterbegin', preview)
  }
  $('step').textContent = t('Prompt ', '第 ') + (index + 1) + t(' / 10', ' / 10 题')
  layout()
  wave = []
  function add(item, seconds, at) {
    wave.push({ item, at, seconds, until: at + seconds * 1000 })
  }
  // One of each lifespan. The final target appears with at least two seconds left.
  const [first, second] = shuffle(versions)
  for (const secs of [6, 5, 4, 3, 2]) {
    const latest = ROUND - secs * 1000
    add(
      versions.length ? (secs % 2 ? second : first) : target,
      secs,
      latest * (0.76 + 0.24 * Math.random())
    )
  }
  const count = Math.min(42, Math.round(slots.length * 0.31), slots.length - 5)
  const others = groups.find((group) => group.includes(target)).filter((t) => !matches(t, target))
  for (let n = 0; n < count; n++) {
    // Include the very same dolls in the wrong outfits as distractors.
    const twin = versions[n] && others.find((t) => t.i === versions[n].i)
    let item
    do {
      item = twin || (n % 3 === 0 ? pick(others) : pick(pick(groups)))
    } while (
      matches(item, target) ||
      item.name.toLowerCase() === target.name.toLowerCase() ||
      ('Il'.includes(target.name) && 'Il'.includes(item.name))
    )
    const seconds = n % 5 === 0 ? 6 : 2 + Math.floor(Math.random() * 5)
    add(item, seconds, n % 3 === 1 ? 0 : Math.random() * (ROUND - seconds * 1000))
  }
  wave = shuffle(wave)
  beep(525)
}
function place(piece) {
  const spot = slots.pop()
  if (!spot) return
  const element = piece.element
  element.style.left = spot.x + 'px'
  element.style.top = spot.y + 'px'
  field.append(element)
  const q = questions[step]
  if (!piece.observation && matches(piece.item, q.target)) {
    piece.shownAt = performance.now()
    piece.observation = { seconds: piece.seconds, times: [] }
    q.targets.push(piece.observation)
  }
}
function show(piece) {
  const element = document.createElement('button')
  element.className = 'item'
  element.setAttribute('aria-label', itemName(piece.item))
  element.innerHTML = piece.item.art
  element.onclick = () => hit(piece)
  piece.element = element
  place(piece)
}
// A click on empty canvas also counts as a miss in a mouse targeting test.
field.onclick = (event) => {
  if (!active || event.target !== field) return
  const now = performance.now()
  if (now - lastClick < clickDelay || now - started >= (step + 1) * ROUND) return
  lastClick = now
  questions[step].empty++
  questions[step].wrong++
  feedback(event.clientX, event.clientY, 0)
  beep(185, 0, 0.085)
}
function feedback(x, y, delta) {
  const effect = document.createElement('span')
  effect.className = 'feedback' + (delta ? '' : ' miss')
  effect.style.left = x + 'px'
  effect.style.top = y + 'px'
  effect.textContent = delta ? '+' + delta : '×'
  field.append(effect)
  setTimeout(() => effect.remove(), 560)
}
function hit(piece) {
  const now = performance.now()
  const age = now - started - step * ROUND
  if (!active || age >= piece.until || piece.done || !piece.element.isConnected) return
  const q = questions[step],
    button = piece.element
  const times = piece.observation?.times
  // A rejected repeat never restarts this target's timer or blocks another target.
  if (!times && now - lastClick < clickDelay) return
  const delta = points(piece.seconds, q.target.sheet === 'dolls', q.textOnly)
  if (times) {
    if (!registerHit(q, piece.observation, now - piece.shownAt, delta, now - lastClick)) return
    let meter = button.querySelector('.hit-meter')
    if (!meter) {
      meter = document.createElement('span')
      meter.className = 'hit-meter'
      meter.setAttribute('aria-hidden', 'true')
      meter.innerHTML = '<i></i>'.repeat(hitLimit)
      button.append(meter)
    }
    meter.children[times.length - 1].classList.add('filled')
    button.dataset.hits = times.length
    if (times.length < hitLimit) {
      button.classList.add('waiting')
      setTimeout(() => button.classList.remove('waiting'), repeatDelay)
    } else {
      button.classList.remove('waiting')
    }
    score += delta
    $('score').textContent = score
    beep(670)
    beep(900 + delta * 60, 0.055)
  } else {
    q.wrong++
    button.classList.add('wrong')
    setTimeout(() => button.classList.remove('wrong'), 260)
    beep(185, 0, 0.085)
  }
  lastClick = now
  feedback(button.offsetLeft + size / 2, button.offsetTop, times ? delta : 0)
}
function tick(now) {
  if (!active) return
  const elapsed = Math.max(0, now - started)
  if (elapsed >= COUNT * ROUND) return finish(true)
  const current = Math.floor(elapsed / ROUND)
  if (step !== current) populate(current)
  const age = elapsed % ROUND
  const left = Math.ceil((COUNT * ROUND - elapsed) / 1000)
  $('time').textContent = left === 60 ? '01:00' : '00:' + String(left).padStart(2, '0')
  $('life').style.transform = 'scaleX(' + (1 - age / ROUND) + ')'
  for (const piece of wave) {
    if (piece.done || age < piece.at) continue
    if (age >= piece.until) {
      piece.element?.remove()
      piece.done = true
    } else if (!piece.element) show(piece)
  }
  frame = requestAnimationFrame(tick)
}
window.addEventListener('resize', () => {
  if (!active) return
  layout()
  const visible = wave.filter((p) => p.element && !p.done)
  field.replaceChildren()
  const target = questions[step].target
  visible.sort((a, b) => Number(matches(b.item, target)) - Number(matches(a.item, target)))
  for (const p of visible) place(p)
})
function toggleGame(on) {
  active = on
  for (const key of ['home', 'help', 'scene', 'lang']) $(key).hidden = on
  for (const key of ['game', 'progress', 'stop']) $(key).hidden = !on
  $('score').textContent = 0
}
function start() {
  if (active) return
  $('panel').close()
  toggleGame(true)
  questions = newQuestions()
  score = 0
  lastClick = -Infinity
  step = -1
  started = performance.now()
  tick(started)
}
function finish(complete) {
  if (!active) return
  cancelAnimationFrame(frame)
  saveRun(questions.slice(0, step + 1), complete, score)
  field.replaceChildren()
  toggleGame(false)
  score = 0
  if (complete) [525, 660, 785].forEach((note, i) => beep(note, i * 0.11, 0.23))
  record(true)
}
$('stop').onclick = () => finish(false)
$('start').onclick = start
function panel(title, markup, report = false) {
  $('panel').classList.toggle('report', report)
  $('panelTitle').textContent = title
  $('contents').innerHTML = markup
  if (!$('panel').open) $('panel').showModal()
  $('panel').scrollTop = 0
}
$('close').onclick = () => $('panel').close()
$('panel').onclick = (e) => {
  if (e.target !== $('panel')) return
  const r = e.target.getBoundingClientRect()
  if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)
    e.target.close()
}
$('help').onclick = () => {
  panel(
    t('How to play', '玩法说明'),
    `
    <div class="how">
      <p>${t('LiveClick tests mouse control in real time. Follow the prompt in the center and click every matching object around it. Each of the 10 prompts lasts 6 seconds and has 5 targets.', 'LiveClick 用于测试实时模型的鼠标点击能力。根据中央提示点击四周符合要求的物品。每轮 10 题，每题 6 秒，会陆续出现 5 个目标。')}</p>
      <p>${t('Match dolls by clothing color. Each target stays in place. Score up to 3 times on it, at least 0.5 seconds apart. Each hit earns the same points. The three dots show progress.', '玩偶题看衣服颜色。命中后目标留在原位，最多得分 3 次，每次分值相同。三颗圆点表示已命中次数，间隔至少 0.5 秒才能再得分。')}</p>
    </div>
    <table><thead><tr><th>${t('Time on screen', '停留时间')}</th><th>${t('Standard', '普通题')}</th><th>${t('Doll + color', '颜色＋玩偶')}</th></tr></thead>
    <tbody>${[2, 4, 6].map((s) => `<tr><td>${s === 6 ? '6' : s + '–' + (s + 1)} ${t('sec', '秒')}</td><td>${points(s, false)}</td><td>${points(s, true)}</td></tr>`).join('')}</tbody></table>
    <p class="how"><strong>${t('Text-only bonus', '纯文字题加分')}</strong> · ${t('Three prompts omit the example image. Add 1 point to the table value for every hit on those prompts, including repeats. The maximum score is 420.', '每轮有 3 题不显示示例图。每次有效命中都在表中分值上再加 1 分，重复命中也加分。满分 420 分。')}</p>
    <p class="mini">${t('Wait 0.1 s when switching targets. Misses affect accuracy only. Scores reset after each test. This browser keeps the last 20 results.', '切换目标最少间隔 0.1 秒。点错或点空只影响准确率。结束后积分清零，本机保留最近 20 轮。')}</p>
    <a href="poems.html${langQuery}" class="link">${t('View Chinese characters', '查看古诗字库')} ›</a>
    <button class="primary" id="okay">${t('Got it', '知道了')}</button>`
  )
  $('okay').onclick = () => $('panel').close()
}
$('historyButton').onclick = () => record()
