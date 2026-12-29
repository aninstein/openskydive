// Adapted from Microsoft UFO PhotographerFacade.target_info_iou and
// merge_target_info_list (MIT, vendor/UFO-LICENSE). Our boxes are xywh.
// Preserve overlapping controls with distinct names and same-name siblings.
function overlaps(a,b){
  if(a?.length!==4 || b?.length!==4 || ![...a,...b].every(Number.isFinite) ||
     Math.min(a[2],a[3],b[2],b[3])<=0)return false
  const span=i=>Math.max(0,Math.min(a[i]+a[i+2],b[i]+b[i+2])-Math.max(a[i],b[i]))
  const area=span(0)*span(1)
  return area/(a[2]*a[3]+b[2]*b[3]-area)>.5
}

// Resolve visible labels without granting input. Collapse OCR echoes of
// an accessibility control, but keep distinct locations with identical names.
export function visibleLabels(controls, text, dense = false) {
  const valid = (item) => Array.isArray(item.at) && item.at.length === 2 && item.at.every(Number.isFinite)
  const native = controls.filter(valid).slice(0, dense ? 100 : 80)
  const words = text
    .filter(
      (o) =>
        valid(o) &&
        !native.some((c) => c.text === o.text && (Math.hypot(c.at[0]-o.at[0],c.at[1]-o.at[1])<14 || overlaps(c.box,o.box))),
    )
    .slice(0, dense ? 512 : 65)
    .map(row=>({...row,role:"OCR"}))
  return [...native, ...words].map(({ text, role, at, box, layer, selected }, index) => ({
    id: index + 1,
    text,
    role: role || 'OCR',
    at,
    ...(layer && {layer}),
    ...(!text && role && box?.length===4 && {box}),
    ...(typeof selected==='boolean' && {selected}),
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
