import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { frames, palettes, shape, vector } from '../brand/canopy.mjs'

test('native, web and README marks use the same three panels and single dot', () => {
  for (const theme of Object.keys(palettes)) {
    const svg = vector(theme)
    assert.equal(svg, readFileSync(new URL('../brand/' + theme + '.svg', import.meta.url), 'utf8'))
    assert.equal(svg.match(/<path /g).length, 3)
    assert.equal(svg.match(/<circle /g).length, 1)
    assert.doesNotMatch(svg, /stroke=|NaN/)
  }
})

test('the motion loop closes and the dot remains in the icon bounds', () => {
  assert.deepEqual(shape(0), shape(1))
  assert.notDeepEqual(shape(0), shape(0.43))
  for (const { d, dot } of frames) {
    assert.equal(d.length, 3)
    assert.ok(dot.r > 0 && dot.cy + dot.r <= 105)
    assert.ok(dot.cx > dot.r && dot.cx + dot.r <= 105)
  }
})
