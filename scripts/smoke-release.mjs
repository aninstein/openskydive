import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdtempSync, rmSync, mkdirSync, readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import pkg from '../package.json' with { type: 'json' }

const out = resolve('dist/release')
const home = mkdtempSync(join(tmpdir(), 'openskydive test-'))
const env = {
  ...process.env,
  HOME: home,
  CODEX_HOME: join(home, '.codex'),
  TRAE_HOME: join(home, '.trae'),
  CLAUDE_CONFIG_DIR: join(home, '.claude'),
  DSH_HOME: join(home, '.dsh'),
  OPENSKYDIVE_SCHEDULER_DIR: join(home, 'scheduler'),
}
const options = { cwd: home, env, timeout: 120000, encoding: 'utf8' }
const run = (command, ...args) => execFileSync(command, args, options)
const { version } = pkg
const pluginRoot = join(home, 'openskydive-plugins')
const plugin = join(pluginRoot, 'plugins/openskydive')
const key = 'openskydive@openskydive-market'

async function check(binary) {
  assert.equal(run(binary, '--version').trim(), version)
  const child = spawn(binary, ['mcp','--require-source-agent'], { ...options, timeout: 30000, stdio: ['pipe', 'pipe', 'inherit'] })
  const exit = once(child, 'exit')
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let id = 0
  async function rpc(method, params = {}) {
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) + '\n')
    const { value } = await lines.next()
    assert.ok(value, 'MCP closed before ' + method)
    const reply = JSON.parse(value)
    assert.equal(reply.id, id)
    assert.ok(!reply.error && !reply.result.isError, value)
    return reply.result
  }
  try {
    assert.equal(
      (
        await rpc('initialize', {
          protocolVersion: '2025-06-18',
          capabilities: {},
          clientInfo: { name: 'smoke', version },
        })
      ).serverInfo.version,
      version,
    )
    child.stdin.write('{"jsonrpc":"2.0","method":"notifications/initialized"}\n')
    const { tools } = await rpc('tools/list')
    assert.equal(tools[0].name, 'openskydive')
    assert.ok(tools[0].inputSchema.properties.sourceAgent.enum.includes('codex'))
    const result = await rpc('tools/call', { name: 'openskydive', arguments: { op: 'status' } })
    assert.ok(result.structuredContent.macOS)
    console.log('MCP status OK', binary.slice(home.length))
    assert.ok(tools.some(tool => tool.name === 'openskydive_task'))
    const task = async (command, spec) => (await rpc('tools/call', {
      name:'openskydive_task', arguments:{command,spec,...(command==='auto'&&{sourceAgent:'codex'})},
    })).structuredContent
    const event = {source:'smoke',topic:'check',key:'build'}
    const {taskId,state} = await task('auto', {
      goal:'Wait for the build result', sources:[{type:'event',...event}],
      observation:{subscribed:true},resume:'agent',
    })
    assert.equal(state,'waiting')
    assert.equal((await task('emit',{taskId,...event,eventId:'end',data:{state:'passed'}})).matched,1)
    const {lease,outcome} = await task('claim',{taskId})
    assert.equal(outcome,'succeeded')
    assert.equal((await task('ack',{taskId,lease})).state,'delivered')
    console.log('MCP event and delivery OK', binary.slice(home.length))
  } finally {
    child.stdin.end()
    await exit
    run(binary, 'task', 'shutdown')
  }
}

try {
  execFileSync('shasum', ['-a', '256', '-c', 'SHA256SUMS'], { ...options, cwd: out })
  run(
    'npm',
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '-g',
    '--prefix',
    join(home, 'npm'),
    join(out, `openskydive-${version}.tgz`),
  )
  const cli = join(home, 'npm/bin/openskydive')
  await check(cli)
  run('tar', '-xzf', join(out, `openskydive-plugins-${version}.tar.gz`))
  await check(join(plugin, 'openskydive'))
  for (const path of [join(home, 'npm/lib/node_modules/openskydive'), join(plugin, 'runtime')]) {
    for (const item of ['OpenSkydive.app', 'openskydive-audio'])
      run('codesign', '--verify', '--deep', '--strict', join(path, 'bin/compat', item))
  }
  if (process.argv.includes('--hosts')) {
    for (const dir of [env.CODEX_HOME, env.TRAE_HOME]) mkdirSync(dir, { recursive: true })
    run('codex', 'plugin', 'marketplace', 'add', pluginRoot)
    run('codex', 'plugin', 'add', key)
    assert.match(run('codex', 'mcp', 'list'), /openskydive.*enabled/)
    await check(join(env.CODEX_HOME, 'plugins/cache/openskydive-market/openskydive', version, 'openskydive'))
    run('claude', 'plugin', 'validate', plugin)
    run('claude', 'plugin', 'marketplace', 'add', pluginRoot)
    run('claude', 'plugin', 'install', key)
    assert.match(run('claude', 'mcp', 'list'), /openskydive.*Connected/)
    console.log('Claude Code connected')
    run('traecli', 'plugin', 'install', '--type', 'local', plugin, '--yes')
    assert.match(run('traecli', 'plugin', 'validate', 'openskydive'), /1 MCP server/)
    assert.match(run('traecli', 'mcp', 'list'), /openskydive.*enabled/)
    await check(join(env.TRAE_HOME, 'plugins/cache/local/openskydive', version, 'openskydive'))
    run('dsh', 'plugin', '--profile', 'sdk', 'add', join(out, `dsh-openskydive-${version}.tgz`))
    const profile = join(env.DSH_HOME, 'profiles/sdk')
    assert.ok(
      JSON.parse(readFileSync(join(profile, 'package.json'))).dsh.profile.bundles.includes('dsh-openskydive'),
    )
    const root = join(profile, 'node_modules/dsh-openskydive')
    const meta = JSON.parse(readFileSync(join(root, 'package.json')))
    assert.equal(meta.version, version)
    const entry = await import(pathToFileURL(join(root, meta.exports['.'])))
    assert.equal(entry.name, 'dsh-openskydive')
    assert.equal(typeof entry.apply, 'function')
    await check(join(root, meta.bin.openskydive))
  }
} finally {
  rmSync(home, { recursive: true, force: true })
}
