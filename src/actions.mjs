import { activeLayer } from './page-state.mjs'
import { checkGesture } from './capabilities.mjs'

const string = { type: 'string' }
const modifiers = {type:'array',maxItems:4,uniqueItems:true,items:{type:'string',enum:['cmd','ctrl','alt','shift']}}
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
    key: string, modifiers,
    repeats: {type:'integer',minimum:1,maximum:8,description:'Hold Command while tapping Tab this many times.'},
    then: {type:'object',required:['key','modifiers'],additionalProperties:false,properties:{key:string,modifiers}},
    command: {type:'string',description:'Exact navigation command from this frame’s keyboard.bindings.'}
  }
}

export function locate(state, label) {
  const top=state.capabilities?.pageIdentity && activeLayer(state)
  if(top && !state.controls.some(c=>c.layer===top && c.text.trim()===label.trim()))
    throw Error('弹层遮挡或焦点不明，请重新观察')
  for (const list of top?[state.controls.filter(c=>c.layer===top)]:[state.controls, state.ocr]) {
    const hits = list?.filter(item => item.text.trim() === label.trim()) ?? []
    if (hits.length === 1) return hits[0].at
    if (hits.length > 1) throw new Error('存在多个同名目标，请重新观察并选择唯一标签')
  }
  throw new Error('没有找到指定目标，请重新观察')
}

export function resolveActions(state, actions) {
  if (!Array.isArray(actions) || actions.length < 1 || actions.length > 8) throw new Error('每批需要 1–8 个动作')
  return actions.map(action => {
    if (!action || Object.keys(action).some(k => !Object.hasOwn(actionSchema.properties, k)) ||
        (action.then && Object.keys(action.then).some(k => !['key','modifiers'].includes(k)))) {
      throw Error('未知动作字段，请手动接管')
    }
    const { kind, target, ...rest } = action
    if (!kinds.includes(kind)) throw new Error('未知桌面动作')
    if (state.mode === 'guide' && !['mark', 'wait'].includes(kind)) throw new Error('仅指引模式禁止输入')
    checkGesture(state.capabilities, action)
    if(rest.command!==undefined && (kind!=='key' || rest.then || rest.repeats ||
      !state.keyboard?.bindings?.some(b=>b.command===rest.command && b.key===rest.key && String(b.modifiers)===String(rest.modifiers))))throw Error('快捷键和当前画面不匹配')
    if(rest.then!==undefined && (kind!=='key'|| !rest.then?.modifiers?.length || !rest.modifiers?.length ||
      ['q','enter','delete','backspace','tab'].includes(rest.then.key)))throw Error('无效的连续按键')
    if(rest.repeats!==undefined && (kind!=='key'||rest.key!=='tab'||!rest.modifiers?.includes('cmd')||
      !Number.isInteger(rest.repeats)||rest.repeats<1||rest.repeats>8))throw Error('无效的重复按键')
    if (target !== undefined) {
      if (typeof target !== 'string' || !target.trim() || rest.x !== undefined || rest.y !== undefined) throw new Error('请只提供目标文字或坐标')
      ;[rest.x, rest.y] = locate(state, target)
    }
    const layer=activeLayer(state)
    if(layer && state.capabilities?.pageIdentity && !['wait','mark'].includes(kind)){
      const onTop=(x,y)=>state.controls.some(c=>c.layer===layer && c.at?.[0]===x && c.at?.[1]===y)
      const dismiss=kind==='key' && rest.key==='esc' && !rest.modifiers?.length && !rest.then
      // A dialog's focused editor has no pointer coordinates on a type
      // action. Bind to its exact top-layer AX box, not to the background.
      const edit=kind==='type' && state.editor?.matches===true &&
        ['AXTextArea','AXTextField','AXSearchField','AXComboBox'].includes(state.editor.role) &&
        state.controls.filter(c=>c.layer===layer && c.role===state.editor.role &&
          c.box?.length===4 && c.box.every((n,i)=>n===state.editor.box?.[i])).length===1
      if ((!dismiss && !edit && !onTop(rest.x,rest.y)) || (kind==='drag' && !onTop(rest.toX,rest.toY)))
        throw Error('弹层遮挡或焦点不明，请重新观察')
    }
    return { kind, ...rest }
  })
}

export function matched(state, until) {
  const layer=state.capabilities?.pageIdentity && activeLayer(state)
  const rows=layer ? state.controls.filter(c=>c.layer===layer) : [...state.controls??[],...state.ocr??[]]
  return rows.some(item => item.text?.includes(until))
}
