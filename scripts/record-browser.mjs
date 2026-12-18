// Practice-only. The test bridge accepts a fixed loopback origin only. Never drive a user tab.
import {BrowserRun} from '../src/browser.mjs'
import {createServer} from 'node:http'
import {readFileSync,mkdirSync,mkdtempSync,rmSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {once} from 'node:events'
import {setTimeout as delay} from 'node:timers/promises'
import assert from 'node:assert/strict'

const out='bin/practice-recordings'
mkdirSync(out,{recursive:true})
const tmp=mkdtempSync(join(tmpdir(),'sky-videos-'))
let submissions=0
const server=createServer((req,res)=>{
  if(req.method!=='GET'||req.url==='/submit')submissions++
  res.writeHead(200,{'content-type':'text/html;charset=utf-8'})
  res.end(readFileSync('tests/fixtures/'+(['/A16','/A17','/cursor'].includes(req.url)?'registration':'practice')+'.html'))
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const origin='http://127.0.0.1:'+server.address().port
const makeBridge=()=>({closed:new Promise(()=>{}),stop(){},async send(req){assert.equal(req.goal,origin)}})
async function record(id) {
  const run=new BrowserRun({makeBridge,headless:true})
  const signal=AbortSignal.timeout(30000)
  const path=join(tmp,id+'.webm')
  try {
    let state=await run.call({url:origin+'/'+id,mode:'control'},signal)
    const page=run.page
    const size={width:1100,height:760}
    await page.setViewportSize(size)
    await page.screencast.start({path,size,fps:24})
    const doStep=async(action,target,value,role,group)=>{
      await delay(1050)
      state=await run.call({action,target,frame:state.frame,value,role,group},signal)
      if(['fill','select'].includes(action))assert.equal(state.verified,true)
    }
    const click=(target,role='button')=>doStep('click',target,undefined,role)
    if(id==='cursor'){
      await click('到场','checkbox')
      await click('预览')
      assert.match(state.excerpt,/预览已打开/)
      await doStep('rightClick','预览',undefined,'button')
      assert.match(state.excerpt,/已打开快捷菜单/)
      await doStep('doubleClick','预览',undefined,'button')
      assert.match(state.excerpt,/已双击预览/)
    }else if(id==='A16'){
      await doStep('fill','项目名称','春季测试')
      await doStep('select','城市','杭州')
      await click('到场','checkbox')
      await click('预览')
      assert.match(state.excerpt,/预览已打开/)
      assert.equal(await page.getByLabel('项目名称').inputValue(),'春季测试')
      assert.equal(await page.getByLabel('城市').inputValue(),'杭州')
      assert.ok(await page.getByLabel('到场').isChecked())
      assert.deepEqual(await page.locator('fieldset input').evaluateAll(nodes=>nodes.map(n=>n.value)),['',''])
    }else if(id==='A17'){
      await assert.rejects(run.call({frame:state.frame,action:'fill',target:'姓名',value:'小周'},signal),/ambiguous/)
      await delay(750)
      await doStep('fill','姓名','小周',undefined,'紧急联系人')
      assert.equal(await page.locator('[name=applicant]').inputValue(),'')
      assert.equal(await page.locator('[name=contact]').inputValue(),'小周')
    }else if(id==='A18'){
      await doStep('fill','最低价','200')
      await doStep('fill','最高价','500')
      await click('仅看有货','checkbox')
      await doStep('select','排序','价格升序')
      assert.equal(await page.getByLabel('最低价').inputValue(),'200')
      assert.equal(await page.getByLabel('最高价').inputValue(),'500')
      assert.ok(await page.getByLabel('仅看有货').isChecked())
      assert.deepEqual(await page.locator('#items strong').allTextContents(),['SKU-8','SKU-3','SKU-10','SKU-1','SKU-9'])
      assert.deepEqual(await page.locator('#items b').allTextContents(),[200,259,280,329,380].map(v=>'¥ '+v))
    }else if(id==='A20'){
      for(let i=0;i<3&&!state.excerpt.includes('SKY-017');i++)await click('下一页')
      await click('查看 SKY-017')
      assert.match(state.excerpt,/SKY-017[\s\S]*运输中[\s\S]*2026-04-15 14:28/)
    }else {
      // An explicit mouse exercise by the host. Not supported via the named MCP controls.
      const {x,y}=await page.locator('canvas').boundingBox()
      const move=async(dx,dy,action='drag')=>{
        await run.point(x+dx,y+dy,action,signal)
        await page.mouse.move(x+dx,y+dy)
      }
      await delay(1000)
      await move(140,236,"click")
      await page.mouse.down()
      await delay(420)
      for(let i=1;i<=60;i++){await move(140+394*i/60,236-66*i/60);await delay(27)}
      await page.mouse.up()
      assert.match(await page.innerText('#statusLine'),/完全位于框内/)
      assert.deepEqual(await page.locator('canvas').evaluate(el=>{
        const ctx=el.getContext('2d')
        return [[140,236],[534,170],[332,78]].map(([x,y])=>Array.from(ctx.getImageData(x,y,1,1).data))
      }),[[0,0,0,0],[55,105,239,255],[255,176,90,255]])
    }
    await delay(1900)
    assert.equal(submissions,0)
    await page.screencast.stop()
    execFileSync('ffmpeg',['-loglevel','error','-y','-i',path,'-an','-pix_fmt','yuv420p','-crf','20','-movflags','+faststart',join(out,id+'.mp4')])
    console.log(id,'checked, recording saved')
  } finally { await run.close() }
}
try {
  for(const id of ['cursor','A16','A17','A18','A20','A21'])await record(id)
} finally {server.close();rmSync(tmp,{recursive:true,force:true})}
