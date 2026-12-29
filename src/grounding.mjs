import { requestedGesture, allowedAction } from './navigation-keys.mjs'
import { checkGesture } from './capabilities.mjs'

// A single-point model can supply a location, never choose a modifier.
// Only bind an explicit, unambiguous user gesture on a negotiated local path.
export function bindPoint(goal,point,state) {
  const requested=requestedGesture(goal)
  if (!requested || state.mode==='guide')return point
  if (state.mode!=='control' || !state.capabilities?.gestures?.phasedReceipt ||
      requested.kind!==point.kind || !['click','doubleClick','rightClick'].includes(point.kind) ||
      point.modifiers!==undefined || !allowedAction(goal,requested) ||
      /禁止|不要|别按|do not|don't|instead of/iu.test(goal))return {kind:'blocked'}
  const action={...point,...requested}
  try {checkGesture(state.capabilities,action)} catch {return {kind:'blocked'}}
  return action
}

// Decode exactly one pointing action. Never replay model text, key presses or multi-step programs.
export function pointAction(text, { width, height, mode }) {
  const match = /^(click|show|right|double) ([0-9]{3}) ([0-9]{3})$/.exec(text.trim())
  if (
    !match ||
    !Number.isSafeInteger(width) ||
    !Number.isSafeInteger(height) ||
    width < 1 ||
    height < 1 ||
    !['control', 'guide'].includes(mode)
  )
    return { kind: 'blocked' }
  const kind =
    mode === 'guide'
      ? 'mark'
      : { click: 'click', show: 'move', right: 'rightClick', double: 'doubleClick' }[match[1]]
  return {
    kind,
    x: Math.floor(((+match[2] + 0.5) * width) / 1000),
    y: Math.floor(((+match[3] + 0.5) * height) / 1000),
  }
}

export function groundingPrompt(goal, marker, jpeg) {
  if (!jpeg || typeof goal !== 'string' || !goal.trim()) throw Error('视觉定位需要当前截图和目标')
  const instruction = goal
    .trim()
    .replace(/^标出\s*/, 'click ')
    .replaceAll('<', '(')
    .replace(/[\r\n]/g, ' ')
  return {
    prompt: {
      prompt_string:
        '<|im_start|>system\nYou control the computer. Answer only with actions.<|im_end|>\n<|im_start|>user\n' +
        marker +
        '\nThe person said: ' +
        instruction +
        '<|im_end|>\n<|im_start|>assistant\n<think></think>',
      multimodal_data: [jpeg],
    },
    temperature: 0,
    n_predict: 24,
    cache_prompt: true,
  }
}
