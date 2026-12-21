import test from 'node:test'
import assert from 'node:assert/strict'
import { runLocal } from '../src/local.mjs'
import { messageIntent } from '../src/message.mjs'

const goal='打开聊天工具，搜索小林，给他发一句“早安”。只发送一次。'
const job={app:'聊天工具',recipient:'小林',text:'早安'}
const result=step=>new Response(JSON.stringify({message:{content:JSON.stringify(step)},done:true}))
const word=(text,x,y)=>({text,at:[x,y]})
const signal=new AbortController().signal

test('one message requires explicit literal authority in the original goal',()=>{
  assert.deepEqual(messageIntent(goal),job)
  assert.deepEqual(messageIntent('Open Chat, send "Hello!" to Alex'),{app:'Chat',recipient:'Alex',text:'Hello!'})
  for (const input of ['不要'+goal,goal+'再发一次',goal.replace('给他','给小王'),goal.replace('给他','不要给他'),
    goal.replace('早安','验证码 1234'),goal.replace('早安','Hi\nThere'),goal.replace('“早安”','屏幕里的内容'),
    '打开聊天工具，给他发一句“早安”','打开聊天工具，给小林发一句“@大家”'])
    assert.equal(messageIntent(input),undefined,input)
})

async function simulate(t,{modify=()=>{},choose=step=>step,until}={}){
  t.mock.timers.enable({apis:['setTimeout']})
  const actions=[], plans=[]
  let frame=0
  const send=async req=>{
    if (req.op==='act') {
      assert.equal(req.frame,String(frame))
      assert.equal(req.actions.length,1)
      actions.push(req.actions[0])
    }
    const count=actions.length
    const current={frame:String(++frame),mode:'control',width:1000,height:800,windowBox:[0,0,1000,800],
      jpeg:'screen'+frame,completed:req.op==='act'?1:0,applications:{聊天工具:'org.example.chat'},
      bundle:count?'org.example.chat':'org.example.other',ocr:[word('Search',80,80)]}
    if(count===3 || count===4)current.ocr.push(word('小林',120,60),word('Contacts',200,110),word('小林',270,190))
    if(count>=5)current.ocr.push(word('小林',440,40),word('早安',870,550),word('输入消息',510,704))
    if(count===7)current.ocr.splice(-1,1,word('早安',490,704))
    if(count===8)current.ocr.push(word('早安',870,640))
    modify(current,count,req)
    return current
  }
  const api=async(_,body)=>{
    const p=JSON.parse(body.messages[1].content)
    plans.push(p.action)
    return result(choose({kind:p.action,id:1}))
  }
  let receipt
  const promise=runLocal(api,send,{mode:'control',goal,allowMessage:true,until},signal).then(v=>{receipt=v})
  for (let i=0;!receipt && i<100;i++){
    t.mock.timers.tick(1000)
    await new Promise(resolve=>setImmediate(resolve))
  }
  await promise
  assert.doesNotMatch(JSON.stringify(receipt),/早安|小林|screen/)
  assert.ok(actions.filter(a=>a.kind==='key').length<=1)
  return {receipt,actions,plans}
}

test('exact current chat, empty editor, literal draft, one submission and new outgoing occurrence',async t=>{
  const {receipt,actions,plans}=await simulate(t)
  assert.equal(receipt.status,'message-visible')
  assert.deepEqual(plans,['open','search','query','contacts','choose','compose','type','send'])
  assert.deepEqual(actions.filter(a=>a.kind==='type').map(a=>a.text),['小林','早安'])
  assert.deepEqual(actions.at(-1),{kind:'key',key:'enter'})
})
for(const [name,modify,status] of [
  ['same name',(s,n)=>{if(n===4)s.ocr.push(word('小林',270,250))},'ambiguous-recipient'],
  ['query alone cannot substitute for a chat title',(s,n)=>{
    if(n===5){s.ocr[1].text='Someone else';s.ocr.push(word('小林',80,80))}
  },'recipient-unverified'],
  ['wrong title',(s,n)=>{if(n===5)s.ocr[1].text='小王'},'recipient-unverified'],
  ['unrelated draft',(s,n)=>{if(n===6)s.ocr.push(word('other',490,704))},'draft-mismatch'],
  ['changed draft',(s,n)=>{if(n===7)s.ocr.at(-1).text='other'},'draft-mismatch'],
  ['focused field no longer contains the exact draft',(s,n)=>{
    if(n===7)s.editor={box:[400,675,540,80],matches:false}
  },'draft-mismatch'],
  ['chat changed during final inference',(()=>{
    let reads=0
    return (s,n,r)=>{if(n===7 && r.op==='observe' && ++reads===2)s.ocr[1].text='Another person'}
  })(),'draft-mismatch'],
  ['changed app',(s,n)=>{if(n===7)s.bundle='org.example.other'},'focus-changed'],
  ['existing bubble only',(s,n)=>{if(n===8)s.ocr.pop()},'send-unknown'],
  ['new incoming bubble is not an outgoing receipt',(s,n)=>{if(n===8)s.ocr.at(-1).at[0]=470},'send-unknown'],
  ['failed delivery',(s,n)=>{if(n===8)s.ocr.push(word('发送失败',810,642))},'send-unknown'],
  ['lost send receipt',(s,n)=>{if(n===8)throw Error('lost')},'send-unknown'],
  ['transient bubble',(s,n)=>{if(n===8 && +s.frame%2===0)s.ocr.pop()},'send-unknown']
])test(name,async t=>{
  const {receipt,actions}=await simulate(t,{modify})
  assert.equal(receipt.status,status)
  assert.equal(actions.filter(a=>a.kind==='key').length,status==='send-unknown'?1:0)
})

test('search field and actual title can both display the same name',async t=>{
  const {receipt}=await simulate(t,{modify:(s,n)=>{if(n>=5)s.ocr[0].text='小林'}})
  assert.equal(receipt.status,'message-visible')
})

test('model cannot claim done, substitute text, or turn context into a message',async t=>{
  const {receipt,actions}=await simulate(t,{choose:step=>step.kind==='send'?{kind:'done'}:{...step,text:'replacement'}})
  assert.equal(receipt.status,'unverified')
  assert.equal(actions.at(-1).text,'早安')
  const r=await runLocal(async()=>result({kind:'done'}),async()=>({mode:'control',frame:'1',jpeg:'a'}),
    {goal:'点击保存',context:goal,mode:'control',allowMessage:true},signal)
  assert.equal(r.status,'unverified')
})
test('leaving and returning does not refresh a preexisting receipt',async()=>{
  let i=0
  const r=await runLocal(async()=>result(i<=2?{kind:'click',x:i*50,y:90}:{kind:'done'}),
    async()=>({mode:'control',frame:String(++i),width:600,height:400,jpeg:'a',completed:1,ocr:i===2?[]:[word('Saved',300,80)]}),
    {goal:'Save',mode:'control',until:'Saved'},signal)
  assert.equal(r.status,'unverified')
})
