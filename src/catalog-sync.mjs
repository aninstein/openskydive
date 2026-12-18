import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'
import { readLimited } from './ollama-store.mjs'
import { catalogPath, parseCatalog, reloadCatalog, defaultModel } from './model-catalog.mjs'

export const catalogURL = 'https://raw.githubusercontent.com/aninstein/openskydive/main/src/model-catalog.json'
const apiPath = 'repos/aninstein/openskydive/contents/src/model-catalog.json?ref=main'
const limit = 512 * 1024
async function getRemote(signal) {
  try {
    return await readLimited(catalogURL, signal, { 'Cache-Control': 'no-cache' }, limit)
  } catch (error) {
    // A private repo responds 404 on raw.githubusercontent.com. Keep credentials in gh.
    if (!/^HTTP (401|403|404)$/.test(error.message)) throw error
    const binary = ['/opt/homebrew/bin/gh', '/usr/local/bin/gh'].find((p) => existsSync(p)) ?? 'gh'
    const { stdout } = await promisify(execFile)(
      binary,
      ['api', '--hostname', 'github.com', '-H', 'Accept: application/vnd.github.raw+json', apiPath],
      {
        timeout: 15000,
        signal,
        maxBuffer: limit,
        env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' },
      },
    )
    return stdout
  }
}
function replace(file, contents) {
  const temp = file + '.' + randomUUID()
  try {
    writeFileSync(temp, contents, { mode: 0o600, flag: 'wx' })
    renameSync(temp, file)
  } finally {
    rmSync(temp, { force: true })
  }
}
const local = () => (existsSync(catalogPath) ? readFileSync(catalogPath, 'utf8') : null)

export async function refreshCatalog(signal, read = getRemote) {
  try {
    const before = local()
    const body = await read(signal)
    signal.throwIfAborted()
    const data = JSON.parse(body)
    if (
      Buffer.byteLength(body) > limit ||
      !parseCatalog(data).some((m) => m.id === defaultModel) ||
      !Number.isFinite(Date.parse(data.updatedAt))
    )
      throw Error('Invalid catalog')
    if (local() !== before) return { ok: false, message: '本地清单在刷新期间发生变化，已保留编辑。' }
    if (before !== body) {
      mkdirSync(dirname(catalogPath), { recursive: true, mode: 0o700 })
      if (before !== null) replace(catalogPath + '.bak', before)
      replace(catalogPath, body)
    }
    reloadCatalog()
    return {
      ok: true,
      updatedAt: data.updatedAt,
      message: before === body ? '推荐模型已是最新。' : '已从 GitHub 更新推荐模型。',
    }
  } catch {
    return {
      ok: false,
      message: 'GitHub 清单读取或校验失败，继续使用本地列表。私有仓库需要 gh 登录并具有读取权限。',
    }
  }
}
