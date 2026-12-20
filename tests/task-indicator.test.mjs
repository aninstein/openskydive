import { test } from 'node:test'
import assert from 'node:assert/strict'
import { withTaskIndicator } from '../src/bridge.mjs'
import { BrowserRun } from '../src/browser.mjs'

function display() {
  const { promise: closed, resolve } = Promise.withResolvers()
  const calls = []
  return {
    calls,
    closed,
    resolve,
    send: async (request) => {
      calls.push(request)
    },
    stop: async () => {
      calls.push('stop')
      resolve()
    },
  }
}

test('read-only work uses a display-only request and releases it on error', async () => {
  const helper = display()
  const run = withTaskIndicator(
    'listen',
    new AbortController().signal,
    async () => {
      assert.deepEqual(helper.calls, [{ op: 'indicator', mode: 'listen' }])
      throw Error('audio stopped')
    },
    () => helper,
  )
  await assert.rejects(run, /audio stopped/)
  assert.equal(helper.calls.at(-1), 'stop')
})

test('closing the native panel cancels the attached work without starting another session', async () => {
  const helper = display()
  await withTaskIndicator(
    'plan',
    new AbortController().signal,
    async (signal) => {
      assert.equal(signal.aborted, false)
      helper.resolve()
      await helper.closed
      assert.equal(signal.aborted, true)
    },
    () => helper,
  )
  assert.equal(helper.calls.length, 2)
  await assert.rejects(
    withTaskIndicator(
      'plan',
      AbortSignal.abort(),
      () => assert.fail(),
      () => assert.fail(),
    ),
    { name: 'AbortError' },
  )
})

test('visible web reading opens no input channel and does not disclose URLs to its indicator', async () => {
  const helper = display()
  helper.send = async (request) => {
    helper.calls.push(request)
    throw Error('cancel before launch')
  }
  const run = new BrowserRun({ makeBridge: () => helper })
  await assert.rejects(
    run.call({ url: 'https://example.org/subpage' }, new AbortController().signal),
    /cancel before launch/,
  )
  await run.close()
  assert.deepEqual(helper.calls, [{ op: 'indicator', mode: 'read' }, 'stop'])
})

test('one indicator covers loading, learning and work until final verification', async () => {
  const helper = display()
  const result = await withTaskIndicator(
    'model',
    new AbortController().signal,
    async (_active, phase) => {
      for (const name of ['analyze', 'learn', 'execute', 'review']) await phase(name)
      return 'done'
    },
    () => helper,
  )
  assert.equal(result, 'done')
  assert.deepEqual(helper.calls, [
    { op: 'indicator', mode: 'model' },
    ...['analyze', 'learn', 'execute', 'review'].map((mode) => ({ op: 'phase', mode })),
    'stop',
  ])
})
