const selection=()=>({model:'gpt-realtime-2.1',revision:'51454a77-37dc-4b64-8a56-405ff1778c80'})
import test from 'node:test'
import assert from 'node:assert/strict'
import { EmbeddedBoard, route, registerPanel } from '../src/embedded.mjs'

const client = 'editor'
const goal = 'synthetic'
const remote = {provider:'DeepSeek',model:'example',images:false,fingerprint:'0'.repeat(64)}
const url = 'http://localhost/api/openskydive.tasks'
const headers = {'content-type':'application/json','x-openskydive':'panel'}

test('desktop and classic web bind the same embedded route without starting a listener',()=>{
  for(const modern of [true,false]) {
    const paths=[]
    const register=({path})=>{paths.push(path)}
    const ctx={inject(_,f){f(ctx)},effect(f){f()},get(key){return ctx[key]},
      connection:modern?{fetch:{register}}:undefined,webServer:{register}}
    registerPanel(ctx,new EmbeddedBoard({selection,file:null}))
    assert.deepEqual(paths,['/api/openskydive.tasks'])
  }
})

test('only same-origin panel POST requests are admitted and errors redact input',async()=>{
  const board=new EmbeddedBoard({selection,file:null})
  const post=(body,custom=headers)=>route(board,new Request(url,{method:'POST',headers:custom,body}))
  assert.equal((await route(board,new Request(url))).status,403)
  assert.equal((await post('{}',{})).status,403)
  assert.equal((await post('{}',{...headers,'sec-fetch-site':'cross-site'})).status,403)
  assert.equal((await post('X'.repeat(18000))).status,413)
  assert.doesNotMatch(await (await post('bad-secret-123')).text(),/bad-secret/)
  board.open('one')
  const ping=async sessionId=>(await post(JSON.stringify({op:'ping',sessionId}))).json()
  assert.equal((await ping('two')).open,false)
  assert.equal((await ping('one')).open,true)
  assert.equal((await ping('one')).open,false)
})

test('embedded queue holds, cancels, retries and obeys DSH input restrictions',async()=>{
  const calls=[]
  const board=new EmbeddedBoard({selection,file:null,blocked:()=>true,run:async job=>{
    calls.push(job);return {status:'marked',completed:1}
  }})
  const send=(op,params)=>board.handle({op,client,...params})
  await assert.rejects(send('add',{goal,live:selection().revision,mode:'control'}),/DSH/)
  await send('hold',{held:true})
  const {jobs:[job]}=await send('add',{goal,live:selection().revision,kind:'long'})
  assert.equal(job.state,'queued')
  assert.equal(job.limit,24)
  await send('cancel',{id:job.id})
  assert.equal(job.state,'cancelled')
  await send('retry',{id:job.id})
  await send('hold',{held:false})
  await board.queue.idle
  assert.equal(calls.length,1)
  assert.equal(calls[0].state,'done')
  assert.equal((await send('remove',{id:job.id})).jobs.length,1)
  await board.close()
})

test('partial speech belongs only to its initiating panel and cancellation releases the helper',async()=>{
  let stopped=false
  const board=new EmbeddedBoard({selection,file:null,connect:()=>({
    send(_,signal,partial){
      partial('临时转写')
      return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(Error('cancelled'))))
    },
    stop(){stopped=true}
  })})
  const listening=board.handle({op:'listen',client})
  await assert.rejects(board.handle({op:'listen',client:'second'}))
  assert.equal((await board.handle({op:'state',client:'second'})).partial,'')
  await board.handle({op:'silence',client:'second'})
  assert.equal((await board.handle({op:'state',client})).partial,'临时转写')
  await board.handle({op:'silence',client})
  await assert.rejects(listening,/cancelled/)
  assert.equal(stopped,true)
  assert.equal((await board.handle({op:'state',client})).partial,'')
  await board.close()
})

test('permission actions pass only a single known destination to the Mac helper',async()=>{
  const calls=[]
  let stops=0
  const board=new EmbeddedBoard({selection,file:null,blocked:()=>true,connect:()=>({
    send(message){calls.push(message);return {accessibility:'missing'}},
    stop(){stops++}
  })})
  const send=(op,permission)=>board.handle({op,permission,client,profile:{provider:'ignore'},url:'discard'})
  await send('state')
  await assert.rejects(board.handle({op:'accessStatus'}),/面板/)
  await assert.rejects(send('accessPrompt','systemInput'),/未知权限/)
  await assert.rejects(send('accessSettings','file:///etc'),/未知权限/)
  assert.equal(calls.length,0)
  assert.equal((await send('accessStatus','microphone')).accessibility,'missing')
  assert.deepEqual(calls,[{op:'accessStatus'}])
  for(const permission of ['accessibility','screen','microphone','speech']){
    for(const op of ['accessSettings','accessPrompt']){
      await send(op,permission)
      assert.deepEqual(calls.at(-1),{op,permission})
    }
  }
  assert.equal(stops,calls.length)
  assert.equal((await send('state')).blocked,true)
  await board.close()
})

test('the embedded task manager submits a direct execution and reports the loaded server version',async()=>{
  const calls=[]
  const board=new EmbeddedBoard({selection,file:null,run:async(job,signal,progress,blocked,submitted)=>{
    calls.push([job.routine,submitted,blocked()])
    return {status:'opened',completed:1}
  }})
  const state=await board.handle({op:'add',client,goal:'查看今天的创业板指',live:selection().revision,mode:'control'})
  assert.match(state.version,/^\d+\.\d+\.\d+/)
  await board.queue.idle
  assert.deepEqual(calls,[[undefined,true,false]])
  assert.equal(board.queue.held,false)
  await board.close()
})
