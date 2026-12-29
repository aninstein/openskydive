// Run with an unlocked Mac and Chrome installed. Use a temporary profile.
// Playwright creates isolated targets and checks the final destination.
// Only the native OpenSkydive service is allowed to send shortcut events.
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { chromium } from 'playwright-core'
import { Bridge, executable } from '../../src/bridge.mjs'
import { runLocal } from '../../src/local.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'
import assert from 'node:assert/strict'

async function tabs(context,bridge,page,token){
  const other=await context.newPage()
  const second='Next'+randomUUID().slice(0,8)
  await other.setContent(`<title>${second}</title><h1>${second}</h1>`)
  await page.bringToFront()
  await wait(500)
  const send=req=>bridge.send({...req,image:false,ocr:false},AbortSignal.timeout(10000))
  let state=await send({op:'start',goal:'切换标签页',mode:'control',local:true,display:'main'})
  for(const [command,from,to] of [['nextTab',token,second],['prevTab',second,token]]){
    assert.equal(state.bundle,'com.google.Chrome')
    assert.ok(state.controls.some(c=>c.role==='AXHeading' && c.text===from))
    const binding=state.keyboard?.bindings.find(b=>b.command===command)
    assert.ok(binding,command)
    const {key,modifiers}=binding
    state=await send({op:'act',frame:state.frame,actions:[{kind:'key',command,key,modifiers}]})
    assert.equal(state.completed,1)
    const arrived=()=>state.controls?.some(c=>c.role==='AXHeading' && c.text===to)
    for(let i=0;i<2 && !arrived() && state.bundle==='com.google.Chrome';i++)state=await send({op:'observe'})
    assert.ok(arrived(),command)
    console.log(command,'verified active heading')
  }
}

async function check(command,goal) {
  const context=await chromium.launchPersistentContext('',{
    viewport:null,channel:'chrome',headless:false,chromiumSandbox:true,
    args:['--force-renderer-accessibility','--window-position=180,160','--window-size=1000,710']
  })
  const server=createServer((req,res)=>res.end('<title>Background</title><h1>Background</h1>'))
  const bridge=new Bridge(process.env.KEY_TEST_BINARY||executable,['--service','--immediate'])
  try {
    const page=context.pages()[0]
    const token='SkyKeyCheck'+randomUUID().slice(0,8)
    await page.setContent(`<title>${token}</title><h1>${token}</h1><button>${token}</button>`)
    if(command==='background'){
      await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
      await page.setContent(`<title>${token}</title><a href="http://127.0.0.1:${server.address().port}/next">${token}</a>`)
    }
    await page.bringToFront()
    await wait(900)
    if(command==='tabs')return await tabs(context,bridge,page,token)
    if(command==='background'){
      const send=req=>bridge.send({...req,ocr:false,image:false},AbortSignal.timeout(10000))
      const before=await send({op:'start',goal,mode:'control',local:true,display:'main'})
      assert.equal(before.bundle,'com.google.Chrome')
      const links=before.controls.filter(c=>c.role==='AXLink' && c.text===token)
      assert.equal(links.length,1)
      assert.ok(!before.controls.some(c=>c.layer))
      const [x,y]=links[0].at
      const action={kind:'click',x,y,modifiers:['cmd']}
      const after=await send({op:'act',actions:[action],frame:before.frame})
      assert.equal(after.completed,1,after.interrupted)
      assert.ok(!after.takeover && !after.partialInput)
      const pages=context.pages()
      assert.equal(pages.length,2)
      await pages[1].waitForURL(`http://127.0.0.1:${server.address().port}/next`,{timeout:4000})
      // The test browser can report both documents as visible. Check the native
      // window title and the destinations independently of the AX receipt.
      const windows=await Promise.all(pages.map(async p=>
        (await (await context.newCDPSession(p)).send('Browser.getWindowForTarget')).windowId))
      assert.equal(windows[0],windows[1])
      execFileSync('swift',['-e',`
        import AppKit
        let windows=CGWindowListCopyWindowInfo(.optionOnScreenOnly,0) as! [[String:Any]]
        guard windows.contains(where: { ($0["kCGWindowNumber"] as? Int) == ${before.windowID}
            && ($0["kCGWindowName"] as? String)?.contains("${token}") == true }) else {exit(1)}
      `])
      const {applicationGoal,verifyApplication}=await import('../../src/verification.mjs')
      const receipt=verifyApplication(applicationGoal(goal,before),before,after,action)
      if(!after.frame||after.controls.some(c=>c.tab&&!c.destination))assert.equal(receipt.verified,false)
      console.log('Verified background tab URL and original active title independently, AX receipt',receipt)
      return
    }
    let state,actions=0
    const result=await runLocal(null,async req=>{
      if(req.op==='act'){
        assert.equal(state.bundle,'com.google.Chrome')
        assert.ok(state.controls.some(c=>c.text.includes(token)),'test window lost focus')
        assert.equal(++actions,1)
        assert.deepEqual(req.actions.map(a=>[a.kind,a.command]),[['key',command]])
      }
      state=await bridge.send({...req,...(req.op==='start' && {display:'main',realtime:false}),
        image:false,ocr:false},AbortSignal.timeout(10000))
      return state
    },{goal,mode:'control',shortcutsOnly:true},new AbortController().signal)
    const arrived=()=>context.pages().some(p=>p.url().startsWith(`chrome://${command}/`))
    for(let n=0;n<20 && !arrived();n++)await wait(100)
    console.log(command, result.route, result.status, 'destination verified:',arrived())
    assert.equal(result.status,'matched')
    assert.equal(result.route,'key-menu')
    assert.ok(arrived())
  } finally {
    await bridge.stop()
    await context.close()
    server.close()
  }
}

for(const [command,goal] of [['background','后台打开新标签'],['history','打开历史记录'],['downloads','打开下载内容'],['settings','打开设置'],['tabs']])
  await check(command,goal)
