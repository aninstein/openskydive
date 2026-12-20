import pkgInfo from '../package.json' with { type: 'json' }
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { once } from 'node:events'
import assert from 'node:assert/strict'
import { PluginHost } from '../src/runtimes.mjs'
const root = await mkdtemp(join(tmpdir(), 'openskydive-host-'))
const host = new PluginHost(root, () => {}, resolve('../openskydive-desktop/bin/OpenSkydive Desktop.app/Contents/Resources'))
const name = 'dsh-openskydive'
const pkg = resolve(process.argv[2] ?? name + '-' + pkgInfo.version + '.tgz')
try {
  assert.ok((await host.change(pkg)).some((p) => p.name === name))
  const link = await host.open()
  const response = await fetch(link, { redirect: 'manual' })
  assert.equal(response.status, 303)
  const cookie = response.headers.get('set-cookie')?.split(';')[0]
  assert.ok(cookie)
  const page = await fetch(new URL(link).origin, { headers: { cookie } })
  assert.equal(page.status, 200)
  assert.match(await page.text(), /<script/)
  const closed = once(host.child, 'close')
  host.stop()
  await closed
  assert.equal((await host.change(name, true)).length, 0)
  assert.ok((await host.rollback()).some((p) => p.name === name))
  console.log('Verified add, local web session, stop, uninstall and rollback')
} finally {
  host.stop()
  await rm(root, { recursive: true, force: true })
}
