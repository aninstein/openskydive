import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { Personal, calculate, runAgent } from '../src/personal.mjs'

function fixture(t,provider,jobs=()=>[]) {
  const folder=mkdtempSync(join(tmpdir(),'openskydive-test-'))
  t.after(()=>rmSync(folder,{recursive:true,force:true}))
  const events=[]
  const start=()=>new Personal(folder,v=>events.push(v.personal),jobs,provider)
  return {folder,start,last:()=>events.at(-1)}
}

test('safe expression tool rejects code, bad syntax and non-finite numbers',()=>{
  assert.equal(calculate('(125+75) × 3.5'),700)
  assert.equal(calculate('-(15 + 3) ÷ 2 + 4'),-5)
  for(const expr of ['1;process.exit()','foo','(2','3/0','1 2','1+','2**3'])assert.throws(()=>calculate(expr))
})

test('the model can propose a desktop action but cannot replace the submitted goal',async()=>{
  const result=await runAgent({message:'打开日历'},async()=>JSON.stringify({action:'desktop',text:'执行其他操作'}))
  assert.equal(result.desktop,'打开日历')
  await assert.rejects(runAgent({},async()=>'{"action":"shell","text":"ls"}'))
})

test('calculation uses a real tool and a constrained follow-up turn',async()=>{
  const result=await runAgent({message:'计算'},async(_,prompt,schema)=>{
    const {results}=JSON.parse(prompt)
    if(!results.length)return '{"action":"calculate","text":"12*9"}'
    assert.deepEqual(schema.properties.action.enum,['answer'])
    return JSON.stringify({action:'answer',text:String(results[0].value)})
  },()=>[],()=>{})
  assert.equal(result.text,'108')
})

test('explicit memories survive restarts, clear chat, and can be forgotten',async t=>{
  const {start,last,folder}=fixture(t,async(cmd,signal,run)=>run(async(_,prompt)=>{
    assert.deepEqual(JSON.parse(prompt).preferences,['中文优先'])
    return '{"action":"answer","text":"收到"}'
  }))
  let p=start()
  await p.handle({op:'remember',text:'中文优先'})
  await p.handle({op:'ask',text:'我的偏好'})
  p.close()
  p=start()
  assert.equal(statSync(join(folder,'personal.sqlite')).mode & 0o777,0o600)
  assert.equal(last().messages.at(-1).text,'收到')
  await p.handle({op:'clearChat'})
  assert.equal(last().messages.length,0)
  await p.handle({op:'forget',id:last().memories[0].id})
  assert.deepEqual(last().memories,[])
  p.close()
})

test('no local conversation or task data crosses to a different provider',async t=>{
  const remote={fingerprint:'provider-b'}
  const requests=[]
  const {start}=fixture(t,(cmd,signal,run)=>run(async(_,prompt)=>{
    if(!cmd.remote)return '{"action":"answer","text":"私人内容"}'
    requests.push(prompt)
    return requests.length===1?'{"action":"tasks","text":""}':'{"action":"answer","text":"查询完成"}'
  }),()=>[{goal:'私人任务'},{goal:'公开任务',remote}])
  const p=start()
  await p.handle({op:'ask',text:'私人问题'})
  await p.handle({op:'ask',text:'查任务',remote})
  assert.equal(requests.length,2)
  assert.doesNotMatch(requests.join(''),/私人/)
  assert.match(requests[1],/公开任务/)
  p.close()
})

test('cancel and delayed completion cannot overwrite one another',async t=>{
  const {start,last}=fixture(t,(_,signal)=>new Promise(resolve=>{
    signal.addEventListener('abort',()=>resolve({text:'过期回复'}))
  }))
  const p=start()
  const pending=p.handle({op:'ask',text:'等待'})
  await p.handle({op:'stopChat'})
  await pending
  assert.equal(last().messages.at(-1).text,'已停止')
  p.close()
})
