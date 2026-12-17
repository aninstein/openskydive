import test from 'node:test'
import assert from 'node:assert/strict'
import { direct, intent, shortcuts } from '../src/intent.mjs'
import { runRoutine, documentURL, quote } from '../src/routines.mjs'
import { runDesktop } from '../src/assistant.mjs'
import { EmbeddedBoard } from '../src/embedded.mjs'

const signal=new AbortController().signal
const control=goal=>direct({mode:'control',goal})
const doc='帮我打开飞书创建一个空的飞书文档'
const market='帮我打开浏览器看下今天的创业板指数'
const example='帮我打开微信给文件助手发一句今天天气真好'
const receipt={ok:true,identity:'user',data:{document:{document_id:'Ab012',url:'https://example.my.larkoffice.com/docx/Ab012'}}}

test('typed requests always use vision, only explicit shortcuts bypass planning',()=>{
  for(const goal of ['打开飞书',doc,market,'查看今天的创业板指','打开计算器',...Object.values(shortcuts)]){
    assert.equal(control(goal),undefined)
    assert.equal(direct({goal,mode:'guide'}),undefined)
  }
  assert.deepEqual(control('打开微信'),{routine:'manual'})
  assert.equal(direct({goal:market,shortcut:'document',mode:'control'}),undefined)
  assert.equal(direct({goal:shortcuts.document,shortcut:'document',mode:'guide'}),undefined)
})
const shortcut=key=>direct({goal:shortcuts[key],shortcut:key,mode:'control'})
test('chat drafts never dispatch an input event, open a helper or invoke a model',async()=>{
  assert.deepEqual(intent(example),{routine:'draft',message:'今天天气真好'})
  const send=()=>assert.fail('unexpected native call')
  assert.deepEqual(await runRoutine(control(example),send,signal),{status:'draft',completed:0})
  assert.equal((await runDesktop({goal:example,mode:'control'},signal)).status,'draft')
  assert.equal((await runRoutine(control('在微信找一个联系人'),send,signal)).status,'manual')
})
test('document creation requires an approved successful launch and is attempted only once',async()=>{
  let count=0
  const create=async()=>{count++;return {status:'doc-unknown'}}
  const plan=shortcut('document')
  await runRoutine(plan,async()=>({status:'app-missing'}),signal,{create})
  await assert.rejects(runRoutine(plan,()=>assert.fail(),AbortSignal.abort(),{create}))
  assert.equal(count,0)
  const result=await runRoutine(plan,async request=>{
    assert.deepEqual(request,{op:'routine',routine:'document'})
    return {status:'opened'}
  },signal,{create})
  assert.equal(count,1)
  assert.equal(result.status,'doc-unknown')
})
test('only a matching HTTPS document receipt for the user is shown',()=>{
  assert.equal(documentURL(receipt),receipt.data.document.url)
  for(const url of ['https://feishu.cn.fake.org/docx/Ab012','https://example.feishu.cn/docx/Wrong','javascript:alert(1)']){
    assert.equal(documentURL({...receipt,data:{document:{document_id:'Ab012',url}}}),undefined)
  }
  assert.equal(documentURL({...receipt,identity:'bot'}),undefined)
  assert.equal(documentURL({...receipt,ok:false}),undefined)
})
test('quote requires the requested security and current Shanghai day',async()=>{
  const day=new Date('2026-05-01T16:01:00Z')
  const fields=Array(33).fill('')
  Object.assign(fields,{1:'创业板指',2:'399006',3:'1234.56',30:'20260502000000',32:'-0.45'})
  const raw='v_sz399006="'+fields.join('~')+'";'
  assert.deepEqual(quote(raw,day),{day:'2026-05-02',time:'00:00',price:'1234.56',change:'-0.45'})
  for(const bad of [raw.replace('20260502','20260501'),raw.replaceAll('399006','399001'),raw.replace('1234.56','NaN'),'']){
    assert.equal(quote(bad,day),undefined)
  }
  const result=await runRoutine(shortcut('chinext'),async()=>({status:'opened'}),signal,{read:async()=>undefined})
  assert.equal(result.status,'page-opened')
})
test('panel to queue returns a document link and respects DSH input policy',async()=>{
  let blocked=true
  const board=new EmbeddedBoard({file:null,blocked:()=>blocked,run:(job,signal)=>runRoutine(direct(job),
    async()=>({status:'opened'}),signal,{create:async()=>({status:'doc-created',url:documentURL(receipt)})})})
  const task={op:'add',client:'panel',goal:shortcuts.document,shortcut:'document',mode:'control'}
  await assert.rejects(board.handle(task),/DSH/)
  blocked=false
  await board.handle(task)
  await board.queue.idle
  const [job]=(await board.handle({op:'state',client:'panel'})).jobs
  assert.equal(job.state,'done')
  assert.equal(job.url,receipt.data.document.url)
  await board.close()
})
