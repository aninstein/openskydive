import { selectedModel, selectModel } from './models.mjs'
import { ready, prepare, verifyModel } from './ollama.mjs'
import { weightInfo, installed, weightPath, downloadWeights, verifyWeights } from './weights.mjs'
import { storeModel } from './ollama-store.mjs'
import { registerStoreTag, listings, catalogWarning, defaultModel, rememberDownload } from './model-catalog.mjs'

export function choices(desktop = false) {
  const result = []
  for (const { desktopOnly, unlisted, ...item } of listings) {
    const current = item.weightsOnly ? installed(weightInfo(item.id)) : ready(item.id)
    if (!current && item.id !== defaultModel && (unlisted || (desktopOnly && !desktop))) continue
    result.push({ ...item, ready: current, ...(item.weightsOnly && current && { path: weightPath(item.id) }) })
  }
  return result
}

export async function manageModel(action, id, signal, notify = () => {}, desktop = false) {
  let entry = choices(desktop).find((m) => m.id === id)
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
  const work = (active,phase) => prepareEntry(entry,action,id,active,notify,phase)
  if (process.platform !== 'darwin') return work(signal)
  const { withTaskIndicator } = await import('./bridge.mjs')
  return withTaskIndicator('prepare',signal,work)
}

async function prepareEntry(entry,action,id,signal,notify,phase) {
  if (entry.weightsOnly) {
    const item = { ...weightInfo(id), name: entry.name }
    if (action === 'pull' && !entry.ready) await downloadWeights(item, signal, notify)
    else await verifyWeights(item, signal, notify)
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
