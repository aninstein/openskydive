// Use the same installed weights and the inference binary shipped in the
// pinned runtime. Small contact sheets should not be upsampled to 1024 tokens.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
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

export async function withVisualModel(signal, work, model = selectedModel()) {
  signal.throwIfAborted()
  checkModel(model)
  const bin = join(directory, 'llama-server')
  if (!/^qwen3-vl:(2|4|8)b-instruct$/.test(model) || !existsSync(bin)) return withModel(signal, work)
  let files
  try {
    files = visionLayers(modelDir, model)
  } catch {
    return withModel(signal, work)
  }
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
      '1280',
    ],
    { cwd: directory, stdio: 'ignore', env: { PATH: '/usr/bin:/bin', HOME: directory, LLAMA_API_KEY: key } },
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
    if (path !== 'chat' || body.stream || !body.format) throw Error('Expected structured visual request')
    const res = await fetch(host + '/v1/chat/completions', {
      method: 'POST',
      headers,
      signal: active,
      redirect: 'error',
      body: JSON.stringify(completion(body)),
    })
    if (!res.ok) throw Error('本地视觉推理失败 HTTP ' + res.status)
    const { choices } = await res.json()
    return Response.json({ message: choices[0].message })
  }
  try {
    for (let i = 0; !exited && i < 100; i++) {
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
  // Only startup may fall back. Never repeat work that may have sent input.
  return withModel(signal, work)
}
