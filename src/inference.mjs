// One request at a time. No conversation store, profile or assistant lifecycle.
import { withModel } from './ollama.mjs'
import { Bridge, withTaskIndicator } from './bridge.mjs'

export async function infer({ model, remote }, signal, run) {
  if (remote) {
    const bridge = new Bridge()
    try {
      return await run(
        async (instructions, prompt) =>
          (await bridge.send({ op: 'chat', instructions, prompt, remote }, signal)).content,
      )
    } finally {
      await bridge.stop()
    }
  }
  const execute = (active, phase) => withModel(active, async (api) => {
    await phase?.('analyze')
    return run(async (instructions, prompt, format) => {
      const res = await api('chat', {
        model,
        format,
        stream: false,
        think: false,
        options: { temperature: 0.15, num_ctx: 8192, num_predict: 1300 },
        messages: [
          { role: 'system', content: instructions },
          { role: 'user', content: prompt },
        ],
      })
      const part = await res.json()
      if (!part.done || part.done_reason === 'length') throw Error('incomplete')
      return part.message.content
    })
  })
  return process.platform === 'darwin' ? withTaskIndicator('model',signal,execute) : execute(signal)
}
