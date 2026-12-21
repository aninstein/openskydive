// Resolve visible labels without granting input. Collapse OCR echoes of
// an accessibility control, but keep distinct locations with identical names.
export function visibleLabels(controls, text, dense = false) {
  const valid = (item) => Array.isArray(item.at) && item.at.length === 2 && item.at.every(Number.isFinite)
  const native = controls.filter(valid).slice(0, dense ? 100 : 80)
  const words = text
    .filter(
      (o) =>
        valid(o) &&
        !native.some((c) => c.text === o.text && Math.hypot(c.at[0] - o.at[0], c.at[1] - o.at[1]) < 14),
    )
    .slice(0, dense ? 512 : 65)
  return [...native, ...words].map(({ text, role, at, layer }, index) => ({
    id: index + 1,
    text,
    role: role || 'OCR',
    at,
    ...(dense && layer && {layer}),
  }))
}

// Only literal visible text can bypass semantic classification. Require
// a unique label and a unique component at that position.
export function literalTarget(words, options, label) {
  const hits = words.filter((o) => o.text.trim() === label.trim())
  if (hits.length !== 1) return
  const [x, y] = hits[0].point
  const found = options.filter((o) => x >= o.l && x <= o.r && y >= o.t && y <= o.b)
  if (found.length === 1 && found[0].n === 1) return found[0]
}
