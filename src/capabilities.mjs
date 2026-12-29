// An offer is scoped to a single native connection. Only expose fields this
// client understands. Absence means the pre-negotiation (explicit) protocol.
const pointer = ['click', 'doubleClick', 'rightClick', 'drag']
const modifiers = ['cmd', 'ctrl', 'alt', 'shift']
const common = (allowed, offered) => allowed.filter(v => Array.isArray(offered) && offered.includes(v))

export function negotiate(offer, mode, entry = 'local') {
  if (offer === undefined && entry === 'host')
    return Object.freeze({legacy:true, interruptWhileBusy:false})
  if (offer === undefined && entry !== 'online') return undefined
  const g = offer?.gestures
  const control = mode === 'control' && entry !== 'online'
  const explicit = entry === 'host'
  const kinds = control && g?.version === 1
    ? common(explicit ? pointer.slice(0, 3) : pointer, g.kinds) : []
  const targets = common(explicit ? ['label'] : ['label', 'point'], g?.targets)
  const mods = common(modifiers, g?.modifiers)
  const guarded = mode === 'control' && offer?.controlRevision === 1 && offer?.commandTiming === 1
  return Object.freeze({
    ...(offer?.commandTiming === 1 && {commandTiming: 1}),
    ...(offer?.pageIdentity===1 && entry!=='online' && {pageIdentity:1}),
    ...(guarded && {controlRevision: 1}),
    ...(guarded && control && offer.guidedLesson===1 && {guidedLesson:1}),
    ...(guarded && control && offer.lessonVoice===1 && {lessonVoice:1}),
    ...(guarded && control && offer.methodLesson===1 && {methodLesson:1}),
    ...(guarded && control && offer.interruptVersion===1 && {interruptVersion:1}),
    interruptWhileBusy: guarded && control && offer.interruptVersion===1 && offer.interruptWhileBusy===true,
    gestures: kinds.length && targets.length && mods.length ? Object.freeze({
      version: 1, kinds: Object.freeze(kinds), modifiers: Object.freeze(mods),
      targets: Object.freeze(targets), phasedReceipt: guarded && g.phasedReceipt === true,
    }) : null,
  })
}

export function checkGesture(caps, action) {
  if (!pointer.includes(action.kind) || action.modifiers === undefined) return
  const mods = action.modifiers
  if (!Array.isArray(mods) || new Set(mods).size !== mods.length ||
      !mods.every(m => modifiers.includes(m))) throw Error('无效的组合手势，请手动接管')
  if (!mods.length || caps === undefined || caps?.legacy === true) return
  const g = caps?.gestures
  if (g?.version !== 1 || !Array.isArray(g.kinds) || !g.kinds.includes(action.kind) ||
      !Array.isArray(g.targets) || !g.targets.includes(action.target === undefined ? 'point' : 'label') ||
      !Array.isArray(g.modifiers) || !mods.every(m => g.modifiers.includes(m))) {
    throw Error('当前入口不支持此组合手势，请手动接管')
  }
}
