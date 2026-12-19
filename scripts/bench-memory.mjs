// Synthetic, private profile. Excludes Node startup, UI actions and local LLM review.
import { StrategyMemory } from '../src/strategies.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'openskydive-bench-'))
const mem = new StrategyMemory(dir)
function item(i) {
  const goal = '查看集合' + i + '明细'
  return {
    goal,
    strategy: {
      template: goal,
      bundle: 'org.example.Workspace',
      anchor: '工作区',
      steps: [{ controller: 'click', target: '集合' + i, until: '集合' + i + '明细' }],
    },
  }
}
function bench(fn, n = 100) {
  for (let i = 0; i < 5; i++) fn(i)
  const a = []
  for (let i = 0; i < n; i++) {
    const start = performance.now()
    fn(i)
    a.push(performance.now() - start)
  }
  a.sort((a, b) => a - b)
  return { p50_ms: +a[Math.floor(0.5 * n)].toFixed(3), p95_ms: +a[Math.floor(0.95 * n)].toFixed(3) }
}
try {
  for (let i = 0; i < 1000; i++) mem.save(mem.resolve(item(i)))
  const lookup = (i) => {
    if (!mem.resolve({ goal: item(i * 7).goal }).bound) throw Error('miss')
  }
  const row = mem.resolve(item(0))
  const lookupTimes = bench(lookup)
  const hot = bench(() => lookup(0))
  const save = bench((i) => mem.save(mem.resolve(item(i))))
  const reopen = bench((i) => {
    mem.close()
    lookup(i)
  })
  const candidates = bench((i) => mem.candidates('', 'org.example.Workspace', '帮我打开集合' + i + '的详情'))
  const episode = bench(() =>
    mem.episode({ route: 'local', status: 'matched', selection: row, completed: 1, verified: 1, ms: 100 }),
  )
  const indexStart = performance.now()
  const index = await mem.retrieval.index(AbortSignal.timeout(60000))
  if (!index.fts5 || !index.sqliteVec || index.indexed !== 1000) throw Error('Missing local retrieval backend')
  const indexMs = performance.now() - indexStart
  const fullText = bench((i) =>
    mem.retrieval.search('', 'org.example.Workspace', '帮我打开集合' + i + '的详情'),
  )
  mem.retrieval.encoder.close()
  const times = []
  let coldMs
  for (let i = 0; i < 105; i++) {
    const start = performance.now()
    const rows = await mem.retrieval.rank('', 'org.example.Workspace', '帮我打开集合' + i + '的详情')
    if (!rows.some((r) => r.via.includes('vector'))) throw Error('Vector channel missing')
    if (!i) coldMs = Math.round(performance.now() - start)
    if (i >= 5) times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  const hybrid = { p50_ms: +times[50].toFixed(3), p95_ms: +times[95].toFixed(3) }
  console.log({
    size: 1000,
    lookup: lookupTimes,
    hot,
    save,
    reopen,
    candidates,
    episode,
    indexMs: Math.round(indexMs),
    fullText,
    coldMs,
    hybrid,
  })
} finally {
  mem.close?.()
  rmSync(dir, { recursive: true, force: true })
}
