import {originHelp} from './task-origin.mjs'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  lstatSync,
  realpathSync,
} from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

export const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url))
const skill = fileURLToPath(new URL('../skills/openskydive/SKILL.md', import.meta.url))
export function serverConfig() {
  // Pin a stable Homebrew path across upgrades, only for a matching keg.
  const cellar = cli.match(/^(.+)\/Cellar\/openskydive\/[^/]+\/libexec\/runtime\/src\/cli\.mjs$/)
  if (cellar) {
    const command = join(cellar[1], 'opt/openskydive/bin/openskydive')
    if (existsSync(command) && realpathSync(command) === resolve(dirname(cli), '../../openskydive'))
      return { command, args: ['mcp','--require-source-agent'] }
  }
  return { command: process.execPath, args: [cli, 'mcp','--require-source-agent'] }
}
export function dshPatch(config = serverConfig()) {
  return [
    {
      id: 'mcp-manager',
      config: { servers: { openskydive: { transport: 'stdio', enabled: true, ...config } } },
    },
  ]
}
export function install(host, cwd, dryRun = false) {
  const config = serverConfig()
  const root = resolve(cwd)
  const names = {
    codex: '.codex/config.toml',
    claude: '.mcp.json',
    trae: '.trae/mcp.json',
    opencode: 'opencode.json',
    dsh: '.dsh/openskydive.patch.yml',
  }
  if (!Object.hasOwn(names, host)) throw Error('Choose --codex, --claude, --trae, --opencode or --dsh')
  const path = join(root, names[host])
  const dest = join(
    root,
    ['trae', 'claude'].includes(host) ? '.' + host : '.agents',
    'skills/openskydive/SKILL.md',
  )
  for (const file of [path, dest]) {
    for (let p = file; p !== root; p = dirname(p)) {
      if (lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink())
        throw Error('Refusing to edit symlink: ' + p)
    }
  }
  const read = (p) => (existsSync(p) ? readFileSync(p, 'utf8') : '')
  const before = read(path)
  const instructions = read(skill)
  if (existsSync(dest) && read(dest) !== instructions) throw Error('Existing skill differs: ' + dest)
  let next
  if (host === 'codex') {
    const block =
      '[mcp_servers.openskydive]\ncommand = ' +
      JSON.stringify(config.command) +
      '\nargs = ' +
      JSON.stringify(config.args) +
      '\n'
    if (/openskydive/i.test(before) && !before.includes(block))
      throw Error('Review existing OpenSkydive TOML before merging')
    next = before.includes(block) ? before : before + (before ? '\n' : '') + block
  } else if (host === 'dsh') {
    next = JSON.stringify(dshPatch(), null, 2) + '\n'
    if (before && before !== next) throw Error('Existing DSH patch differs')
  } else {
    const data = JSON.parse(before || '{}')
    const key = host === 'opencode' ? 'mcp' : 'mcpServers'
    const entry =
      host === 'opencode'
        ? { type: 'local', command: [config.command, ...config.args], enabled: true }
        : host === 'trae'
          ? config
          : { type: 'stdio', ...config }
    const section = (data[key] ??= {})
    if (Array.isArray(data) || Array.isArray(section) || !section || typeof section !== 'object')
      throw Error('Expected object config')
    if (
      Object.hasOwn(section, 'openskydive') &&
      JSON.stringify(section.openskydive) !== JSON.stringify(entry)
    )
      throw Error('Existing OpenSkydive server differs')
    section.openskydive = entry
    next = JSON.stringify(data, null, 2) + '\n'
  }
  if (!dryRun) {
    for (const [target, content] of [
      [dest, instructions],
      [path, next],
    ]) {
      if (read(target) === content) continue
      mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
      const temp = target + '.' + randomUUID()
      writeFileSync(temp, content, { mode: 0o600, flag: 'wx' })
      renameSync(temp, target)
    }
  }
  return {
    host,
    dryRun,
    sourceAgent:originHelp,
    config: path,
    skill: dest,
    server: config,
    ...(host === 'dsh' && { args: ['--profile', 'sdk', '--patch', path] }),
  }
}
