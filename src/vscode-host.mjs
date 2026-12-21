// Dedicated, disposable profile. The pipe is inherited only by our child.
// Never attach to an existing editor or use a TCP debugging port.
import {mkdtempSync,readFileSync,realpathSync,mkdirSync,writeFileSync,rmSync} from 'node:fs'
import {foreground,requireSession} from './ide-focus.mjs'
import {spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join,resolve,dirname,basename,sep} from 'node:path'
import {chromium} from 'playwright-core'
import {checkedBindings} from './ide-keys.mjs'
import {navigateCode} from './ide-navigation.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
function point(root,{path,line},query,kind){
  if(!/^[\w.-]+(?:\/[\w.-]+)*\.[cm]?[jt]sx?$/.test(path)||path.split('/').includes('..'))
    throw Error('Expected a relative source file and line')
  const file=realpathSync(resolve(root,path))
  if(!file.startsWith(root+sep))throw Error('Outside project')
  const data=readFileSync(file,'utf8')
  const lines=data.split(/\r?\n/)
  if(line===undefined && kind==='call'){
    const calls=lines.flatMap((text,i)=>new RegExp('\\b'+query+'\\s*\\(').test(text)?[i+1]:[])
    if(calls.length!==1)throw Error('Specify a unique call line')
    line=calls[0]
  }
  if(!Number.isSafeInteger(line)||line<1)throw Error('Missing line')
  const text=lines[line-1]
  if(!text || text.split(query).length!==2)throw Error('Expected a unique symbol on that line')
  const index=text.indexOf(query)
  if(kind==='call'&&!text.slice(index+query.length).trimStart().startsWith('('))throw Error('Expected a call')
  return {path,line,file:basename(file),column:index+1,text:text.trim(),digest:hash(data),absolute:file}
}
export async function codeJourney({executable,project,query,call,definition,bindings=[],profile='default',memory,
    signal,onStep,fixture=false,container=false,input}){
  if(!/^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/.test(query))throw Error('Expected a symbol identifier')
  requireSession()
  const root=realpathSync(project)
  const start=point(root,call,query,'call')
  let end=definition&&point(root,definition,query,'definition')
  if(start.file===end?.file)throw Error('Expected distinct filenames')
  const keymap=checkedBindings(bindings)
  const exe=realpathSync(executable)
  const resource=process.platform==='darwin'?'../Resources/app':'resources/app'
  const app=join(dirname(exe),resource)
  const edition=JSON.parse(readFileSync(join(app,'package.json'),'utf8')).version
  const product=JSON.parse(readFileSync(join(app,'product.json'),'utf8'))
  if(product.nameShort!=='Visual Studio Code' && product.nameShort!=='Code')throw Error('Expected Visual Studio Code')
  const dir=mkdtempSync(join(tmpdir(),'opensky-code-'))
  const user=join(dir,'profile')
  const other=join(dir,'OpenSkyStart')
  const settings=join(user,'User')
  const keyFile=join(settings,'keybindings.json')
  const configuration=hash(JSON.stringify(keymap))
  let ctx
  try{
    mkdirSync(other)
    mkdirSync(settings,{recursive:true})
    writeFileSync(keyFile,JSON.stringify(keymap))
    writeFileSync(join(settings,'settings.json'),JSON.stringify({
      'workbench.startupEditor':'none','telemetry.telemetryLevel':'off','update.mode':'none',
      'chat.disableAIFeatures':true,'window.restoreWindows':'none','workbench.tips.enabled':false,
      'workbench.welcomePage.walkthroughs.openOnInstall':false,'extensions.autoCheckUpdates':false,
      'extensions.autoUpdate':false,'git.enabled':false,'task.allowAutomaticTasks':'off',
      'search.searchOnType':true,'search.collapseResults':'alwaysExpand','editor.gotoLocation.multipleDefinitions':'peek'
    }))
    const args=['--user-data-dir='+user,'--extensions-dir='+join(dir,'extensions'),'--force-renderer-accessibility',
      '--skip-welcome','--skip-release-notes','--disable-telemetry','--locale=en',
      // Only the generated test project has no external files or workspace
      // configuration. Real projects keep the editor's trust prompt.
      ...(fixture?['--disable-workspace-trust']:[]),
      ...(container&&fixture&&process.platform==='linux'?['--no-sandbox','--disable-gpu']:[])]
    signal?.throwIfAborted()
    ctx=await chromium.launchPersistentContext(user,{executablePath:exe,viewport:null,headless:false,
      ignoreDefaultArgs:true,timeout:25000,args:['--remote-debugging-pipe',...args,root]})
    const target=ctx.pages()[0]??await ctx.waitForEvent('page',{timeout:8000})
    const ready=async page=>{
      page.setDefaultTimeout(2800)
      await page.getByRole('button',{name:'Manage',exact:true}).waitFor({timeout:20000})
      await page.waitForFunction(()=>document.hasFocus(),null,{timeout:8000})
    }
    await ready(target)
    if(!fixture){
      // Leave the editor's trust decision to the person opening the project.
      const prompt=target.locator('[role=dialog]:visible,[role=alertdialog]:visible')
      await prompt.first().waitFor({state:'visible',timeout:1500}).catch(()=>{})
      await prompt.first().waitFor({state:'hidden',timeout:60000})
      if(await target.getByRole('button',{name:/^Restricted Mode:/}).count())
        throw Error('VS Code Restricted Mode prevents project-wide TypeScript resolution')
    }
    await target.getByRole('main').waitFor({timeout:12000})
    const readLayout=page=>page.evaluate(async()=>{
      const map=await navigator.keyboard?.getLayoutMap().catch(()=>null)
      return map?Array.from(map).sort():null
    })
    const layout=await readLayout(target)
    const context={system:process.platform,version:edition+'-'+(product.commit??''),profile,
      layout:layout?hash(JSON.stringify(layout)):'unknown',configuration,customSearch:keymap.some(b=>b.command==='workbench.action.findInFiles')}
    const next=ctx.waitForEvent('page',{timeout:14000})
    const child=spawn(exe,[...args,'--new-window',...(fixture?[other]:[])],{stdio:'ignore'})
    child.unref()
    const from=await Promise.race([next,new Promise((_,reject)=>child.once('error',reject))])
    await ready(from)
    if(!fixture)await from.getByRole('dialog').waitFor({state:'hidden',timeout:60000})
    if(!((!fixture || (await from.title()).includes(basename(other))) && (await target.title()).includes(basename(root))))
      throw Error('Unexpected workspace')
    const validate=()=>{
      if(hash(readFileSync(keyFile))!==configuration)throw Error('Keymap changed')
      for(const {absolute,digest} of [start,end].filter(Boolean))if(hash(readFileSync(absolute))!==digest)throw Error('Source changed')
    }
    const focused=async page=>{
      if(!foreground(await page.title()))return false
      if(layout && hash(JSON.stringify(await readLayout(page)))!==context.layout)throw Error('Keyboard layout changed')
      return true
    }
    const verifyDefinition=(position,files)=>{
      if(end)return end
      const candidates=[...files].filter(path=>basename(path)===position.file)
      if(candidates.length!==1)throw Error('Ambiguous definition path')
      end=point(root,{path:candidates[0],line:position.line},query,'definition')
      return end
    }
    const result=await navigateCode({verifyDefinition,focused,from,target,query,call:start,context,memory:layout?memory:undefined,signal,onStep,input,validate})
    return {...result,system:process.platform,edition,layoutDetected:!!layout,sourceUnchanged:true}
  }finally{
    try{if(ctx)await ctx.close()}
    finally{rmSync(dir,{recursive:true,force:true,maxRetries:4,retryDelay:250})}
  }
}
