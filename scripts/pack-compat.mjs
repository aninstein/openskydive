import { readFileSync, writeFileSync, mkdtempSync, rmSync, cpSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
const dir = mkdtempSync(join(tmpdir(), 'openskydive-compat-'))
try {
  const meta = JSON.parse(readFileSync('package.json'))
  meta.name = 'dsh-openskydive'
  delete meta.private
  delete meta.scripts
  for (const name of [
    'src',
    'skills',
    'native',
    'brand',
    'docs',
    'dist',
    'ui',
    'scripts',
    'LICENSE',
    'NOTICE.md',
    'cordis.patch.yml',
    'bin/compat/OpenSkydive.app',
    'bin/compat/openskydive-embed',
  ]) {
    cpSync(name, join(dir, name), { recursive: true })
  }
  writeFileSync(join(dir, 'package.json'), JSON.stringify(meta, null, 2))
  execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', process.cwd()], {
    cwd: dir,
    stdio: 'inherit',
  })
} finally {
  rmSync(dir, { recursive: true, force: true })
}
