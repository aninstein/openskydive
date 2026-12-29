import { test } from 'node:test'
import assert from 'node:assert/strict'
import { literalTarget } from '../src/visual-locator.mjs'

test('literal text resolution refuses duplicates and keeps case', () => {
  const item = { l: 1, r: 9, t: 3, b: 10, n: 1 }
  const label = { point: [4, 5], text: 'R' }
  assert.equal(literalTarget([label], [item], 'R'), item)
  assert.equal(literalTarget([label, label], [item], 'R'), undefined)
  assert.equal(literalTarget([label], [item], 'r'), undefined)
  assert.equal(literalTarget([label], [item, item], 'R'), undefined)
})
