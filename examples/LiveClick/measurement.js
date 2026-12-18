// One observation per visible target, even when several targets look identical.
const hitLimit = 3
const repeatDelay = 500
const clickDelay = 100
const maxHistory = 20
const historyKey = 'liveclick.history.v2'

function newQuestion(target, textOnly = false) {
  return { target, textOnly, hit: 0, wrong: 0, points: 0, empty: 0, early: 0, extra: 0, targets: [] }
}

function points(seconds, hard, textOnly = false) {
  const base = seconds <= 3 ? 3 : seconds <= 5 ? 2 : 1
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
          run.rows.length <= 10 &&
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
function saveRun(questions, complete, score) {
  const rows = questions.map(({ target, ...data }) => ({
    sheet: target.sheet,
    index: target.i,
    ...data,
  }))
  const run = { version: 2, date: Date.now(), complete, score, rows }
  results = [run, ...results].slice(0, maxHistory)
  try {
    localStorage.setItem(historyKey, JSON.stringify(results))
    localStorage.removeItem('liveclick.last.v1')
  } catch {
    run.temporary = true
  }
}
