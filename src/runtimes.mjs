import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { createInterface } from 'node:readline'
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { mkdtemp, rename, rm, cp, mkdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { join, dirname, isAbsolute } from 'node:path'
import { createHash } from 'node:crypto'

const resources = fileURLToPath(new URL('../', import.meta.url))
const exec = promisify(execFile)
export async function runtime(name, destination, dir = resources) {
  const file = join(dir, 'payload', name + '.tgz')
  if (!existsSync(file)) return
  if (existsSync(destination)) return
  mkdirSync(dirname(destination), { recursive: true, mode: 0o700 })
  const stage = await mkdtemp(join(dirname(destination), '.install-'))
  try {
    await exec('/usr/bin/tar', ['-xzf', file, '-C', stage], { timeout: 180000 })
    await rename(
      join(stage, { ollama: 'ollama-0.40.23', python: 'python', dsh: 'node_modules' }[name]),
      destination,
    )
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}
export async function installRuntime(name, dir, base = resources) {
  const version = createHash('sha256')
    .update(readFileSync(join(base, 'payload', name + '.tgz')))
    .digest('hex')
    .slice(0, 16)
  const path = join(dir, 'runtime', version, name === 'dsh' ? 'node_modules' : 'python')
  await runtime(name, path, base)
  return path
}
export class PluginHost {
  constructor(dir, notify, base = resources) {
    this.root = join(dir, 'Compatibility')
    this.profile = join(this.root, 'profiles/web')
    this.previous = join(this.root, 'previous')
    this.dir = dir
    this.base = base
    this.notify = notify
    mkdirSync(this.root, { recursive: true, mode: 0o700 })
  }
  list() {
    const f = join(this.root, 'profiles/web/package.json')
    if (!existsSync(f)) return []
    return Object.entries(JSON.parse(readFileSync(f, 'utf8')).dependencies ?? {}).map(([name, version]) => ({
      name,
      version,
    }))
  }
  async init() {
    const modules = (this.modules ??= await installRuntime('dsh', this.dir, this.base))
    this.cli = join(modules, '@deepseek-ai/dsh/lib/bin.js')
    this.env = {
      HOME: this.root,
      DSH_HOME: this.root,
      LANG: 'en_US.UTF-8',
      TMPDIR: process.env.TMPDIR,
      PATH: [dirname(process.execPath), join(modules, '.bin'), '/usr/bin', '/bin', '/usr/sbin'].join(':'),
      npm_config_ignore_scripts: 'true',
      npm_config_registry: 'https://registry.npmjs.org',
    }
    this.options = { env: this.env, cwd: this.root }
  }
  async rollback() {
    if (this.child || !existsSync(this.previous)) throw Error('请先停止运行时并确认存在历史版本')
    const temp = await mkdtemp(join(this.root, '.swap-'))
    const saved = join(temp, 'saved')
    if (existsSync(this.profile)) await rename(this.profile, saved)
    try {
      await rename(this.previous, this.profile)
    } catch (err) {
      if (existsSync(saved)) await rename(saved, this.profile)
      throw err
    }
    if (existsSync(saved)) await rename(saved, this.previous)
    await rm(temp, { recursive: true, force: true })
    return this.list()
  }
  async change(spec, remove = false) {
    if (this.child) throw Error('请先停止兼容运行时')
    if (remove && !this.list().some((p) => p.name === spec)) throw Error('没有这个插件')
    const valid = /^(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*(?:@[\w.-]+)?$/i
    if (
      !valid.test(spec) &&
      !/^https:\/\/github.com\/[\w-]+\/[\w.-]+(?:#[\w.-]+)?$/.test(spec) &&
      !(isAbsolute(spec) && spec.endsWith('.tgz') && existsSync(spec))
    )
      throw Error('请输入 npm 包名、公开 GitHub 仓库或本地 tgz 路径')
    await this.init()
    await mkdir(this.profile, { recursive: true, mode: 0o700 })
    const staged = await mkdtemp(join(this.root, '.backup-'))
    try {
      await cp(this.profile, staged, { recursive: true, verbatimSymlinks: true })
      await rm(this.previous, { recursive: true, force: true })
      await rename(staged, this.previous)
    } finally {
      await rm(staged, { recursive: true, force: true })
    }
    const args = ['plugin', '--profile', 'web', remove ? 'remove' : 'add', spec]
    try {
      await exec(process.execPath, [this.cli, ...args], { ...this.options, timeout: 180000, maxBuffer: 4e6 })
    } catch (e) {
      await this.rollback()
      await rm(this.previous, { recursive: true, force: true })
      throw Error('兼容宿主拒绝安装或卸载，请检查包名、网络和所需 DSH 版本')
    }
    return this.list()
  }
  async open() {
    if (this.child) return this.link
    await this.init()
    const child = (this.child = spawn(
      process.execPath,
      [this.cli, 'web', '--host', '127.0.0.1', '--port', '0', '--no-open'],
      { ...this.options, stdio: ['ignore', 'pipe', 'pipe'] },
    ))
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.stop()
        reject(Error('启动兼容服务超时'))
      }, 60000)
      const close = () => {
        clearTimeout(timer)
        if (child === this.child) {
          this.child = null
          this.link = null
          this.notify()
        }
        reject(Error('兼容运行时无法启动，请检查插件'))
      }
      child.once('close', close)
      child.once('error', close)
      for (const input of [child.stdout, child.stderr])
        createInterface({ input }).on('line', (line) => {
          const url = line.match(/^dsh web: (http:\/\/127\.0\.0\.1:\d+\/\?token=[\w-]+)/)?.[1]
          if (url && this.child === child) {
            clearTimeout(timer)
            this.link = url
            resolve(url)
          }
        })
    })
  }
  stop() {
    const child = this.child
    if (!child) return
    child.kill('SIGTERM')
    setTimeout(() => {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    }, 5000).unref()
  }
}

export async function environment(dir, request, signal, update, base = resources) {
  const python = await installRuntime('python', dir, base)
  signal.throwIfAborted()
  const env = {
    HOME: homedir(),
    TMPDIR: process.env.TMPDIR,
    PATH: '/usr/bin:/bin:/usr/sbin',
    LANG: 'en_US.UTF-8',
    KRB5CCNAME: process.env.KRB5CCNAME,
    KRB5_CONFIG: process.env.KRB5_CONFIG,
  }
  const child = spawn(join(python, 'bin/python3'), ['-I', join(base, 'runtime/execute.py')], {
    env,
    cwd: python,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  let result = { error: '运行环境不可用，请重新安装依赖' }
  const done = new Promise((resolve) => {
    child.once('close', resolve)
    child.once('error', resolve)
  })
  const cancel = () => {
    child.kill('SIGTERM')
    setTimeout(() => {
      if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL')
    }, 12000).unref()
  }
  signal.addEventListener('abort', cancel, { once: true })
  child.stdin.on('error', () => {})
  child.stdin.end(JSON.stringify(request))
  request.secret = ''
  try {
    for await (const line of createInterface({ input: child.stdout })) {
      const event = JSON.parse(line)
      if (event.results || event.error) result = event
      else update(event)
    }
    await done
    return result
  } finally {
    signal.removeEventListener('abort', cancel)
  }
}
