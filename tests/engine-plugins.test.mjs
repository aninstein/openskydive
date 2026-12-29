import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pointAction } from '../src/grounding.mjs'

test('grounding maps normalized centers, never executes instructions or a sequence', () => {
  const frame = { width: 1600, height: 900, mode: 'guide' }
  assert.deepEqual(pointAction('click 500 500', frame), { kind: 'mark', x: 800, y: 450 })
  assert.deepEqual(pointAction('double 999 999', { ...frame, mode: 'control' }), {
    kind: 'doubleClick',
    x: 1599,
    y: 899,
  })
  for (const text of ['type secret', 'click 111 222\nkey enter', 'click 1000 001', 'show 001', 'wait'])
    assert.equal(pointAction(text, frame).kind, 'blocked')
  assert.equal(pointAction('click 111 111', { ...frame, mode: 'read' }).kind, 'blocked')
})
