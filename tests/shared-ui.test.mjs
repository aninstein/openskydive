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
  assert.match(helper, /var section = "models"/)
  assert.match(helper, /DeferredTasks\(items: model.deferred\)/)
  assert.match(helper, /model.emit\("cancel",\s*id:job.id\)/)
  assert.match(helper, /companion.onCompose/)
  assert.doesNotMatch(helper, /TaskBoard\(|attachWindow/)
})
