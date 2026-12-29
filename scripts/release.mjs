import { execFileSync as exec } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  symlinkSync,
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve, basename } from 'node:path'
import pkg from '../package.json' with { type: 'json' }
import { checkPayload } from './navigation-library.mjs'
import { pack } from './pack-compat.mjs'

const { name, version, license, description } = pkg
if (process.arch !== 'arm64' || process.platform !== 'darwin')
  throw Error('Build the standalone release on Apple Silicon')
const out = resolve('dist/release')
const tmp = mkdtempSync(join(tmpdir(), 'openskydive-release-'))
const market = 'openskydive-plugins'
const root = join(tmp, market)
const path = './plugins/openskydive'
const plugin = join(root, path)
const runtime = join(plugin, 'runtime')
const sha = (file) => createHash('sha256').update(readFileSync(file)).digest('hex')
function write(file, content) {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n')
}

function buildPlugins() {
  const author = { name: 'aninstein' }
  const metadata = { name, description, author, license, version }
  const ui = {
    displayName: 'OpenSkydive',
    shortDescription: 'Native Mac controls',
    longDescription: description,
    developerName: author.name,
    category: 'Productivity',
    capabilities: ['Interactive'],
    defaultPrompt: ['Use OpenSkydive to point out a control without clicking.'],
  }
  const marketplace = 'openskydive-market'
  write(join(root, '.agents/plugins/marketplace.json'), {
    name: marketplace,
    interface: { displayName: ui.displayName },
    plugins: [
      {
        name,
        source: { source: 'local', path },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' },
        category: ui.category,
      },
    ],
  })
  write(join(root, '.claude-plugin/marketplace.json'), {
    name: marketplace,
    owner: author,
    plugins: [{ name, version, description, source: path }],
  })
  cpSync('skills', join(plugin, 'skills'), { recursive: true })
  // TRAE selects the wrong MCP loader if a second, root plugin.json is present.
  const config = {
    mcpServers: { openskydive: { type: 'stdio', command: './openskydive', args: ['mcp','--require-source-agent'], cwd: '.' } },
  }
  write(join(plugin, '.codex-plugin/plugin.json'), {
    ...metadata,
    skills: './skills/',
    mcpServers: './codex.mcp.json',
    interface: ui,
  })
  write(join(plugin, 'codex.mcp.json'), config)
  write(join(plugin, '.claude-plugin/plugin.json'), metadata)
  write(join(plugin, '.mcp.json'), {
    mcpServers: {
      openskydive: { type: 'stdio', command: '${CLAUDE_PLUGIN_ROOT}/openskydive', args: ['mcp','--require-source-agent'] },
    },
  })
  write(join(plugin, '.trae-plugin/plugin.json'), {
    ...metadata,
    skills: './skills/',
    mcp: './.mcp.json',
    interface: ui,
  })
  const launcher = join(plugin, 'openskydive')
  write(
    launcher,
    `#!/bin/sh
set -eu
here=$(dirname "$(/bin/realpath "$0")")
exec "$here/node" "$here/runtime/src/cli.mjs" "$@"
`,
  )
  chmodSync(launcher, 0o755)
}

function bundleNode() {
  const dist = 'node-v24.23.0-darwin-arm64'
  const file = resolve('bin/node', dist + '.tar.gz')
  mkdirSync(dirname(file), { recursive: true })
  if (!existsSync(file))
    exec('curl', [
      '-q',
      '-fsSL',
      '--proto',
      '=https',
      'https://nodejs.org/dist/v24.23.0/' + basename(file),
      '-o',
      file,
    ])
  if (sha(file) !== 'fceeebf57c1f4f18aa6aa92114e60e3a55fa8a31210fffac52a2886b24a957c6')
    throw Error('Invalid Node.js archive')
  exec('tar', ['-xzf', file, '-C', tmp, dist + '/bin/node', dist + '/LICENSE'])
  cpSync(join(tmp, dist, 'bin/node'), join(plugin, 'node'))
  cpSync(join(tmp, dist, 'LICENSE'), join(plugin, 'NODE-LICENSE'))
  for (const dep of Object.keys(pkg.dependencies)) {
    const dir = join('node_modules', dep)
    const expected = pkg.dependencies[dep]
    if (JSON.parse(readFileSync(join(dir, 'package.json'))).version !== expected)
      throw Error('Run npm ci before packaging')
    // The Chromium runtime does not use Playwright's project scaffolding.
    const templates = join(dir, 'lib/tools/skills/playwright-component-testing/templates')
    cpSync(dir, join(runtime, dir), {
      recursive: true,
      filter: path => dep !== 'playwright-core' || resolve(path) !== resolve(templates),
    })
  }
}

try {
  const cli = pack(name, out)
  const dsh = pack('dsh-openskydive', out)
  mkdirSync(runtime, { recursive: true })
  exec('tar', ['-xzf', cli, '-C', runtime, '--strip-components=1'])
  buildPlugins()
  bundleNode()
  checkPayload(root)
  const archive = join(out, market + '-' + version + '.tar.gz')
  exec('tar', ['-czf', archive, '-C', tmp, market], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  const formula = join(out, 'homebrew-tap/Formula/openskydive.rb')
  const source = `class Openskydive < Formula
  desc "Local Mac controls for CLI and MCP agents"
  homepage "https://github.com/aninstein/openskydive"
  url "https://github.com/aninstein/openskydive/releases/download/v${version}/${basename(archive)}"
  version "${version}"
  sha256 "${sha(archive)}"
  license "GPL-3.0-only"

  depends_on arch: :arm64
  depends_on macos: :sonoma

  def install
    libexec.install Dir["plugins/openskydive/*"]
    bin.install_symlink libexec/"openskydive"
  end

  test do
    assert_equal version.to_s, shell_output("#{bin}/openskydive --version").strip
    assert_match "macOS", shell_output("#{bin}/openskydive doctor")
  end
end
`
  // One relocatable payload for every macOS version allowed by the formula.
  const keg = join(tmp, name, version)
  mkdirSync(join(keg, 'bin'), { recursive: true })
  cpSync(plugin, join(keg, 'libexec'), { recursive: true })
  symlinkSync('../libexec/openskydive', join(keg, 'bin', name))
  write(join(keg, '.brew/openskydive.rb'), source)
  write(join(keg, 'INSTALL_RECEIPT.json'), {
    built_as_bottle: true,
    arch: 'arm64',
    runtime_dependencies: [],
    used_options: [],
    unused_options: [],
    source: { tap: 'aninstein/tap', spec: 'stable', versions: { stable: version, version_scheme: 0 } },
  })
  const bottle = join(out, `openskydive-${version}.all.bottle.tar.gz`)
  exec('tar', ['-czf', bottle, '-C', tmp, name], { env: { ...process.env, COPYFILE_DISABLE: '1' } })
  write(
    formula,
    source.replace(
      '  depends_on arch:',
      `  bottle do
    root_url "https://github.com/aninstein/openskydive/releases/download/v${version}"
    sha256 cellar: :any_skip_relocation, all: "${sha(bottle)}"
  end

  depends_on arch:`,
    ),
  )
  const standaloneFormula = join(out, 'openskydive.rb')
  cpSync(formula, standaloneFormula)
  write(
    join(out, 'SHA256SUMS'),
    [cli, dsh, archive, bottle, standaloneFormula]
      .map((file) => sha(file) + '  ' + file.slice(out.length + 1) + '\n')
      .join(''),
  )
  console.log(readFileSync(join(out, 'SHA256SUMS'), 'utf8'))
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
