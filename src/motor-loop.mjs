// The pinned upstream runner owns the capture/decision loop. Only the current
// scoped native frame can authorize a dispatch, never an inference by itself.
import { formatMotorHint } from './official_motor/guidance.mjs'
import { randomUUID } from 'node:crypto'
import { activeLayer, viewKey } from './page-state.mjs'
import { motorAction } from './motor.mjs'
import { reobserve, notPosted } from './reobserve.mjs'

export function packet(f) {
  const { width, height, cursor, jpeg: image } = f
  if (
    !image ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    cursor?.length !== 2 ||
    !cursor.every(Number.isSafeInteger) ||
    cursor[0] < 0 ||
    cursor[1] < 0 ||
    cursor[0] >= width ||
    cursor[1] >= height
  )
    return
  return { width, height, cursor, image }
}
function usable(f) {
  return (
    !!f?.frame &&
    !f.interrupted &&
    !f.obsolete &&
    !f.stale &&
    !f.takeover &&
    !f.partialInput &&
    !f.observeError &&
    f.userCorrection === undefined &&
    f.dispatch !== 'unknown' &&
    f.release !== 'unknown'
  )
}

export async function driveMotor({
  api,
  send,
  initial,
  goal,
  signal,
  turn,
  trace = () => {},
  progress = () => {},
  limit = 12,
  accept,
  finish,
  hint,
  entry,
  objective = goal,
  until,
  session,
  read = {},
  record = () => {},
  model,
}) {
  const lease = (f) => JSON.stringify([f.controlRev, viewKey(f), activeLayer(f), f.windowBox])
  const scope = { bundle: initial.bundle, displayID: initial.displayID, windowID: initial.windowID }
  let state = initial,
    completed = 0,
    status,
    last,
    step = 0,
    start = performance.now()
  const stop = (reason) => {
    status = reason
    return {
      stop: true,
      retain:
        !!session &&
        reason === 'matched' &&
        same(state) &&
        usable(state) &&
        lease(initial) === lease(state) &&
        !turn?.()?.aborted,
    }
  }
  const same = (f) =>
    f.bundle === scope.bundle && f.displayID === scope.displayID && f.windowID === scope.windowID
  const refresh = (windowID = scope.windowID) =>
    reobserve(() => send({ op: 'observe', image: true, ...read }), {
      ...scope,
      windowID,
      previous: state.frame,
      signal,
      timeout: 4500,
    })
  // On a multi-display desktop the pointer may still belong to another
  // display. Enter the scoped window without clicking, then use its real cursor.
  if (
    usable(state) &&
    state.windowBox &&
    state.cursor?.length === 2 &&
    !packet(state) &&
    state.jpeg &&
    state.cursor.every(Number.isSafeInteger) &&
    scope.windowID &&
    limit > 0
  ) {
    const [x, y, w, h] = state.windowBox
    const next = await send({
      op: 'act',
      frame: state.frame,
      commandID: randomUUID(),
      image: true,
      ...read,
      pointerOnly: true,
      motorOrigin: state.cursor,
      actions: [{ kind: 'move', x: Math.floor(x + w / 2), y: Math.floor(y + h / 2) }],
    })
    if (!same(next) || next.completed !== 1) return { status: 'interrupted', state: next, completed }
    state = next
    progress(++completed, 'move')
    record({
      action: 'move',
      status: 'display-entry',
      step: 0,
      dispatchMs: Math.round(performance.now() - start),
    })
    start = performance.now()
  }
  if (!usable(state) || !packet(state) || !scope.bundle || !scope.windowID || limit <= completed)
    return { status: 'no-screen', completed, state }
  // Navigation assistance moves the pointer only. The current control
  // must remain unique after hover. The model still generates the press.
  for(let attempt=0;attempt<3;attempt++){
    const destination = entry?.(state)
    if(!destination || limit-completed<=1 || Math.hypot(destination[0]-state.cursor[0],destination[1]-state.cursor[1])<=4)break
    signal.throwIfAborted()
    if(turn?.()?.aborted)return {status:'interrupted',state,completed}
    const [x,y]=destination
    const commandID=randomUUID()
    const next=await send({op:'act',commandID,frame:state.frame,image:true,...read,
      pointerOnly:true,motorOrigin:state.cursor,actions:[{kind:'move',x,y}]})
    const event={action:'move',status:'target-entry',step:0,dispatchMs:Math.round(performance.now()-start)}
    record(event)
    if(process.env.OPENSKYDIVE_MOTOR_METRICS==='1')console.error(JSON.stringify({assist:{...event,x,y,completed:next.completed}}))
    if (notPosted(next) && next.stale && attempt<2){
      state=await refresh()
      if(!usable(state)||!same(state)||!packet(state)||!entry(state))return {status:'no-progress',state,completed}
      start=performance.now()
      continue
    }
    if(next.completed!==1 || !same(next)||!usable(next)||!packet(next))return {status:'interrupted',state:next,completed}
    progress(++completed,'move')
    state=next
    const after=entry(state)
    if(!after||after[0]!==x||after[1]!==y)return {status:'no-progress',state,completed,movementOnly:true}
    start=performance.now()
    break
  }
  let idle = 0,
    spent = false, retried = false
  const capture = () => {
    const at = hint?.(state)
    const point = at && [at[0] / state.width, at[1] / state.height]
    const centered = at && entry?.(state) && Math.hypot(at[0]-state.cursor[0],at[1]-state.cursor[1])<=4
    const directive=centered?'The pointer is on the target. Press LB once now.':goal
    const guidance = spent ? '' : formatMotorHint({ directive, point, until }, objective, [])
    return { ...packet(state), guidance, ...(retried && at && {highlight:at}) }
  }
  const response = await api.runMotor(
    {
      ...capture(),
      goal: objective,
      limit: limit - completed,
      seconds: 120,
      ...(session && { owner: [session.id, scope.bundle, scope.displayID, scope.windowID, lease(initial)] }),
    },
    async (reply) => {
      signal.throwIfAborted()
      const { chunk, inferenceMs, frames } = reply
      const elapsedMs = Math.round(performance.now() - start)
      const { action, request } = chunk
        ? motorAction(chunk, { ...state, mode: 'control' })
        : { action: { kind: 'blocked' } }
      const commandID = randomUUID()
      const event = {
        model,
        step: ++step,
        action: action.kind,
        inferenceMs,
        frames,
        cachedTokens: reply.cachedTokens ?? 0,
        elapsedMs,
        ...(action.x !== undefined && { x: action.x, y: action.y }),
        status: 'not-posted',
      }
      trace('plan', { commandID, step })
      trace.decision?.({ commandID, kind: action.kind, motor: event })
      const began = performance.now()
      try {
        if (turn?.()?.aborted) {
          event.status = 'discarded'
          trace('repair', { step, stale: true })
          state = await refresh()
          if (!usable(state) || !same(state) || !packet(state)) return stop('interrupted')
          return { ...capture(), ack: false }
        }
        const observedLease = lease(state)
        if (!chunk || action.kind === 'wait') {
          state = await refresh()
          // Affordance stall escalation. No application input has been
          // committed, so the planner can change tactics on the latest view.
          if (usable(state) && same(state) && ++idle >= 2 && !spent && !turn?.()?.aborted) {
            trace('repair', { step, stalled: true })
            return stop('no-progress')
          }
        } else {
          // macOS requires an exact AX center on a modal surface. Only
          // normalize a prediction already inside one unambiguous control.
          const layer = state.capabilities?.pageIdentity && activeLayer(state)
          if (layer && action.kind === 'click' && !action.modifiers?.length) {
            const marked = hint?.(state)
            const hits = state.controls.filter(
              (c) =>
                c.layer === layer &&
                c.box?.length === 4 &&
                (/^AX(Button|TextField|TextArea|SearchField|ComboBox|CheckBox|RadioButton|MenuItem|Option)$/.test(
                  c.role,
                ) ||
                  (c.role === 'AXStaticText' && marked && c.at?.every((v, i) => v === marked[i]))) &&
                hitsTarget(action, c),
            )
            const [button] = hits
            if (
              hits.length === 1 &&
              button.at?.length === 2 &&
              button.at.every(Number.isSafeInteger) &&
              hitsTarget({ x: button.at[0], y: button.at[1] }, button)
            ) {
              ;[action.x, action.y] = button.at
              request.motorPath[5] = button.at
              event.center = button.at
            }
          }
          if (action.kind === 'blocked' || (accept && !accept(action, state))) {
            // One new visual attempt only on a verified, still-present
            // target and only before dispatch. Never repeat an issued click.
            const at=hint?.(state)
            if(!at || retried || spent || action.kind!=='click')return stop('blocked')
            state=await refresh()
            const current=hint?.(state)
            if(!same(state)||!usable(state)||!packet(state)||!current||
              current[0]!==at[0]||current[1]!==at[1]||lease(state)!==observedLease)return stop('blocked')
            retried=true
            trace('repair',{step,stale:true})
            return {...capture(),ack:false}
          }
          idle = 0
          trace('act', { step, commandID, action: action.kind })
          const before = state
          const next = await send({
            op: 'act',
            commandID,
            frame: before.frame,
            actions: [action],
            ...read,
            ...request,
            image: true,
          })
          event.status = next.completed === 1 ? 'dispatched' : notPosted(next) ? 'not-posted' : 'unknown'
          trace('verify', {
            step,
            commandID,
            completed: next.completed,
            dispatch: next.dispatch,
            timing: next.commandID === commandID ? next.timing : undefined,
            interrupted: !!next.interrupted,
          })
          if (next.completed === 1) progress(++completed, action.kind)
          if (notPosted(next) && (next.takeover || next.stale || next.obsolete)) {
            state = await refresh()
          } else {
            state = next
            last = { before, action }
            if (
              next.completed !== 1 ||
              next.partialInput ||
              next.userCorrection !== undefined ||
              next.dispatch === 'unknown' ||
              next.release === 'unknown'
            )
              return stop('interrupted')
            // Opening a popup can obsolete the very frame returned by a click.
            // Reacquire the view, never repeat the acknowledged input.
            if (!usable(next) || next.frame === before.frame) {
              const reported =
                next.bundle === scope.bundle && next.displayID === scope.displayID && next.windowID
              state = await refresh(reported || scope.windowID)
              if (next.controlRev !== undefined && state.controlRev !== next.controlRev)
                return stop('interrupted')
              state = {
                ...state,
                completed: 1,
                dispatch: next.dispatch,
                release: next.release,
                commandRev: next.commandRev,
              }
            }
            if (state.bundle !== scope.bundle || state.displayID !== scope.displayID)
              return stop('focus-changed')
            if (action.kind !== 'move') spent = true
            const reason = finish?.(action, before, state)
            if (reason) return stop(reason)
            if (!same(state)) return stop('focus-changed')
          }
        }
        if (!usable(state) || !same(state) || !packet(state)) return stop('no-screen')
        return {
          ...capture(),
          ack: observedLease === lease(state) && (event.status === 'dispatched' || action.kind === 'wait'),
        }
      } finally {
        event.dispatchMs = Math.round(performance.now() - began)
        record(event)
        if (process.env.OPENSKYDIVE_MOTOR_METRICS === '1') console.error(JSON.stringify({ motor: event }))
        start = performance.now()
      }
    },
    signal,
    session,
  )
  return {
    status: status ?? (response.reason === 'step_limit' ? 'step-limit' : 'unverified'),
    completed,
    movementOnly: status === 'no-progress' && !spent && completed > 0,
    state,
    last,
  }
}

export function hitsTarget(action, target, tolerance = 16) {
  const box = target.axBox ?? target.box
  if (box?.length === 4) {
    const [x, y, w, h] = box
    // AXStaticText often covers the glyphs only, not the row's padding.
    const pad = (target.axRole ?? target.role) === 'AXStaticText' ? Math.min(5, h / 3) : 0
    return action.x >= x - pad && action.y >= y - pad && action.x < x + w + pad && action.y < y + h + pad
  }
  return !!target.at && Math.hypot(action.x - target.at[0], action.y - target.at[1]) <= tolerance
}

// The motor receives a short objective. If there is one exact native
// candidate, describe its location in the same coordinate space as the JPEG.
export function motorObjective(action, label) {
  const verb = {
    click: 'Left click',
    doubleClick: 'Double click',
    rightClick: 'Right click',
    key: 'Press the key',
    scroll: 'Scroll',
    drag: 'Drag',
  }[action]
  return verb + ' "' + label + '"'
}

export function matchesChord(action, label) {
  const aliases = { command: 'cmd', control: 'ctrl', option: 'alt', escape: 'esc', return: 'enter' }
  const tokens = label
    .toLowerCase()
    .replaceAll('⌘', 'cmd+')
    .replaceAll('⇧', 'shift+')
    .replaceAll('⌥', 'alt+')
    .replaceAll('⌃', 'ctrl+')
    .split(/[＋+\s]+/)
    .filter(Boolean)
    .map((t) => (Object.hasOwn(aliases, t) ? aliases[t] : t))
  const modifiers = action.modifiers ?? []
  return (
    tokens.pop() === action.key &&
    tokens.length === modifiers.length &&
    new Set(tokens).size === tokens.length &&
    tokens.every((t) => modifiers.includes(t))
  )
}
