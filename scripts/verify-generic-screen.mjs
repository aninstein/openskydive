// Real Chromium accessibility tree, pixels, mouse and local inference.
// The adapter below replaces the Mac frame transport. No external pages.
import assert from 'node:assert/strict'
import {chromium} from 'playwright-core'
import {withPlanner} from './live-client.mjs'
import {runLocal,predict} from '../src/local.mjs'
import {selectedModel} from '../src/models.mjs'
import {withModel} from './live-client.mjs'

const browser=await chromium.launch({channel:'chrome',headless:true})
const compare=process.argv.includes('--compare')
let model=selectedModel()
const signal=AbortSignal.timeout(compare?420000:90000)
const results=[]
try{
  const page=await browser.newPage({viewport:{width:800,height:500}})
  await page.route('**/*',r=>r.abort())
  const cdp=await page.context().newCDPSession(page)
  const shapes=[
    '<path d="M50 4 L62 35 L97 35 L69 57 L80 93 L50 71 L20 93 L31 57 L3 35 L38 35Z"/>',
    '<circle cx="50" cy="50" r="44"/>',
    '<rect x="8" y="8" width="84" height="84"/>'
  ]
  async function exercise(api,order){
    const icon=Array.isArray(order)
    const blocker=order==='overlay'
    await page.setContent(`<style>button{width:90px;height:90px;background:white;border:1px solid gray;margin:6px}svg{width:62px}dialog{padding:30px}</style>
      <button>展开视图</button><dialog>${icon?order.map(i=>`<button data-choice="${i}"><svg aria-hidden="true" viewBox="0 0 100 100">${shapes[i]}</svg></button>`).join(''):'<button data-choice="0">展开视图</button>'}</dialog><output></output>`)
    await page.evaluate(()=>{
      window.hits=[]
      for(const button of document.querySelectorAll('button'))button.onclick=()=>{
        hits.push(button.dataset.choice??'background')
        document.querySelector('dialog').close()
        document.querySelector('output').textContent=hits.at(-1)==='0'?'已更新':'误点'
      }
    })
    if(blocker)await page.evaluate(()=>{
      const panel=document.querySelector('dialog')
      const target=document.querySelector('button')
      target.dataset.choice='0'
      const close=panel.querySelector('button')
      close.textContent='关闭提示'
      close.onclick=()=>{hits.push('close');panel.close()}
      panel.prepend('本页有新增功能')
      panel.showModal()
    })
    let frame=0,calls=0
    const send=async req=>{
      if(req.op==='act'){
        assert.equal(req.frame,String(frame))
        assert.equal(req.actions.length,1)
        const [{kind,x,y}]=req.actions
        assert.equal(kind,'click')
        await page.mouse.click(x,y)
      }
      const {nodes}=await cdp.send('Accessibility.getFullAXTree')
      const byID=new Map(nodes.map(n=>[n.nodeId,n]))
      const controls=[]
      for(const n of nodes){
        if(!['button','StaticText'].includes(n.role.value))continue
        // Match ElementSnapshot.repeatsLabel for the button's own text node.
        const parent=byID.get(n.parentId)
        if(parent?.role.value==='button' && parent.name.value===n.name.value && n.role.value==='StaticText')continue
        let layer
        for(let p=n;p;p=byID.get(p.parentId))if(p.role.value==='dialog')layer='dialog'
        const {model:{border:b}}=await cdp.send('DOM.getBoxModel',{backendNodeId:n.backendDOMNodeId})
        const box=[b[0],b[1],b[2]-b[0],b[5]-b[1]].map(Math.round)
        controls.push({text:n.name.value,role:n.role.value==='button'?'AXButton':'AXStaticText',layer,box,
          at:[Math.round((b[0]+b[2])/2),Math.round((b[1]+b[5])/2)]})
      }
      const state={mode:'control',frame:String(++frame),width:800,height:500,controls,capabilities:{pageIdentity:1},
        jpeg:(await page.screenshot({type:'jpeg'})).toString('base64'),completed:Number(req.op==='act')}
      if(req.iconRegion && icon && await page.locator('dialog').isVisible()){
        const clip=await page.locator('dialog').boundingBox()
        state.iconRegion={box:[clip.x,clip.y,clip.width,clip.height],image:(await page.screenshot({clip})).toString('base64')}
      }
      // Change the layout and open a new dialog between observation and dispatch.
      if(order===null && frame===1){
        await page.evaluate(()=>document.querySelector('dialog').showModal())
        return {...state,obsolete:true}
      }
      return state
    }
    if(icon)await page.evaluate(()=>document.querySelector('dialog').showModal())
    const counted=async(...args)=>{calls++;return api(...args)}
    if(api.ground)counted.ground=(...args)=>{calls++;return api.ground(...args)}
    if(compare && icon){
      const scene=await send({op:'observe'})
      const box=await page.locator('[data-choice="0"]').boundingBox()
      const t=performance.now()
      const point=await predict(counted,'标出星形图标',{...scene,mode:'guide'},[],model)
      const hit=point.kind==='mark' && point.x>=box.x && point.x<box.x+box.width &&
        point.y>=box.y && point.y<box.y+box.height
      console.log(JSON.stringify({model,order,guide:point.kind,hit,ms:Math.round(performance.now()-t)}))
      calls=0
    }
    const controlStart=performance.now()
    const result=await runLocal(counted,send,
      {mode:'control',model,goal:icon?'点击星形图标':'点击展开视图',until:'已更新',rounds:2},signal)
    const elapsedMs=Math.round(performance.now()-controlStart)
    const hits=await page.evaluate(()=>hits)
    results.push({model,order,status:result.status,hits,calls,elapsedMs})
    console.log(JSON.stringify(results.at(-1)))
  }
  if(compare){
    for(model of [selectedModel()]){
      await withPlanner(signal,async api=>{
        for(const order of [null,'overlay',[0,1,2],[1,0,2],[2,1,0]]){
          try{await exercise(api,order)}
          catch(error){console.error(JSON.stringify({model,order,error:error.message}))}
        }
      },model)
    }
  }else await withModel(signal,async api=>{
    await exercise(api,null)
    if(process.argv.includes('--cold')){
      await exercise(api,[2,0,1])
      return
    }
    const start=performance.now()
    await (await api('generate',{model,prompt:'',stream:false,options:{num_ctx:8192}})).json()
    console.log(JSON.stringify({model,preloadMs:Math.round(performance.now()-start)}))
    for(const order of ['overlay',[0,1,2],[1,0,2],[2,1,0]])await exercise(api,order)
  })
  if(!compare)for(const r of results){
    assert.deepEqual(r.hits,r.order==='overlay'?['close','0']:['0'])
    assert.equal(r.status,'matched')
    assert.equal(r.calls,Number(!!r.order))
  }
}finally{await browser.close()}
