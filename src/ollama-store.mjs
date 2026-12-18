import { readFileSync, mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import snapshot from './ollama-vision.json' with { type: 'json' }

const cache = join(homedir(), 'Library/Application Support/OpenSkydive/ollama-vision.json')
const slug = /^[a-z0-9][a-z0-9_.-]{0,99}$/i
const visible = (html) =>
  html
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

// Ollama paginates by HX requests. Without that header subsequent pages repeat page one.
export function familiesOnPage(html) {
  const result = []
  for (const [, name, body] of html.matchAll(/<a\b[^>]*href="\/library\/([^"/:]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    if (slug.test(name) && />\s*vision\s*<\/span>/i.test(body)) result.push(name)
  }
  return result
}

export function imageTags(name, html) {
  const variants = new Map()
  for (const [, model, tag, body] of html.matchAll(
    /<a\b[^>]*href="\/library\/([^"/:]+):([^"/]+)"[^>]*>([\s\S]*?)<\/a>/gi,
  )) {
    const text = visible(body)
    if (
      model !== name ||
      !slug.test(tag) ||
      /cloud/i.test(text + tag) ||
      !/\bImage(?:,\s*\w+)*\s+input\b/i.test(text)
    )
      continue
    const size = text.match(/\b\d+(?:\.\d+)?\s*[MGT]B(?:\s*-\s*\d+(?:\.\d+)?\s*[MGT]B)?\b/i)?.[0]
    if (!size) continue
    variants.set(tag, { tag, size: size.replace(/(\d)\s*([MGT]B)/gi, '$1 $2').replace(/\s*-\s*/, ' – ') })
  }
  return [...variants.values()]
}

export async function readLimited(url, signal, headers = {}, limit = 4 * 1024 * 1024) {
  const res = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    headers,
    redirect: 'error',
  })
  if (!res.ok) {
    await res.body?.cancel()
    throw Error('HTTP ' + res.status)
  }
  const chunks = []
  let size = 0
  for await (const chunk of res.body) {
    if ((size += chunk.length) > limit) throw Error('Response too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

export async function fetchVision(signal, notify = () => {}, read = readLimited) {
  const names = new Set()
  for (let page = 1; page <= 30; page++) {
    const html = await read('https://ollama.com/search?page=' + page + '&c=local&c=vision', signal, {
      'HX-Request': 'true',
    })
    const previous = names.size
    for (const name of familiesOnPage(html)) names.add(name)
    if (names.size === previous) throw Error('Invalid Ollama page')
    if (!html.includes('hx-get="/search?page=' + (page + 1) + '"')) break
    if (page === 30) throw Error('Too many pages')
  }
  const families = []
  const queue = [...names].entries()
  let done = 0
  const controller = new AbortController()
  const bounded = AbortSignal.any([signal, controller.signal])
  try {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        for (const [index, name] of queue) {
          bounded.throwIfAborted()
          const html = await read('https://ollama.com/library/' + name + '/tags', bounded)
          const variants = imageTags(name, html)
          if (variants.length) families[index] = { name, variants }
          else if (!html.includes('/library/' + name + ':')) throw Error('Invalid tags page')
          notify('核对本地视觉模型 · ' + ++done + ' / ' + names.size)
        }
      }),
    )
  } finally {
    controller.abort()
  }
  const result = families.filter(Boolean)
  if (!result.length) throw Error('Empty store')
  return { updatedAt: new Date().toISOString(), families: result }
}

function load() {
  try {
    const data = JSON.parse(readFileSync(cache, 'utf8'))
    const seen = new Set()
    if (!Number.isFinite(Date.parse(data.updatedAt)) || !Array.isArray(data.families) || !data.families.length)
      return snapshot
    for (const { name, variants } of data.families) {
      if (
        typeof name !== 'string' ||
        !slug.test(name) ||
        seen.has(name) ||
        !Array.isArray(variants) ||
        !variants.length
      )
        return snapshot
      seen.add(name)
      const tags = new Set()
      for (const { tag, size } of variants) {
        if (
          typeof tag !== 'string' ||
          !slug.test(tag) ||
          /cloud/i.test(tag) ||
          tags.has(tag) ||
          typeof size !== 'string' ||
          size.length > 48
        )
          return snapshot
        tags.add(tag)
      }
    }
    return data
  } catch {
    return snapshot
  }
}
export let store = load()
export async function refreshStore(signal, notify) {
  const data = await fetchVision(AbortSignal.any([signal, AbortSignal.timeout(90000)]), notify)
  signal.throwIfAborted()
  const temp = cache + '.' + randomUUID()
  mkdirSync(dirname(cache), { recursive: true, mode: 0o700 })
  try {
    writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx' })
    renameSync(temp, cache)
    store = data
  } finally {
    rmSync(temp, { force: true })
  }
}
export function storeModel(id) {
  const [name, tag, ...extra] = id.split(':')
  if (extra.length) return
  const variant = store.families.find((f) => f.name === name)?.variants.find((v) => v.tag === tag)
  if (variant) return { id, name: id, size: variant.size, vision: true }
}
