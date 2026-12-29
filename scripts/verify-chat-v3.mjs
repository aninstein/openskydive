// Real isolated Chromium, synthetic contacts only. A browser adapter substitutes
// for the macOS frame provider. There are no accounts or network endpoints.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {messageIntent,messageRevision,messageSteps,deliverMessage} from '../src/message.mjs'
import {LiveInput,LiveTurn} from '../src/live-input.mjs'
import {withModel} from './live-client.mjs'
import {selectedModel} from '../src/models.mjs'
const browser=await chromium.launch({channel:'chrome',headless:true})
const goal='在飞书找昌老师发你好'
const model=selectedModel()
const signal=AbortSignal.timeout(120000)
async function exercise(api,scenario){
  const page=await browser.newPage({viewport:{width:1000,height:800}})
  await page.route('**/*',r=>r.abort())
  await page.setContent(`<!doctype html><meta charset="utf-8">
    <style>body{font:20px sans-serif}input,button,h2,span{position:absolute;left:30px;top:30px;font:inherit}
    #results button{top:160px}#results button+button{top:240px}h2{left:360px;top:20px}
    #draft{top:705px;left:360px;width:430px}span{top:490px;left:820px}</style>
    <input type=search placeholder="搜索"><div id=results></div><h2></h2><div id=chat></div>
    <script>
    const search=document.querySelector('input')
    search.oninput=()=>{
      results.replaceChildren()
      if(!['昌老师','王老师'].includes(search.value))return
      for(let i=0;i<${scenario==='duplicate'?2:1};i++){
        const person=document.createElement('button')
        person.textContent=search.value
        results.appendChild(person)
        person.onclick=()=>{
          document.querySelector('h2').textContent=person.textContent
          results.replaceChildren()
          search.value=''
          const draft=document.createElement('input')
          draft.id='draft'
          draft.placeholder='输入消息'
          draft.value=${JSON.stringify(scenario==='existing'?'人工未发送的原稿':'')}
          draft.onkeydown=e=>{
            if(e.key!=='Enter')return
            e.preventDefault()
            const bubble=document.createElement('span')
            bubble.textContent=draft.value
            chat.appendChild(bubble)
            draft.value=''
          }
          chat.appendChild(draft)
        }
      }
    }
    </script>`)
  const input=new LiveInput({logging:false})
  const turn=new LiveTurn(input,'local',goal,'text')
  const job=messageIntent(scenario==='manual'?goal+'，先别发':goal)
  turn.plan(messageSteps(job))
  const receipts=[]
  let frame=0,posted=0,changed=false
  const send=async req=>{
    if(req.op==='act'){
      assert.equal(req.frame,String(frame))
      const [a]=req.actions
      if(a.kind==='click')await page.mouse.click(a.x,a.y)
      else if(a.kind==='type')await page.keyboard.type(a.text)
      else if(a.key==='a'){
        assert.equal(req.priorQuery,'昌老师')
        assert.deepEqual(a.modifiers,['cmd'])
        await page.keyboard.press('ControlOrMeta+a')
      }
      else {
        assert.equal(a.key,'enter')
        assert.equal(++posted,1)
        await page.keyboard.press('Enter')
        if(scenario==='lost')throw Error('lost reply')
      }
      if(!changed&&scenario==='veto'&&a.text===job.text){
        turn.writing=true
        turn.revision={updated:messageRevision(job,'先别发'),rev:input.append('先别发','voice')}
        changed=true
      }
      if(!changed&&scenario==='manual'){
        await page.keyboard.type('昌老师')
        changed=true
      }
      if(!changed&&(scenario==='revise'||(['late','edited','body'].includes(scenario)&&a.text==='昌老师'))){
        if(scenario==='edited')await page.keyboard.type('的笔记')
        const text=scenario==='body'?'内容改成“明天见”，先别发':'等下，换成王老师，先别发'
        turn.revision={updated:messageRevision(job,text),rev:input.append(text)}
        changed=true
      }
    }
    const snapshot=await page.evaluate(expected=>{
      const controls=[],result={controls}
      for(const item of document.querySelectorAll('h2,input,button,span')){
        const {x,y,width,height}=item.getBoundingClientRect()
        const box=[x,y,width,height].map(Math.round)
        const role=item.type==='search'?'AXSearchField':item.tagName==='INPUT'?'AXTextField':'AXStaticText'
        controls.push({text:item.value||item.placeholder||item.textContent,at:[Math.round(x+width/2),Math.round(y+height/2)],role,box})
        if(document.activeElement===item&&item.tagName==='INPUT')result.editor={role,box,matches:item.value===expected,selectedAll:item.selectionStart===0&&item.selectionEnd===item.value.length}
      }
      return result
    },req.expected)
    return {...snapshot,mode:'control',width:1000,height:800,frame:String(++frame),completed:req.op==='act'?1:0,windowID:1,displayID:1,
      applications:{飞书:'local.chat.fixture'},bundle:'local.chat.fixture',windowBox:[0,0,1000,800],
      jpeg:(await page.screenshot({type:'jpeg'})).toString('base64')}
  }
  const trace={checkpoint:(i,label,state,f,ms)=>receipts.push([i+1,label,state,ms])}
  const result=await deliverMessage(api,send,{goal,job,model,liveTurn:turn,rounds:14,trace},signal)
  const recipient=await page.locator('h2').innerText()
  const sent=await page.locator('span').allTextContents()
  const draft=await page.locator('#draft').count()?await page.locator('#draft').inputValue():''
  console.log(JSON.stringify({scenario,status:result.status,recipient,draft,sent,receipts}))
  const query=await page.inputValue('input[type=search]')
  await page.close()
  if(scenario==='veto')assert.deepEqual([recipient,draft,sent,result.status],['昌老师','你好',[],'draft-verified'])
  if(scenario==='body')assert.deepEqual([recipient,draft,sent,result.status],['昌老师','明天见',[],'draft-verified'])
  if(scenario==='edited')assert.deepEqual([recipient,query,sent,result.status],['','昌老师的笔记',[],'focus-changed'])
  if(scenario==='revise'||scenario==='late')assert.deepEqual([recipient,draft,sent,result.status],['王老师','你好',[],'draft-verified'])
  if(scenario==='manual'){
    assert.deepEqual([recipient,draft,sent,result.status],['昌老师','你好',[],'draft-verified'])
    assert.equal(receipts.filter(r=>r[2]==='manual').length,1)
    assert.equal(receipts.filter(r=>r[1]==='输入联系人').length,0)
  }
  if(scenario==='existing')assert.deepEqual([draft,sent,result.status],['人工未发送的原稿',[],'draft-mismatch'])
  if(scenario==='duplicate')assert.deepEqual([recipient,sent,result.status],['',[],'ambiguous-recipient'])
  if(['normal','lost'].includes(scenario))assert.deepEqual([recipient,draft,sent,result.status],['昌老师','',['你好'],scenario==='lost'?'send-unknown':'message-visible'])
}
try{
  await withModel(signal,async api=>{
    for(const scenario of ['veto','late','edited','body','revise','manual','existing','duplicate','normal','lost'])await exercise(api,scenario)
  })
}finally{await browser.close()}
