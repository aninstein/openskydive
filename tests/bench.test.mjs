import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync, symlinkSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { cases, score } from '../src/bench.mjs'
import { journal, readLog, listLogs } from '../src/journal.mjs'
import { createEngine } from '../src/engine.mjs'
import { BrowserRun, fillForm, formPlan, webURL } from '../src/browser.mjs'

function isolate(t) {
  const root = mkdtempSync(join(tmpdir(),'sky-test-'))
  const old=process.env.HOME
  process.env.HOME=root
  t.after(()=>{process.env.HOME=old})
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return root
}

test('all six seed cases and thirty-two new cases require reviewed evidence',()=>{
  const tasks = cases()
  assert.equal(tasks.length,38)
  assert.equal(tasks.filter(c=>c.id.startsWith('A')).length,32)
  const rows = tasks.map(({id})=>({id,status:'pass',evidence:'test sample'}))
  assert.equal(score(rows).accepted,true)
  assert.equal(score(rows.slice(1)).accepted,false)
  assert.equal(score([{...rows[0],status:'blocked'},...rows.slice(1)]).accepted,false)
  assert.throws(()=>score([...rows,rows[0]]))
  assert.throws(()=>score([{id:'S02',status:'pass'}]))
})

test('private journal only records allowlisted evidence, without form values or session capabilities',t=>{
  const root = isolate(t)
  const log = journal()
  const {logId,logPath} = log.info
  log.write('web',{frame:'hidden123',jpeg:'photo-data',origin:'https://example.org/path?q=hidden123',
    controls:[{role:'AXTextField',text:'hidden123'},{role:'AXStaticText',text:'天气'}],
    excerpt:'西安\nAuthorization: Bearer hidden123\n验证码 334455\nuser@example.com'})
  assert.equal(statSync(logPath).mode & 0o777,0o600)
  assert.equal(statSync(join(root,'.openskydive/logs')).mode & 0o777,0o700)
  assert.doesNotMatch(readFileSync(logPath,'utf8'),/hidden123|photo-data|334455|user@/)
  assert.deepEqual(readLog(logId).entries[0].labels,['天气'])
  assert.throws(()=>readLog('../../etc/passwd'))
  const id = randomUUID()
  symlinkSync(logPath,join(root,'.openskydive/logs',id+'.log'))
  assert.throws(()=>readLog(id))
  assert.throws(()=>journal(id))
  assert.equal(listLogs().length,1)
  for(let i=0;i<16;i++)log.write('read',{excerpt:'天气'.repeat(2000)})
  const first=readLog(logId)
  assert.ok(first.next > 0 && first.next < 17)
  assert.ok(readLog(logId,first.next).entries.length)
})

test('native observations, redacted conclusions and agent log read share a separate log id',async t=>{
  isolate(t)
  const engine = createEngine(()=>({closed:new Promise(()=>{}),stop(){},async send(){return {
    frame:'not-in-log',mode:'guide',controls:[{text:'天气'}],ocr:[{text:'晴'}]}}}),
    {display:async()=>({displayed:true})})
  const start = await engine.call({op:'start',goal:'不要记录的指令'})
  assert.notEqual(start.run,start.logId)
  await engine.call({op:'report',summary:'结论：晴。'})
  await engine.stop()
  const data = await engine.call({op:'log',logId:start.logId})
  assert.equal(data.entries[2].answer,'结论：晴。')
  assert.doesNotMatch(JSON.stringify(data),/not-in-log|不要记录/)
})

test('form routing rejects extra clauses, sensitive values and unsafe URL schemes',()=>{
  assert.throws(()=>webURL('file:///Users/test'))
  assert.throws(()=>webURL('https://me:abc@example.org'))
  for(const end of ['「密码」填为「123」','「姓名」填写「林」，点击提交','打开第一个按钮','玩到10分'])
    assert.equal(formPlan('打开 https://example.org，'+end),undefined)
})

async function fixture(t) {
  isolate(t)
  const page = readFileSync(new URL('fixtures/registration.html',import.meta.url))
  let submissions=0
  const server=createServer((req,res)=>{
    if(req.method==='POST')submissions++
    res.writeHead(200,{'content-type':'text/html;charset=utf-8'})
    res.end(page)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const gates=[]
  const makeBridge=()=>({closed:new Promise(()=>{}),stop(){},async send(req){gates.push(req.op)}})
  const run=new BrowserRun({makeBridge,headless:true})
  t.after(()=>run.close())
  return {run,url:'http://127.0.0.1:'+server.address().port,submissions:()=>submissions,gates}
}

const chrome = {skip: !existsSync('/Applications/Google Chrome.app'),timeout:30000}
test('A16 real Chrome: verify all fields together, no submit, no input values logged',chrome,async t=>{
  const {run,url,submissions,gates} = await fixture(t)
  const plan = formPlan('打开 '+url+'，把「项目名称」填为「春季测试」，「城市」选择「杭州」，勾选「到场」，不提交。')
  const log=journal()
  const result=await fillForm(plan,run,new AbortController().signal,log,()=>{})
  assert.equal(result.status,'web-verified')
  assert.deepEqual(gates,['webStart','webPermit','webCheck','webPermit','webCheck','webPermit','webCheck'])
  assert.equal(submissions(),0)
  assert.equal(await run.page.getByLabel('项目名称').inputValue(),'春季测试')
  assert.equal(await run.page.getByLabel('城市').inputValue(),'杭州')
  assert.ok(await run.page.getByLabel('到场').isChecked())
  assert.doesNotMatch(readFileSync(log.info.logPath,'utf8'),/春季测试|never-export-this/)
})

test('A17 real Chrome: reject ambiguous and stale targets, disambiguate by group, verify mouse receipt',chrome,async t=>{
  const {run,url,submissions} = await fixture(t)
  const engine = createEngine(undefined,{browser:()=>run})
  const first = await engine.call({op:'web',url,mode:'control'})
  const step={op:'web',frame:first.frame,action:'fill',target:'姓名',value:'小周'}
  await assert.rejects(engine.call(step),/ambiguous/)
  await assert.rejects(engine.call({...step,target:'密码'}),/sensitive/)
  const filled=await engine.call({...step,group:'紧急联系人'})
  assert.equal(filled.verified,true)
  await assert.rejects(engine.call(step),/latest/)
  assert.equal(await run.page.locator('[name=applicant]').inputValue(),'')
  assert.equal(await run.page.locator('[name=contact]').inputValue(),'小周')
  const click={op:'web',frame:filled.frame,action:'click',role:'button',target:'预览'}
  await assert.rejects(engine.call({...click,target:'提交'}))
  await run.page.evaluate(()=>{
    window.mouseEvents=[]
    window.addEventListener('pointerdown',event=>{
      const overlay=document.querySelector('html > div[aria-hidden="true"]')
      window.mouseEvents.push([event.isTrusted,event.button,overlay && getComputedStyle(overlay).pointerEvents])
    },true)
  })
  const receipt=await engine.call(click)
  assert.equal(receipt.verified,false)
  assert.match(receipt.excerpt,/预览已打开/)
  const right=await engine.call({...click,frame:receipt.frame,action:'rightClick'})
  assert.match(right.excerpt,/已打开快捷菜单/)
  const twice=await engine.call({...click,frame:right.frame,action:'doubleClick'})
  assert.match(twice.excerpt,/已双击预览/)
  assert.deepEqual(await run.page.evaluate(()=>window.mouseEvents),
    [0,2,0,0].map(button=>[true,button,'none']))
  assert.equal(submissions(),0)
  await engine.stop()
  assert.ok(!run.browser.isConnected())
})

test('MCP stdio can read an isolated Chrome tab, stop, and retrieve evidence afterwards',chrome,async t=>{
  const {url}=await fixture(t)
  const {spawn}=await import('node:child_process')
  const {createInterface}=await import('node:readline')
  const child=spawn(process.execPath,['src/cli.mjs','mcp'],{stdio:['pipe','pipe','inherit']})
  t.after(()=>child.kill())
  const lines=createInterface({input:child.stdout})[Symbol.asyncIterator]()
  let id=0
  const rpc=async(method,params)=>{
    child.stdin.write(JSON.stringify({jsonrpc:'2.0',method,id:++id,params})+'\n')
    const reply=JSON.parse((await lines.next()).value)
    assert.equal(reply.id,id)
    assert.equal(reply.error,undefined)
    return reply.result
  }
  await rpc('initialize',{})
  const call=args=>rpc('tools/call',{name:'openskydive',arguments:args})
  const {structuredContent:first}=await call({op:'web',url:url+'/form?ref=local-test'})
  assert.match(first.excerpt,/春季活动报名/)
  assert.equal(first.sourceURL,url+'/form')
  const denied=await call({op:'web',frame:first.frame,action:'fill',target:'项目名称',value:'测试'})
  assert.equal(denied.isError,true)
  await call({op:'stop'})
  const {structuredContent:log}=await call({op:'log',logId:first.logId})
  assert.equal(log.untrusted,true)
  assert.equal(log.entries.at(-1).event,'stop')
  assert.equal(log.entries[1].origin,url)
  assert.doesNotMatch(JSON.stringify(log),/local-test|never-export-this/)
  child.stdin.end()
  assert.deepEqual(await once(child,'exit'),[0,null])
})

test('agent reports validate chart data, preserve the original summary for display, and log the filtered result',async t=>{
  isolate(t)
  const received=[]
  const engine=createEngine(undefined,{display:async card=>{received.push(card);return {displayed:true}}})
  const args={op:'report',title:'报名趋势',summary:'练习 https://example.org/report',chart:'line',unit:'人',
    points:[{label:'星期一',value:12},{label:'星期二',value:18}]}
  const receipt=await engine.call(args)
  assert.equal(receipt.displayed,true)
  assert.equal(received[0].summary,args.summary)
  const entry=readLog(receipt.logId).entries[0]
  assert.equal(entry.answer,'练习 https://example.org')
  assert.deepEqual(entry.points,args.points)
  for(const points of [[],[args.points[0],args.points[0]],[args.points[0],{label:'C',value:Infinity}]])
    await assert.rejects(engine.call({...args,points}),/Invalid/)
  assert.equal(received.length,1)
})
