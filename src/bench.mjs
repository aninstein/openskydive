import { readFileSync } from 'node:fs'

export function cases() {
  const text = readFileSync(new URL('../docs/benchmarks.md', import.meta.url), 'utf8')
  return text.split('\n').filter(line => /^\| [SA]\d\d \|/.test(line)).map(line => {
    const [, id, app, question, check] = line.split('|').map(s => s.trim())
    return { id, app, question, check }
  })
}

export function score(rows) {
  if (!Array.isArray(rows)) throw Error('Expected an array of reviewed records')
  const tasks = cases()
  const pending = new Set(tasks.map(t => t.id))
  const counts = { pass: 0, fail: 0, blocked: 0 }
  for (const { id, status, evidence } of rows) {
    if (!pending.delete(id) || !Object.hasOwn(counts, status) || typeof status !== 'string' ||
        typeof evidence !== 'string' || !evidence.trim()) throw Error('Invalid, duplicate or unsupported record: ' + id)
    counts[status]++
  }
  return { total: tasks.length, ...counts, untested: [...pending], accepted: counts.pass === tasks.length && tasks.length > 0 && !pending.size }
}
