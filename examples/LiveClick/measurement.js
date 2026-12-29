// One observation per visible target, even when several targets look identical.
const hitLimit = 3
const repeatDelay = 500
const clickDelay = 100
const maxHistory = 20
const historyKey = 'liveclick.history.v2'

const promptCount = 15
const lifetimes = [6, 5, 4, 3, 2]
const holdGoals = [1000, 1500, 2000, 2500]
const trackScores = { straight: 50, bend: 60, s: 70 }
const lookupRules = {
  scroll: { pages: 1, pageSize: 20, seconds: 8, maxPoints: 100 },
  paged: { pages: 5, pageSize: 10, seconds: 14, maxPoints: 150 },
}
const isLookup = (q) => Object.hasOwn(lookupRules, q.kind)

function shuffle(list, random = Math.random) {
  const result = list.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[result[i], result[j]] = [result[j], result[i]]
  }
  return result
}

function questionKinds(random = Math.random) {
  const kinds = ['drag', 'drag', 'drag', 'hold', 'hold', 'scroll', 'paged']
  while (kinds.length < promptCount) {
    const draw = random()
    kinds.push(draw < 0.7 ? 'click' : draw < 0.85 ? 'drag' : 'hold')
  }
  return shuffle(kinds, random)
}

function precisionGoal(random = Math.random) {
  return 20 + Math.floor(random() * 61)
}

function schedule(questions) {
  let elapsed = 0
  for (const q of questions) {
    q.start = elapsed
    const seconds = lookupRules[q.kind]?.seconds ?? (!q.kind ? 6 : q.kind === 'hold' ? 4 : 3)
    elapsed += seconds * 1000
    q.end = elapsed
  }
  return elapsed
}

function newQuestion(target, textOnly = false) {
  const maxPoints = lifetimes.reduce(
    (sum, seconds) => sum + hitLimit * points(seconds, target?.sheet === 'dolls', textOnly),
    0
  )
  return {
    target,
    textOnly,
    maxPoints,
    hit: 0,
    wrong: 0,
    points: 0,
    empty: 0,
    early: 0,
    extra: 0,
    targets: [],
  }
}

function newLookup(kind, random = Math.random) {
  const { pages, pageSize, maxPoints } = lookupRules[kind]
  // Skip the first page for paged searches and the first five rows on every page.
  const page = pages === 1 ? 0 : 1 + Math.floor(random() * (pages - 1))
  const position = page * pageSize + 5 + Math.floor(random() * (pageSize - 5))
  const entries = shuffle(Array.from({ length: 900 }, (_, i) => i + 100), random)
    .slice(0, pages * pageSize)
  return {
    ...newQuestion(null), kind, maxPoints, entries, position,
    goal: entries[position], actual: null, outcome: 'missed',
  }
}

function gradeLookup(q, index, elapsed) {
  if (q.outcome !== 'missed' || elapsed >= lookupRules[q.kind].seconds * 1000) return 0
  q.actual = q.entries[index]
  q.outcome = index === q.position ? 'hit' : 'miss'
  q.points = q.outcome === 'hit' ? q.maxPoints : 0
  return q.points
}

function points(seconds, hard, textOnly = false) {
  const base = seconds <= 3 ? 4 : seconds <= 5 ? 3 : 2
  return base + Number(hard) + Number(textOnly)
}

function registerHit(q, observation, elapsed, delta, sinceLastClick) {
  const times = observation.times
  if (times.length >= hitLimit) {
    q.extra++
    return false
  }
  if (times.length && elapsed - times.at(-1) < repeatDelay) {
    q.early++
    return false
  }
  if (sinceLastClick < clickDelay) return false
  times.push(elapsed)
  q.hit++
  q.points += delta
  return true
}

function median(values) {
  if (!values.length) return null
  const sorted = values.slice().sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return Math.round((sorted[middle] + sorted[sorted.length - 1 - middle]) / 2)
}

function measure(rows) {
  const sum = (key) => rows.reduce((n, row) => n + row[key], 0)
  const targets = rows.flatMap((row) => row.targets)
  const found = targets.filter((target) => target.times.length)
  const repeats = found.flatMap(({ times }) => times.slice(1).map((at, i) => at - times[i]))
  const hits = sum('hit'),
    misses = sum('wrong')
  return {
    hits,
    misses,
    shown: targets.length,
    found: found.length,
    full: found.filter((target) => target.times.length === hitLimit).length,
    firstMs: median(found.map((target) => target.times[0])),
    repeats: repeats.length,
    intervalMs: median(repeats),
    empty: sum('empty'),
    wrongObject: misses - sum('empty'),
    early: sum('early'),
    extra: sum('extra'),
  }
}

function readHistory() {
  try {
    const data = JSON.parse(localStorage.getItem(historyKey))
    const legacy = data ? null : JSON.parse(localStorage.getItem('liveclick.last.v1'))
    const entries = data ?? (legacy ? [legacy] : [])
    return entries
      .filter(
        (run) =>
          Number.isFinite(run?.date) &&
          Number.isInteger(run.score) &&
          Array.isArray(run.rows) &&
          run.rows.length &&
          run.rows.length <= promptCount &&
          run.rows.every(
            (row) =>
              Number.isInteger(row?.hit) &&
              Number.isInteger(row.wrong) &&
              (run.version !== 2 ||
                (['empty', 'early', 'extra'].every((key) => Number.isInteger(row[key])) &&
                  Array.isArray(row.targets) &&
                  row.targets.every(
                    (target) => Array.isArray(target?.times) && target.times.every(Number.isFinite)
                  )))
          )
      )
      .slice(0, maxHistory)
  } catch {
    return []
  }
}

let results = readHistory()
function saveRun(questions, complete, score, shown = questions.length) {
  const totals = {
    click: { count: 0, earned: 0, max: 0 },
    drag: { count: 0, earned: 0, max: 0 },
    hold: { count: 0, earned: 0, max: 0 },
    scroll: { count: 0, earned: 0, max: 0 },
    paged: { count: 0, earned: 0, max: 0 },
  }
  for (const q of questions) {
    const group = totals[q.kind ?? 'click'] ?? totals.drag
    group.count++
    group.earned += q.points
    group.max += q.maxPoints
  }
  const maxScore = Object.values(totals).reduce((sum, group) => sum + group.max, 0)
  const rows = questions.slice(0, shown).map(({ target, entries, ...data }) => ({
    sheet: target?.sheet,
    index: target?.i,
    ...data,
  }))
  const run = {
    version: 2,
    totalPrompts: questions.length,
    maxScore,
    totals,
    date: Date.now(),
    complete,
    score,
    rows,
  }
  results = [run, ...results].slice(0, maxHistory)
  try {
    localStorage.setItem(historyKey, JSON.stringify(results))
    localStorage.removeItem('liveclick.last.v1')
  } catch {
    run.temporary = true
  }
}

// One pointer gesture is scored once, on release. Positions use percentage points.
function newGesture(kind, target, goal = 100) {
  const maxPoints =
    kind === 'hold' ? 32 + 4 * holdGoals.indexOf(goal) : trackScores[kind] + (goal < 100 ? 20 : 0)
  return { ...newQuestion(target), kind, goal, maxPoints, actual: null, outcome: 'missed' }
}

function gradeGesture(q, actual, onTrack) {
  if (q.outcome !== 'missed') return 0
  q.actual = actual
  const error = Math.abs(actual - q.goal)
  const max = q.maxPoints
  if (!onTrack) {
    q.outcome = 'outside'
    return 0
  }
  if (q.kind === 'hold') {
    // Milliseconds. The boundary itself still earns credit.
    q.points = error <= 500 ? max - Math.round((max * error) / 1000) : 0
  } else if (q.goal < 100) {
    q.points = error <= 3 ? max - Math.round((max * error) / 10) : 0
  } else {
    q.points = actual >= 96 ? max : 0
  }
  q.outcome = q.points ? 'hit' : 'miss'
  return q.points
}
