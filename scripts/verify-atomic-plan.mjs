// Isolated browser integration. Only the native transport is replaced. No
// hosted pages, OS input, stored credentials, or external message delivery.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {preferredLocalPlanner} from '../src/task-planner.mjs'
import {planTasks,executePlan} from '../src/workflow.mjs'
import {observation} from '../src/atomic-plan.mjs'
import {runLocal} from '../src/local.mjs'
import {withModel} from './live-client.mjs'

const signal=AbortSignal.timeout(120000)
const model=await preferredLocalPlanner(signal)
const browser=await chromium.launch({channel:'chrome',headless:true})
try{
  const page=await browser.newPage({viewport:{width:800,height:500}})
  await page.route('**/*',r=>r.abort())
  await page.setContent(`<button id="list">展开列表</button><output></output>
    <dialog>新功能介绍<button>关闭提示</button></dialog>
    <script>
    const hits=[],modal=document.querySelector('dialog'),list=document.querySelector('#list')
    document.addEventListener('click',e=>hits.push(e.target.innerText))
    list.onclick=()=>{
      list.outerHTML='<button id="details">查看详情</button>'
      document.querySelector('#details').onclick=()=>document.querySelector('output').innerText='详情已显示'
    }
    modal.querySelector('button').onclick=()=>modal.close()
    </script>`)
  const cdp=await page.context().newCDPSession(page)
  let frame=0,latest
  const send=async req=>{
    if(req.op==='act'){
      assert.equal(req.frame,String(frame))
      const [{kind,x,y}]=req.actions
      assert.equal(kind,'click')
      await page.mouse.click(x,y)
    }
    const {nodes}=await cdp.send('Accessibility.getFullAXTree')
    const byID=new Map(nodes.map(n=>[n.nodeId,n]))
    const controls=[]
    for(const n of nodes){
      if(!['button','StaticText'].includes(n.role.value)||byID.get(n.parentId)?.role.value==='button')continue
      let layer
      for(let p=n;p;p=byID.get(p.parentId))if(p.role.value==='dialog')layer='dialog'
      const {model:{border:b}}=await cdp.send('DOM.getBoxModel',{backendNodeId:n.backendDOMNodeId})
      controls.push({text:n.name.value,role:n.role.value==='button'?'AXButton':'AXStaticText',
        layer,at:[Math.round((b[0]+b[4])/2),Math.round((b[1]+b[5])/2)]})
    }
    return latest={mode:'control',app:'Chrome',frame:String(++frame),width:800,height:500,controls,
      capabilities:{pageIdentity:1},completed:Number(req.op==='act')}
  }
  const goal='点击展开列表，然后点击查看详情'
  await withModel(signal,async api=>{
    const input={goal,model,mode:'control',signal,api,until:'详情已显示'}
    const start=Date.now()
    const plan=await planTasks(input)
    console.log({model,ms:Date.now()-start,plan:plan.steps.map(s=>s.goal)})
    const result=await executePlan(plan,signal,async(step,i)=>{
      if(i===1 && frame===2)await page.evaluate(()=>document.querySelector('dialog').showModal())
      const atomic={step,next:plan.steps[i+1],request:goal}
      const outcome=await runLocal(api,send,{...step,model,atomic},signal)
      console.log(step.goal,outcome.status)
      return {...outcome,environment:observation(latest)}
    },undefined,async({index,environment,...revision})=>{
      const updated=await planTasks({...input,context:{environment},revision})
      console.log({index,environment,reason:updated.reason,remaining:updated.steps.map(s=>s.goal)})
      return updated
    })
    const hits=await page.evaluate(()=>hits)
    console.log({hits,result,ms:Date.now()-start})
    assert.equal(result.status,'matched')
    assert.deepEqual(hits,['展开列表','关闭提示','查看详情'])
    assert.equal(await page.locator('output').textContent(),'详情已显示')
  })
}finally{await browser.close()}
