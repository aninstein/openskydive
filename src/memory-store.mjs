// Local to this OS user. No screenshots, action payloads or model answers in episodes.
import { join } from 'node:path'
import { closeSync, constants, lstatSync, mkdirSync, openSync } from 'node:fs'
import { Retrieval, locale } from './retrieval.mjs'

function terms(text) {
  const words = new Set()
  for (const word of text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []) {
    if (/\p{Script=Han}/u.test(word)) {
      for (let i = 1; i < word.length; i++) words.add(word.slice(i - 1, i + 1))
    } else if (word.length > 1) words.add(word)
  }
  return [...words].slice(0, 48)
}

export class MemoryStore {
  constructor(root) {
    this.root = root
    this.retrieval = new Retrieval(this)
  }
  directory() {
    const dir = join(this.root, 'strategies')
    for (const path of [this.root, dir]) {
      mkdirSync(path, { mode: 0o700, recursive: true })
      const st = lstatSync(path)
      if (!st.isDirectory() || st.uid !== process.getuid() || st.mode & 0o077)
        throw Error('Expected private strategy directory')
    }
    return dir
  }
  close() {
    this.retrieval.close()
    this.connection?.close()
    this.connection = undefined
  }
  get db() {
    if (this.connection) return this.connection
    const dir = this.directory()
    const file = join(dir, 'memory.sqlite')
    for (const path of [file, file + '-wal', file + '-shm']) {
      const st = lstatSync(path, { throwIfNoEntry: false })
      if (st && (!st.isFile() || st.uid !== process.getuid() || st.nlink !== 1 || st.mode & 0o077))
        throw Error('Unsafe memory file')
    }
    closeSync(openSync(file, constants.O_CREAT | constants.O_NOFOLLOW | constants.O_RDWR, 0o600))
    const { DatabaseSync } = process.getBuiltinModule('node:sqlite')
    const db = (this.connection = new DatabaseSync(file, { allowExtension: true }))
    try {
      db.enableLoadExtension(false)
      db.exec(
        'PRAGMA busy_timeout=15; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA foreign_keys=ON; PRAGMA trusted_schema=OFF',
      )
      if (db.prepare('PRAGMA user_version').get().user_version !== 3)
        this.transaction(() => {
          const version = db.prepare('PRAGMA user_version').get().user_version
          if (version === 3) return
          if (version === 1) {
            db.exec('ALTER TABLE aliases ADD COLUMN binding TEXT')
          }
          if (version > 3) throw Error('Unsupported memory format')
          if (version === 0)
            db.exec(`
          CREATE TABLE plans(id TEXT PRIMARY KEY, source TEXT, app TEXT, pattern TEXT, body TEXT,
            updated INTEGER, wins INTEGER DEFAULT 0, failures INTEGER DEFAULT 0, blocked INTEGER DEFAULT 0, total_ms INTEGER DEFAULT 0);
          CREATE INDEX lookup ON plans(source,pattern,app);
          CREATE INDEX recent ON plans(source,app,updated DESC);
          CREATE TABLE concepts(id TEXT REFERENCES plans ON DELETE CASCADE, source TEXT,app TEXT,term TEXT,PRIMARY KEY(id,term));
          CREATE INDEX related ON concepts(source,app,term);
          CREATE TABLE aliases(source TEXT,app TEXT,phrase TEXT,id TEXT REFERENCES plans ON DELETE CASCADE,binding TEXT,
            PRIMARY KEY(source,app,phrase));
          CREATE INDEX aliases_plan ON aliases(id);
          CREATE TABLE episodes(seq INTEGER PRIMARY KEY,at INTEGER,route TEXT,status TEXT,completed INTEGER,
            verified INTEGER,ms INTEGER,plan_id TEXT REFERENCES plans ON DELETE SET NULL);
          CREATE INDEX history ON episodes(plan_id);
        `)
          db.exec(`
            ALTER TABLE plans ADD COLUMN language TEXT;
            CREATE TABLE embeddings(id TEXT PRIMARY KEY REFERENCES plans ON DELETE CASCADE,model TEXT NOT NULL,vector BLOB NOT NULL);
            PRAGMA user_version=3;
          `)
          const update = db.prepare('UPDATE plans SET language=? WHERE id=?')
          for (const row of db.prepare('SELECT id,pattern FROM plans').all())
            update.run(locale(row.pattern), row.id)
          if (version === 0) this.importLegacy(dir)
        })
      this.retrieval.init(db)
      return db
    } catch (error) {
      this.close()
      throw error
    }
  }
  transaction(fn) {
    const db = this.db
    db.exec('BEGIN IMMEDIATE')
    try {
      const out = fn()
      db.exec('COMMIT')
      return out
    } catch (e) {
      db.exec('ROLLBACK')
      throw e
    }
  }
  put({ id, source, plan }, pattern) {
    const db = this.db
    db.prepare(
      `INSERT INTO plans(id,source,app,pattern,body,updated,language) VALUES(?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET body=excluded.body,updated=excluded.updated,blocked=0`,
    ).run(id, source, plan.bundle, pattern, JSON.stringify(plan), Date.now(), locale(pattern))
    this.retrieval.replace(db, id, plan)
    db.prepare('DELETE FROM aliases WHERE id=?').run(id)
    db.prepare('DELETE FROM concepts WHERE id=?').run(id)
    const add = db.prepare('INSERT INTO concepts VALUES(?,?,?,?)')
    const facts = [plan.template, plan.anchor, ...plan.steps.flatMap((s) => [s.target, s.until])]
    for (const t of terms(facts.join(' ').replaceAll('{value}', ' '))) add.run(id, source, plan.bundle, t)
  }
  // The application and source are hard boundaries. Only return a small shortlist.
  candidates(source, app, text, includeRecent = true) {
    const db = this.db
    const words = terms(text).slice(0, 16)
    const ranked = words.length
      ? db
          .prepare(
            `SELECT p.*,count(*) AS overlap FROM concepts c JOIN plans p ON p.id=c.id
      WHERE c.source=? AND c.app=? AND c.term IN (${words.map(() => '?')})
      GROUP BY c.id ORDER BY overlap DESC, p.wins DESC, p.updated DESC LIMIT 10`,
          )
          .all(source, app, ...words)
      : []
    if (!includeRecent) return ranked.filter((row) => !row.blocked)
    const recent = db
      .prepare('SELECT * FROM plans WHERE source=? AND app=? ORDER BY updated DESC LIMIT 5')
      .all(source, app)
    return [...new Map([...ranked, ...recent].map((r) => [r.id, r])).values()].map((row) => this.decode(row))
  }
  episode({ route, status, completed = 0, verified = 0, ms = 0, selection, save = false, alias }) {
    return this.transaction(() => {
      const db = this.db
      const id = selection?.id ?? null
      const success =
        status === 'matched' && selection && completed === verified && verified === selection.plan.steps.length
      if (save) {
        if (!success) throw Error('Unverified strategy')
        this.storePlan(selection)
      }
      if (id) {
        // A different process may have repaired or forgotten this plan
        // while a model was working. Do not attribute an old run to it.
        if (db.prepare('SELECT body FROM plans WHERE id=?').get(id)?.body !== JSON.stringify(selection.plan))
          return
        db.prepare(
          `UPDATE plans SET wins=wins+?, failures=failures+?, blocked=?,total_ms=total_ms+?,updated=? WHERE id=?`,
        ).run(success ? 1 : 0, success ? 0 : 1, success ? 0 : 1, ms, Date.now(), id)
        if (!success || alias) this.retrieval.clear()
        if (success && alias) {
          db.prepare('INSERT OR REPLACE INTO aliases VALUES(?,?,?,?,?)').run(
            selection.source,
            selection.plan.bundle,
            alias.phrase,
            id,
            alias.binding,
          )
          db.prepare(
            'DELETE FROM aliases WHERE id=? AND rowid NOT IN (SELECT rowid FROM aliases WHERE id=? ORDER BY rowid DESC LIMIT 8)',
          ).run(id, id)
        }
      }
      db.prepare(
        'INSERT INTO episodes(at,route,status,completed,verified,ms,plan_id) VALUES(?,?,?,?,?,?,?)',
      ).run(Date.now(), route, /^[a-z-]{1,40}$/.test(status) ? status : 'unknown', completed, verified, ms, id)
      db.prepare('DELETE FROM episodes WHERE seq<=last_insert_rowid()-1000').run()
    })
  }
  stats() {
    const db = this.db
    return {
      retrieval: this.retrieval.status(),
      ...db
        .prepare(
          `SELECT count(*) AS strategies,coalesce(sum(blocked),0) AS suspended,
      (SELECT count(*) FROM episodes) AS episodes,(SELECT count(*) FROM aliases) AS aliases,
      (SELECT count(*) FROM concepts) AS associations FROM plans`,
        )
        .get(),
      recent: db
        .prepare(
          'SELECT at,route,status,completed,verified,ms,plan_id AS id FROM episodes ORDER BY seq DESC LIMIT 10',
        )
        .all(),
      plans: db
        .prepare(
          'SELECT id,wins,failures,blocked,round(total_ms*1.0/nullif(wins+failures,0),1) AS averageMs FROM plans ORDER BY updated DESC LIMIT 10',
        )
        .all(),
    }
  }
}
