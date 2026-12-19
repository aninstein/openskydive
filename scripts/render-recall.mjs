// Regenerate the README figures and the offline report's embedded CSV.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'

const dir = new URL('../docs/benchmarks/', import.meta.url)
const csv = readFileSync(new URL('navigation.csv', dir), 'utf8').trim().replaceAll('\r', '')
assert.match(csv, /^[\w,.\n]+$/)
const [header, ...lines] = csv.split('\n')
const keys = header.split(',')
const rows = lines.map((line) => {
  const cells = line.split(',')
  assert.equal(cells.length, keys.length)
  const r = Object.fromEntries(keys.map((key, i) => [key, i < 2 ? cells[i] : Number(cells[i])]))
  for (const lang of ['zh_', 'en_']) {
    assert.equal(r[lang + 'positive'], r[lang + 'correct'] + r[lang + 'wrong'] + r[lang + 'no_click'])
    assert.ok(r[lang + 'negative'] >= r[lang + 'false_accept'])
  }
  assert.equal(r.warm_n + 1, r.zh_reviewed + r.en_reviewed)
  assert.ok(r.warm_p95_ms >= r.warm_p50_ms)
  return r
})
assert.deepEqual(
  rows.map((r) => r.suite),
  ['base', 'holdout', 'spoken', 'varied'],
)
const count = (r, k) => r['zh_' + k] + r['en_' + k]
const sum = (k) => rows.reduce((n, r) => n + count(r, k), 0)
const pct = (n, d) => Number(((100 * n) / d).toFixed(1)) + '%'
const rate = pct(sum('correct'), sum('positive'))

function save(name, data) {
  const path = new URL(name, dir)
  if (process.argv.includes('--check')) assert.equal(readFileSync(path, 'utf8'), data)
  else writeFileSync(path, data)
}

function render(lang) {
  const zh = lang === 'zh'
  const words = zh
    ? ['常用导航', '办公导航', '播放器口语请求', '地图导航']
    : ['Everyday tasks', 'Office tasks', 'Spoken requests', 'Map navigation']
  const metrics = zh
    ? ['正确复用率', '正确复用 / 请求', '误选 / 反例']
    : ['Correct reuse rate', 'Correct / requests', 'False picks / negatives']
  const cols = zh
    ? ['任务场景', '正确复用率', '成功 / 请求', '复核耗时中位数']
    : ['Scenario', 'Correct reuse rate', 'Correct / total', 'Median review time']
  const text = (x, y, value, size = 18, weight = 500, fill = 'ink', anchor = 'start') =>
    `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" class="${fill}" text-anchor="${anchor}">${value}</text>`
  const line = (x, y, x2, y2) => `<path d="M${x} ${y}L${x2} ${y2}" class="rule" fill="none"/>`
  const out = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="432" viewBox="0 0 900 432" role="img" aria-labelledby="title">
<title id="title">${zh ? '自然语言导航复用评测' : 'Natural language navigation'} · ${rate}</title>
<style>
text{font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei","Noto Sans CJK SC",sans-serif;font-variant-numeric:tabular-nums}
.bg{fill:#ffffff}.band{fill:#f0f6ff}.ink{fill:#122744}.muted{fill:#536683}.blue{fill:#1759d8}.teal{fill:#03766c}.rule{stroke:#dae4f2}.track{fill:#e6edf7}
@media(prefers-color-scheme:dark){
.bg{fill:#111b2b}.band{fill:#172840}.ink{fill:#eef5ff}.muted{fill:#adbed6}.blue{fill:#80b5ff}.teal{fill:#63dfcd}.rule{stroke:#334561}.track{fill:#273954}}
</style>
<defs><linearGradient id="bar"><stop stop-color="#2563f1"/><stop offset="1" stop-color="#15b1f0"/></linearGradient></defs>
<rect x="1" y="1" width="898" height="430" rx="18" class="bg"/>
<path d="M1 19Q1 1 19 1H881Q899 1 899 19V116H1Z" class="band"/>
<rect x="1" y="1" width="898" height="430" rx="18" fill="none" class="rule" stroke-width="1.5"/>`,
  ]
  out.push(line(298, 25, 298, 91), line(598, 25, 598, 91))
  ;[35, 335, 635].forEach((x, i) => out.push(text(x, 38, metrics[i], 18, 600, 'muted')))
  out.push(text(35, 86, rate, 42, 750, 'blue'))
  for (const [x, key, total, cls] of [
    [335, 'correct', 'positive', 'ink'],
    [635, 'false_accept', 'negative', 'teal'],
  ]) {
    out.push(
      text(
        x,
        86,
        `<tspan class="${cls}">${sum(key)}</tspan><tspan class="muted" font-size="27" font-weight="500"> / ${sum(total)}</tspan>`,
        40,
        700,
      ),
    )
  }
  out.push(
    text(35, 154, cols[0], 17, 600, 'muted'),
    text(245, 154, cols[1], 17, 600, 'muted'),
    text(632, 154, cols[2], 17, 600, 'muted', 'end'),
    text(861, 154, cols[3], 17, 600, 'muted', 'end'),
  )
  rows.forEach((r, i) => {
    const y = 203 + i * 64
    const n = count(r, 'correct'),
      d = count(r, 'positive')
    out.push(
      line(28, y - 32, 872, y - 32),
      text(35, y + 7, words[i], 19, 600),
      `<rect x="245" y="${y - 6}" width="188" height="12" rx="6" class="track"/><rect x="245" y="${y - 6}" width="${(188 * n) / d}" height="12" rx="6" fill="url(#bar)"/>`,
      text(507, y + 7, pct(n, d), 20, 700, 'blue', 'end'),
      text(632, y + 7, n + ' / ' + d, 20, 550, 'ink', 'end'),
      text(861, y + 7, Math.round(r.warm_p50_ms) + ' ms', 20, 650, 'teal', 'end'),
    )
  })
  out.push('</svg>', '')
  save('navigation.' + lang + '.svg', out.join('\n'))
}
render('zh')
render('en')
const report = readFileSync(new URL('report.html', dir), 'utf8')
const slot = /<script id="measurements" type="text\/csv">[^<]*<\/script>/
assert.match(report, slot)
save('report.html', report.replace(slot, `<script id="measurements" type="text/csv">${csv}</script>`))

// Render locally for Markdown clients that block SVGs. Requires installed Chrome.
if (process.argv.includes('--png')) {
  const { chromium } = await import('playwright-core')
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  try {
    const page = await browser.newPage({
      viewport: { width: 900, height: 432 },
      deviceScaleFactor: 2,
      colorScheme: 'light',
    })
    for (const lang of ['zh', 'en']) {
      await page.goto(new URL('navigation.' + lang + '.svg', dir).href)
      await page.evaluate(() => document.fonts.ready)
      const data = await page.screenshot({ omitBackground: true })
      const file = new URL('navigation.' + lang + '.png', dir)
      if (process.argv.includes('--check')) assert.ok(data.equals(readFileSync(file)), 'Stale ' + lang + ' PNG')
      else writeFileSync(file, data)
    }
  } finally {
    await browser.close()
  }
}
