import test from 'node:test'
import assert from 'node:assert/strict'
import { createTool, apply, adaptTool } from '../src/dsh.mjs'
import { resolveActions } from '../src/actions.mjs'
import { Bridge, executable } from '../src/bridge.mjs'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import vm from 'node:vm'

const agent = { session: {id:'demo', requestHeader: () => ({config:{provider:'fake',model:'test'}})} }
const signal = AbortSignal.timeout(90000)
function fixture(services = {}) {
  const calls = []
  const handlers = {}
  const ctx = {
    get: key => services[key],
    on: (name, fn) => { handlers[name] = fn },
    effect: fn => { handlers.dispose = fn() }
  }
  const tool = createTool(ctx, () => {
    const {promise:closed,resolve:stop} = Promise.withResolvers()
    return { closed, stop, async send(request) {
      calls.push(request)
      return { frame: String(calls.length), mode:calls[0].mode, completed:request.actions?.length ?? 0,
        controls:[{text:'保存', at:[12,34]}], ocr:[{text:'关闭',at:[33,44]}],
        ...(request.image && {jpeg:'YWJj'}) }
    }}
  })
  const call = (args, who = agent) => tool.execute(args, { agent:who,signal })
  return {calls,handlers,call,tool}
}
const start = {op:'start',goal:'标注保存'}
const act = {op:'act',frame:'1',actions:[{kind:'mark',target:'保存'}]}

test('DSH registers both the tool and the skill', () => {
  const registered = []
  const ctx = {on(){},effect(){},tools:{register:t=>registered.push(t.name)},
    skills:{register:s=>registered.push(s.name)}, inject:(_,f)=>f(ctx)}
  apply(ctx)
  assert.deepEqual(registered,['openskydive','openskydive'])
})
test('DSH extends the panel without bypassing input blocks, audio consent or cooperative turns', async () => {
  const ctx = { on(){}, effect(){}, get: () => ({blocked: {get: () => true}}) }
  const turns = new WeakMap()
  const tool = adaptTool(ctx, {coop:{turns}}, fixture().tool)
  for (const op of ['assistant','flow','local','play','listen','web','report'])
    assert.ok(tool.parameters.properties.op.enum.includes(op))
  const call = args => tool.execute(args, {agent,signal})
  await assert.rejects(call({op:'play'}),/SOURCE_AGENT_REQUIRED/)
  await assert.rejects(call({op:'play',sourceAgent:'codex'}),/SOURCE_AGENT_MISMATCH/)
  await assert.rejects(call({op:'play',sourceAgent:'dsh', mode:'control',url:'https://example.org'}), /DSH 已禁止/)
  await assert.rejects(call({op:'listen'}), /audio consent/)
  turns.set(agent, {})
  assert.ok(tool.parameters.properties.op.enum.includes('memory'))
  for (const op of ['strategy']) assert.ok(!tool.parameters.properties.op.enum.includes(op))
  await assert.rejects(call({op:'web'}), /assist/)
})

test('guide rejects edits, stale frames, duplicate sessions and foreign agents', async () => {
  const {call,calls} = fixture()
  await call(start)
  await assert.rejects(call(start))
  await assert.rejects(call({op:'observe'},{}))
  await assert.rejects(call({...act,actions:[{kind:'click',x:10,y:20}]}))
  await call(act)
  assert.deepEqual(calls[1].actions,[{kind:'mark',x:12,y:34}])
  await assert.rejects(call(act))
  await call({op:'stop'})
  await assert.rejects(call({op:'observe'}))
})
test('exact names reject ambiguity and never guess a target', () => {
  const state = {ocr:[{text:'OK'},{text:'OK'}]}
  for (const target of ['OK', 'ok', '']) assert.throws(()=>resolveActions(state,[{kind:'click',target}]))
  assert.throws(()=>resolveActions(state,Array(9).fill({kind:'wait'})))
})
test('DSH system input preference applies before start and to running sessions',async()=>{
  let blocked=true
  const {call}=fixture({cuaInputPreference:{blocked:{get:()=>blocked}}})
  await assert.rejects(call({...start,mode:'control'}))
  blocked=false
  await call({...start,mode:'control'})
  blocked=true
  await assert.rejects(call(act))
})
test('screenshots require opt-in, a capable model and attachment storage',async()=>{
  const services = {llm:{resolveModelInfo:async()=>({inputModalities:['image']})},
    attachments:{saveImages:async images=>{
      assert.equal(images[0].data.toString(),'abc')
      return [{id:'image-1'}]
    }}}
  let { call,tool }=fixture(services)
  assert.equal((await call(start)).attachment,undefined)
  await call({op:'stop'})
  const result=await call({...start,image:true})
  assert.equal(result.jpeg,undefined)
  assert.equal(tool.output.render({},result)[1].attachment.id,'image-1')
  assert.equal((await fixture().call({...start,image:true})).imageUnavailable,true)
})
test('watch reads fresh state and turn cancellation releases the session',async()=>{
  const {call,handlers}=fixture()
  await call(start)
  assert.equal((await call({op:'watch',until:'关闭'})).matched,true)
  await handlers['agent/turn-stopping']({agent})
  await assert.rejects(call(act))
})
test('stream dispatches complete validated batches before generation finishes', async()=>{
  const {call,calls}=fixture({llm:{async *stream(){
    yield {type:'text-delta',text:'[{"kind":"click","tar'}
    assert.equal(calls.length,1)
    yield {type:'text-delta',text:'get":"保存"}]\n'}
    assert.equal(calls.length,2)
    yield {type:'text-delta',text:'[{"kind":"click","target":"关闭"}]'}
    yield {type:'finish',reason:{kind:'stop'}}
  }}})
  await call({...start,mode:'control'})
  const result=await call({op:'flow',frame:'1'})
  assert.equal(result.dispatched,2)
  assert.equal(calls[2].frame,'2')
  assert.equal(calls[2].actions[0].x,33)
})
test('bridge cancellation stops a pending helper and waits for exit', async()=>{
  const bridge=new Bridge(process.execPath,['-e','setInterval(()=>{},1000)'])
  const controller=new AbortController()
  const job=bridge.send({op:'observe'},controller.signal)
  controller.abort()
  await assert.rejects(job)
  await bridge.closed
  assert.equal(bridge.ended,true)
})
test('native validation, panel transitions, coordinate conversion and OCR', {skip:!existsSync(executable)},()=>{
  const result=JSON.parse(execFileSync('bash',['scripts/native-test.sh'],{timeout:180000}))
  assert.equal(result.ok,true)
})
test('native service cannot dispatch input before user consent', {skip:!existsSync(executable)},async()=>{
  const bridge=new Bridge()
  try { await assert.rejects(bridge.send(act,signal),/先开始/) }
  finally { await bridge.stop() }
})
test('DSH client contributes one plane with no dictation duplicates',()=>{
  const source=readFileSync(new URL('../dist/client.js',import.meta.url),'utf8')
  let loaded
  const window={__ModuleLoader__:{load:value=>{loaded=value}}}
  vm.runInNewContext(source,{window,crypto,EventTarget})
  assert.equal(loaded.id,'dsh-openskydive')
  const client=loaded.factory(()=>({}))
  const slots=[], events=[]
  client.apply({effect(){},on:event=>events.push(event),slots:{inject(_,f){f()},register(s){slots.push(s)}}})
  assert.deepEqual(slots.map(s=>s.id),['openskydive-plane'])
  assert.equal(slots[0].name,'conversation.input.right')
  assert.equal(slots[0].inject('demo').sessionId,'demo')
  assert.ok(events.includes('command/executed'))
  assert.doesNotMatch(source,/SpeechRecognition|spacedive-microphone|openskydive-microphone/)
})
