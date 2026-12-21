import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pointAction } from '../src/grounding.mjs'

test('grounding maps normalized centers, never executes instructions or a sequence', () => {
  const frame = { width: 1600, height: 900, mode: 'guide' }
  assert.deepEqual(pointAction('click 500 500', frame), { kind: 'mark', x: 800, y: 450 })
  assert.deepEqual(pointAction('double 999 999', { ...frame, mode: 'control' }), {
    kind: 'doubleClick',
    x: 1599,
    y: 899,
  })
  for (const text of ['type secret', 'click 111 222\nkey enter', 'click 1000 001', 'show 001', 'wait'])
    assert.equal(pointAction(text, frame).kind, 'blocked')
  assert.equal(pointAction('click 111 111', { ...frame, mode: 'read' }).kind, 'blocked')
})

test('plugin releases must match the platform, build number and digest', async () => {
  const { latestBuild } = await import('../src/engine-plugins.mjs')
  const build = (tag, digest) => ({
    tag_name: tag,
    assets: [{ name: 'llama-' + tag + '-bin-macos-arm64.tar.gz', digest }],
  })
  const valid = build('b15000', 'sha256:' + '3'.repeat(64))
  assert.equal(
    latestBuild([build('b15002', ''), valid, { ...build('b15001', 'sha256:' + '4'.repeat(64)), draft: true }])
      .version,
    'b15000',
  )
})

test('catalog refresh registers new GGUF pairs, rejects invalid manifests and keeps the last good list', async (t) => {
  const prev = process.env.HOME
  const dir = mkdtempSync(join(tmpdir(), 'sky-plugin-'))
  process.env.HOME = dir
  t.after(() => {
    process.env.HOME = prev
    rmSync(dir, { recursive: true, force: true })
  })
  const { refreshCatalog } = await import('../src/catalog-sync.mjs')
  const { inventory } = await import('../src/model-manager.mjs')
  const { defaultModel } = await import('../src/models.mjs')
  const { createEngine } = await import('../src/engine.mjs')
  const model = { id: 'new-vl', name: 'test', size: '1 MB', kind: 'weights' }
  const spec = {
    repo: 'demo/test',
    revision: '0'.repeat(40),
    adapter: 'gguf-vl',
    files: [
      ['test.gguf', 10, '1'.repeat(64)],
      ['mmproj.gguf', 100, '2'.repeat(64)],
    ],
  }
  const feed = (weights) =>
    JSON.stringify({
      version: 1,
      updatedAt: new Date().toISOString(),
      models: [
        { ...model, weights },
        { id: defaultModel, name: 'base', size: '1 MB', kind: 'vision' },
      ],
    })
  const refresh = (weights) => refreshCatalog(AbortSignal.timeout(1000), async () => feed(weights))
  assert.equal((await refresh(spec)).ok, true)
  for (const invalid of [
    { repo: '../aaa' },
    { adapter: 'unsafe' },
    { revision: '..' },
    { files: [['../x.gguf', 1, 'a'.repeat(64)]] },
    { files: spec.files.slice(1) },
  ])
    assert.equal((await refresh({ ...spec, ...invalid })).ok, false)
  assert.equal(inventory().available[0].engine, 'llama.cpp')
  const mcp = createEngine()
  assert.equal((await mcp.call({ op: 'models', operation: 'list' })).available[0].id, model.id)
  await assert.rejects(mcp.call({ op: 'engines', operation: 'pull' }))
  await assert.rejects(mcp.call({ op: 'models', operation: 'use', model: model.id }))
})
