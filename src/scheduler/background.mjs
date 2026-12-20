import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { serverFile, root, task, installed } from './client.mjs'

const label = 'io.github.aninstein.openskydive.scheduler'
const folder = join(homedir(), 'Library/LaunchAgents')
const plist = join(folder, label + '.plist')
const escape = (value) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export function launchAgent() {
  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict>' +
    '<key>Label</key><string>' +
    label +
    '</string>' +
    '<key>ProgramArguments</key><array><string>' +
    escape(process.execPath) +
    '</string><string>' +
    escape(serverFile) +
    '</string></array>' +
    '<key>EnvironmentVariables</key><dict><key>OPENSKYDIVE_SCHEDULER_DIR</key><string>' +
    escape(root) +
    '</string>' +
    '<key>OPENSKYDIVE_KEEPALIVE</key><string>1</string></dict>' +
    '<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>15</integer>' +
    '<key>ProcessType</key><string>Background</string></dict></plist>\n'
  )
}
export async function background(command) {
  const domain = 'gui/' + process.getuid()
  const launch = (...args) => execFileSync('/bin/launchctl', args, { stdio: 'ignore' })
  const loaded = () => {
    try {
      launch('print', domain + '/' + label)
      return true
    } catch {
      return false
    }
  }
  if (command === 'status') return { configured: existsSync(plist), loaded: loaded(), database: installed() }
  if (command === 'preview') return { plist, content: launchAgent() }
  if (!['enable', 'disable'].includes(command)) throw Error('background status|preview|enable|disable')
  if (existsSync(plist) && readFileSync(plist, 'utf8') !== launchAgent())
    throw Error('Existing LaunchAgent differs. Inspect ' + plist)
  if (command === 'enable') {
    if (!existsSync(plist)) {
      mkdirSync(folder, { recursive: true, mode: 0o700 })
      writeFileSync(plist, launchAgent(), { mode: 0o600, flag: 'wx' })
    }
    if (!loaded()) {
      await task('shutdown', {}, { noStart: true }).catch((e) => {
        if (!['ECONNREFUSED', 'ENOENT'].includes(e.code)) throw e
      })
      launch('bootstrap', domain, plist)
    }
  } else {
    if (loaded()) launch('bootout', domain + '/' + label)
    rmSync(plist, { force: true })
  }
  return background('status')
}
