// These keys are for equality within one connection only. They are never
// persisted or used to resolve an action against an earlier observation.
export function pageKey(frame) {
  if (!frame || frame.pageKnown===false || frame.obsolete || frame.takeover ||
      frame.userCorrection!==undefined || frame.observeError) return
  const id=frame.pageRev ?? frame.page?.id
  const scope=frame.scope ?? (frame.bundle && (frame.windowID ?? frame.liveWindow)
    ? [frame.bundle,frame.displayID,frame.windowID ?? frame.liveWindow] : undefined)
  if (!scope || !(Number.isSafeInteger(id) && id>0 || typeof id==='string' && id.length)) return
  return JSON.stringify([scope,id])
}

export function viewKey(frame) {
  const page=pageKey(frame)
  if (page && Number.isSafeInteger(frame.viewRev) && frame.viewRev>0) return JSON.stringify([page,frame.viewRev])
}

export function compatibleFrames(a,b) {
  const key=viewKey(a)
  return !!key && key===viewKey(b) && a.sequence<b.sequence && a.captured<b.captured &&
    b.captured-a.captured<=2 && a.revision<b.revision
}

// Use capture age at arrival. Model latency must not extend the lifetime.
export function capturedAt(frame) {
  const age=frame.captureAgeMs ?? 0
  return Number.isFinite(age) && age>=0 ? performance.now()-age : -Infinity
}

export function activeLayer(state) {
  return state.controls?.find(c=>c.layer)?.layer
}

function objects(state) {
  const keys=new Map()
  for (const item of (state.controls??[]).slice(0,120)) {
    if (!item.objectKey || !item.text || !item.role || item.layer!==activeLayer(state)) continue
    const ref=JSON.stringify([item.objectKey,item.role,item.text,item.parentKey])
    keys.set(ref,keys.has(ref)?null:{role:item.role,text:item.text.slice(0,100)})
  }
  return [...keys].filter(([,value])=>value)
}

// The previous order is a historical observation, never a set of reusable IDs.
// Only unambiguous semantic matches are carried into the next local prompt.
export class PageMemory {
  observe(state) {
    const page=pageKey(state)
    if (!page || !state.frame || state.stale || state.partialInput || state.interrupted) {
      this.last=undefined
      return
    }
    const before=this.last
    if (before?.frame===state.frame && before.page===page) return before.delta
    const rows=objects(state)
    const now=performance.now()
    const current=this.last={page,frame:state.frame,rows,at:now,layer:activeLayer(state)}
    if (before?.page!==page || before.layer!==current.layer || now-before.at>8000) return
    const old=new Map(before.rows)
    const shared=rows.filter(([k])=>old.has(k))
    if(!shared.length)return
    const retained=new Set(shared.map(([k])=>k))
    const prior=before.rows.filter(([k])=>retained.has(k))
    return current.delta={
      reordered:prior.some(([k],i)=>shared[i][0]!==k),
      previousOrder:prior.slice(0,16).map(([,item])=>item),
      currentOrder:shared.slice(0,16).map(([,item])=>item),
      noLongerVisible:before.rows.length-shared.length,
    }
  }
}
