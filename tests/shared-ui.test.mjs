import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdtempSync, mkdirSync, rmSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {DesktopLink} from '../src/desktop-link.mjs'
import {migrate} from '../src/library.mjs'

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
    const control=new AbortController()
    const seen=[]
    assert.equal(await focusAssistant('settings'),false)
    setTimeout(()=>serveCards(()=>assert.fail(),control.signal,null,mode=>seen.push(mode)),150)
    try {
      assert.equal(await focusAssistant('desktop',true),true)
      assert.equal(await focusAssistant('settings'),true)
      assert.equal(await focusAssistant('cancel'),false)
      assert.deepEqual(seen,['desktop','settings'])
    } finally {control.abort()}
  `],{env:{...process.env,HOME:home},timeout:10000})
})

test('agent commands and task controls stay with their originating queue',t=>{
  const control=new AbortController(), seen=[], forwarded=[]
  t.after(()=>control.abort())
  const link=new DesktopLink(m=>seen.push(m),control.signal,()=>null)
  link.start=()=>true
  link.sendAgent=c=>forwarded.push(c)
  const base={jobs:[{id:'cli',created:2}],model:'vision',held:false}
  link.publish(base)
  link.publish({jobs:[{id:'desktop',created:1}],model:'chat'},true)
  assert.equal(seen.at(-1).model,'vision')
  assert.deepEqual(seen.at(-1).jobs.map(j=>j.id),['desktop','cli'])
  assert.equal(base.jobs.length,1)
  for(const op of ['cancel','retry','remove','panel']){
    assert.equal(link.route({op,id:'cli'}),false)
    assert.equal(link.route({op,id:'desktop'}),true)
    assert.deepEqual(forwarded.at(-1),{op,id:'desktop'})
  }
  assert.equal(link.route({op:'select',id:'vision'}),false)
  assert.equal(link.route({op:'chatModel',id:'chat'}),true)
  assert.deepEqual(forwarded.at(-1),{op:'select',id:'chat'})
  assert.equal(link.route({op:'floatTask'}),false)
  assert.equal(link.route({op:'ask'}),true)
  assert.equal(link.route({op:'boardSettings'}),false)
  link.publish({harness:{models:['shared'],vision:'new'}})
  link.publish({harness:{models:['old'],vision:'old',skills:['agent']}},true)
  assert.equal(seen.at(-1).harness.vision,'new')
  assert.deepEqual(seen.at(-1).harness.models,['shared'])
  assert.deepEqual(seen.at(-1).harness.skills,['agent'])
})

test('first Desktop migration copies legacy data once without merging existing profiles',t=>{
  const dir=profile(t), personal=join(dir,'Personal'), desktop=join(dir,'Desktop')
  mkdirSync(personal)
  writeFileSync(join(personal,'tasks.json'),'[{"id":"previous"}]')
  migrate(desktop)
  assert.equal(readFileSync(join(desktop,'tasks.json'),'utf8'),'[{"id":"previous"}]')
  writeFileSync(join(desktop,'tasks.json'),'[]')
  migrate(desktop)
  assert.equal(readFileSync(join(desktop,'tasks.json'),'utf8'),'[]')
  assert.equal(readFileSync(join(personal,'tasks.json'),'utf8'),'[{"id":"previous"}]')
})

test('CLI vision preference wins over legacy Desktop selections',t=>{
  const home=profile(t)
  execFileSync(process.execPath,['--input-type=module','-e',`
    import assert from 'node:assert/strict'
    import {mkdirSync,writeFileSync} from 'node:fs'
    import {selectedModel,selectModel,market,defaultModel} from './src/models.mjs'
    const folder=process.env.HOME+'/Library/Application Support/OpenSkydive/Desktop'
    mkdirSync(folder,{recursive:true})
    const legacy=market.find(m=>m.vision && m.id!==defaultModel)
    writeFileSync(folder+'/vision.json',JSON.stringify({model:legacy.id}))
    assert.equal(selectedModel(),legacy.id)
    selectModel(defaultModel)
    assert.equal(selectedModel(),defaultModel)
  `],{env:{...process.env,HOME:home}})
})
