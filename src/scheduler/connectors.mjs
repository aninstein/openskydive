import { open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { isAbsolute } from 'node:path'
import { check, keys, name, number, object } from './spec.mjs'

// Operators register fixed targets via the local CLI. Tool calls cannot supply
// hosts, paths, redirects, arbitrary headers or executable probe code.
export function connectorConfig(c) {
  keys(c, 'name type url path fields idField stateField revisionField stream resourceId')
  name(c.name)
  if (c.resourceId !== undefined) name(c.resourceId)
  if (c.type === 'http') {
    for (const url of [c.url, ...(c.stream ? [c.stream] : [])]) {
      check(typeof url === 'string' && url.length <= 2048)
      const u = new URL(url)
      check(
        !u.username &&
          !u.password &&
          !u.hash &&
          !u.search &&
          (u.protocol === 'https:' ||
            (u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname))),
        'Expected fixed HTTPS or loopback URL, no credentials or query',
      )
    }
    check(!c.path)
  } else
    check(c.type === 'file' && isAbsolute(c.path) && !c.url && !c.stream, 'Expected absolute JSON receipt path')
  for (const field of [c.idField, c.stateField, c.revisionField, ...(c.fields ?? [])]) {
    if (field !== undefined) check(/^[A-Za-z][\w-]{0,63}$/.test(field))
  }
  if (c.fields) check(Array.isArray(c.fields) && c.fields.length <= 12)
  return c
}
export function evidence(raw, c, resource) {
  check(object(raw), 'Invalid receipt')
  const id = raw[c.idField ?? 'id']
  const state = raw[c.stateField ?? 'state']
  const revision = raw[c.revisionField ?? 'revision']
  check(
    id != null &&
      String(id) === resource.id &&
      ['sha', 'project'].every((k) => !resource[k] || resource[k] === raw[k]),
    'Wrong resource identity',
  )
  if (revision != null) number(revision, 0, Number.MAX_SAFE_INTEGER)
  const fields = {}
  for (const field of c.fields ?? []) {
    const v = raw[field]
    if (typeof v === 'number' || typeof v === 'boolean' || (typeof v === 'string' && v.length <= 256))
      fields[field] = v
  }
  return { id: resource.id, state: name(state).toLowerCase(), revision, fields, at: Date.now() }
}
async function fileData(c) {
  const file = await open(c.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
  try {
    const stat = await file.stat()
    check(stat.isFile() && stat.size <= 65536, 'Invalid receipt file')
    const buf = Buffer.alloc(65537)
    const { bytesRead } = await file.read(buf)
    check(bytesRead <= 65536)
    return JSON.parse(buf.toString('utf8', 0, bytesRead))
  } finally {
    await file.close()
  }
}
export async function probe(c, resource, signal) {
  if (c.type === 'file') {
    const raw = await fileData(c)
    signal.throwIfAborted()
    return evidence(raw, c, resource)
  }
  const res = await fetch(c.url, {
    signal,
    redirect: 'manual',
    headers: { accept: 'application/json' },
    cache: 'no-store',
  })
  const retry = res.headers.get('Retry-After')
  const ms = retry ? (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : 0
  if (!res.ok) {
    await res.body?.cancel()
    throw Object.assign(Error('HTTP ' + res.status), {
      blocked: res.status < 500 && ![408, 425, 429].includes(res.status),
      retry: ms > 0 ? ms : 0,
    })
  }
  let size = 0
  const chunks = []
  for await (const part of res.body) {
    size += part.length
    check(size <= 65536, 'Oversized receipt')
    chunks.push(part)
  }
  const data = evidence(JSON.parse(Buffer.concat(chunks).toString()), c, resource)
  if (res.status === 202) {
    data.state = 'accepted'
    data.accepted = true
  }
  if (ms > 0) data.retryAfterMs = Math.min(ms, 366 * 86400000 * 1000)
  return data
}

// Optional outbound SSE. A notification only requests an authoritative GET.
// Reconnect always triggers reconciliation even when the stream cannot replay.
export async function stream(c, signal, notify) {
  let cursor = '',
    backoff = 1000
  while (!signal.aborted) {
    try {
      const headers = { accept: 'text/event-stream' }
      if (cursor) headers['last-event-id'] = cursor
      const res = await fetch(c.stream, { headers, signal, redirect: 'error' })
      if (!res.ok || !res.headers.get('content-type')?.startsWith('text/event-stream')) {
        await res.body?.cancel()
        throw Error('Unavailable')
      }
      notify(true)
      let buffer = ''
      for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
        buffer += chunk
        check(buffer.length <= 65536)
        const lines = buffer.split('\n')
        buffer = lines.pop()
        for (const line of lines) {
          if (/^id: *[a-zA-Z0-9_.-]{1,128}\r?$/.test(line)) cursor = line.slice(3).trim()
          if (line.startsWith('data:')) {
            notify(true)
            backoff = 1000
          }
        }
      }
    } catch {
      /* The polling fallback carries diagnostics. */
    }
    if (signal.aborted) return
    notify(false)
    const { setTimeout: delay } = await import('node:timers/promises')
    await delay(backoff, undefined, { signal }).catch(() => {})
    backoff = Math.min(60000, backoff * 2)
  }
}
