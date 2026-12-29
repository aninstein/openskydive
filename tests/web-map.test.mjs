import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { BrowserRun } from '../src/browser.mjs'
import { createEngine } from '../src/engine.mjs'

test('Chrome combines landmarks, rendered controls and two-axis wheel receipts', {
  skip: !existsSync('/Applications/Google Chrome.app'), timeout:30000,
},async t=>{
  const server=createServer((_,res)=>{
    res.writeHead(200,{'Content-Type':'text/html;charset=utf-8'})
    res.end(`<main><h1>Gallery</h1><input type=password value="never-export-this">
      <div style="overflow:auto;width:310px;height:130px">
      <section style="display:flex;width:850px;height:110px;align-items:center">
        <button style="width:90px;height:60px">First</button>
        <button style="margin-left:310px">Second</button>
      </section></div>
      <canvas width=115 height=80></canvas><div style="height:1800px">More below</div></main>`)
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  t.after(()=>server.close())
  const run=new BrowserRun({headless:true,makeBridge:()=>({closed:new Promise(()=>{}),stop(){},async send(){}})})
  const engine=createEngine(undefined,{browser:()=>run})
  t.after(()=>engine.stop())
  let state=await engine.call({op:'web',url:'http://127.0.0.1:'+server.address().port,mode:'control'})
  assert.doesNotMatch(JSON.stringify(state),/never-export-this/)
  assert.ok(state.overview.structure.some(s=>s.role==='heading' && s.name==='Gallery'))
  assert.ok(state.overview.surfaces.length)
  assert.ok(state.controls.some(c=>c.visible && c.accessibleRole==='button' && c.contrast>20))
  assert.equal(state.controls.find(c=>c.text==='Second').visible,false)
  const step=(frame,region,direction)=>engine.call({op:'web',action:'scroll',frame,region,direction})
  const rail=state.overview.regions.find(r=>r.directions.includes('right'))
  const initial=state
  const first=state.frame
  state=await step(first,rail.id,'right')
  assert.equal(state.verified,true)
  assert.equal(state.scope,initial.scope)
  assert.equal(state.pageRev,initial.pageRev)
  assert.ok(state.viewRev>initial.viewRev)
  assert.equal(state.controls.find(c=>c.text==='Second').visible,true)
  await assert.rejects(step(first,rail.id,'right'),/latest/)
  state=await step(state.frame,rail.id,'left')
  assert.equal(state.verified,true)
  await assert.rejects(step(state.frame,rail.id,'left'),/available/)
  state=await step(state.frame,0,'down')
  assert.equal(state.verified,true)
  state=await step(state.frame,0,'up')
  assert.equal(state.verified,true)
  await run.page.locator('main > div').first().evaluate(n=>n.remove())
  await assert.rejects(step(state.frame,rail.id,'right'),/changed/)
  await run.page.reload()
  const reloaded=await engine.call({op:'web',action:'read'})
  assert.equal(reloaded.scope,initial.scope)
  assert.ok(reloaded.pageRev>initial.pageRev)
  await assert.rejects(step(state.frame,0,'down'),/latest/)
})
