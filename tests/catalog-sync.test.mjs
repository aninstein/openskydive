import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import store from '../src/ollama-vision.json' with { type: 'json' }
import { familiesOnPage, imageTags, fetchVision } from '../src/ollama-store.mjs'

test('manual refresh preserves existing edits on offline, invalid and conflicting writes', async (t) => {
  const old = process.env.HOME
  process.env.HOME = mkdtempSync(join(tmpdir(), 'sky-feed-'))
  t.after(() => {
    rmSync(process.env.HOME, { recursive: true, force: true })
    process.env.HOME = old
  })
  const { createCatalog } = await import('../src/model-catalog.mjs')
  const { catalogURL, refreshCatalog } = await import('../src/catalog-sync.mjs')
  const file = createCatalog(),
    before = readFileSync(file, 'utf8')
  const data = JSON.parse(before)
  const signal = new AbortController().signal
  assert.equal(
    catalogURL,
    'https://raw.githubusercontent.com/aninstein/openskydive/main/src/model-catalog.json',
  )
  for (const read of [
    async () => {
      throw Error('offline')
    },
    async () => '<html>',
    async () => JSON.stringify({ ...data, models: [] }),
    async () => JSON.stringify({ ...data, updatedAt: 'bad' }),
  ]) {
    assert.equal((await refreshCatalog(signal, read)).ok, false)
    assert.equal(readFileSync(file, 'utf8'), before)
  }
  const next = JSON.stringify({ ...data, updatedAt: '2026-12-18T00:00:00Z' })
  const edit = before + '\n'
  assert.equal(
    (
      await refreshCatalog(signal, async () => {
        writeFileSync(file, edit)
        return next
      })
    ).ok,
    false,
  )
  assert.equal(readFileSync(file, 'utf8'), edit)
  const result = await refreshCatalog(signal, async () => next)
  assert.equal(result.ok, true)
  assert.equal(result.updatedAt, '2026-12-18T00:00:00Z')
  assert.equal(readFileSync(file, 'utf8'), next)
  assert.equal(readFileSync(file + '.bak', 'utf8'), edit)
})

test('Ollama directory checks the family badge and image support of each local tag', async () => {
  const link = (id, body) => '<a href="/library/' + id + '">' + body + '</a>'
  const first =
    link('sample', '<span>vision</span>') + link('text', '<span>tools</span>') + '<li hx-get="/search?page=2">'
  const second = link('sample2', '<span>vision</span>')
  const tags =
    link('sample:text', '1.1GB • Text input') +
    link('sample:cloud', '8GB • Text, Image input') +
    link('sample:4b', '3.2GB • Text, Image input') +
    link('sample:audio', '1GB • Audio input') +
    link('sample:unknown', 'Image input')
  assert.deepEqual(familiesOnPage(first), ['sample'])
  assert.deepEqual(imageTags('sample', tags), [{ tag: '4b', size: '3.2 GB' }])
  const read = async (url, _, headers) => {
    if (url.includes('/search?')) {
      assert.ok(url.endsWith('&c=local&c=vision'))
      assert.equal(headers['HX-Request'], 'true')
      return url.includes('page=1') ? first : second
    }
    return url.endsWith('sample2/tags') ? link('sample2:2b', '750MB • Text input') : tags
  }
  const data = await fetchVision(new AbortController().signal, () => {}, read)
  assert.deepEqual(
    data.families.map((x) => x.name),
    ['sample'],
  )
  assert.ok(store.families.length > 10)
  for (const family of store.families) {
    assert.ok(family.variants.length)
    for (const v of family.variants) assert.doesNotMatch(v.tag, /cloud/i)
  }
})
