// Synthetic, private profile. Excludes Node startup, UI actions and model inference.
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
  const save = bench((i) => mem.save(mem.resolve(item(i))))
  const reopen = bench((i) => {
    mem.close()
    lookup(i)
  })
  const candidates = bench((i) => mem.candidates('', 'org.example.Workspace', '帮我打开集合' + i + '的详情'))
  const episode = bench(() =>
    mem.episode({ route: 'local', status: 'matched', selection: row, completed: 1, verified: 1, ms: 100 }),
  )
  console.log({ size: 1000, lookup: lookupTimes, save, reopen, candidates, episode })
} finally {
  mem.close?.()
  rmSync(dir, { recursive: true, force: true })
}
