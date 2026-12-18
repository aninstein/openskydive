import test from 'node:test'
import assert from 'node:assert/strict'
import {runSearch,searchField,submitButton} from '../src/web-task.mjs'
import {searchTask} from '../src/intent.mjs'
import {runLocal} from '../src/local.mjs'

const goal='用 Chrome 打开 example.org，搜索 atlas，然后打开第一条搜索结果，边操作边讲解。'
const task=searchTask(goal)
test('parse complete search chains without taking extra instructions as query terms',()=>{
  assert.deepEqual(task,{page:{routine:'webpage',goal:'https://example.org/',engine:'chrome'},query:'atlas',rank:1,title:undefined,demo:true})
  assert.equal(searchTask('用 Safari 打开必应首页，搜索月球再点开第二条结果').rank,2)
  assert.equal(searchTask('打开谷歌搜索 SwiftUI 然后点击第一条结果').query,'SwiftUI')
  assert.equal(searchTask('打开浏览器，然后打开谷歌首页，在搜索框输入 SwiftUI，点击搜索按钮，再打开第一条结果').query,'SwiftUI')
  for(const s of ['教我如何搜索','不要打开谷歌搜索猫然后点击第一条结果','打开谷歌搜索猫然后点击购买','打开谷歌搜索猫然后打开第一条结果并且发送','打开谷歌搜索猫然后打开第一条结果，我自己点'])assert.equal(searchTask(s),undefined,s)
})

const field={role:'AXTextArea',text:'搜索',at:[450,250],empty:true,focused:true}
const btn={role:'AXButton',text:'站内搜索',at:[460,330]}
const row={role:'AXHeading',text:'Atlas guide',at:[370,410]}
const link={...row,role:'AXLink',at:[375,395],destination:'end',host:'docs.example.org'}
test('no ambiguous input or click on a reporting/voice button',()=>{
  assert.equal(searchField({items:[field,field]}),undefined)
  assert.equal(submitButton({items:[btn,{...btn,text:'按语音搜索'},{...btn,text:'举报不当的联想查询'}]},field),btn)
  assert.equal(submitButton({items:[btn,btn]},field),undefined)
  assert.equal(submitButton({items:[{...btn,text:'举报不当的联想查询'}]},field),undefined)
})
async function execute({fail,signal=new AbortController().signal}={}){
  let phase=0,id=0,frame,delay=0,moved=false
  const actions=[],marks=[]
  const snapshot=(extra={})=>{
    const items=phase===0?[field,btn]:phase===1?[{...field,matches:true,empty:false},{...btn,at:[460,moved?610:535]}]:
      phase===2?[link,row]:[{role:'AXHeading',at:[120,180],text:'Atlas guide'}]
    frame=String(++id)
    return {frame,jpeg:'visible',mode:'control',bundle:'browser',width:1100,height:780,controls:items,
      page:{items,host:'example.org',title:phase===2?'atlas results':'Home',id:['home','home','list','end'][phase]},...extra}
  }
  const send=async req=>{
    if(req.op==='start'||req.op==='observe'){
      if(delay&&!--delay)phase++
      return snapshot()
    }
    if(req.op==='activity')return {}
    assert.equal(req.frame,frame)
    const a=req.actions[0]
    if(req.op==='coach'){
      marks.push(a.y)
      return {status:'demo'}
    }
    if(phase===1&&!moved){
      moved=true
      return snapshot({completed:0,interrupted:'stale',stale:true})
    }
    actions.push(a)
    if(fail==='partial')return snapshot({partialInput:true,completed:0,stale:true})
    if(fail==='unknown')return snapshot({interrupted:'timeout'})
    if(!phase && a.kind==='click')return snapshot({completed:1})
    if(!phase)phase++
    else if(phase!==2||fail!=='no-navigation')delay=3
    return snapshot({completed:1})
  }
  const result=await runSearch(send,{goal,limit:12},task,signal,()=>{},()=>{},()=>{},async()=>{})
  return {result,actions,marks}
}
test('single goal moves the button twice, waits for delayed navigation and opens just one result',async()=>{
  const {result,actions,marks}=await execute()
  assert.equal(result.status,'web-verified')
  assert.equal(result.completed,5)
  assert.deepEqual(actions.map(a=>a.kind),['click','type','click','click'])
  assert.deepEqual(marks,[250,535,610,410])
  assert.equal(actions[2].y,610)
})
test('lost receipts and missing navigation never trigger a second submission',async()=>{
  for(const fail of ['partial','unknown','no-navigation']){
    const {result,actions}=await execute({fail})
    assert.equal(result.status,fail==='no-navigation'?'web-unverified':'interrupted')
    assert.equal(actions.length,fail==='no-navigation'?4:1)
  }
})
test('ordinary visual plan cannot click a moving button twice after waiting',async()=>{
  const actions=[]
  let n=0
  const api=async()=>new Response(JSON.stringify({message:{content:JSON.stringify(n++===1?{kind:'wait',ms:100}:{kind:'click',id:1})},done:true}))
  const result=await runLocal(api,async req=>{
    if(req.op==='act')actions.push(req.actions[0].kind)
    return {frame:String(n),mode:'control',width:900,height:800,controls:[{...btn,at:[420,310+n*30]}],completed:1}
  },{goal:'继续操作',mode:'control'},AbortSignal.timeout(5000))
  assert.equal(result.status,'repeat-blocked')
  assert.deepEqual(actions,['click','wait'])
})
