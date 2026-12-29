// A log id never grants control over a running desktop session.
import { randomUUID } from 'node:crypto'
import { commandTrace } from './trace.mjs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import {
  constants as fs, closeSync, fstatSync, lstatSync, mkdirSync, openSync,
  readFileSync, readdirSync, writeFileSync,
} from 'node:fs'

const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/
const limit = 2 * 1024 * 1024

export function clean(value, length = 1200) {
  if (typeof value !== 'string') return undefined
  return value.slice(0, length)
    .replace(/https?:\/\/[^\s<>]+/gi, s => {
      try { return new URL(s).origin } catch { return '[链接]' }
    })
    .replace(/(?:密码|验证码|密钥|口令|令牌|身份证|银行卡|password|api[_ -]?key|authorization|cookie|bearer|token|secret|otp).*/giu, '[已隐藏]')
    .replace(/\b(?:sk-[\w-]+|gh[pousr]_\w+|[\w-]{30,}|(?:\d[ -]?){11,19})\b/g, '[已隐藏]')
    .replace(/[\w.+-]+@[\w.-]+\.\w+/g, '[邮箱]')
}

export function journalDirectory() {
  const root = join(homedir(), '.openskydive')
  const logs = join(root, 'logs')
  for (const path of [root, logs]) {
    try { mkdirSync(path, { mode: 0o700 }) } catch (e) { if (e.code !== 'EEXIST') throw e }
    const stat = lstatSync(path)
    if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
      throw Error('Expected private directory: ' + path)
  }
  return logs
}

function file(id, flags, use) {
  if (!idPattern.test(id)) throw Error('Invalid log id')
  const fd = openSync(join(journalDirectory(), id + '.log'), flags | fs.O_NOFOLLOW | fs.O_NONBLOCK, 0o600)
  try {
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.uid !== process.getuid() || stat.nlink !== 1 || (stat.mode & 0o077) || stat.size > limit)
      throw Error('Unsafe log file')
    return use(fd, stat.size)
  } finally { closeSync(fd) }
}

// Store bounded evidence, never whole RPC payloads, form values, screenshots or conversation history.
function evidence(data) {
  const labels = (items = []) => items.slice(0, 64).map(item => clean(item.text, 150)).filter(Boolean)
  const record = {}
  for (const key of ['status','bundle','phase','route','title','origin','action','displayReason','layoutVersion'])
    if (typeof data[key] === 'string') record[key] = clean(data[key], 140)
  for (const key of ['cachedTokens','inferenceMs','elapsedMs','dispatchMs','frames','completed','matched','interrupted','verified','stale','step','displayID','windowID','inputDisplay','windowDisplay','startDisplay','sourceDisplay'])
    if (typeof data[key] === 'boolean' || Number.isSafeInteger(data[key])) record[key] = data[key]
  if (data.controls) record.labels = labels(data.controls.filter(c => !/textfield|textarea|secure|password/i.test(c.role)))
  if (data.ocr) record.ocr = labels(data.ocr)
  if (data.excerpt) record.excerpt = clean(data.excerpt, 6000)
  if (data.answer) record.answer = clean(data.answer, 4000)
  if (data.points?.length) {
    record.chart = data.chart
    record.unit = clean(data.unit,12)
    record.points = data.points.map(({label,value})=>({label:clean(label,40),value}))
  }
  if (data.quote) {
    const { day, time, price, change } = data.quote
    record.quote = { day, time, price, change }
  }
  return record
}

export function journal(existing) {
  if (process.env.OPENSKYDIVE_NO_LOG === '1') return { info: { logging: 'disabled' }, write() {} }
  const logId = existing ?? randomUUID()
  const info = { logId }
  let disabled = false
  try {
    file(logId, fs.O_WRONLY | (existing ? 0 : fs.O_CREAT | fs.O_EXCL), () => {})
    info.logPath = join(journalDirectory(), logId + '.log')
  } catch (e) {
    if (existing) throw e
    disabled = true
    delete info.logId
    info.logging = 'unavailable'
  }
  function write(event, data = {}) {
    if (disabled) return
    try {
      // Timing has a stricter allowlist than observation evidence. Never
      // duplicate screen text, frame tokens or native errors in these records.
      const fields = event === 'command' ? commandTrace(data.phase, data) : evidence(data)
      if (event === 'command') {
        if (!fields.commandID) return
        fields.phase = data.phase
      }
      const line = JSON.stringify({ at: new Date().toISOString(), event, ...fields }) + '\n'
      file(logId, fs.O_WRONLY | fs.O_APPEND, (fd, size) => {
        if (size + Buffer.byteLength(line) > limit) { info.logging = 'full'; return }
        writeFileSync(fd, line)
      })
    } catch { disabled = true; info.logging = 'unavailable' }
  }
  return { info, write }
}

export function readLog(logId, offset = 0) {
  if (!Number.isSafeInteger(offset) || offset < 0) throw Error('Invalid offset')
  return file(logId, fs.O_RDONLY, fd => {
    const lines = readFileSync(fd, 'utf8').split('\n').slice(0, -1)
    const entries = []
    let bytes = 0
    for (const line of lines.slice(offset)) {
      bytes += Buffer.byteLength(line)
      if (entries.length && bytes > 48000) break
      entries.push(JSON.parse(line))
    }
    const next = offset + entries.length
    return { logId, entries, ...(next < lines.length && { next }), untrusted: true }
  })
}

export function listLogs() {
  const root = journalDirectory()
  return readdirSync(root).filter(name => name.endsWith('.log') && idPattern.test(name.slice(0,-4)))
    .flatMap(name => {
      const logId = name.slice(0,-4)
      try { return file(logId, fs.O_RDONLY, fd => [{ logId, updatedAt: fstatSync(fd).mtime.toISOString() }]) }
      catch { return [] }
    }).sort((a,b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0,50)
}
