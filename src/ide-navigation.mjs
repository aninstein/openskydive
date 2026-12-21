// Operate only the two VS Code windows owned by this run. Input goes to
// visible widgets. Never call an IDE command, file opener or language server
// to perform a search, a jump, or a return.
import {setTimeout as wait} from 'node:timers/promises'
import {accelerator} from './ide-keys.mjs'

function check(ok,why){if(!ok)throw Error(why)}

async function until(test,reason,timeout=7500){
  const limit=Date.now()+timeout
  do{
    const result=await test()
    if(result)return result
    await wait(90)
  }while(Date.now()<limit)
  throw Error(reason)
}
const label=el=>el.getAttribute('aria-label',{timeout:1800})
const escaped=text=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')
async function current(page){
  const active=page.getByRole('main').getByRole('tab',{selected:true})
  const position=page.getByRole('button',{name:/^Ln [0-9]+, Col /})
  if(await active.count()!==1||await position.count()!==1)return
  const match=(await label(position))?.match(/^Ln (\d+), Col (\d+)(?: \((\d+) selected\))?$/)
  if(!match)return
  return {file:(await label(active)).split(',')[0],line:+match[1],column:+match[2],selected:+match[3]||0}
}
async function editor(page,file){
  return (await page.getByRole('main').getByRole('textbox',{name:new RegExp('^'+escaped(file)+'(?:,|$)')}).and(page.locator(':focus')).count())===1
}
async function searchHint(page){
  const tab=page.getByRole('tab',{name:/^Search \(/})
  if(await tab.count()!==1)return
  const name=await tab.ariaSnapshot()
  const match=name.match(/Search \(([^)]+)\)/)
  if(match)return accelerator(match[1])
}
async function backHint(page){
  const button=page.getByRole('button',{name:/^Go Back \(/})
  if(await button.count()!==1)return
  const value=(await label(button))?.match(/^Go Back \(([^)]+)\)$/)
  if(value){
    try{return accelerator(value[1])}catch{return 'toolbar'}
  }
}
export async function navigateCode({from,target,query,call,verifyDefinition,context,memory,signal,onStep=()=>{},input,validate=()=>{},focused}){
  const record=memory?.ide(context)
  check(!record?.blocked,'Shortcut disabled')
  const steps=record?.steps??['switchWindow','project','openResult','definition','back']
  const keys=[],receipts=[]
  let reads=0
  const start=performance.now()
  async function guard(page){
    signal?.throwIfAborted()
    validate()
    // Menu transitions can briefly leave the accessibility tree without a
    // focused window. Re-observe only. Never activate or redirect a window.
    await until(async()=>!page.isClosed() && await focused(page),'IDE focus lost',650)
    signal?.throwIfAborted()
    check(!await page.locator('[role=dialog]:visible,[role=alertdialog]:visible').count(),'Unexpected dialog')
  }
  async function press(page,chord){
    await guard(page)
    if(input)return input(page,chord)
    for(const stroke of chord.split(' ')){
      await guard(page)
      await page.keyboard.press(stroke,{delay:55})
    }
  }
  async function palette(page,title){
    // The host starts a fresh standard profile. F1 is reserved for this
    // bootstrap and cannot be remapped by the optional navigation keymap.
    await press(page,'F1')
    const command=page.getByRole('textbox',{name:'Type the name of a command to run.'})
    await command.waitFor({timeout:3000})
    await guard(page)
    check(await command.and(page.locator(':focus')).count()===1,'Not in command palette')
    await page.keyboard.insertText(title.replace(/\.\.\.$/,''))
    const option=page.getByRole('option',{name:new RegExp('^'+escaped(title)+'(?:, |$)')})
    await option.waitFor({timeout:5000})
    await guard(page)
    const text=await label(option)
    if(text===title){
      await option.click({timeout:1800})
      return 'palette'
    }
    const key=accelerator(text.slice(title.length+2))
    await press(page,'Escape')
    await command.waitFor({state:'hidden',timeout:1800})
    return key
  }
  async function perform(page,title,hint){
    const saved=record?.keys?.[keys.length]
    if(saved&&hint)check(hint===saved,'Shortcut changed')
    let key=saved??hint
    if(!key || key==='palette'){
      reads++
      key=await palette(page,title)
      if(saved)check(key===saved,'Shortcut changed')
    }
    if(key!=='palette')await press(page,accelerator(key))
    keys.push(key)
  }
  const files=new Set()
  let origin
  const handlers={
    async switchWindow(){
      const title=await target.title()
      await until(async()=>title!==await from.title() && await focused(from) && !await focused(target),'Start window not focused')
      await perform(from,'Switch Window...')
      const list=from.getByRole('listbox',{name:'Select a window to switch to'})
      await list.waitFor({timeout:3000})
      const option=list.getByRole('option',{name:title,exact:true})
      await option.waitFor({timeout:2500})
      await guard(from)
      // Clicking the label also works when recent-window ordering changes.
      await option.getByText(title,{exact:true}).first().click({timeout:2500})
      await until(async()=>await focused(target) && !await focused(from) && await target.title()===title,'Wrong window')
      return {focused:true}
    },
    async project(){
      const hint=context.customSearch?undefined:await searchHint(target)
      await perform(target,'Search: Find in Files',hint)
      const field=target.getByRole('textbox',{name:/^Search: Type Search Term/})
      await field.waitFor({timeout:3000})
      await guard(target)
      check(await field.and(target.locator(':focus')).count()===1 && !(await field.inputValue()),'Expected empty workspace search')
      check(!await target.getByRole('checkbox',{checked:true,name:/Use Regular Expression|Match Whole Word|Match Case/}).count(),'Search filters active')
      await target.keyboard.insertText(query)
      check(await field.inputValue()===query,'Query changed')
      const results=target.getByRole('tree',{name:new RegExp('results? in [0-9]+ files? - Search: '+escaped(query)+'$')})
      await results.waitFor({timeout:12000})
      const hits=await label(results)
      const match=hits.match(/(\d+) results? in (\d+) files?/)
      check(match,'Search did not finish')
      return {results:+match[1],files:+match[2]}
    },
    async openResult(){
      const tree=target.getByRole('tree',{name:new RegExp('Search: '+escaped(query)+'$')})
      const rows=tree.getByRole('treeitem')
      const matches=[]
      let group
      for(let i=0,n=await rows.count();i<n;i++){
        const row=rows.nth(i),name=await label(row)
        const header=name?.match(/^\d+ matches in file (.+) of folder (.+), Search result$/)
        if(header){group=header[2]==='.'?header[1]:header[2]+'/'+header[1];files.add(group);continue}
        if(group===call.path && name?.endsWith(' at column '+call.column+' found '+query) &&
           name.startsWith("'"+call.text+"'"))matches.push(row)
      }
      check(matches.length===1,'No unique visible call in the requested file')
      await guard(target)
      await matches[0].click({timeout:2500})
      await until(async()=>await tree.and(target.locator(':focus')).count()===1,'Search result lost focus')
      await press(target,'Enter')
      origin=await until(async()=>{
        const s=await current(target)
        return s?.file===call.file&&s.line===call.line&&s.column===call.column+query.length&&s.selected===query.length&&await editor(target,s.file)&&s
      },'Call location did not match')
      return origin
    },
    async definition(){
      // A cold language service can display a selection before it has
      // registered the definition provider. Never retry F12 after dispatch.
      await target.getByRole('button',{name:/^Editor Language Status: .*TypeScript version/}).waitFor({timeout:15000})
      check(await editor(target,call.file),'Editor lost focus')
      // TypeScript's syntactic provider may initially resolve only to the
      // import. Wait for a semantic signature on this call before jumping.
      const line=target.getByRole('main').locator('.view-lines .view-line').filter({hasText:call.text})
      const token=line.getByText(query,{exact:true})
      const info=target.locator('.monaco-hover:visible').filter({hasText:query})
      let resolved=false
      for(let attempt=0;attempt<5&&!resolved;attempt++){
        await guard(target)
        check(await editor(target,call.file),'Editor lost focus')
        await target.mouse.move(2,2)
        await wait(150)
        await token.hover({timeout:2000})
        // A transient syntactic tooltip won't update in place. Leave the
        // symbol and inspect it again; do not repeat a navigation keystroke.
        for(let sample=0;sample<10&&!resolved;sample++){
          await wait(150)
          const texts=await info.allInnerTexts()
          resolved=texts.some(text=>/function |=>|\)\s*:/.test(text))
        }
      }
      check(resolved,'No resolved call signature')
      await target.mouse.move(2,2)
      await info.first().waitFor({state:'hidden',timeout:2000})
      check(await editor(target,call.file) && JSON.stringify(await current(target))===JSON.stringify(origin),'Selection changed')
      await perform(target,'Go to Definition')
      return until(async()=>{
        const s=await current(target)
        if(!s || s.file===call.file || !await editor(target,s.file))return false
        const definition=verifyDefinition(s,files)
        return s.file===definition.file&&s.line===definition.line&&s.column===definition.column&&await editor(target,s.file)&&s
      },'Definition location did not match',12000)
    },
    async back(){
      const hint=await backHint(target)
      if(hint==='toolbar'){
        check(!record?.keys || record.keys[3]==='toolbar','Back binding changed')
        await guard(target)
        const button=target.getByRole('button',{name:/^Go Back \(/})
        await until(()=>button.isEnabled(),'Go Back unavailable',4000)
        await button.click({timeout:2000})
        keys.push('toolbar')
      }else{
        check(!!hint && record?.keys?.[3]!=='toolbar','No current return binding')
        await perform(target,'Go Back',hint)
      }
      return until(async()=>{
        const s=await current(target)
        return JSON.stringify(s)===JSON.stringify(origin)&&await editor(target,call.file)&&s
      },'Original selection not restored')
    }
  }
  try{
    for(const action of steps){
      const receipt=await handlers[action]()
      // Editor selection can update before the OS title bar catches up.
      // Wait without sending input and require both titles to agree.
      if(receipt.file)await until(async()=> (await target.title()).includes(receipt.file) &&
        await focused(target),'Editor focus lost',2200)
      await guard(target)
      receipts.push({action,...receipt})
      await onStep(action,receipt,target,keys.at(-1))
    }
    validate()
    const saved=record?.finish({status:'matched',verified:receipts.length,keys})
    return {status:'matched',route:record?.origin==='memory'?'ide-memory':'ide-workbench',
      verified:receipts.length,persisted:!!saved,version:record?.version,reads,keys,receipts,ms:Math.round(performance.now()-start)}
  }catch(error){
    try { await onStep('stopped',{verified:receipts.length},target) } catch {}
    record?.finish({status:signal?.aborted||/lost focus|focus lost|dialog/i.test(error.message)?'interrupted':'unverified',verified:receipts.length})
    throw Error('IDE '+(steps[receipts.length]??'persistence')+' stopped after '+receipts.length+' verified steps: '+error.message,{cause:error})
  }
}
