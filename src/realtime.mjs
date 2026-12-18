import { targets } from './vision.mjs'

// Match a named control on this observation only. Prefer accessibility
// geometry over duplicate OCR labels. A non-unique match needs a fresh plan.
export function annotationStep({label},scene) {
  const items=targets(scene)
  const controls=items.filter(t=>t.role!=='OCR')
  const norm=value=>value?.normalize('NFKC').toLowerCase().replace(/\s+/gu,'')
  const name=norm(label)
  let hits=controls.filter(t=>norm(t.text)===name)
  if(!hits.length && name.endsWith('按钮')){
    const stem=name.slice(0,-2)
    const buttons=controls.filter(t=>t.role==='AXButton')
    hits=buttons.filter(t=>norm(t.text)===stem)
    if(!hits.length && stem==='搜索')hits=buttons.filter(t=>/(?:搜索|搜寻|search)$/u.test(norm(t.text)))
  }
  if(!hits.length && /^(搜索框|输入框|搜索输入框)$/u.test(label)){
    hits=controls.filter(t=>['AXTextField','AXTextArea','AXSearchField','AXComboBox'].includes(t.role))
    if(label!=='输入框')hits=hits.filter(t=>/搜[索尋]|search/iu.test(t.text))
  }
  if(!hits.length)hits=items.filter(t=>t.role==='OCR' && norm(t.text)===name)
  if(hits.length===1)return {kind:'mark',id:hits[0].id}
}

// A narrow local route for explicit, single-step requests. The full goal
// must match, and the current accessibility tree must identify one button.
// These proposals still pass the normal validator and native frame checks.
export function instantStep(goal, scene) {
  if (typeof goal !== 'string' || !['control','guide'].includes(scene.mode)) return
  const text=goal.trim().replace(/^(?:麻烦|请)?你?(?:帮我|给我|替我)?\s*/u,'').replace(/[。！!]+$/u,'')
  const match=text.match(/^(点击|单击|点一下|标出|标注|指出)\s*(?:「([^」]{1,80})」|“([^”]{1,80})”|([\p{L}\p{N} _-]{1,40}?))\s*(?:按钮)?$/u)
  if (!match) return
  const label=(match[2]??match[3]??match[4]).trim()
  if (!label || /然后|之后|接着|并且|再点|再打|再输|同时|\band\b/iu.test(label)) return
  const only=(scene.controls??[]).filter(c=>c.text?.trim()===label)
  if(only.length!==1 || only[0].role!=='AXButton' || !Array.isArray(only[0].at))return
  const kind=scene.mode==='guide'||/^标|^指出/u.test(match[1])?'mark':'click'
  return {kind,target:label}
}

// Bounded, session-local re-planning. No delivery receipt means no retry.
export function canRelocate(state) {
  return state.stale===true && state.completed===0 && !!state.frame && !state.observeError && !state.partialInput && state.userCorrection===undefined
}
