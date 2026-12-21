import { engineBinary } from './engine-plugins.mjs'
import { weightInfo, weightPath, installed } from './weights.mjs'
import { groundingPrompt, pointAction } from './grounding.mjs'
// Use the same installed weights and the inference binary shipped in the
// pinned runtime. Small contact sheets should not be upsampled to 1024 tokens.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { directory, freePort, modelDir, withModel } from './ollama.mjs'
import { visionLayers } from './model-store.mjs'
import { checkModel, selectedModel } from './models.mjs'

export function completion({ messages, format, options }) {
  return {
    messages: messages.map(({ role, content, images }) => ({
      role,
      content: images?.length
        ? [
            ...images.map((png) => ({
              type: 'image_url',
              image_url: { url: 'data:image/png;base64,' + png },
            })),
            { type: 'text', text: content },
          ]
        : content,
    })),
    response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: format } },
    temperature: 0,
    max_tokens: options.num_predict,
  }
}

export function withPlanner(signal, work, model = selectedModel()) {
  return weightInfo(model)?.adapter ? withVisualModel(signal, work, model) : withModel(signal, work)
}

export async function withVisualModel(signal, work, model = selectedModel()) {
  signal.throwIfAborted()
  checkModel(model)
  const plugin = weightInfo(model)
  if (plugin?.adapter) {
    if (!installed(plugin)) throw Error('视觉权重不完整')
    const paths = plugin.files.map(([name]) => name).filter((n) => /\.gguf$/i.test(n))
    const pair = [paths.find((n) => !/mmproj/i.test(n)), paths.find((n) => /mmproj/i.test(n))]
    return serve(
      signal,
      work,
      model,
      engineBinary(),
      pair.map((n) => join(weightPath(model), n)),
      plugin.adapter,
    )
  }
  const bin = join(directory, 'llama-server')
  if (!/^qwen3-vl:(2|4|8)b-instruct$/.test(model) || !existsSync(bin)) return withModel(signal, work)
  let files
  try {
    files = visionLayers(modelDir, model)
  } catch {
    return withModel(signal, work)
  }
  return serve(signal, work, model, bin, files)
}

async function serve(signal, work, model, bin, files, adapter) {
  const port = String(await freePort())
  const key = randomUUID()
  const host = 'http://127.0.0.1:' + port
  const headers = { Authorization: 'Bearer ' + key, 'Content-Type': 'application/json' }
  const proc = spawn(
    bin,
    [
      '--offline',
      '--no-webui',
      '--host',
      '127.0.0.1',
      '--port',
      port,
      '-np',
      '1',
      '-c',
      '4096',
      '-m',
      files[0],
      '--mmproj',
      files[1],
      '--image-min-tokens',
      '64',
      '--image-max-tokens',
      adapter === 'swooplet-v1' ? '600' : '1280',
    ],
    { cwd: dirname(bin), stdio: 'ignore', env: { PATH: '/usr/bin:/bin', HOME: dirname(bin), LLAMA_API_KEY: key } },
  )
  let exited = false
  const closed = new Promise((resolve) => {
    proc.on('error', () => {
      exited = true
    })
    proc.once('close', () => {
      exited = true
      resolve()
    })
  })
  async function api(path, body, turn) {
    const active = turn ? AbortSignal.any([signal, turn]) : signal
    active.throwIfAborted()
    if (exited || body.model !== model) throw Error('本地视觉模型不可用')
    if (path === 'generate' && body.prompt === '') return Response.json({ done: true })
    if (adapter === 'swooplet-v1') throw Error('此模型仅支持桌面视觉定位')
    if (path !== 'chat' || (body.stream && !adapter) || !body.format)
      throw Error('Expected structured visual request')
    const res = await fetch(host + '/v1/chat/completions', {
      method: 'POST',
      headers,
      signal: active,
      redirect: 'error',
      body: JSON.stringify(completion(body)),
    })
    if (!res.ok) throw Error('本地视觉推理失败 HTTP ' + res.status)
    const { choices } = await res.json()
    return Response.json({ message: choices[0].message, done: true })
  }
  if (adapter === 'swooplet-v1') {
    let marker
    api.ground = async (goal, state, turn) => {
      const active = turn ? AbortSignal.any([signal, turn]) : signal
      const options = { headers, signal: active, redirect: 'error' }
      if (!marker) {
        const props = await fetch(host + '/props', options)
        if (!props.ok) throw Error('无法读取视觉插件信息')
        marker = (await props.json()).media_marker || '<__media__>'
      }
      const res = await fetch(host + '/completion', {
        ...options,
        method: 'POST',
        body: JSON.stringify(groundingPrompt(goal, marker, state.jpeg)),
      })
      if (!res.ok) throw Error('视觉定位失败 HTTP ' + res.status)
      const { content, timings } = await res.json()
      return { action: pointAction(content, state), timings }
    }
  }
  try {
    for (let i = 0; !exited && i < (adapter ? 375 : 100); i++) {
      signal.throwIfAborted()
      const res = await fetch(host + '/v1/models', {
        signal: AbortSignal.any([signal, AbortSignal.timeout(400)]),
        headers,
        redirect: 'error',
      }).catch(() => null)
      if (res?.ok && (await res.json()).data?.length && !exited) return await work(api)
      await sleep(80, undefined, { signal })
    }
  } finally {
    proc.kill()
    const timer = setTimeout(() => proc.kill('SIGKILL'), 3000)
    await closed
    clearTimeout(timer)
  }
  if (adapter) throw Error('本地推理插件启动失败，请检查或更新引擎')
  // Only startup may fall back. Never repeat work that may have sent input.
  return withModel(signal, work)
}
