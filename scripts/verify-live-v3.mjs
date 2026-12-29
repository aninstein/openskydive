// Local-only real Chrome acceptance. The native permission boundary is
// explicitly simulated here so no macOS input or account can be touched.
import assert from 'node:assert/strict'
import {createServer} from 'node:http'
import {once} from 'node:events'
import {BrowserRun,formPlan,fillForm} from '../src/browser.mjs'

let posts=0
const server=createServer((req,res)=>{
  if(req.method!=='GET')posts++
  res.setHeader('content-type','text/html; charset=utf-8')
  res.end(`<!doctype html><title>退货登记</title><form method=post>
    <label>订单备注<input id=notes></label>
    <label>仓库<select ${req.url==='/reset'?'onchange="document.getElementById(\'notes\').value=\'\'"':''}><option>西区</option><option>东区</option></select></label>
    <label><input type=checkbox checked>留档</label>
    <label><input type=checkbox>已核对</label>
    <button type=submit>提交</button></form>`)
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
try{
  for(const path of ['/normal','/reset','/halt']){
    const origin='http://127.0.0.1:'+server.address().port
    const signal=new AbortController()
    let permits=0
    const run=new BrowserRun({headless:true,makeBridge:()=>({
      closed:new Promise(()=>{}),stop(){},async send({op,goal}){
        assert.equal(goal,origin)
        if(op==='webCheck' && ++permits===2 && path==='/halt')signal.abort()
      }
    })})
    const plan=formPlan('打开'+origin+path+'，把「订单备注」填入「核对退货单 R-307」，「仓库」选择「东区」，勾选「留档」，勾选「已核对」，不要提交')
    const effects=[]
    try{
      const result=await fillForm(plan,run,signal.signal,{write(){}},()=>{},(...args)=>effects.push(args))
      assert.equal(result.status,path==='/normal'?'web-verified':'web-unverified')
      assert.equal(result.completed,3)
      assert.equal(await run.page.getByLabel('订单备注').inputValue(),path==='/normal'?'核对退货单 R-307':'')
      assert.equal(await run.page.getByLabel('仓库').inputValue(),'东区')
      assert.equal(await run.page.getByLabel('留档').isChecked(),true)
      assert.equal(await run.page.getByLabel('已核对').isChecked(),true)
      assert.equal(effects.length,6)
      console.log(JSON.stringify({path,result,effects,posts,permits}))
    }catch(error){
      if(path!=='/halt'||error.name!=='AbortError')throw error
      assert.equal(effects.length,2)
      console.log(JSON.stringify({path,stopped:true,effects,posts,permits}))
    }finally{await run.close()}
  }
  assert.equal(posts,0)
}finally{server.close()}
