const string = { type: 'string' }
const int = { type: 'integer' }
const kinds = ['click', 'rightClick', 'doubleClick', 'move', 'drag', 'scroll', 'type', 'key', 'mark', 'wait', 'open']
export const actionSchema = {
  type: 'object', required: ['kind'], additionalProperties: false,
  properties: {
    kind: { type: 'string', enum: kinds },
    tool: {type:'string',enum:['pointer','arrow','ring','text','highlight']},
    target: { type: 'string', description: 'Exact unique control or OCR label instead of x,y.' },
    x: int, y: int, toX: int, toY: int, dx: int, dy: int, ms: int,
    text: { type: 'string', description: 'Text to type, mark caption, or app bundle ID to open.' },
    key: string, modifiers: { type: 'array', items: { type: 'string', enum: ['cmd', 'ctrl', 'alt', 'shift'] } }
  }
}

export function locate(state, label) {
  for (const list of [state.controls, state.ocr]) {
    const hits = list?.filter(item => item.text.trim() === label.trim()) ?? []
    if (hits.length === 1) return hits[0].at
    if (hits.length > 1) throw new Error('存在多个同名目标，请重新观察并选择唯一标签')
  }
  throw new Error('没有找到指定目标，请重新观察')
}

export function resolveActions(state, actions) {
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 8) throw new Error('每批需要 1–8 个动作')
  return actions.map(action => {
    const { kind, target, ...rest } = action
    if (!kinds.includes(kind)) throw new Error('未知桌面动作')
    if (state.mode === 'guide' && !['mark', 'wait'].includes(kind)) throw new Error('仅指引模式禁止输入')
    if (target !== undefined) {
      if (typeof target !== 'string' || !target.trim() || rest.x !== undefined || rest.y !== undefined) throw new Error('请只提供目标文字或坐标')
      ;[rest.x, rest.y] = locate(state, target)
    }
    return { kind, ...rest }
  })
}

export function matched(state, until) {
  return [...state.controls ?? [], ...state.ocr ?? []].some(item => item.text.includes(until))
}
