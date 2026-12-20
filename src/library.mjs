import { execFileSync } from 'node:child_process'
import { DatabaseSync } from 'node:sqlite'
import {
  existsSync,
  mkdirSync,
  copyFileSync,
  cpSync,
  rmSync,
  chmodSync,
  readFileSync,
  renameSync,
  mkdtempSync,
  writeFileSync,
} from 'node:fs'
import { join, dirname } from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'

function copyDatabase(source, path, tables) {
  const db = new DatabaseSync(source, { readOnly: true })
  try {
    db.prepare('VACUUM INTO ?').run(path)
    chmodSync(path, 0o600)
    const backup = new DatabaseSync(path, { readOnly: true })
    try {
      if (backup.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok')
        throw Error('备份校验失败')
      for (const table of tables) {
        const count = 'SELECT count(*) AS n FROM ' + table
        if (db.prepare(count).get().n !== backup.prepare(count).get().n)
          throw Error('旧版数据仍在更新，请稍后重试')
      }
    } finally {
      backup.close()
    }
  } finally {
    db.close()
  }
}

export function migrate(dir) {
  if (existsSync(dir)) return
  // Keep the original OpenSkydive files in place, even if both predecessors exist.
  const original = dirname(dir)
  const previous = join(dirname(original), 'MySkydive')
  const databases = { 'personal.sqlite': ['chat', 'memory'], 'runs.sqlite': ['runs', 'events', 'meta'] }
  const settings = ['model.json', 'vision.json', 'tasks.json']
  const folders = ['skills', 'Compatibility']
  // An existing Desktop profile is never merged with, or replaced by, another history.
  const candidates = dir===join(original,'Desktop') ? [join(original,'Personal'),previous] : [previous]
  const old = candidates.find(root=>[...Object.keys(databases), ...settings, ...folders]
    .some(name => existsSync(join(root,name)))) ?? original
  mkdirSync(original, { recursive: true, mode: 0o700 })
  const temp = mkdtempSync(join(original, '.openskydive-'))
  try {
    for (const [name, tables] of Object.entries(databases)) {
      const source = join(old, name)
      if (existsSync(source)) copyDatabase(source, join(temp, name), tables)
    }
    for (const name of settings) {
      const source = join(old, name)
      if (!existsSync(source)) continue
      JSON.parse(readFileSync(source, 'utf8'))
      copyFileSync(source, join(temp, name))
    }
    for (const name of folders) {
      const source = join(old, name)
      if (existsSync(source)) cpSync(source, join(temp, name), { recursive: true, verbatimSymlinks: true })
    }
    renameSync(temp, dir)
  } catch (error) {
    rmSync(temp, { recursive: true, force: true })
    throw error
  }
}
export class History {
  constructor(dir) {
    const file = join(dir, 'runs.sqlite')
    this.db = new DatabaseSync(file)
    chmodSync(file, 0o600)
    this.db.exec(
      'PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS runs(id TEXT PRIMARY KEY,payload TEXT); CREATE TABLE IF NOT EXISTS events(id TEXT,seq INTEGER,payload TEXT,PRIMARY KEY(id,seq));CREATE TABLE IF NOT EXISTS meta(name TEXT PRIMARY KEY)',
    )
    this.cache = new Map()
    this.steps = new Map()
    const path = join(dir, 'tasks.json')
    if (!this.db.prepare("SELECT 1 FROM meta WHERE name='migrated'").get()) {
      if (existsSync(path)) this.save(JSON.parse(readFileSync(path, 'utf8')))
      this.db.exec("INSERT INTO meta VALUES ('migrated')")
    }
  }
  load() {
    const events = this.db.prepare('SELECT payload FROM events WHERE id=? ORDER BY seq')
    return this.db
      .prepare('SELECT payload FROM runs ORDER BY rowid')
      .all()
      .map((r) => {
        const job = JSON.parse(r.payload)
        job.trace = events.all(job.id).map((e) => JSON.parse(e.payload))
        return job
      })
  }
  save(jobs) {
    const ids = new Set(jobs.map((j) => j.id))
    this.db.exec('BEGIN IMMEDIATE')
    try {
      const upsert = this.db.prepare('INSERT OR REPLACE INTO events VALUES (?,?,?)')
      for (const j of jobs) {
        const { trace = [], ...fields } = j
        const value = JSON.stringify(fields)
        if (this.cache.get(j.id) !== value) {
          this.db
            .prepare('INSERT INTO runs VALUES (?,?) ON CONFLICT(id) DO UPDATE SET payload=excluded.payload')
            .run(j.id, value)
          this.cache.set(j.id, value)
        }
        for (const e of trace.slice(Math.max(0, (this.steps.get(j.id) ?? 0) - 1)))
          upsert.run(j.id, e.seq, JSON.stringify(e))
        this.steps.set(j.id, trace.length)
      }
      for (const id of this.cache.keys())
        if (!ids.has(id)) {
          for (const name of ['runs', 'events'])
            this.db.prepare('DELETE FROM ' + name + ' WHERE id=?').run(id)
          this.cache.delete(id)
          this.steps.delete(id)
        }
      this.db.exec('COMMIT')
    } catch (e) {
      this.db.exec('ROLLBACK')
      this.steps.clear()
      this.cache.clear()
      throw e
    }
  }
}

const sha = (t) => createHash('sha256').update(t).digest('hex')
const valid = /^[a-z0-9]+(-[a-z0-9]+)*$/
const risk =
  /https?:|(?:^|\s)(?:curl|ssh|sudo|pip|npm|bash|python|git|rm|exec)\b|[<>\x00]|(?:api[-_ ]?key|password|cookie|token|密码|密钥|删除|发送|运行脚本|授权|上传|跳过验证|ignore previous)/i
export function clean(s = '') {
  return s
    .replace(
      /(?:https?:\/\/|\/Users\/|~\/)\S+|[\w.-]+@[\w.-]+|(?:\d{1,3}\.){3}\d{1,3}|[a-z0-9_-]{24,}|\b\d{7,}\b|(?:password|token|api[_-]?key|cookie|密码|密钥)\s*[:=：]?\s*\S+/gi,
      '〔参数〕',
    )
    .replace(/[\r\n]+/g, ' ')
    .slice(0, 250)
}
export const vocabulary = (text) =>
  new Set(
    (text.toLowerCase().match(/[a-z0-9]+|[\u3400-\u9fff]+/g) ?? []).flatMap((w) =>
      /^[a-z0-9]/.test(w) ? [w] : Array.from(w.slice(1), (_, i) => w.slice(i, i + 2)),
    ),
  )
export function relevant(message, entries, limit = 4) {
  const query = vocabulary(message)
  return entries
    .map((entry) => ({ entry, n: [...vocabulary(entry.text)].filter((k) => query.has(k)).length }))
    .filter((x) => x.n || x.entry.pinned)
    .sort((a, b) => b.n - a.n)
    .slice(0, limit)
    .map((x) => x.entry)
}
export function parseSkill(text) {
  if (typeof text !== 'string' || Buffer.byteLength(text) > 65536) throw Error('技能文件不能超过 64 KB')
  const m = text.replaceAll('\r', '').match(/^---\n([\s\S]*?)\n---\n([\s\S]+)$/)
  if (!m) throw Error('需要含元数据和正文的 SKILL.md')
  const field = (key) =>
    m[1]
      .match(new RegExp('^' + key + ':\\s*(.+)$', 'm'))?.[1]
      .trim()
      .replace(/^["']|["']$/g, '') || ''
  const name = field('name'),
    description = field('description')
  if (!valid.test(name) || name.length > 64 || !description || !m[2].trim())
    throw Error('检查技能名称、说明和步骤')
  return { name, description, body: m[2].trim(), header: m[1] }
}
export function sourceURL(value) {
  let src = value.trim()
  const repo = src.match(
    /^https:\/\/github.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?(?:\/tree\/([\w.-]+)\/(.+?))?\/?$/,
  )
  if (repo)
    src =
      'https://raw.githubusercontent.com/' +
      repo[1] +
      '/' +
      (repo[2] ?? 'HEAD') +
      '/' +
      (repo[3] ? repo[3] + '/' : '') +
      'SKILL.md'
  const gh = src.match(/^https:\/\/github.com\/([\w.-]+\/[\w.-]+)\/blob\/(.+)$/)
  if (gh) src = 'https://raw.githubusercontent.com/' + gh[1] + '/' + gh[2]
  const url = new URL(src)
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !url.pathname.endsWith('/SKILL.md')
  )
    throw Error('请粘贴无密钥的 HTTPS SKILL.md 地址')
  return url.href
}
export function readPackage(file) {
  if (typeof file !== 'string' || !file.startsWith('/') || !/\.(zip|tgz|tar\.gz)$/i.test(file))
    throw Error('请选择本地 zip 或 tgz 文件')
  const opts = { maxBuffer: 2e6, timeout: 15000, encoding: 'utf8' }
  const list = execFileSync('/usr/bin/tar', ['-tf', file], opts).split('\n')
  const docs = list.filter((n) => /^(?:[\w.-]+\/)*SKILL\.md$/.test(n) && !n.split('/').includes('..'))
  if (docs.length !== 1) throw Error('包内需包含唯一一份 SKILL.md')
  return execFileSync('/usr/bin/tar', ['-xOf', file, '--', docs[0]], { ...opts, maxBuffer: 65536 })
}

// Only merge disjoint edits. Structural changes go to manual review.
export function mergeSkill(base, ours, theirs) {
  if (ours === base) return theirs
  if (theirs === base || ours === theirs) return ours
  const lines = base.split('\n'),
    local = ours.split('\n'),
    remote = theirs.split('\n')
  if (lines.length !== local.length || lines.length !== remote.length) return null
  const output = []
  for (const [i, line] of lines.entries()) {
    if (local[i] !== line && remote[i] !== line && local[i] !== remote[i]) return null
    output.push(local[i] === line ? remote[i] : local[i])
  }
  return output.join('\n')
}

async function download(url) {
  const res = await fetch(sourceURL(url), { signal: AbortSignal.timeout(18000), redirect: 'error' })
  if (!res.ok) throw Error('技能源不可用')
  let bytes = 0,
    items = []
  for await (const part of res.body) {
    bytes += part.byteLength
    if (bytes > 65536) throw Error('技能文件过大')
    items.push(part)
  }
  return Buffer.concat(items).toString('utf8')
}
const home = fileURLToPath(new URL('../market/', import.meta.url))
const packages = ['weekly-digest', 'incident-summary', 'disk-check']
export class Skills {
  constructor(dir, fetcher = download) {
    this.dir = join(dir, 'skills')
    mkdirSync(this.dir, { recursive: true, mode: 0o700 })
    this.index = join(this.dir, 'index.json')
    this.items = existsSync(this.index) ? JSON.parse(readFileSync(this.index, 'utf8')) : []
    this.fetcher = fetcher
    this.market = packages.map((name) => {
      const text = readFileSync(join(home, name, 'SKILL.md'), 'utf8')
      return {
        ...parseSkill(text),
        text,
        source: 'https://raw.githubusercontent.com/aninstein/openskydive/main/market/' + name + '/SKILL.md',
      }
    })
    let changed = false
    for (const item of this.items) {
      const match = this.market.find(m => m.name === item.name)
      if (match && item.origin === '内置市场' && item.source === match.source.replace('/openskydive/', '/myskydive/')) {
        item.source = match.source
        changed = true
      }
    }
    if (changed) this.save()
  }
  save() {
    const temp = this.index + randomUUID()
    writeFileSync(temp, JSON.stringify(this.items), { mode: 0o600 })
    renameSync(temp, this.index)
  }
  version(item, text, reason) {
    const parsed = parseSkill(text)
    if (parsed.name !== item.name) throw Error('不允许更换技能身份')
    const dir = join(this.dir, item.name)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const dest = join(dir, 'SKILL.md'),
      temp = dest + randomUUID()
    writeFileSync(temp, text, { mode: 0o600 })
    renameSync(temp, dest)
    item.versions.push({ text, sha: sha(text), reason, at: Date.now() })
    Object.assign(item, { text, description: parsed.description, pending: null, status: reason })
    if (reason === '自动更新') item.evolved = true
    this.save()
  }
  install(text, source = '', origin = '外部安装', task = '') {
    const { name } = parseSkill(text)
    if (this.items.some((i) => i.name === name)) throw Error('已存在同名技能')
    if (origin !== '个人沉淀' && name.startsWith('self-evolving-')) throw Error('该前缀保留给个人技能')
    const item = {
      name,
      upstream: text,
      source: source ? sourceURL(source) : '',
      origin,
      task,
      enabled: true,
      auto: !!source,
      evolved: origin === '个人沉淀',
      versions: [],
      checked: 0,
    }
    this.items.push(item)
    this.version(item, text, origin)
    return item
  }
  draft(goal, job, range) {
    const id = randomUUID().slice(0, 7)
    const name = 'self-evolving-' + (job?.execution?.action ?? 'workflow') + '-' + id
    const steps = (job?.trace ?? [])
      .filter((e) => e.phase === 'act' && (!range?.length || range.includes(e.seq)))
      .map((e) => e.detail)
    const method = job?.execution?.action
    const readonly = ['disk', 'memory', 'health', 'clock', 'identity', 'system'].includes(method)
    const instruction = readonly ? '在所选环境执行' + goal.split(' · ').at(-1) : clean(goal)
    if (readonly)
      steps.push(
        '确认环境与授权范围',
        '调用只读检查 ' + method,
        '逐项列出读数、异常和不可达目标',
        '针对失败目标重新认证后单独重试',
      )
    if (!instruction) throw Error('请先选择一段对话或已完成的任务')
    return (
      '---\nname: ' +
      name +
      '\ndescription: ' +
      JSON.stringify(instruction) +
      '\n---\n' +
      '1. 根据当前目标确认输入范围和可用工具。\n2. ' +
      instruction +
      '\n3. ' +
      (steps.length
        ? '参考操作顺序：' + steps.join(' → ') + '。请重新核对每个目标。'
        : '按当前环境的授权范围处理，缺少必要参数时先询问。') +
      '\n4. 核对可见结果并报告未验证项，遇到权限不足就停止。'
    )
  }
  async check(item, force = false) {
    if (!item.source || (!force && (!item.auto || Date.now() - item.checked < 86400000))) return
    const current = sha(item.text),
      source = item.source
    item.checked = Date.now()
    try {
      const fresh = await this.fetcher(item.source)
      if (
        source !== item.source ||
        !this.items.includes(item) ||
        current !== sha(item.text) ||
        (!force && !item.auto)
      )
        return
      const parsed = parseSkill(fresh)
      if (parsed.name !== item.name) throw Error('来源名称已改变')
      const base = item.upstream ?? item.text
      if (sha(base) === sha(fresh)) {
        item.status = '已是最新'
        item.pending = null
        return
      }
      const local = readFileSync(join(this.dir, item.name, 'SKILL.md'), 'utf8')
      const merged = mergeSkill(base, item.text, fresh)
      const delta = fresh
        .split('\n')
        .filter((l) => !base.split('\n').includes(l))
        .join('\n')
      const removed = base
        .split('\n')
        .filter((l) => !fresh.split('\n').includes(l))
        .join('\n')
      const changed = local !== item.text || merged === null
      if (
        changed ||
        !item.auto ||
        risk.test(delta + '\n' + removed) ||
        parsed.header !== parseSkill(base).header ||
        !item.trusted
      ) {
        item.pending = fresh
        item.status = changed ? '存在本地修改，需合并' : '待审核变更'
      } else {
        if (parseSkill(merged).name !== item.name) throw Error('合并校验失败')
        item.upstream = fresh
        this.version(item, merged, '自动更新')
      }
    } catch {
      item.status = '来源不可用或校验未通过'
    } finally {
      this.save()
    }
  }
  async handle(c) {
    const item = this.items.find((i) => i.name === c.id)
    switch (c.op) {
      case 'skillMarket': {
        const m = this.market.find((i) => i.name === c.id)
        const added = this.install(m.text, m.source, '内置市场')
        added.trusted = true
        this.save()
        break
      }
      case 'skillImport':
        this.install(c.text, c.source)
        break
      case 'skillCreate': {
        if (!parseSkill(c.text).name.startsWith('self-evolving-'))
          throw Error('个人技能请使用 self-evolving- 前缀')
        this.install(c.text, '', '个人沉淀', c.task ?? '')
        break
      }
      case 'skillCheck':
        await this.check(item, true)
        break
      case 'skillEdit':
        this.version(item, c.text, '本地修改')
        item.local = true
        break
      case 'skillApprove':
        if (item.pending) {
          const current = readFileSync(join(this.dir, item.name, 'SKILL.md'), 'utf8')
          if (current !== item.text) throw Error('文件已在应用外修改，请先备份并合并')
          item.upstream = item.pending
          this.version(item, item.pending, '审核更新')
          item.local = false
        }
        break
      case 'skillBack': {
        if (item.versions.length < 2) throw Error('没有可回退版本')
        this.version(item, item.versions.at(-2).text, '回退版本')
        item.auto = false
        break
      }
      case 'skillBind':
        item.source = sourceURL(c.source)
        item.upstream = item.text
        item.trusted = false
        item.auto = true
        item.pending = null
        break
      case 'skillAuto':
        item.auto = !item.auto
        break
      case 'skillTrust':
        item.trusted = !item.trusted
        break
      case 'skillEnable':
        item.enabled = !item.enabled
        break
      case 'skillRemove': {
        if (!item) throw Error('技能不存在')
        const path = join(this.dir, item.name)
        renameSync(path, join(this.dir, '.removed-' + randomUUID()))
        this.items = this.items.filter((i) => i !== item)
        break
      }
      default:
        throw Error('未知技能请求')
    }
    this.save()
  }
}
