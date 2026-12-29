import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

function profile(t) {
  const dir=mkdtempSync(join(tmpdir(),'opensky-ui-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}

test('cold navigation waits for the owner and accepts only UI routes',t=>{
  const home=profile(t)
  execFileSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict'
    import {serveCards,focusAssistant} from './src/result.mjs'
    import {createHash} from 'node:crypto'
    import {createServer} from 'node:net'
    import {once} from 'node:events'
    import {homedir} from 'node:os'
    const control=new AbortController()
    const seen=[]
    assert.equal(await focusAssistant('settings'),false)
    const key=createHash('sha256').update(homedir()).digest('hex').slice(0,16)
    const legacy=createServer(socket=>socket.once('data',line=>{
      const page=JSON.parse(line).navigate
      socket.end(['config','settings'].includes(page)?'ok':'')
    }))
    legacy.listen('/tmp/openskydive-'+process.getuid()+'/ui-v1-'+key)
    await once(legacy,'listening')
    try {
      assert.equal(await focusAssistant('unknown'),false)
      assert.equal(await focusAssistant('settings'),true)
    } finally {
      legacy.close()
      await once(legacy,'close')
    }
    setTimeout(()=>serveCards(()=>assert.fail(),control.signal,null,mode=>seen.push(mode)),150)
    try {
      assert.equal(await focusAssistant('config',true),true)
      assert.equal(await focusAssistant('settings'),true)
      assert.equal(await focusAssistant('cancel'),false)
      assert.deepEqual(seen,['config','settings'])
    } finally {control.abort()}
  `],{env:{...process.env,HOME:home},timeout:10000})
})

test('model settings, floating controls and the queue are available without a separate UI provider',async t=>{
  const {readFileSync}=await import('node:fs')
  const helper = readFileSync(new URL('../native/Assistant.swift',import.meta.url),'utf8')
  assert.match(helper, /var section = "tasks"/)
  const harness = readFileSync(new URL('../native/Harness.swift',import.meta.url),'utf8')
  const panel = readFileSync(new URL('../native/Panel.swift',import.meta.url),'utf8')
  assert.match(harness, /nav\("tasks", "任务日志"/)
  assert.match(harness, /if !model.deferred.isEmpty \{\s*DeferredTasks\(items: model.deferred\)/)
  assert.match(harness, /AdvancedTaskInput\(model:model\)/)
  assert.match(helper, /model\.data\.held \|\| !active\.isEmpty/)
  assert.match(helper, /companion\.queueMenu =/)
  assert.match(panel, /queueMenu\?\(menu\)/)
  assert.match(helper, /model.emit\("cancel",\s*id:job.id\)/)
  assert.match(helper, /companion.onCompose/)
  assert.doesNotMatch(helper, /TaskBoard\(|attachWindow/)
})

test('ignored reports are not queued and older helpers still acknowledge deferred reports',t=>{
  const home=profile(t)
  execFileSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict'
    import {presentResult,serveCards} from './src/result.mjs'
    const control=new AbortController()
    const receive=serveCards(({cardId,card})=>{
      const receipt={cardId,displayed:false,width:0,height:0}
      if(card.summary==='已完成')receipt.queued=false
      receive(receipt)
    },control.signal)
    try{
      assert.deepEqual(await presentResult({summary:'已完成'}),{displayed:false,queued:false,width:0,height:0})
      assert.equal((await presentResult({summary:'有待展示的结果'})).queued,true)
    } finally {control.abort()}
  `],{env:{...process.env,HOME:home},timeout:10000})
})
