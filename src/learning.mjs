import { setTimeout as wait } from 'node:timers/promises'

// The native side commits the revision and closes the teaching window in one
// main-thread operation. An interrupted or superseded plan must never run.
export async function learnPlan({ request, plan, signal, topic }) {
  let state = await request({ note: topic })
  if (state?.revision === undefined) return plan()
  const deadline = performance.now() + 60000
  while (performance.now() < deadline) {
    signal.throwIfAborted()
    if (state.speaking) {
      await wait(120, undefined, { signal })
      state = await request({})
      continue
    }
    if (!Number.isSafeInteger(state.revision)) throw Error('教学已中止')
    const teaching = state.notes?.length
      ? { coordinates: '0..1000 from top left', observations: state.notes.slice(-8) }
      : undefined
    let result, failure
    try {
      result = await plan(teaching)
    } catch (error) {
      failure = error
    }
    signal.throwIfAborted()
    state = await request({ revision: state.revision })
    if (state.accepted) {
      if (failure) throw failure
      return result
    }
  }
  throw Error('教学还未完成，已停止本次执行')
}
