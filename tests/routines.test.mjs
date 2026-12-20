import test from 'node:test'
import assert from 'node:assert/strict'
import { direct, chatTools, shortcuts } from '../src/intent.mjs'
import { runRoutine, documentURL, quote } from '../src/routines.mjs'
import { prepareStep } from '../src/vision.mjs'
import { EmbeddedBoard } from '../src/embedded.mjs'

const signal=new AbortController().signal
const control=goal=>direct({mode:'control',goal})
const doc='帮我打开飞书创建一个空的飞书文档'
const market='帮我打开浏览器看下今天的创业板指数'
const example='帮我打开微信给文件助手发一句今天天气真好'
const receipt={ok:true,identity:'user',data:{document:{document_id:'Ab012',url:'https://example.my.larkoffice.com/docx/Ab012'}}}

test('document and quote shortcuts require explicit selection',()=>{
  for(const goal of [doc,market,'查看今天的创业板指',...Object.values(shortcuts)]){
    assert.equal(control(goal),undefined)
    assert.equal(direct({goal,mode:'guide'}),undefined)
  }
  assert.equal(direct({goal:market,shortcut:'document',mode:'control'}),undefined)
  assert.equal(direct({goal:shortcuts.document,shortcut:'document',mode:'guide'}),undefined)
})
const shortcut=key=>direct({goal:shortcuts[key],shortcut:key,mode:'control'})
test('explicit WeChat launches verify activation without treating compound goals as complete',async()=>{
  for (const goal of ['帮我打开一下那个微信','打开微信','启动 WeChat','切换到微信。','Open WeChat']) {
    assert.deepEqual(control(goal),{routine:'wechat'})
    for (const mode of ['read','guide']) assert.equal(direct({goal,mode}),undefined)
    assert.equal(direct({goal,mode:'control',until:'窗口文字'}),undefined)
  }
  for (const goal of [example,'不要打开微信','打开微信支付','在微信找一个联系人','微信里搜索天气'])
    assert.equal(control(goal),undefined)
  assert.deepEqual(chatTools(example),{message:'今天天气真好'})
  const launch=control('帮我打开一下那个微信')
  for (const status of ['opened','open-failed','app-missing']) {
    const reply={status,completed:status==='opened'?1:0}
    assert.deepEqual(await runRoutine(launch,async request=>{
      assert.deepEqual(request,{op:'routine',routine:'wechat'})
      return reply
    },signal),reply)
  }
})

test('WeChat uses normal desktop control and guide checks',()=>{
  const state={mode:'control',applications:{微信:'com.tencent.xinWeChat'}}
  const step={kind:'open',text:'微信'}
  assert.deepEqual(prepareStep(step,state),{kind:'open',text:'com.tencent.xinWeChat'})
  assert.throws(()=>prepareStep(step,{...state,mode:'guide'}),/仅指引/)
  assert.throws(()=>prepareStep({kind:'open',text:'com.apple.Terminal'},state),/接管/)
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

test('instant application launches never select document or market automation',()=>{
  for(const [goal,name] of [['打开飞书','飞书'],['帮我打开一下那个计算器应用','计算器'],['Open Google Chrome.','Google Chrome'],['启动浏览器','浏览器']]){
    assert.deepEqual(control(goal),{routine:'application',goal:name})
    assert.equal(direct({goal,mode:'read'}),undefined)
    assert.equal(direct({goal,mode:'guide'}),undefined)
    assert.equal(direct({goal,mode:'control',until:'123'}),undefined)
  }
  for(const goal of [doc,market,'打开终端','打开计算器再输入1','open Notes and edit','打开飞书文档','open ~/Downloads','不要打开日历'])assert.equal(control(goal),undefined)
})

test('Dock and Apps launch commands are only selected for complete requests',()=>{
  for(const goal of ['打开 Docker','打开Docker Desktop','open docker desktop'])
    assert.deepEqual(direct({goal,mode:'control'}),{routine:'application',goal:'Docker'})
  assert.deepEqual(direct({goal:'帮我点开微信',mode:'control'}),{routine:'wechat'})
  for(const goal of ['如何打开 Docker','打开 Docker 然后停止容器','不要点开微信','点开微信支付'])
    assert.equal(direct({goal,mode:'control'}),undefined)
  assert.equal(direct({goal:'打开 Docker',mode:'guide'}),undefined)
})
