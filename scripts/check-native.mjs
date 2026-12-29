import { checkLibrary, checkPayload } from './navigation-library.mjs'
import { execFileSync as exec } from 'node:child_process'
import { accessSync, constants, existsSync, readFileSync } from 'node:fs'
import pkg from '../package.json' with { type: 'json' }

checkLibrary()
checkPayload('src')
const app = 'bin/compat/OpenSkydive.app'
for (const path of [app, 'bin/compat/openskydive-audio']) {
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

// A previously built universal helper can still pass codesign and version checks.
const host = readFileSync(app + '/Contents/MacOS/OpenSkydive')
if (existsSync(app + '/Contents/PlugIns') || !host.includes('io.github.aninstein.openskydive.realtime') || !host.includes('wss://api.openai.com/v1/realtime') ||
    !host.includes('openskydive')) {
  throw Error('Rebuild the standalone helper before packaging')
}

// A locally signed development build must never be staged as a release.
for (const marker of ['--self-test','--fixture','NativeSelfTest.swift','display crop mapping','display layout routing','Input ownership: ','voice command test','test.opensky.fixture']) {
  if (host.includes(marker)) throw Error('Test code in product helper: '+marker)
}
checkPayload(app)
