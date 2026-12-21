import { engineInfo, manageEngine } from './engine-plugins.mjs'
import { withPlanner } from './visual-model.mjs'
import { selectedModel, selectModel } from './models.mjs'
import { ready, prepare, verifyModel } from './ollama.mjs'
import { weightInfo, installed, weightPath, downloadWeights, verifyWeights } from './weights.mjs'
import { storeModel } from './ollama-store.mjs'
import { registerStoreTag, listings, catalogWarning, defaultModel, rememberDownload } from './model-catalog.mjs'

export function choices(includeOptional = false) {
  const result = []
  const plugin = engineInfo()
  for (const { optional, unlisted, manifest, ...item } of listings) {
    const current = item.weightsOnly ? installed(weightInfo(item.id)) : ready(item.id)
    if (!current && item.id !== defaultModel && (unlisted || (optional && !includeOptional))) continue
    result.push({
      ...item,
      ready: current,
      ...(item.engine && { engineVersion: plugin.version, weightsOnly: !plugin.installed }),
      ...(item.weightsOnly && current && { path: weightPath(item.id) }),
    })
  }
  return result
}

export async function manageModel(action, id, signal, notify = () => {}, includeOptional = false) {
  let entry = choices(includeOptional).find((m) => m.id === id)
  if (!entry && action === 'pull') {
    const tag = storeModel(id)
    if (tag) {
      registerStoreTag(tag)
      entry = { ...tag, ready: ready(id) }
    }
  }
  if (!entry) throw Error('请选择列表中的模型')
  if (action === 'use') {
    if (!entry.ready || !entry.vision || entry.weightsOnly) throw Error('请先安装可运行的视觉模型')
    selectModel(id)
    return '已选择 ' + entry.name
  }
  if (!['pull', 'verify'].includes(action)) throw Error('请选择 pull、verify 或 use')
  if (action === 'verify' && !entry.ready) throw Error('模型未安装')
  const work = (active, phase) => prepareEntry(entry, action, id, active, notify, phase)
  if (process.platform !== 'darwin') return work(signal)
  const { withTaskIndicator } = await import('./bridge.mjs')
  return withTaskIndicator('prepare', signal, work)
}

async function prepareEntry(entry, action, id, signal, notify, phase) {
  if (entry.weightsOnly || entry.engine) {
    const item = { ...weightInfo(id), name: entry.name }
    if (action === 'pull' && !entry.ready) await downloadWeights(item, signal, notify)
    else await verifyWeights(item, signal, notify)
    if (action === 'pull' && !signal.aborted) rememberDownload(listings.find((m) => m.id === id))
    if (entry.engine) {
      if (action === 'pull') await manageEngine('install', signal, notify)
      else if (!engineInfo().installed) throw Error('权重已校验，请安装 llama.cpp 插件')
      notify('本机图片试推理 · ' + entry.name)
      await verifyVision(id, signal)
      return '权重校验和视觉试推理通过 · ' + entry.name
    }
    return '权重已校验 · ' + entry.name + ' · 需要独立推理适配器'
  }
  if (action === 'pull')
    await prepare(
      signal,
      (v) => notify(v.total ? '下载 ' + Math.floor((v.completed * 100) / v.total) + '%' : v.status || '准备中'),
      id,
    )
  if (action === 'pull') rememberDownload(listings.find((m) => m.id === id))
  await phase?.('model')
  notify('校验模型并试推理 · ' + entry.name)
  await verifyModel(signal, id, notify)
  return '模型校验和试推理通过 · ' + entry.name
}

export function inventory() {
  const items = choices()
  return {
    selected: selectedModel(),
    ...(catalogWarning && { catalogWarning }),
    installed: items.filter((m) => m.ready),
    available: items.filter((m) => !m.ready),
  }
}

// A private fixture, never the user's screen. Verification does not send any input.
async function verifyVision(id, signal) {
  const { PNG } = await import('pngjs')
  const width = 512,
    height = 320
  const png = new PNG({ width, height })
  png.data.fill(255)
  for (let y = 120; y < 200; y++)
    for (let x = 170; x < 342; x++) png.data.writeUInt32BE(0x0066ffff, (y * width + x) * 4)
  const jpeg = PNG.sync.write(png).toString('base64')
  const active = AbortSignal.any([signal, AbortSignal.timeout(60000)])
  return withPlanner(
    active,
    async (api) => {
      const { predict } = await import('./local.mjs')
      const action = await predict(api, 'click the blue button', { width, height, mode: 'guide', jpeg }, [], id)
      if (action.kind !== 'mark' || !(action.x >= 170 && action.x < 342 && action.y >= 120 && action.y < 200))
        throw Error('视觉试推理未命中测试按钮')
    },
    id,
  )
}
