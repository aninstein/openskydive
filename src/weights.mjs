// Immutable upstream revisions. Only data files are installed, never remote code.
import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, readFileSync, statSync } from 'node:fs'
import { mkdir, rename, rm, statfs, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { homedir } from 'node:os'
import { pipeline } from 'node:stream/promises'
import entries from './weights.json' with { type: 'json' }

const root = join(homedir(), 'Library/Application Support/OpenSkydive/Weights')
export const weights = entries.map(({ files, ...info }) => ({ ...info, weightsOnly: true, vision: true }))
const extra = new Map()
export const weightInfo = (id) => entries.find((e) => e.id === id) ?? extra.get(id)

// Extra manifests are data only. Neither paths, URLs nor runtime arguments come from the feed.
export function parseWeights(id, spec) {
  const valid = /^[a-z0-9][a-z0-9_.-]{0,79}$/.test(id)
  if (
    !valid ||
    !spec ||
    typeof spec.repo !== 'string' ||
    typeof spec.revision !== 'string' ||
    !/^[\w-]+\/[\w-][\w.-]*$/.test(spec.repo) ||
    !/^[0-9a-f]{40}$/.test(spec.revision) ||
    !Array.isArray(spec.files) ||
    !spec.files.length ||
    spec.files.length > 32 ||
    (spec.adapter !== undefined && !['swooplet-v1', 'gguf-vl'].includes(spec.adapter))
  )
    throw Error('权重清单无效')
  const names = new Set()
  for (const file of spec.files) {
    if (!Array.isArray(file) || file.length !== 3) throw Error('文件描述无效')
    const [name, size, digest] = file
    if (
      typeof name !== 'string' ||
      !/^[a-zA-Z0-9][\w.-]{0,150}\.(gguf|safetensors|txt|md|json)$/i.test(name) ||
      names.has(name.toLowerCase()) ||
      !Number.isSafeInteger(size) ||
      size < 1 ||
      size > 128 * 1024 ** 3 ||
      typeof digest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(digest)
    )
      throw Error('文件清单无效')
    names.add(name.toLowerCase())
  }
  const files = [...names].filter((name) => name.endsWith('.gguf'))
  if (spec.adapter && (files.length !== 2 || files.filter((n) => n.includes('mmproj')).length !== 1))
    throw Error('缺少视觉投影文件')
  return { id, repo: spec.repo, revision: spec.revision, files: spec.files, adapter: spec.adapter }
}
export function registerWeights(entry) {
  extra.set(entry.id, entry)
}
export function weightPath(id) {
  const entry = weightInfo(id)
  if (!entry) throw Error('未知模型')
  return join(root, entry.id, entry.revision)
}

export function installed(entry, path = weightPath(entry.id)) {
  try {
    return (
      readFileSync(join(path, '.complete'), 'utf8') === entry.revision &&
      entry.files.every(([name, size]) => statSync(join(path, name)).size === size)
    )
  } catch {
    return false
  }
}

async function hashFile(path, size, hash, signal) {
  const sum = createHash(hash.length === 64 ? 'sha256' : 'sha1')
  if (hash.length === 40) sum.update('blob ' + size + '\0')
  let total = 0
  for await (const chunk of createReadStream(path, { signal })) {
    sum.update(chunk)
    total += chunk.length
  }
  if (total !== size || sum.digest('hex') !== hash)
    throw Object.assign(Error('权重文件校验失败'), { code: 'BAD_DIGEST' })
}

export async function downloadWeights(
  entry,
  signal,
  notify = () => {},
  path = weightPath(entry.id),
  request = fetch,
) {
  if (installed(entry, path)) return
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const stage = path + '.' + randomUUID()
  const total = entry.files.reduce((sum, f) => sum + f[1], 0)
  const disk = await statfs(dirname(path))
  if (disk.bavail * disk.bsize < total) throw Error('可用磁盘空间不足')
  let bytes = 0,
    pct = -1
  try {
    for (const [name, size, hash] of entry.files) {
      signal.throwIfAborted()
      const dest = join(stage, name)
      await mkdir(dirname(dest), { recursive: true, mode: 0o700 })
      const url = 'https://huggingface.co/' + entry.repo + '/resolve/' + entry.revision + '/' + name
      const res = await request(url, { signal, headers: { 'Accept-Encoding': 'identity' } })
      if (!res.ok || !res.body) throw Error('权重下载失败 HTTP ' + res.status)
      let count = 0
      await pipeline(
        res.body,
        async function* (chunks) {
          for await (const data of chunks) {
            count += data.length
            if (count > size) throw Error('文件大小超过清单')
            bytes += data.length
            const n = Math.floor((100 * bytes) / total)
            if (n !== pct) notify('下载 ' + entry.name + ' · ' + (pct = n) + '%')
            yield data
          }
        },
        createWriteStream(dest, { mode: 0o600, flags: 'wx' }),
        { signal },
      )
      notify('校验 ' + name)
      await hashFile(dest, size, hash, signal)
    }
    await writeFile(join(stage, '.complete'), entry.revision, { mode: 0o600 })
    signal.throwIfAborted()
    if (installed(entry, path)) return
    try {
      await rename(stage, path)
    } catch (error) {
      if (installed(entry, path)) return
      if (!['EEXIST', 'ENOTEMPTY'].includes(error.code)) throw error
      // A broken installation can be repaired only after the new copy has verified.
      const backup = stage + '.old'
      await rename(path, backup)
      try {
        await rename(stage, path)
      } catch (failure) {
        await rename(backup, path)
        throw failure
      }
      await rm(backup, { recursive: true, force: true })
    }
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

export async function verifyWeights(entry, signal, notify = () => {}, path = weightPath(entry.id)) {
  try {
    for (const [name, size, hash] of entry.files) {
      notify('校验 ' + name)
      await hashFile(join(path, name), size, hash, signal)
    }
  } catch (error) {
    if (error.code === 'BAD_DIGEST') await rm(join(path, '.complete'), { force: true })
    throw error
  }
}

export async function removeWeights(id) {
  await rm(weightPath(id), { recursive: true, force: true })
}
