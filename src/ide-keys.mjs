// VS Code exposes different accelerator spellings in its palette and toolbar.
const names=new Map(Object.entries({
  ctrl:'Control',control:'Control',cmd:'Meta',command:'Meta',meta:'Meta',
  option:'Alt',alt:'Alt',shift:'Shift',left:'ArrowLeft',right:'ArrowRight',
  arrowleft:'ArrowLeft',arrowright:'ArrowRight'
}))
export function accelerator(text){
  if(typeof text!=='string'||text.length>80)throw Error('Invalid accelerator')
  const strokes=text.trim().split(/\s+/)
  if(strokes.length>2)throw Error('Unsupported sequence')
  return strokes.map(stroke=>{
    const parts=stroke.replace(/[⌃⌘⇧⌥←→]/gu,k=>({'⌃':'ctrl+','⌘':'cmd+','⇧':'shift+','⌥':'alt+','←':'left','→':'right'})[k]).toLowerCase().split('+')
    const last=parts.pop()
    const key=names.get(last)??(/^f\d+$/.test(last)?last.toUpperCase():last)
    const mods=parts.map(k=>names.get(k))
    if(!/^(?:[a-z0-9-]|F(?:[1-9]|1[0-2])|ArrowLeft|ArrowRight)$/.test(key) ||
      mods.some(m=>!['Control','Shift','Meta','Alt'].includes(m)) || new Set(mods).size!==mods.length ||
      (!/^F\d+$/.test(key)&&!mods.some(m=>m!=='Shift')) ||
      (mods.includes('Meta') && ['q','w'].includes(key)) || (key==='F4'&&mods.includes('Alt')))
      throw Error('Unsupported navigation key')
    return [...mods,key].join('+')
  }).join(' ')
}

export const ideCommands=['workbench.action.switchWindow','workbench.action.findInFiles','editor.action.revealDefinition','workbench.action.navigateBack']
// The isolated profile accepts only navigation bindings. Never import an
// extension, task, arbitrary command, args or workspace-specific condition.
export function checkedBindings(rows){
  if(!Array.isArray(rows)||rows.length>ideCommands.length)throw Error('Expected navigation bindings')
  const commands=new Set(), keys=new Set()
  return rows.map(({command,key,...rest})=>{
    const normalized=accelerator(key)
    const signature=normalized.split(' ').map(s=>s.split('+').sort().join('+')).join(' ')
    if(!ideCommands.includes(command)||commands.has(command)||keys.has(signature)||
       Object.keys(rest).length||normalized.includes('F1 ')||normalized==='F1')
      throw Error('Ambiguous or unsupported navigation binding')
    commands.add(command)
    keys.add(signature)
    return {command,key}
  })
}

// Preserve strings containing comment markers. Other commands are never copied
// into the isolated profile. Refuse conditional or removed navigation keys.
export function navigationOverrides(jsonc){
  const json=jsonc.replace(/^\uFEFF/,'')
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n\r]*|\/\*[\s\S]*?\*\//g,t=>t.startsWith('"')?t:' ')
    .replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/g,t=>t===','?'':t)
  let rows
  try{rows=JSON.parse(json)}catch{throw Error('Invalid keybindings.json')}
  if(!Array.isArray(rows))throw Error('Expected a keybinding list')
  const relevant=rows.filter(r=>ideCommands.includes(r?.command?.replace(/^-/,'')))
  const picked=checkedBindings(relevant)
  for(const {key} of picked){
    const canonical=k=>accelerator(k).split(' ').map(s=>s.split('+').sort().join('+')).join(' ')
    const other=rows.filter(r=>!ideCommands.includes(r?.command)&&typeof r?.key==='string')
    if(other.some(r=>{
      try{return canonical(r.key)===canonical(key)}catch{return false}
    }))throw Error('Conflicting user keybinding')
  }
  return picked
}
