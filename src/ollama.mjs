import { weightInfo, installed } from './weights.mjs'
import {engineInfo} from './engine-plugins.mjs'
import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { mkdir, mkdtemp, rename, rm } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { promisify } from 'node:util'

import { fileURLToPath } from 'node:url'
import {complete,importModel,removeModel} from './model-store.mjs'
import { market,checkModel, defaultModel, selectedModel } from './models.mjs'

const version = '0.40.23'
const digest = 'db9a87f4340ab65a2231d728f15a44cb63532c6882994dc3bdb16469e53093ed'
// Reuse an already installed, matching Spacedive runtime without a second download.
const previous = join(homedir(), 'Library/Caches/dsh-spacedive')
const bundled = import.meta.url.endsWith('/Contents/Resources/src/ollama.mjs')
const resources=fileURLToPath(new URL('../',import.meta.url))
const cache = existsSync(join(previous, 'ollama-' + version, 'ollama'))
  ? previous : join(homedir(), 'Library/Caches/dsh-openskydive')
export const directory = join(bundled && existsSync(join(resources,'ollama-'+version)) ? resources : cache, 'ollama-' + version)
const binary = join(directory, 'ollama')
export const modelDir = join(cache, 'models')
export const model = defaultModel // Reproducible Orbit Lab demo.
export function ready(id = selectedModel()) {
  checkModel(id)
  const entry=weightInfo(id)
  if(entry?.adapter) return installed(entry) && engineInfo().installed
  return existsSync(binary) && complete(modelDir,id)
}

async function install(signal) {
  if (existsSync(binary)) return
  await mkdir(cache, { recursive: true, mode: 0o700 })
  const tmp = await mkdtemp(join(cache, 'download-'))
  const archive = join(tmp, 'ollama.tgz')
  const run = promisify(execFile)
  try {
    const url = 'https://github.com/ollama/ollama/releases/download/v' + version + '/ollama-darwin.tgz'
    await run('/usr/bin/curl', ['-q', '--proto', '=https', '-fsSL', '--retry', '2', '-o', archive, url], { signal })
    const hash = createHash('sha256')
    for await (const bytes of createReadStream(archive, { signal })) hash.update(bytes)
    if (hash.digest('hex') !== digest) throw new Error('Ollama 下载校验失败')
    await run('/usr/bin/tar', ['-xzf', archive, '-C', tmp], { signal })
    await rm(archive)
    await rename(tmp, directory)
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
}

export async function freePort() {
  const server = createServer()
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise(resolve => server.close(resolve))
  return port
}

// Isolate the cache from the user's Ollama, never attach to a configured remote server.
// Keep one server alive across streamed responses, but never spawn a model
// process for a verified label-only replay. Join it on cancellation as well.
export async function withLazyModel(signal, work, start = withModel) {
  signal.throwIfAborted()
  let running
  const ready = Promise.withResolvers()
  const done = Promise.withResolvers()
  async function request(...args) {
    signal.throwIfAborted()
    running ??= start(signal, api => {
      ready.resolve(api)
      return done.promise
    }).catch(ready.reject)
    const api = await ready.promise
    return api(...args)
  }
  try { return await work(request) }
  finally {
    done.resolve()
    await running
  }
}

export async function withModel(signal, work) {
  signal.throwIfAborted()
  const host = '127.0.0.1:' + await freePort()
  const proc = spawn(binary, ['serve'], {
    cwd: directory, stdio: 'ignore',
    env: { HOME: cache, PATH: '/usr/bin:/bin', OLLAMA_HOST: host, OLLAMA_MODELS: modelDir, OLLAMA_NO_CLOUD: '1' }
  })
  let exited = false
  const closed = new Promise(resolve => {
    proc.on('error', () => { exited = true })
    proc.once('close', () => { exited = true; resolve() })
  })
  async function api(path, body, turn) {
    signal.throwIfAborted()
    if (exited) throw new Error('本地推理进程已退出')
    const res = await fetch('http://' + host + '/api/' + path, {
      signal: turn ? AbortSignal.any([signal,turn]) : signal, redirect: 'error', method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    })
    if (!res.ok) throw new Error('本地推理请求失败 HTTP ' + res.status)
    return res
  }
  try {
    for (let i = 0; ; i++) {
      try {
        if ((await (await api('version')).json()).version === version) break
      } catch (e) {
        if (exited || i >= 149) throw e
      }
      if (i >= 149) throw new Error('本地推理启动超时')
      await sleep(160, undefined, { signal })
    }
    return await work(api)
  } finally {
    proc.kill()
    const timer = setTimeout(() => proc.kill('SIGKILL'), 3000)
    await closed
    clearTimeout(timer)
  }
}

export async function* lines(response) {
  let buffer = ''
  for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
    buffer += chunk
    const rows = buffer.split('\n')
    buffer = rows.pop()
    for (const row of rows) if (row.trim()) yield JSON.parse(row)
    if (buffer.length > 1048576) throw new Error('模型输出过长')
  }
  if (buffer.trim()) yield JSON.parse(buffer)
}

export async function prepare(signal, progress = () => {}, model = selectedModel()) {
  checkModel(model)
  if(weightInfo(model)?.adapter){
    const {manageModel}=await import('./model-manager.mjs')
    if(!ready(model))await manageModel('pull',model,signal,status=>progress({status}))
    return {ready:ready(model),model}
  }
  await mkdir(cache,{recursive:true,mode:0o700})
  await install(signal)
  if(!ready(model)){
    const sources = ['OpenSkydive', 'dsh-spacedive', 'dsh-openskydive']
      .map(name => join(homedir(), 'Library/Caches', name, 'models'))
    for (const source of [...sources, join(resources, 'seed')]) {
      if(source===modelDir || !complete(source,model))continue
      try {await importModel(source,modelDir,model,signal,status=>progress({status}));break}
      catch(error){signal.throwIfAborted();if(source===join(resources,'seed'))throw error}
    }
  }
  if (!ready(model)) await withModel(signal, async api => {
    const response = await api('pull', { model, stream: true })
    for await (const update of lines(response)) {
      if (update.error) throw new Error(update.error)
      progress(update)
    }
  })
  if (!ready(model)) throw new Error('模型未下载完成，请重试')
  return { ready: true, model }
}

export async function verifyModel(signal,id,notify){
  await importModel(modelDir,modelDir,id,signal,notify)
  await withModel(signal,async api=>{
    const out=await (await api('generate',{model:id,prompt:'Reply OK',stream:false,think:false,options:{num_predict:8}})).json()
    if(!out.done||!out.response?.trim())throw Error('模型未通过试推理')
  })
}
export async function uninstallModel(id){
  checkModel(id)
  if(!bundled)throw Error('仅管理独立应用模型')
  await removeModel(modelDir,id,market.filter(m=>!m.engine))
}
