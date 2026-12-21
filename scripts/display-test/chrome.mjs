// Run with an unlocked Mac and Chrome installed. Use a temporary profile.
// Playwright creates isolated targets and checks the final destination.
// Only the native OpenSkydive service is allowed to send shortcut events.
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
    viewport:null,channel:'chrome',headless:false,
    args:['--force-renderer-accessibility','--window-position=180,160','--window-size=1000,710']
  })
  const bridge=new Bridge(executable,['--service','--immediate'])
  try {
    const page=context.pages()[0]
    const token='SkyKeyCheck'+randomUUID().slice(0,8)
    await page.setContent(`<title>${token}</title><h1>${token}</h1><button>${token}</button>`)
    await page.bringToFront()
    await wait(900)
    if(command==='tabs')return await tabs(context,bridge,page,token)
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
  }
}

for(const [command,goal] of [['history','打开历史记录'],['downloads','打开下载内容'],['settings','打开设置'],['tabs']])
  await check(command,goal)
