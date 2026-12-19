import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const binary = fileURLToPath(new URL('../bin/compat/openskydive-embed', import.meta.url))

// One local encoder per active store, never a network listener. An idle
// helper must not keep a one-shot CLI alive or hold model RAM indefinitely.
export class EmbeddingClient {
  queue = Promise.resolve()
  call(language, texts, signal) {
    const job = this.queue.then(() => this.request(language, texts, signal))
    this.queue = job.then(
      () => {},
      () => {},
    )
    return job
  }
  open() {
    const proc = (this.child = spawn(binary, [], { stdio: ['pipe', 'pipe', 'ignore'] }))
    const fail = () => {
      if (this.child === proc) this.close()
    }
    proc.on('error', fail).once('close', fail)
    proc.stdin.on('error', fail)
    createInterface({ input: proc.stdout }).on('line', (line) => {
      if (this.child === proc) this.pending?.resolve(line)
    })
    return proc
  }
  close() {
    clearTimeout(this.idle)
    const proc = this.child
    this.child = undefined
    this.pending?.reject(Error('Embedding helper unavailable'))
    proc?.kill()
  }
  async request(language, texts, signal) {
    signal?.throwIfAborted()
    clearTimeout(this.idle)
    const proc = this.child ?? this.open()
    const pending = (this.pending = Promise.withResolvers())
    const cancel = () => this.close()
    const timeout = setTimeout(cancel, 1800)
    signal?.addEventListener('abort', cancel, { once: true })
    try {
      proc.stdin.write(JSON.stringify({ language, texts }) + '\n')
      const { revision, words, dimension, vectors } = JSON.parse(await pending.promise)
      if (
        !Number.isInteger(revision) ||
        !Number.isInteger(dimension) ||
        dimension < 1 ||
        dimension > 4096 ||
        vectors?.length !== texts.length
      )
        throw Error('No local sentence model')
      return {
        model: ['nl-v2', language, revision, words, dimension].join('/'),
        vectors: vectors.map((str) => {
          const b = Buffer.from(str, 'base64')
          return b.length === 4 * dimension ? b : null
        }),
      }
    } finally {
      this.pending = undefined
      clearTimeout(timeout)
      signal?.removeEventListener('abort', cancel)
      if (proc === this.child) {
        proc.unref()
        proc.stdout.unref()
        proc.stdin.unref()
        this.idle = setTimeout(cancel, 15000).unref()
      }
    }
  }
}
