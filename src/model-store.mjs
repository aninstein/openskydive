import { createHash, randomUUID } from 'node:crypto'
import { createReadStream, constants, existsSync, readFileSync, statSync } from 'node:fs'
import { copyFile, mkdir, rename, rm, statfs } from 'node:fs/promises'
import { join, dirname } from 'node:path'

function manifest(dir, id) {
  const parts = id.split(':')
  if (parts.length !== 2 || parts.some((p) => !/^[a-z0-9][a-z0-9_.-]*$/i.test(p))) throw Error('模型名称无效')
  return join(dir, 'manifests/registry.ollama.ai/library', ...parts)
}
function parts(dir, id) {
  const obj = JSON.parse(readFileSync(manifest(dir, id), 'utf8'))
  if (!Array.isArray(obj.layers) || !obj.layers.length) throw Error('模型缺少权重')
  return [obj.config, ...obj.layers].map(({ digest, size, mediaType }) => {
    if (!/^sha256:[0-9a-f]{64}$/.test(digest) || !Number.isSafeInteger(size) || size < 1)
      throw Error('模型清单无效')
    return { mediaType, sha: digest.slice(7), path: join('blobs', digest.replace(':', '-')), size }
  })
}
export function complete(dir, id) {
  try {
    return parts(dir, id).every((p) => statSync(join(dir, p.path)).size === p.size)
  } catch {
    return false
  }
}
export async function importModel(from, to, id, signal, notify = () => {}) {
  const list = parts(from, id)
  const sum = list.reduce((n, p) => n + p.size, 0)
  await mkdir(join(to, 'blobs'), { recursive: true, mode: 0o700 })
  const disk = await statfs(to)
  if (from !== to && disk.bavail * disk.bsize < sum) throw Error('可用磁盘空间不足')
  let read = 0,
    percent = -1
  for (const item of list) {
    const f = join(from, item.path)
    const h = createHash('sha256')
    for await (const chunk of createReadStream(f, { signal, highWaterMark: 1 << 20 })) {
      h.update(chunk)
      read += chunk.length
      const next = Math.floor((100 * read) / sum)
      if (next !== percent) {
        percent = next
        notify('校验权重 ' + percent + '%')
      }
    }
    if (h.digest('hex') !== item.sha || statSync(f).size !== item.size) throw Error('模型摘要不匹配')
    if (from !== to) await publish(f, join(to, item.path))
  }
  if (from !== to) await publish(manifest(from, id), manifest(to, id))
}
async function publish(source, path) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 })
  const next = path + '.' + randomUUID()
  try {
    await copyFile(source, next, constants.COPYFILE_FICLONE)
    await rename(next, path)
  } finally {
    await rm(next, { force: true })
  }
}
export async function removeModel(dir, id, catalog) {
  if (!existsSync(manifest(dir, id))) return
  const current = parts(dir, id)
  const keep = new Set(
    catalog
      .filter((m) => m.id !== id && existsSync(manifest(dir, m.id)))
      .flatMap((m) => parts(dir, m.id).map((p) => p.sha)),
  )
  await rm(manifest(dir, id))
  for (const p of current) if (!keep.has(p.sha)) await rm(join(dir, p.path), { force: true })
}

// Resolve only local, digest-addressed layers from the validated Ollama manifest.
export function visionLayers(dir, id) {
  const files = parts(dir, id)
  return ['model', 'projector'].map((type) => {
    const matches = files.filter((p) => p.mediaType === 'application/vnd.ollama.image.' + type)
    if (matches.length !== 1) throw Error('缺少本机视觉模型组件')
    const path = join(dir, matches[0].path)
    if (statSync(path).size !== matches[0].size) throw Error('本机视觉模型组件不完整')
    return path
  })
}
