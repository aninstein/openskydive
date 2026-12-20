import { createServer } from 'node:http'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { openSync, fstatSync, readFileSync, closeSync, constants } from 'node:fs'
import { once } from 'node:events'
import { check, keys, name, number } from './spec.mjs'
import { task } from './client.mjs'

// Explicit loopback ingress for an operator-controlled relay. A key is scoped
// to one publisher, topic and object, never to a generic task control API.
export async function webhook(config, clock = Date.now) {
  keys(config, 'port source topic key secretFile taskId')
  number(config.port, 0, 65535)
  for (const field of ['source', 'topic', 'key']) name(config[field])
  const fd = openSync(config.secretFile, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  let secret
  try {
    const st = fstatSync(fd)
    check(
      st.uid === process.getuid() && st.isFile() && !(st.mode & 0o077) && st.size >= 32 && st.size <= 4096,
      'Expected private signing key',
    )
    secret = readFileSync(fd)
  } finally {
    closeSync(fd)
  }
  const server = createServer(
    { requestTimeout: 10000, headersTimeout: 5000, maxHeaderSize: 4096 },
    async (req, res) => {
      const respond = (status, value = {}) =>
        res
          .writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' })
          .end(JSON.stringify(value))
      try {
        if (req.method !== 'POST' || req.url !== '/event') return respond(404)
        const timestamp = req.headers['x-wake-timestamp']
        const signature = req.headers['x-wake-signature']
        if (
          !/^\d{10}$/.test(timestamp) ||
          Math.abs(clock() - Number(timestamp) * 1000) > 300000 ||
          !/^[a-f0-9]{64}$/.test(signature)
        )
          return respond(401)
        const chunks = []
        let size = 0
        for await (const part of req) {
          size += part.length
          if (size > 60000) return respond(413)
          chunks.push(part)
        }
        const bytes = Buffer.concat(chunks)
        const expected = createHmac('sha256', secret)
          .update(timestamp + '.')
          .update(bytes)
          .digest()
        if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return respond(401)
        const event = JSON.parse(bytes)
        if (['source', 'topic', 'key'].some((k) => event[k] !== config[k])) return respond(403)
        if (event.taskId !== config.taskId) return respond(403)
        let result
        try {
          result = await task('emit', event)
        } catch {
          return respond(503)
        }
        respond(200, result)
      } catch {
        respond(400)
      }
    },
  )
  server.maxConnections = 32
  server.listen(config.port, '127.0.0.1')
  await once(server, 'listening')
  return server
}
