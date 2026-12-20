import { execFileSync as exec } from 'node:child_process'
import { accessSync, constants } from 'node:fs'
import pkg from '../package.json' with { type: 'json' }

const app = 'bin/compat/OpenSkydive.app'
for (const path of [app, 'bin/compat/openskydive-audio', 'bin/compat/openskydive-embed']) {
  const binary = path === app ? path + '/Contents/MacOS/OpenSkydive' : path
  accessSync(binary, constants.X_OK)
  exec('lipo', [binary, '-verify_arch', 'arm64', 'x86_64'])
  exec('codesign', ['--verify', '--strict', '--deep', path])
}
const version = exec(
  'plutil',
  ['-extract', 'CFBundleShortVersionString', 'raw', app + '/Contents/Info.plist'],
  { encoding: 'utf8' },
).trim()
if (version !== pkg.version) throw Error('Version mismatch. Rebuild with npm run build')
accessSync('dist/client.js')
