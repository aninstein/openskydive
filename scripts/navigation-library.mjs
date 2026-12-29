// A maintainer explicitly approves an eligible public route by digest.
// Normal builds only inspect reviewed source files, never a user's home.
import { lstatSync, readFileSync, writeFileSync, readdirSync, openSync, readSync, closeSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { fingerprint, publicPlan, validateLibrary } from '../src/navigation-library.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const encode = (value) => JSON.stringify(value, null, 2) + '\n'
export function compile(reviews) {
  const routes = []
  for (const item of reviews) {
    const { app, command, steps } = item.route
    const route = publicPlan(app, command, steps)
    const { environments, wins, reuses } = item
    const approved = { id: fingerprint(route), route, environments, wins, reuses }
    if (
      JSON.stringify(item) !== JSON.stringify(approved) ||
      ![environments, wins, reuses].every(Number.isSafeInteger) ||
      environments < 2 ||
      reuses < environments ||
      wins < environments + reuses
    )
      throw Error('Navigation evidence missing, unverified or modified')
    routes.push(route)
  }
  const unique = validateLibrary(routes).filter(
    (route) =>
      route.app === '*' ||
      !routes.some(
        (other) =>
          other.app === '*' &&
          route.command === other.command &&
          JSON.stringify(route.steps) === JSON.stringify(other.steps),
      ),
  )
  return unique.sort((a, b) => fingerprint(a).localeCompare(fingerprint(b)))
}

export function checkLibrary(base = root) {
  const path = join(base, 'src/navigation-library.json')
  const reviews = JSON.parse(readFileSync(join(base, 'resources/navigation-reviewed.json'), 'utf8'))
  if (!lstatSync(path).isFile() || readFileSync(path, 'utf8') !== encode(compile(reviews)))
    throw Error('Bundled navigation library is not the reviewed snapshot')
}

export function checkPayload(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (/^(?:tests?|fixtures?|display-test|__tests__|__pycache__|COMMAND_HUMAN)$|\.(?:test|spec)\.[cm]?[jt]s$|^(?:CommandSpeech|ContinuousFloat|NativeSelfTest|SelfTest|Fixture)\.swift$/i.test(entry.name))
      throw Error('Test material in distribution: ' + path)
    if (/\.(?:sqlite\d*|db)(?:-(?:wal|shm|journal))?$|^\.openskydive$|^liveclick-\d+\.json$/i.test(entry.name))
      throw Error('Private data in distribution: ' + path)
    if (entry.isDirectory()) checkPayload(path)
    else if (entry.isFile()) {
      const fd = openSync(path, 'r')
      const header = Buffer.alloc(16)
      try {
        readSync(fd, header)
      } finally {
        closeSync(fd)
      }
      if (header.toString() === 'SQLite format 3\0') throw Error('SQLite in distribution: ' + path)
    } else if (entry.isSymbolicLink()) throw Error('Symlink in navigation payload: ' + path)
  }
}

export async function approve(id, base = root, home) {
  const { inventory } = await import('../src/navigation-store.mjs')
  const match = inventory(home).candidates.find((c) => c.id === id && c.eligible)
  if (!match) throw Error('Not an eligible candidate')
  const { route, environments, wins, reuses } = match
  const file = join(base, 'resources/navigation-reviewed.json')
  const previous = JSON.parse(readFileSync(file, 'utf8'))
  const reviews = previous.filter(
    (item) => item.route.app !== route.app || item.route.command !== route.command,
  )
  reviews.push({ id, route, environments, wins, reuses })
  const library = compile(reviews)
  writeFileSync(file, encode(reviews))
  writeFileSync(join(base, 'src/navigation-library.json'), encode(library))
  checkLibrary(base)
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [action, id, ...extra] = process.argv.slice(2)
  if (action === 'approve' && id && !extra.length) await approve(id)
  else if (action === 'check' && !extra.length) {
    checkLibrary()
    if (id) checkPayload(id)
  } else throw Error('Expected check [PAYLOAD] or approve ID')
}
