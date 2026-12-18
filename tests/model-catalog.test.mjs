import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

test('catalog reload respects local order, pinned data, disk state and fallback', async (t) => {
  // Node isolates each test file. Load all path-dependent modules only after setting HOME.
  const original = process.env.HOME
  const home = mkdtempSync(join(tmpdir(), 'opensky-catalog-'))
  process.env.HOME = home
  t.after(() => {
    process.env.HOME = original
    rmSync(home, { recursive: true, force: true })
  })
  const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url))
  const run = (op) => JSON.parse(execFileSync(process.execPath, [cli, 'models', op]))
  const { path } = run('config')
  assert.ok(path.startsWith(home))
  const contents = JSON.parse(readFileSync(path, 'utf8'))
  const config = await import('../src/model-catalog.mjs')
  const { choices, inventory } = await import('../src/model-manager.mjs')
  const [first, second] = contents.models
  const replacement = { id: 'example-vl:2b', name: 'Custom', kind: 'vision', size: '1 GB' }
  const rows = [
    {
      ...second,
      name: 'Second first',
      bench: 'New score',
      ready: true,
      path: '/tmp/untrusted',
      repo: 'invalid',
    },
    replacement,
    first,
    contents.models.find((m) => m.desktopOnly),
  ]
  const save = (models) => {
    writeFileSync(path, JSON.stringify({ version: 1, models }))
    assert.ok(config.reloadCatalog())
  }
  save(rows)
  run('config')
  assert.deepEqual(run('list'), inventory())
  assert.deepEqual(inventory().installed, [])
  assert.deepEqual(
    inventory().available.map((m) => m.id),
    [second.id, replacement.id, first.id, config.defaultModel],
  )
  assert.ok(choices(true).some((m) => m.id === rows[3].id))
  assert.ok(config.catalog.some((m) => m.id === replacement.id))
  const top = inventory().available[0]
  assert.equal(top.name, 'Second first')
  assert.equal(top.bench, 'New score')
  assert.notEqual(top.repo, 'invalid')
  assert.equal(top.path, undefined)
  save([first, first])
  assert.ok(inventory().catalogWarning)
  assert.deepEqual(inventory().available[0], top)
  for (const bad of [
    { ...replacement, id: '../out:1b' },
    { ...first, kind: 'vision' },
    { ...first, id: 'unknown' },
  ])
    assert.throws(() => config.parseCatalog({ version: 1, models: [bad] }))
  writeFileSync(path, '{')
  assert.ok(run('list').catalogWarning)
  assert.equal(run('list').available[0].id, first.id)

  // Simulate an installed model in this temporary cache. Hiding it from the
  // download feed must not remove it from the installed list after restart.
  const { directory } = await import('../src/ollama.mjs')
  const store = join(dirname(directory), 'models')
  const manifest = join(store, 'manifests/registry.ollama.ai/library/example-vl/2b')
  mkdirSync(directory, { recursive: true })
  mkdirSync(dirname(manifest), { recursive: true })
  mkdirSync(join(store, 'blobs'), { recursive: true })
  writeFileSync(join(directory, 'ollama'), '')
  const blob = { digest: 'sha256:' + 'a'.repeat(64), size: 1 }
  const file = join(store, 'blobs', blob.digest.replace(':', '-'))
  writeFileSync(file, 'a')
  writeFileSync(manifest, JSON.stringify({ config: blob, layers: [blob] }))
  config.rememberDownload(config.listings.find((m) => m.id === replacement.id))
  save([first])
  assert.equal(inventory().catalogWarning, undefined)
  assert.equal(run('list').installed[0].id, replacement.id)
  // A store tag is selectable without appearing in the recommended list.
  const { storeModel, store: shop } = await import('../src/ollama-store.mjs')
  assert.equal(storeModel('missing:cloud'), undefined)
  const family = shop.families.find((f) => !config.listings.some((m) => m.id.startsWith(f.name + ':')))
  const tag = family.variants[0].tag
  const item = storeModel(family.name + ':' + tag)
  config.registerStoreTag(item)
  assert.ok(config.catalog.some((m) => m.id === item.id))
  assert.ok(!inventory().available.some((m) => m.id === item.id))
  const shopManifest = join(store, 'manifests/registry.ollama.ai/library', family.name, tag)
  mkdirSync(dirname(shopManifest), { recursive: true })
  writeFileSync(shopManifest, readFileSync(manifest))
  config.rememberDownload(item)
  assert.ok(run('list').installed.some((m) => m.id === item.id && m.vision))
  rmSync(file)
  assert.deepEqual(run('list').installed, [])
  rmSync(path)
  assert.ok(config.reloadCatalog())
  assert.equal(inventory().available[1].id, second.id)
})
