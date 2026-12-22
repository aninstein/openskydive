// Built-in revisions stay pinned. New data-only packages require a manifest and a
// supported adapter. Neither a binary nor an installation state comes from this feed.
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { copyFileSync, constants, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { weightInfo, parseWeights, registerWeights } from './weights.mjs'
import bundled from './model-catalog.json' with { type: 'json' }

const seed = fileURLToPath(new URL('./model-catalog.json', import.meta.url))
const folder = join(homedir(), 'Library/Application Support/OpenSkydive')
export const catalogPath = join(folder, 'model-catalog.json')
const records = join(folder, 'installed-models.json')
export const defaultModel = 'qwen3-vl:4b-instruct'
export function createCatalog() {
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  try {
    copyFileSync(seed, catalogPath, constants.COPYFILE_EXCL)
  } catch (err) {
    if (err.code !== 'EEXIST') throw err
  }
  return catalogPath
}

const ordinaryTag = /^[a-z0-9][a-z0-9_.-]*:[a-z0-9][a-z0-9_.-]*$/i
export function parseCatalog(data) {
  if (data?.version !== 1 || !Array.isArray(data.models) || data.models.length > 500)
    throw Error('模型目录版本或格式不支持')
  if (
    data.updatedAt !== undefined &&
    (typeof data.updatedAt !== 'string' || !Number.isFinite(Date.parse(data.updatedAt)))
  )
    throw Error('模型清单时间无效')
  const ids = new Set()
  return data.models.map((row) => {
    const { id, name, size, kind, bench, backend, optional = false } = row ?? {}
    const valid = (s) => typeof s === 'string' && s.trim() && s.length <= 160 && !/[\x00-\x1f]/.test(s)
    if (
      ![id, name, size].every(valid) ||
      ids.has(id) ||
      typeof optional !== 'boolean' ||
      (bench !== undefined && !valid(bench)) ||
      (backend !== undefined && !valid(backend))
    )
      throw Error('模型字段无效或 ID 重复')
    ids.add(id)
    const original = bundled.models.find((m) => m.id === id)
    if (original && original.kind !== kind) throw Error('不能改变已有模型的用途')
    const common = { id, name, size, optional, ...(row.recommended === true && { recommended: true }), ...(bench && { bench }), ...(backend && { backend }) }
    if (kind === 'weights') {
      const manifest = row.weights && !original ? parseWeights(id, row.weights) : weightInfo(id)
      if (!manifest) throw Error('缺少对应的权重校验清单')
      return {
        ...common,
        vision: true,
        weightsOnly: true,
        repo: manifest.repo,
        revision: manifest.revision,
        ...(manifest.adapter && { engine: 'llama.cpp', adapter: manifest.adapter, visionOnly: true }),
        ...(!original && { manifest }),
      }
    }
    if (!ordinaryTag.test(id) || !['vision', 'chat'].includes(kind)) throw Error('本机模型标识或用途无效')
    return { ...common, vision: kind === 'vision' }
  })
}

// A pinned legacy revision remains addressable for owners to verify or remove.
// Never advertise it, including when loading an older cached feed offline.
const retired = 'openskydive-9b'
const defaults = parseCatalog(bundled)
const legacy = parseCatalog({
  version: 1,
  models: [{ id: retired, name: 'OpenSkydive-9B v0.1', size: '18.84 GB', kind: 'weights' }],
})
// Remember the metadata of additional Ollama tags after successful installs.
// This file never makes a model count as installed.
function additional() {
  try {
    const items = parseCatalog(JSON.parse(readFileSync(records, 'utf8')))
    return items.filter((item) => item.id !== retired && !defaults.some((d) => d.id === item.id))
  } catch {
    return []
  }
}
const known = new Map([...legacy, ...defaults, ...additional()].map((m) => [m.id, m]))
export function rememberDownload(item) {
  if (item.id === retired || defaults.some((m) => m.id === item.id)) return
  const saved = additional().filter((m) => m.id !== item.id)
  saved.push(item)
  const models = saved.map(({ id, name, size, optional, vision, manifest }) =>
    manifest
      ? { id, name, size, kind: 'weights', weights: manifest }
      : {
          id,
          name,
          size,
          optional,
          kind: vision ? 'vision' : 'chat',
        },
  )
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  const next = records + '.' + randomUUID()
  writeFileSync(next, JSON.stringify({ version: 1, models }), { mode: 0o600, flag: 'wx' })
  renameSync(next, records)
}

export let market,
  catalog,
  listings,
  catalogWarning,
  catalogUpdatedAt = bundled.updatedAt
// Add a store tag to the runtime allowlist only when the user selects it.
export function registerStoreTag(item) {
  if (known.has(item.id)) return
  known.set(item.id, item)
  apply(listings.filter((m) => !m.unlisted))
}
let fingerprint
function apply(rows) {
  rows = rows.filter((m) => m.id !== retired)
  const shown = new Set(rows.map((m) => m.id))
  for (const row of rows) known.set(row.id, row)
  // Keep installed models usable after a delisting. Always offer the default
  // on machines without a model, even if a custom catalog omits it.
  listings = [
    ...rows,
    ...[...known.values()].filter((m) => !shown.has(m.id)).map((m) => ({ ...m, unlisted: true })),
  ]
  for (const row of listings) if (row.manifest) registerWeights(row.manifest)
  market = listings
    .filter((m) => !m.weightsOnly || m.engine)
    .map(({ manifest, ...m }) => (m.engine ? { ...m, weightsOnly: false } : m))
  catalog = market.filter((m) => m.vision)
}

export function reloadCatalog() {
  try {
    const file = statSync(catalogPath, { throwIfNoEntry: false }) ? catalogPath : seed
    const stat = statSync(file)
    const installs = statSync(records, { throwIfNoEntry: false })
    const stamp = [file, stat.ino, stat.mtimeMs, stat.ctimeMs, stat.size, installs?.ino, installs?.mtimeMs].join(
      ':',
    )
    if (stamp === fingerprint) return false
    if (!stat.isFile() || stat.size > 512 * 1024) throw Error('目录文件无效')
    const config = JSON.parse(readFileSync(file, 'utf8'))
    const rows = parseCatalog(config)
    for (const entry of additional()) known.set(entry.id, entry)
    apply(rows)
    catalogUpdatedAt = config.updatedAt ?? stat.mtime.toISOString()
    fingerprint = stamp
    catalogWarning = undefined
    return true
  } catch {
    fingerprint = undefined
    if (catalogWarning) return false
    catalogWarning = '本地模型清单无效，已保留上次可用的列表。请检查 model-catalog.json。'
    return true
  }
}
apply(defaults)
reloadCatalog()
