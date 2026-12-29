const selection=()=>({model:'gpt-realtime-2.1',revision:'51454a77-37dc-4b64-8a56-405ff1778c80'})
import {test} from 'node:test'
import assert from 'node:assert/strict'
import {Cooperation} from '../src/cooperate.mjs'
import {EmbeddedBoard} from '../src/embedded.mjs'
import {runLocal} from '../src/local.mjs'
import {defaultModel} from '../src/models.mjs'
import {sessionPort} from '../ui/session.js'

const fields={client:'ui',sessionId:'alpha',receiver:'test',mode:'read',kind:'short',goal:'请整理数据',desktop:'查看目标数字',model:selection().model,liveRevision:selection().revision}
const signal=AbortSignal.timeout(30000)
const agent={session:{id:'alpha'}}
const event=(ticket,owner=agent)=>({agent:owner,turn:1,message:{content:[{type:'text',text:ticket.prompt}]}})
const newTicket=(coop,changes={})=>{
  const t=coop.prepare({...fields,...changes})
  coop.settle({...fields,id:t.id,accepted:true})
  coop.claim(event(t))
  return t
}

test('session port queues a single text block into the selected DSH session only',async()=>{
  let current='alpha',model='example'
  const sent=[]
  const session={sessionId:'alpha',prompt:async(...args)=>{sent.push(args);return {ok:true}}}
  const ctx={get:k=>k==='sessions'?{binding:()=>({session}),list:{getSnapshot:()=>({current})}}:
    {directoryFor:()=>({store:{getSnapshot:()=>({current:{provider:'host',model}})}})}}
  const port=sessionPort(ctx,'alpha')
  const who=port.receiver()
  await port.send('task',who)
  assert.deepEqual(sent,[[[{type:'text',text:'task'}],'queue']])
  model='changed'
  await assert.rejects(port.send('private',who))
  current='other'
  await assert.rejects(port.send('private',who))
  assert.equal(sent.length,1)
})

test('the model cannot grant itself desktop access or reuse another session or turn',()=>{
  const c=new Cooperation()
  const t=c.prepare(fields)
  const other={session:{id:'other'}}
  c.claim(event(t,other))
  assert.throws(()=>c.take(other))
  assert.throws(()=>c.take(agent))
  c.claim(event(t))
  assert.equal(c.take(agent).desktop,fields.desktop)
  assert.throws(()=>c.take(agent))
  c.finish({agent,turn:1},'ended')
  c.claim(event(t))
  assert.throws(()=>c.take(agent))
  assert.equal(c.list('foreign','alpha').length,0)
  assert.equal(c.list('ui','other').length,0)
  newTicket(c,{mode:'tools'})
  assert.throws(()=>c.take(agent))
  newTicket(c)
  c.finish({agent,turn:1},'ended')
  assert.throws(()=>c.take(agent))
  newTicket(c,{mode:'control',goal:'打开微信',desktop:'打开微信'})
  assert.equal(c.take(agent).desktop,'打开微信')
  assert.throws(()=>c.take(agent))
})

test('cancelled and expired grants do not activate',()=>{
  const c=new Cooperation(),t=c.prepare(fields)
  c.settle({...fields,id:t.id,accepted:false})
  c.claim(event(t))
  assert.throws(()=>c.take(agent))
  const fresh=newTicket(c)
  c.records.get(fresh.id).created-=310000
  assert.throws(()=>c.take(agent))
})

test('one-shot read returns lossless JSON, never pixels, and does not save extracted data in task history',async()=>{
  const board=new EmbeddedBoard({selection,file:null,run:async (job,sig,progress,blocked,submitted,answer)=>{
    assert.equal(job.goal,fields.desktop)
    assert.equal(job.mode,'read')
    assert.equal(submitted,true)
    answer('WIND')
    return {status:'model-reports-done',completed:0,jpeg:'secret',ocr:['private']}
  }})
  newTicket(board.coop)
  const result=await board.assist(agent,signal)
  assert.deepEqual(JSON.parse(JSON.stringify(result)),result)
  assert.deepEqual(result,{status:'model-reports-done',completed:0,actions:[],unverifiedScreenData:'WIND'})
  assert.doesNotMatch(JSON.stringify(board.queue.jobs),/WIND|secret|private/)
  await assert.rejects(board.assist(agent,signal))
  await board.close()
})

test('local-only answer is transient and restricted to its requesting client and session',async()=>{
  const board=new EmbeddedBoard({selection,file:null,run:async (_job,_s,_p,_b,_a,reply)=>{
    reply('sensitive')
    return {status:'model-reports-done',completed:0}
  }})
  const {jobs:[job]}=await board.handle({...fields,op:'add',live:selection().revision})
  await board.queue.idle
  for(const extra of [{client:'different'},{sessionId:'other'}]){
    assert.deepEqual((await board.handle({...fields,op:'state',...extra})).answers,{})
  }
  const data=await board.handle({...fields,op:'state'})
  assert.equal(data.answers[job.id],'sensitive')
  assert.doesNotMatch(JSON.stringify(data.jobs),/sensitive/)
  await board.close()
})

test('read-only mode rejects even a model returning a valid click',async()=>{
  const api=async()=>new Response(JSON.stringify({message:{content:'{"kind":"click","target":"value"}'},done:true}))
  const result=await runLocal(api,async req=>{
    assert.equal(req.op,'start')
    assert.equal(req.mode,'guide')
    return {frame:'img',mode:'guide',jpeg:'picture',controls:[{text:'value',at:[2,2]}]}
  },fields,signal)
  assert.equal(result.status,'blocked')
  assert.equal(result.completed,0)
})

test('optional WeChat panel tools still require explicit confirmation',async()=>{
  const requests=[]
  const board=new EmbeddedBoard({selection,file:null,connect:()=>({send:req=>requests.push(req),stop(){}})})
  const run=opts=>board.handle({client:'fake',op:'chatAccess',...opts})
  await assert.rejects(run({permission:'launch'}))
  await assert.rejects(run({permission:'send',confirm:true}))
  await assert.rejects(run({permission:'draft',confirm:true,goal:'abc\n'}))
  await run({permission:'view',confirm:true,actions:[{kind:'click'}],remote:{}})
  assert.deepEqual(requests,[{permission:'view',op:'chatAccess',submitted:true}])
  await board.close()
})

test('delegation is bound to the disclosed receiver even after a model switch',()=>{
  const c=new Cooperation()
  const t=c.prepare({...fields,receiver:'test / small'})
  const other={session:{id:fields.sessionId,requestHeader:()=>({config:{provider:'test',model:'large'}})}}
  c.claim(event(t,other))
  assert.throws(()=>c.take(other),/模型/)
})

test('a raw coordinate guess gets a fresh observation before a labeled button click',async()=>{
  const plans=[{kind:'click',x:20,y:60},{kind:'click',id:1}]
  const api=async()=>new Response(JSON.stringify({message:{content:JSON.stringify(plans.shift())},done:true}))
  const ops=[]
  const res=await runLocal(api,async req=>{
    ops.push(req.op)
    if(req.op==='act')assert.deepEqual(req.actions,[{kind:'click',x:76,y:56}])
    return {mode:'control',frame:req.op,jpeg:'image',width:200,height:120,completed:1,
      controls:[{text:req.op==='act'?'Done':'Next',role:'AXButton',at:[76,56]}]}
  },{mode:'control',goal:'go',until:'Done'},signal)
  assert.equal(res.status,'matched')
  assert.deepEqual(ops,['start','observe','act'])
})
