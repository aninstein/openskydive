import { checkPayload } from './navigation-library.mjs'
import { writeFileSync, mkdtempSync, rmSync, cpSync, mkdirSync } from 'node:fs'
import { execFileSync as exec } from 'node:child_process'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'
import pkg from '../package.json' with { type: 'json' }
import './check-native.mjs'

// Stage only the runtime. Neither npm nor the DSH package runs lifecycle scripts.
export function pack(name, destination) {
  const dir = mkdtempSync(join(tmpdir(), 'openskydive-pack-'))
  try {
    mkdirSync(destination, { recursive: true })
    const { scripts, devDependencies, ...meta } = pkg
    for (const file of [...meta.files, 'LICENSE', 'README.md']) {
      cpSync(file, join(dir, file), { recursive: true })
    }
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ ...meta, name }, null, 2) + '\n')
    checkPayload(dir)
    const result = exec(
      'npm',
      ['pack', '--ignore-scripts', '--json', '--pack-destination', resolve(destination)],
      { cwd: dir, encoding: 'utf8' },
    )
    const [{ filename, files }] = JSON.parse(result)
    for (const binary of [
      'OpenSkydive.app/Contents/MacOS/OpenSkydive',
      'openskydive-audio',
    ]) {
      if (!files.some((f) => f.path === 'bin/compat/' + binary && f.mode & 0o111))
        throw Error('Missing executable: ' + binary)
    }
    return join(destination, filename)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

if (import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(pack('dsh-openskydive', process.cwd()))
