import { existsSync, readFileSync, writeFileSync, mkdirSync, renameSync, lstatSync } from 'node:fs'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomUUID } from 'node:crypto'

export const cli = fileURLToPath(new URL('./cli.mjs', import.meta.url))
const skill = fileURLToPath(new URL('../skills/openskydive/SKILL.md', import.meta.url))
export function serverConfig() {
  return { command: process.execPath, args: [cli, 'mcp'] }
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
    opencode: 'opencode.json',
    dsh: '.dsh/openskydive.patch.yml',
  }
  if (!Object.hasOwn(names, host)) throw Error('Choose --codex, --claude, --opencode or --dsh')
  const path = join(root, names[host])
  const dest = join(root, host === 'claude' ? '.claude' : '.agents', 'skills/openskydive/SKILL.md')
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
    const key = host === 'claude' ? 'mcpServers' : 'mcp'
    const entry =
      host === 'claude'
        ? { type: 'stdio', ...config }
        : { type: 'local', command: [config.command, ...config.args], enabled: true }
    const section = (data[key] ??= {})
    if (Array.isArray(data) || Array.isArray(section) || !section || typeof section !== 'object')
      throw Error('Expected object config')
    if (Object.hasOwn(section, 'openskydive') && JSON.stringify(section.openskydive) !== JSON.stringify(entry))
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
    config: path,
    skill: dest,
    server: config,
    ...(host === 'dsh' && { args: ['--profile', 'sdk', '--patch', path] }),
  }
}
