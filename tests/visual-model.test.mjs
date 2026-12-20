import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completion } from '../src/visual-model.mjs'
import { literalTarget } from '../src/visual-locator.mjs'

test('local image transport preserves text and the output constraint, including the generation cap', () => {
  const format = { type: 'object', properties: { ids: { type: 'array' } } }
  const messages = [
    { role: 'system', content: 'read only' },
    { role: 'user', content: 'target', images: ['AA=='] },
  ]
  const body = completion({ messages, format, options: { num_predict: 111 } })
  assert.equal(body.messages[1].content[0].image_url.url, 'data:image/png;base64,AA==')
  assert.equal(body.messages[1].content[1].text, 'target')
  assert.deepEqual(body.messages[0], messages[0])
  assert.deepEqual(body.response_format.json_schema.schema, format)
  assert.equal(body.max_tokens, 111)
})
test('literal text resolution refuses duplicates and keeps case', () => {
  const item = { l: 1, r: 9, t: 3, b: 10, n: 1 }
  const label = { point: [4, 5], text: 'R' }
  assert.equal(literalTarget([label], [item], 'R'), item)
  assert.equal(literalTarget([label, label], [item], 'R'), undefined)
  assert.equal(literalTarget([label], [item], 'r'), undefined)
  assert.equal(literalTarget([label], [item, item], 'R'), undefined)
})
