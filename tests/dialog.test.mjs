import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {chatTurn,explicitDesktop,webPlan,personalPlan,lessonPlan,webContinuation} from '../src/intent.mjs'
import {Personal} from '../src/personal.mjs'
import {tutorial} from '../src/tutorial.mjs'
import {runLocal} from '../src/local.mjs'
import {defaultModel as model} from '../src/models.mjs'
import {TaskQueue} from '../src/tasks.mjs'

function setup(t,provider){
  const root=mkdtempSync(join(tmpdir(),'dialog-'))
  const states=[]
  const instance=new Personal(root,({personal})=>states.push(personal),()=>[],provider)
  t.after(()=>{instance.close();rmSync(root,{recursive:true,force:true})})
  return {instance,latest:()=>states.at(-1)}
}
test('browser instructions resolve a page or search, never just the browser or a custom scheme',()=>{
  for(const [text,hostname] of [['打开浏览器打开谷歌首页','www.google.com'],['用 Safari 打开 https://example.org/page','example.org'],['在浏览器里访问 github.com','github.com']])
    assert.equal(new URL(webPlan(text).goal).hostname,hostname)
  const destination=webPlan('帮我打开那个浏览器然后看一下最近的这个大一的行情')
  assert.equal(new URL(destination.goal).searchParams.get('q'),'最近的这个大一的行情')
  assert.equal(webPlan('打开 Chrome 然后搜索 机械键盘').engine,'chrome')
  const multi='打开浏览器然后访问 example.org 然后标出更多信息'
  assert.equal(personalPlan({mode:'control',goal:multi}),undefined)
  assert.deepEqual(webContinuation(multi),{page:{routine:'webpage',goal:'https://example.org/',engine:'default'},remaining:'标出更多信息'})
  assert.equal(webContinuation('打开浏览器，然后搜索天气'),undefined)
  for(const text of ['不要打开百度','打开浏览器','访问 javascript:alert(1)','打开 file:///tmp/a','打开 https://x:y@example.com','打开浏览器搜索猫然后点击购买'])assert.equal(webPlan(text),undefined)
})
test('repeated digits in arithmetic never go through the visual duplicate guard',()=>{
  assert.deepEqual(personalPlan({mode:'control',goal:'用计算器算出 128 × 36 再减 608，保留结果。'}),{routine:'calculator',goal:'128*36-608'})
  assert.deepEqual(personalPlan({mode:'control',goal:'打开计算器并且计算100×100。'}),{routine:'calculator',goal:'100*100'})
  assert.equal(personalPlan({mode:'control',goal:'打开计算器计算1+3再点别的按钮'}),undefined)
  assert.equal(personalPlan({mode:'guide',goal:'打开计算器计算1+3'}),undefined)
  assert.equal(chatTurn('不对，换成计算器').text,'打开计算器')
  assert.ok(chatTurn('停一下').stop)
})
test('spoken and typed desktop requests are submitted exactly once and receipts reach the thread',async t=>{
  const {instance:p,latest}=setup(t,()=>assert.fail('no model for explicit tool'))
  const goals=[]
  p.desktop=text=>({id:String(goals.push(text))})
  await p.handle({op:'ask',text:'打开微信'})
  await p.handle({op:'ask',text:'打开浏览器访问 example.org',spoken:true})
  const jobs=[{id:'1',goal:'打开微信',state:'done',result:'opened'},{id:'2',state:'review',result:'web-submitted'}]
  p.desktopUpdate(jobs)
  p.desktopUpdate(jobs)
  assert.deepEqual(goals,['打开微信','打开浏览器访问 example.org'])
  assert.equal(latest().messages.length,4)
  assert.ok(latest().messages.every(m=>!m.desktop))
  assert.match(latest().messages.at(-1).text,/交给浏览器/)
})
test('chat accepts a second turn even if the previous generation ignores cancellation',async t=>{
  const late=Promise.withResolvers()
  const {instance:p,latest}=setup(t,async cmd=>cmd.text==='第一句'?late.promise:{text:'新答复'})
  const old=p.handle({op:'ask',text:'第一句'})
  await p.handle({op:'ask',text:'补充一句',spoken:true})
  late.resolve({text:'旧答复'})
  await old
  assert.deepEqual(latest().messages.map(m=>m.text),['第一句','补充一句','新答复'])
})
test('interactive tasks go beyond 24 steps, legacy caps unchanged',async()=>{
  const q=new TaskQueue({update(){},async run(job,signal,progress){
    assert.ok(job.limit>=40)
    for(let i=1;i<=40;i++)progress(i,'click')
    return {completed:40,status:'matched'}
  }})
  q.add({goal:'多步',mode:'control',kind:'conversation'})
  await q.idle
  assert.equal(q.jobs[0].completed,40)
})
const screen={width:700,height:400,frame:'f',mode:'control',controls:[{text:'选择',role:'AXButton',at:[320,100]}]}
const response=step=>new Response(JSON.stringify({done:true,message:{content:JSON.stringify(step)}}))
test('a stalled browser cannot wait 23 times',async()=>{
  const result=await runLocal(async()=>response({kind:'wait',ms:200}),async r=>r.op==='act'?{...screen,completed:1}:screen,
    {goal:'继续处理',mode:'control',model,rounds:96},AbortSignal.timeout(3000))
  assert.deepEqual(result,{completed:2,status:'no-progress',model})
})
test('site-independent coaching resolves current targets and does not click during a walkthrough',async()=>{
  for(const goal of ['Google怎么进行搜索','教我在这个页面选择颜色','教我在 docs.example.org 如何操作'])assert.ok(explicitDesktop(goal)&&lessonPlan(goal))
  assert.equal(lessonPlan('如何使用一个函数'),undefined)
  const test=async(demo,label)=>{
    const ops=[]
    const steps=[{kind:'click',id:1,explanation:'点击这里'},{kind:'done',explanation:'看到了结果'}]
    const controller=new AbortController()
    await tutorial(async()=>response(steps.shift()),async req=>{
      ops.push(req.op)
      if(req.op==='coach')return {status:req.mode==='demo'?'demo':'acted'}
      return {...screen,completed:1,controls:[{...screen.controls[0],text:label}]}
    },{goal:'教学',mode:demo?'control':'guide',model,limit:5},{demo},controller.signal,()=>controller.signal,()=>{},()=>{},()=>{})
    return ops
  }
  assert.deepEqual(await test(false,'切换颜色'),['start','coach','observe'])
  assert.deepEqual(await test(true,'切换颜色'),['start','coach','act'])
  assert.deepEqual(await test(true,'删除全部'),['start','coach','observe'])
})
