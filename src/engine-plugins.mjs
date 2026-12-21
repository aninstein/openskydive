// Engine binaries have a separate trust root from the data-only model catalog.
import { execFile } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, readFileSync, createReadStream } from 'node:fs'
import { mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
const root = join(homedir(), 'Library/Application Support/OpenSkydive/Engines/llama.cpp')
const active = join(root, 'active.json')
const versionPattern = /^b[1-9][0-9]{4,7}$/
const pinned = { version: 'b13551', sha256: '90a3f9fc2c049895ca1fa4d3f5a4232f4dddb1f5d0ea10e30f45c6bbd23f595f' }
const archive = (version) => 'llama-' + version + '-bin-macos-arm64.tar.gz'
const binary = (version) => join(root, version, 'llama-server')
const source = 'ggml-org/llama.cpp'
export function engineInfo() {
  let version
  try {
    const data = JSON.parse(readFileSync(active, 'utf8'))
    if (versionPattern.test(data.version) && existsSync(binary(data.version))) version = data.version
  } catch {}
  return { id: 'llama.cpp', version: version ?? null, platform: 'darwin-arm64', installed: !!version }
}
export function engineBinary() {
  const info = engineInfo()
  if (!info.installed) throw Error('请先安装 llama.cpp 引擎插件')
  return binary(info.version)
}

export function latestBuild(releases) {
  if (!Array.isArray(releases)) throw Error('插件更新清单异常')
  const builds = [pinned]
  for (const { tag_name: version, assets, draft, prerelease } of releases) {
    if (draft || prerelease || !versionPattern.test(version)) continue
    const entry = assets?.find((a) => a.name === archive(version))
    if (/^sha256:[a-f0-9]{64}$/.test(entry?.digest)) builds.push({ version, sha256: entry.digest.slice(7) })
  }
  return builds.sort((a, b) => Number(b.version.slice(1)) - Number(a.version.slice(1)))[0]
}

async function curl(signal, url, ...args) {
  return run(
    '/usr/bin/curl',
    [
      '-q',
      '--proto',
      '=https',
      '--proto-redir',
      '=https',
      '-fsSL',
      '--connect-timeout',
      '12',
      '--max-time',
      '300',
      '--retry',
      '1',
      ...args,
      url,
    ],
    { signal, maxBuffer: 8 * 1024 * 1024 },
  )
}

export async function manageEngine(action, signal, notify = () => {}) {
  if (action === 'list') return engineInfo()
  if (!['install', 'update'].includes(action)) throw Error('请使用 engines list、install 或 update')
  if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('当前插件仅支持 Apple Silicon Mac')
  const current = engineInfo()
  if (current.installed && action === 'install') return current
  signal.throwIfAborted()
  let release = pinned
  if (action === 'update') {
    notify('检查 llama.cpp 官方发行版')
    const result = await curl(signal, 'https://api.github.com/repos/' + source + '/releases?per_page=10')
    release = latestBuild(JSON.parse(result.stdout))
    if (current.version && +current.version.slice(1) >= +release.version.slice(1)) return current
  }
  const { version, sha256 } = release
  await mkdir(root, { recursive: true, mode: 0o700 })
  const temp = await mkdtemp(join(root, '.install-'))
  try {
    const file = join(temp, 'engine.tar.gz')
    const cached = join(root, archive(version))
    notify('下载并校验 llama.cpp ' + version)
    if (!existsSync(cached))
      await curl(
        signal,
        'https://github.com/' + source + '/releases/download/' + version + '/' + archive(version),
        '--max-filesize',
        '268435456',
        '-o',
        file,
      )
    const input = existsSync(cached) ? cached : file
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(input, { signal })) hash.update(chunk)
    if (hash.digest('hex') !== sha256) throw Error('引擎校验失败，保留原版本')
    await run('/usr/bin/tar', ['-xzf', input, '-C', temp], { signal })
    const folder = join(temp, 'llama-' + version)
    const probe = await run(join(folder, 'llama-server'), ['--version'], {
      signal,
      timeout: 15000,
      env: { HOME: temp, PATH: '/usr/bin:/bin' },
    })
    if (!(probe.stdout + probe.stderr).includes('build ' + version.slice(1))) throw Error('插件启动校验失败')
    signal.throwIfAborted()
    const pointer = join(temp, randomUUID())
    await writeFile(pointer, JSON.stringify(release), { mode: 0o600 })
    // Never replace a running server's libraries. Only publish complete versions.
    const lock = join(root, '.activate')
    await mkdir(lock)
    try {
      if (engineInfo().version !== current.version) throw Error('引擎已在其他窗口更新，请刷新')
      const dest = join(root, version)
      if (existsSync(dest)) await rename(dest, join(temp, 'previous'))
      await rename(folder, dest)
      await rename(pointer, active)
    } finally {
      await rm(lock, { recursive: true, force: true })
    }
    return engineInfo()
  } finally {
    await rm(temp, { recursive: true, force: true })
  }
}
