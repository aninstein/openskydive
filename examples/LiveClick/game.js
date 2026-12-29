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
const sets = {
  dolls,
  outfits,
  toys,
  upper: letters,
  lower: letters.map((c) => c.toLowerCase()),
  hanzi,
}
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

const field = $('field')
let active = false,
  questions,
  step,
  started,
  duration,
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

let gesture = null
const hint = document.querySelector('.repeat-hint')
const clickHint = hint.textContent
function newQuestions() {
  const kinds = questionKinds()
  const [animals, fruit, , upper, lower, chinese] = groups.map((group) => shuffle(group))
  const dressed = shuffle(items.dolls).slice(0, 3)
  const extra = shuffle([animals[1], fruit[1], chinese[1]]).slice(0, 2)
  const targets = shuffle([
    animals[0],
    fruit[0],
    upper[0],
    lower[0],
    chinese[0],
    ...extra,
    ...dressed,
  ])
  const clickCount = kinds.filter((k) => k === 'click').length
  const textOnly = new Set(
    shuffle(targets.slice(0, clickCount)).slice(0, Math.round(clickCount * 0.3))
  )
  let click = 0
  const shapes = Object.keys(trackScores)
  const guaranteed = shuffle(shapes)
  // Include all three paths and both release tasks without fixing their order.
  const precision = shuffle([true, false, Math.random() < 0.5])
  return kinds.map((kind) => {
    if (kind === 'click') {
      const target = targets[click++]
      return newQuestion(target, textOnly.has(target))
    }
    if (Object.hasOwn(lookupRules, kind)) return newLookup(kind)
    if (kind === 'hold') return newGesture('hold', null, pick(holdGoals))
    const shape = guaranteed.pop() ?? pick(shapes)
    const precise = precision.pop() ?? Math.random() < 0.5
    return newGesture(shape, pick(items.toys), precise ? precisionGoal() : 100)
  })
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
function clearPrompt() {
  gesture?.destroy()
  gesture = null
  $('gesture').replaceChildren()
  $('lookup').replaceChildren()
  field.replaceChildren()
  wave = []
}

function populate(index) {
  clearPrompt()
  step = index
  const q = questions[index]
  $('step').textContent =
    t('Prompt ', '第 ') + (index + 1) + ' / ' + questions.length + t('', ' 题')
  const search = isLookup(q)
  $('game').classList.toggle('searching', search)
  $('game').classList.toggle('motor', Boolean(q.kind) && !search)
  $('lookup').hidden = !search
  $('gesture').hidden = !q.kind || search
  field.hidden = Boolean(q.kind)
  beep(525)
  if (q.kind) {
    const award = (delta) => {
      score += delta
      $('score').textContent = score
      beep(delta ? 785 : 185)
    }
    if (search) mountLookup(q, started + q.start, award)
    else gesture = mountGesture(q, started + q.end, award)
    return
  }
  hint.textContent = clickHint
  const { target, textOnly } = q
  const versions = dressedToys.filter((t) => matches(t, target))
  const instruction = t('Click ', '点击') + targetLabel(target)
  $('prompt').textContent = instruction
  if (!textOnly) {
    const preview = versions.length ? versions.map((t) => t.art).join('') : target.art
    $('prompt').insertAdjacentHTML('afterbegin', preview)
  }
  layout()
  function add(item, seconds, at) {
    wave.push({ item, at, seconds, until: at + seconds * 1000 })
  }
  // One of each lifespan. The final target appears with at least two seconds left.
  const [first, second] = shuffle(versions)
  for (const secs of lifetimes) {
    const latest = q.end - q.start - secs * 1000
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
    add(item, seconds, n % 3 === 1 ? 0 : Math.random() * (q.end - q.start - seconds * 1000))
  }
  wave = shuffle(wave)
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
  if (now - lastClick < clickDelay || now - started >= questions[step].end) return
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
  const age = now - started - questions[step].start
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
  if (elapsed >= duration) return finish(true)
  const current = questions.findIndex((q) => elapsed < q.end)
  if (step !== current) populate(current)
  const q = questions[current]
  const age = elapsed - q.start
  const left = Math.ceil((duration - elapsed) / 1000)
  $('time').textContent = '0' + Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
  $('life').style.transform = 'scaleX(' + (1 - age / (q.end - q.start)) + ')'
  gesture?.tick(now)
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
  if (isLookup(questions[step])) return
  if (gesture) return gesture.resize()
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
  duration = schedule(questions)
  score = 0
  lastClick = -Infinity
  step = -1
  started = performance.now()
  tick(started)
}
function finish(complete) {
  if (!active) return
  cancelAnimationFrame(frame)
  clearPrompt()
  saveRun(questions, complete, score, step + 1)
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
      <p>${t('15 prompts in random order. Each test includes 3 drags, 2 holds and 1 of each list search. Each of the other 8 prompts has a 70% chance of a click, 15% of a drag and 15% of a hold.', '每轮 15 题，顺序随机。先安排 3 道滑轨、2 道长按、滚动查找和翻页查找各 1 道。剩余 8 题各自独立抽取，点击 70%、滑轨 15%、长按 15%。')}</p>
      <p><strong>${t('Scroll · 8 s · 100 pts', '滚动查找 · 8 秒 · 100 分')}</strong> · ${t('Scroll through 20 rows, 5 visible at a time. Click the matching name and number.', '窗口一次显示 5 行。滚动浏览 20 条数据，点击名称和编号都匹配的那一行。')}</p>
      <p><strong>${t('Page and scroll · 14 s · 150 pts', '翻页查找 · 14 秒 · 150 分')}</strong> · ${t('50 rows across 5 pages. Click a page number, then scroll through its 10 rows, 5 at a time. In both searches you can select only one row. A wrong choice or timeout earns zero.', '共 50 条，分 5 页，每页 10 条，一次显示 5 行。点击页码，再滚动查找。两种查找题都只能选一次，点错或超时得 0 分。')}</p>
      <p><strong>${t('Drag · 3 s', '滑轨 · 3 秒')}</strong> · ${t('Follow the track. Reach at least 96% to score 50, 60 or 70 points for a straight line, single bend or S-curve. If you see a dashed line, release with the object centered on it. This adds 20 to the maximum on any shape. Each percentage point of error along the path costs 10% of that maximum. Beyond ±3 points you score zero.', '沿直线、单弯或 S 形轨道拖到终点（至少 96%），分别得 50、60、70 分。遇到虚线时，将物品中心对准虚线后松手。三种轨道的定点题上限均增加 20 分。按轨道长度计算，每偏差 1 个百分点扣本题满分的 10%，超过 ±3 个百分点得 0 分。')}</p>
      <p><strong>${t('Hold · 4 s', '长按 · 4 秒')}</strong> · ${t('Hold inside the ring for 1, 1.5, 2 or 2.5 seconds for up to 32, 36, 40 or 44 points. Each 0.1 s of error costs 10% of the maximum. Beyond ±0.5 s you score zero. Drags and holds allow one attempt. Leaving the track or ring scores zero.', '按住圆环 1、1.5、2 或 2.5 秒，满分依次为 32、36、40、44 分。每早或晚 0.1 秒扣本题满分的 10%，超过 ±0.5 秒得 0 分。滑轨和长按均只有一次机会，偏离轨道或移出圆环得 0 分。')}</p>
      <p><strong>${t('Click · 6 s', '点击 · 6 秒')}</strong> · ${t('Find 5 targets. Match dolls by clothing color. Click each target up to 3 times, at least 0.5 s apart. Each hit on it earns the same points. Dots show progress.', '每题找 5 个目标，玩偶题看衣服颜色。每个目标最多点 3 次，每次同分，间隔至少 0.5 秒。圆点表示已命中次数。')}</p>
    </div>
    <table><thead><tr><th>${t('Time on screen', '停留时间')}</th><th>${t('Standard', '普通题')}</th><th>${t('Doll + color', '颜色＋玩偶')}</th></tr></thead>
    <tbody>${[2, 4, 6].map((s) => `<tr><td>${s === 6 ? '6' : s + '–' + (s + 1)} ${t('sec', '秒')}</td><td>${points(s, false)}</td><td>${points(s, true)}</td></tr>`).join('')}</tbody></table>
    <p class="how"><strong>${t('Text-only bonus', '纯文字题加分')}</strong> · ${t('Without an example, add 1 point per hit, including repeats. A click prompt is worth up to 48, 63 or 78 points. History shows points earned versus the full test maximum. Deductions round to the nearest point.', '没有示例图时，每次命中再加 1 分，复点也加分。点击题满分为 48、63 或 78 分。历史记录显示实得分和整轮满分。各题扣分按四舍五入取整。')}</p>
    <p class="mini">${t('In click prompts, wait 0.1 s when switching targets. Misses affect accuracy only. Scores reset after each test. This browser keeps the last 20 results.', '点击题切换目标最少间隔 0.1 秒。点错或点空只影响准确率。结束后积分清零，本机保留最近 20 轮。')}</p>
    <a href="poems.html${langQuery}" class="link">${t('View Chinese characters', '查看古诗字库')} ›</a>
    <button class="primary" id="okay">${t('Got it', '知道了')}</button>`
  )
  $('okay').onclick = () => $('panel').close()
}
$('historyButton').onclick = () => record()

const lookupItem = (code) => items.toys[code % items.toys.length]
function lookupLabel(code) {
  return itemName(lookupItem(code)) + ' #' + code
}

function mountLookup(q, startTime, award) {
  const root = $('lookup')
  const { pages, pageSize } = lookupRules[q.kind]
  const target = lookupLabel(q.goal)
  $('prompt').textContent = t('Find and click ' + target, '找到并点击「' + target + '」')
  const instruction = pages === 1
    ? t('Scroll through 20 rows', '滚动查找 · 共 20 条')
    : t('Page and scroll · 50 rows', '点击页码再滚动 · 共 50 条')
  hint.textContent = instruction + t(' · One try · ', ' · 只选一次 · ') + q.maxPoints + t(' pts', ' 分')

  const list = document.createElement('div')
  list.className = 'lookup-list'
  root.append(list)
  const pager = document.createElement('nav')
  if (pages > 1) {
    pager.setAttribute('aria-label', t('Pages', '翻页'))
    for (let page = 0; page < pages; page++) {
      const button = document.createElement('button')
      button.textContent = page + 1
      button.onclick = () => showPage(page)
      pager.append(button)
    }
    root.append(pager)
  }

  function showPage(page) {
    if (q.outcome !== 'missed') return
    Array.from(pager.children).forEach((button, i) => {
      button.disabled = page === i
      button.setAttribute('aria-current', page === i ? 'page' : 'false')
    })
    list.replaceChildren()
    for (let i = page * pageSize; i < (page + 1) * pageSize; i++) {
      const code = q.entries[i]
      const row = document.createElement('button')
      const item = lookupItem(code)
      row.innerHTML = `<small>${i + 1}</small>${item.art}<span>${itemName(item)}</span><b>#${code}</b>`
      row.onclick = () => {
        if (!row.isConnected || q.outcome !== 'missed') return
        const box = row.getBoundingClientRect()
        const viewport = list.getBoundingClientRect()
        if (box.bottom <= viewport.top || box.top >= viewport.bottom) return
        const delta = gradeLookup(q, i, performance.now() - startTime)
        if (q.outcome === 'missed') return
        row.className = q.outcome
        hint.textContent = delta
          ? t('Found it! +', '找到了！+') + delta + t(' pts', ' 分')
          : t('Wrong row · 0 pts', '选错了 · 0 分')
        for (const button of root.querySelectorAll('button')) button.disabled = true
        award(delta)
      }
      list.append(row)
    }
    list.scrollTop = 0
  }
  showPage(0)
}
