import { createRequire } from 'node:module'
import { createHash } from 'node:crypto'
import { EmbeddingClient } from './embedding.mjs'

const require = createRequire(import.meta.url)
const digest = (s) => createHash('sha256').update(s).digest('hex')
const locale = (s) => (/\p{Script=Han}/u.test(s) ? 'zh-Hans' : 'en')

// Remove navigation boilerplate from search keys only. The original goal
// remains authoritative for matching, object binding, and local review.
function intent(text) {
  const cleaned = text
    .replaceAll('{value}', ' ')
    .replace(/[「」“”"]/gu, ' ')
    .replace(
      /^(?:麻烦|请)?(?:你)?(?:帮我|给我|替我)?\s*(?:查看|打开|切换到|点击|进入|前往|看看|看一下|显示|展开)(?:一下)?\s*/u,
      '',
    )
    .replace(
      /^(?:please\s+)?(?:open|click|go to|show(?: me)?|view|inspect|navigate to|find|display|visit|look at|switch to)\s+(?:the\s+)?/iu,
      '',
    )
    .trim()
  return cleaned || text
}

// Supply Chinese bigrams explicitly, so two-character words work even
// without a dictionary tokenizer. Only quoted alphanumeric terms reach MATCH.
function tokens(text) {
  const out = new Set()
  for (const s of text.toLowerCase().match(/\p{Script=Han}+|[\p{L}\p{N}]+/gu) ?? []) {
    if (/^\p{Script=Han}/u.test(s) && s.length > 1) {
      for (let i = 1; i < s.length; i++) out.add(s.slice(i - 1, i + 1))
    } else out.add(s)
  }
  return [...out].slice(0, 64)
}

export class Retrieval {
  cache = new Map()
  encoder = new EmbeddingClient()
  constructor(store) {
    this.store = store
  }
  clear() {
    this.cache.clear()
  }
  close() {
    this.clear()
    this.versionCheck = undefined
    this.vec = undefined
    this.lastError = undefined
    this.fts = false
    this.encoder.close()
  }
  // data_version changes only on other connections' commits. Our own
  // insert, replacement, suspension and forget operations invalidate directly.
  cached(key, read) {
    const db = this.store.db
    this.versionCheck ??= db.prepare('PRAGMA data_version')
    const { data_version } = this.versionCheck.get()
    if (this.version !== data_version) {
      this.clear()
      this.version = data_version
    }
    const k = digest(JSON.stringify(key))
    if (this.cache.has(k)) {
      const hit = this.cache.get(k)
      this.cache.delete(k)
      this.cache.set(k, hit)
      return structuredClone(hit)
    }
    const result = read()
    if (result && (!Array.isArray(result) || result.length)) {
      this.cache.set(k, structuredClone(result))
      if (this.cache.size > 128) this.cache.delete(this.cache.keys().next().value)
    }
    return result
  }
  init(db) {
    this.fts = !!db.prepare("SELECT sqlite_compileoption_used('ENABLE_FTS5') enabled").get().enabled
    if (this.fts && !db.prepare("SELECT 1 FROM sqlite_master WHERE name='plan_search'").get()) {
      this.store.transaction(() => {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name='plan_search'").get()) return
        db.exec('CREATE VIRTUAL TABLE plan_search USING fts5(id,goal,labels,tokenize="porter unicode61")')
        for (const r of db.prepare('SELECT id,body FROM plans').all())
          this.addText(db, r.id, JSON.parse(r.body))
      })
    }
  }
  // Only allow the packaged extension during this synchronous load.
  loadVec(db) {
    if (this.vec !== undefined) return this.vec
    try {
      const vec = require('sqlite-vec')
      db.enableLoadExtension(true)
      try {
        vec.load(db)
      } finally {
        db.enableLoadExtension(false)
      }
      this.vec = db.prepare('SELECT vec_version() AS v').get().v
    } catch {
      this.vec = false
    }
    return this.vec
  }
  addText(db, id, plan) {
    const facts = [plan.anchor, ...plan.steps.flatMap((s) => [s.target, s.until])]
    db.prepare('INSERT INTO plan_search(id,goal,labels) VALUES(?,?,?)').run(
      id,
      tokens(intent(plan.template)).join(' '),
      tokens(facts.join(' ').replaceAll('{value}', ' ')).join(' '),
    )
  }
  remove(db, id) {
    this.clear()
    if (this.fts) db.prepare('DELETE FROM plan_search WHERE id MATCH ?').run('"' + id + '"')
  }
  replace(db, id, plan) {
    this.remove(db, id)
    if (this.fts) this.addText(db, id, plan)
    // Keep embeddings since the ID includes the normalized template used for encoding.
  }
  search(source, app, goal) {
    const db = this.store.db
    const words = tokens(intent(goal)).slice(0, 20)
    if (!this.fts || !words.length) return []
    const match = '{goal labels}: (' + words.map((t) => '"' + t + '"').join(' OR ') + ')'
    return db
      .prepare(
        `SELECT p.* FROM plan_search f JOIN plans p ON p.id=f.id
      WHERE plan_search MATCH ? AND p.source=? AND p.app=? AND p.blocked=0
      ORDER BY bm25(plan_search,0,3,1),p.wins DESC LIMIT 16`,
      )
      .all(match, source, app)
  }
  // Fit one small batch on a live miss. Explicit index maintenance can drain
  // the backlog in batches. Never hold a write transaction across inference.
  async encode(language, text, signal, scope) {
    const db = this.store.db
    const {
      model,
      vectors: [query],
    } = await this.encoder.call(language, [text], signal)
    signal?.throwIfAborted()
    if (!query) throw Error('Missing embedding')
    const rows = db
      .prepare(
        `SELECT p.id,p.pattern FROM plans p LEFT JOIN embeddings e ON p.id=e.id
      WHERE p.language=? AND (e.model IS NULL OR e.model<>?) ${scope ? 'AND p.source=? AND p.app=?' : ''}
      ORDER BY p.updated DESC LIMIT ?`,
      )
      .all(language, model, ...(scope ?? []), scope ? 16 : 64)
    if (rows.length) {
      const batch = await this.encoder.call(
        language,
        rows.map((r) => intent(r.pattern)),
        signal,
      )
      signal?.throwIfAborted()
      if (batch.model !== model || batch.vectors.some((v) => !v)) throw Error('Invalid embedding batch')
      this.store.transaction(() => {
        const add = db.prepare(`INSERT OR REPLACE INTO embeddings(id,model,vector)
          SELECT id,?,? FROM plans WHERE id=? AND pattern=?`)
        rows.forEach((r, i) => add.run(model, batch.vectors[i], r.id, r.pattern))
      })
    }
    this.lastError = undefined
    return { model, query, count: rows.length }
  }
  async index(signal) {
    signal?.throwIfAborted()
    if (!this.loadVec(this.store.db)) throw Error('sqlite-vec unavailable')
    let indexed = 0
    const languages = this.store.db.prepare('SELECT DISTINCT language FROM plans').all()
    for (const { language } of languages) {
      let count
      do {
        ;({ count } = await this.encode(language, language === 'en' ? 'index' : '索引', signal))
        indexed += count
      } while (count === 64)
    }
    return { indexed, ...this.status() }
  }
  status() {
    const db = this.store.db
    return {
      fts5: this.fts,
      sqliteVec: this.loadVec(db),
      cached: this.cache.size,
      lastError: this.lastError,
      embeddings: db.prepare('SELECT model,count(*) AS count FROM embeddings GROUP BY model').all(),
    }
  }
  async rank(source, app, text, signal) {
    signal?.throwIfAborted()
    const db = this.store.db
    const lexical = this.search(source, app, text)
    const recent = db
      .prepare('SELECT * FROM plans WHERE source=? AND app=? AND blocked=0 ORDER BY updated DESC LIMIT 5')
      .all(source, app)
    if (!recent.length) return []
    const byId = new Map()
    function add(row, score, via) {
      const item = byId.get(row.id) ?? { row, score: 0, via: [] }
      item.score += score
      item.via.push(via)
      byId.set(row.id, item)
    }
    lexical.forEach((r, i) => add(r, 1 / (2 + i), 'fts5'))
    if (!this.fts)
      this.store.candidates(source, app, text, false).forEach((r, i) => add(r, 1 / (2 + i), 'terms'))
    if (this.loadVec(db)) {
      try {
        const language = locale(text)
        const { query, model } = await this.encode(language, intent(text), signal, [source, app])
        const nearest = db
          .prepare(
            `SELECT p.*,vec_distance_cosine(e.vector,?) AS distance
          FROM plans p JOIN embeddings e ON e.id=p.id
          WHERE p.source=? AND p.app=? AND p.blocked=0 AND e.model=?
          AND length(e.vector)=? ORDER BY distance ASC LIMIT 16`,
          )
          .all(query, source, app, model, query.length)
        nearest.forEach((r, i) => {
          if (Number.isFinite(r.distance)) add(r, 1 / (2 + i), 'vector')
        })
      } catch {
        signal?.throwIfAborted()
        this.lastError = 'vector-unavailable'
      }
    }
    recent.forEach((r, i) => add(r, 0.01 / (1 + i), 'recent'))
    return [...byId.values()]
      .sort((a, b) => b.score - a.score)
      .map(({ row, via }) => ({
        ...this.store.decode(row),
        via,
      }))
  }
}
export { locale }
