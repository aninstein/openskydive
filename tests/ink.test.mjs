import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {setImmediate as tick} from 'node:timers/promises'
import {inkIntent,planInk,longest} from '../src/ink.mjs'
import {Personal} from '../src/personal.mjs'
import {runDuplex} from '../src/duplex.mjs'

const goal='请在屏幕上用动画讲解最长递增子序列，给代码划线'
const answer=JSON.stringify({speech:['初始长度是一。','前面必须更小。','不正确的转移','答案是八。'],script:'openApp()'})

test('board commands do not claim ordinary questions or negative requests',()=>{
  for(const s of ['如何打开画板','不要在桌面画流程图','打开桌面上的画图软件','讲解最长递增子序列吗？','标出保存按钮','在屏幕上找出价格'])assert.equal(inkIntent(s),undefined,s)
  for(const [s,k] of [[goal,'lis'],['打开屏幕画板','open'],['退出画板','close'],['在屏幕上画发布流程','flow'],['画一张饼图','pie'],['在桌面画甘特图','gantt']])assert.equal(inkIntent(s),k)
})

test('strict LIS, deterministic transitions and answer, no model supplied code',async()=>{
  assert.deepEqual(longest([3,3,3]),{d:[1,1,1],path:[0]})
  assert.deepEqual(longest([3,1,2,2,5]),{d:[1,1,2,2,3],path:[1,2,4]})
  const plan=await planInk(goal,async()=>answer)
  assert.deepEqual(plan.d,[1,2,2,1,3,4,3])
  assert.equal(plan.anchor,true)
  assert.match(plan.speech.at(-1),/长度是4。.*2、3、5、7/)
  assert.doesNotMatch(JSON.stringify(plan),/不正确|答案是八|openApp/)
  await assert.rejects(planInk(goal+' [1,2,-3]',async()=>answer))
  await assert.rejects(planInk(goal,async()=>'{"speech":["<script>"]}'))
})

test('chart payloads require matching finite data and labels',async()=>{
  const good={speech:['甲占比最高','乙和丙相同'],labels:['甲','乙','丙'],data:[60,20,20]}
  await assert.rejects(planInk('请在桌面画饼图',()=>assert.fail()),/两组/)
  const prepare=fields=>planInk('请在桌面画饼图，甲60，乙20，丙20',async()=>JSON.stringify({...good,...fields}))
  assert.deepEqual(await prepare({}),{kind:'pie',...good})
  for(const data of [[1,2],[-1,2,3],[1,2,null],[1,2,1e20]])await assert.rejects(prepare({data}))
})

test('chat delivers a single plan, invalidated generation cannot reopen a closed board',async t=>{
  const folder=mkdtempSync(join(tmpdir(),'sky-ink-'))
  const wait=Promise.withResolvers(),plans=[]
  const p=new Personal(folder,()=>{},()=>[],(_,signal,run)=>run(()=>wait.promise))
  t.after(()=>{p.close();rmSync(folder,{recursive:true,force:true})})
  p.drawInk=v=>plans.push(v)
  const pending=p.handle({op:'ask',text:goal})
  await tick()
  await p.handle({op:'ask',text:'关闭画板'})
  wait.resolve(answer)
  await pending
  assert.deepEqual(plans,[{kind:'close'}])
  await p.handle({op:'ask',text:goal,spoken:true})
  assert.equal(plans[1].kind,'lis')
})

test('only final live speech generates a board for the current epoch',async()=>{
  const bridge={},requests=[]
  const send=async r=>{requests.push(r);return {status:'listening'}}
  const run=runDuplex(async()=>Response.json({message:{content:answer}}),bridge,send,
    {duplex:true,model:'local',limit:10},AbortSignal.timeout(4000),()=>{},()=>{})
  await tick()
  const speech={epoch:5,event:'speech',text:goal}
  bridge.onLive(speech)
  await tick()
  assert.equal(requests.length,1)
  bridge.onLive({...speech,final:true})
  await tick()
  bridge.onLive({event:'end'})
  await run
  assert.equal(requests.filter(r=>r.op==='liveInk').length,1)
  assert.equal(requests.at(-1).epoch,5)
  assert.equal(requests.at(-1).inkPlan.kind,'lis')
})
