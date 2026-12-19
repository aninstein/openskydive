import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { StrategyMemory } from '../src/strategies.mjs'
import { createEngine } from '../src/engine.mjs'

const app = 'org.sample.Panel'
const source = 'reports'
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'retrieval-'))
  const store = new StrategyMemory(root)
  t.after(() => {
    store.close()
    rmSync(root, { recursive: true, force: true })
  })
  return store
}
function add(store, name = '电池状态', bundle = app, scope = source) {
  const goal = '打开' + name
  const record = store.resolve({
    goal,
    source: scope,
    strategy: {
      template: goal,
      bundle,
      anchor: '导航',
      steps: [{ controller: 'click', target: name, until: name + '页面' }],
    },
  })
  store.save(record)
  return record
}
function encoder(store) {
  store.retrieval.encoder = {
    version: 'v1',
    async call(language, texts) {
      const vectors = texts.map((text) =>
        Buffer.from(new Float32Array(/电池|电量/.test(text) ? [1, 0] : [0, 1]).buffer),
      )
      return { model: this.version + language, vectors }
    },
    close() {},
  }
}

test('upgrades a v2 SQLite library once and reindexes existing templates', (t) => {
  const store = setup(t)
  const plan = add(store)
  store.db.exec(
    'DROP TABLE plan_search; DROP TABLE embeddings; ALTER TABLE plans DROP COLUMN language; PRAGMA user_version=2',
  )
  store.close()
  for (let i = 0; i < 2; i++) {
    assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 3)
    assert.equal(store.db.prepare('SELECT language FROM plans').get().language, 'zh-Hans')
    assert.deepEqual(
      store.retrieval.search(source, app, '查看电池').map((r) => r.id),
      [plan.id],
    )
    store.close()
  }
})

test('cache stays bounded, isolates callers and notices suspension, repair and removal from other connections', (t) => {
  const store = setup(t)
  const other = new StrategyMemory(store.root)
  try {
    for (let i = 0; i < 130; i++) add(store, '栏目' + i)
    const plan = add(store)
    for (let i = 0; i < 130; i++) store.matches('打开栏目' + i, source, app)
    assert.equal(store.retrieval.cache.size, 128)
    const lookup = () => store.matches(plan.plan.template, source, app)[0]
    lookup().plan.anchor = 'Changed'
    assert.equal(lookup().plan.anchor, '导航')
    assert.equal(store.retrieval.encoder.child, undefined)
    assert.equal(store.retrieval.vec, undefined)
    other.episode({ route: 'local', selection: plan, status: 'failed' })
    assert.equal(lookup().blocked, true)
    other.save(plan)
    assert.equal(lookup().blocked, false)
    other.forget(plan.id)
    assert.equal(lookup(), undefined)
  } finally {
    other.close()
  }
})

test('scoped vector recall with sqlite-vec, MCP indexing, revision change and cascading deletion', async (t) => {
  const store = setup(t)
  const engine = createEngine(undefined, { memory: store })
  const first = add(store)
  add(store, '无线网络')
  add(store, '电池状态', 'org.other.App')
  add(store, '电池状态', app, 'another')
  encoder(store)
  await assert.rejects(engine.call({ op: 'status', index: true }), /op=memory/)
  const build = () => engine.call({ op: 'memory', index: true })
  assert.equal((await build()).indexed, 4)
  assert.equal((await build()).indexed, 0)
  assert.throws(() => store.db.loadExtension('not-enabled'), /disabled|not allowed/i)
  const rows = await store.retrieval.rank(source, app, '剩余电量')
  assert.equal(rows.length, 2)
  assert.equal(rows[0].id, first.id)
  assert.ok(rows[0].via.includes('vector'))
  store.retrieval.encoder.version = 'v2'
  assert.equal((await build()).indexed, 4)
  store.forget(first.id)
  assert.equal(store.retrieval.search(source, app, '查看电池').length, 0)
  assert.equal(store.stats().retrieval.embeddings[0].count, 3)
  assert.equal(store.db.prepare('SELECT count(*) n FROM plan_search WHERE id=?').get(first.id).n, 0)
})

test('live indexing is bounded and encoder failure retains lexical recall and cancellation', async (t) => {
  const store = setup(t)
  for (let i = 0; i < 18; i++) add(store, '项目' + i)
  encoder(store)
  await store.retrieval.rank(source, app, '项目')
  assert.equal(store.stats().retrieval.embeddings[0].count, 16)
  store.retrieval.encoder.call = async () => {
    throw Error('No model')
  }
  const lookup = (signal) => store.retrieval.rank(source, app, '项目', signal)
  assert.ok((await lookup())[0].via.includes('fts5'))
  assert.equal(store.stats().retrieval.lastError, 'vector-unavailable')
  await assert.rejects(lookup(AbortSignal.abort()), { name: 'AbortError' })
  store.retrieval.vec = false
  assert.ok((await lookup())[0].via.includes('fts5'))
  store.retrieval.fts = false
  assert.ok((await lookup())[0].via.includes('terms'))
})
