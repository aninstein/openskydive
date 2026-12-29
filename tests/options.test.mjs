import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decodeStep, runLocal } from '../src/local.mjs'
import { TaskQueue } from '../src/tasks.mjs'
import { apply } from '../src/index.mjs'

const remote = { provider:'DeepSeek', model:'sample', images:false, fingerprint:'a'.repeat(64) }
const control = { role:'AXButton', text:'保存', at:[125,345] }
const screen = { mode:'guide', frame:'1', controls:[control], jpeg:'private-frame' }

test('2B control echoes must match a real observed control',()=>{
  const echo = c => decodeStep(JSON.stringify({kind:'mark',target:JSON.stringify(c)}),screen)
  assert.equal(echo(control).target,'保存')
  assert.notEqual(echo({...control,at:[4,5]}).target,'保存')
})

test('online route uses explicit consent, no Ollama and optional screenshot',async()=>{
  for (const images of [false,true]) {
    const calls = []
    const result = await runLocal(null,async req=>{
      calls.push(req)
      if (req.op === 'plan') return {content:JSON.stringify({kind:'mark',target:'保存'})}
      return {...screen,completed:1}
    },{mode:'guide',goal:'标出保存按钮',remote:{...remote,images}},AbortSignal.timeout(2000))
    assert.equal(result.status,'marked')
    assert.deepEqual(calls.map(c=>c.op),['start','plan','act'])
    assert.equal(calls[0].local,false)
    assert.equal(calls[0].image,images)
    assert.equal(calls[1].jpeg,images ? screen.jpeg : undefined)
    assert.equal(JSON.stringify(calls).includes(screen.jpeg),images)
    assert.equal(calls[2].actions[0].x,125)
  }
})

test('bad remote output or unauthorized edits do not reach act or fall back',async()=>{
  for (const content of ['not json','{"kind":"click","target":"保存"}',null]) {
    const calls = []
    const result = await runLocal(null,async req=>{
      calls.push(req.op)
      if (req.op === 'plan') {
        if (!content) throw Error('API 401')
        return {content}
      }
      return screen
    },{mode:'guide',goal:'mark',remote},AbortSignal.timeout(2000))
    assert.deepEqual(calls,['start','plan'])
    assert.equal(result.status,!content ? 'API 401' : content==='not json' ? 'online-format' : 'online-action')
  }
})

test('slash command acknowledges inline launch without invoking a native assistant',async()=>{
  let command
  const ctx = {on(){},effect(){},inject(_,f){f(ctx)},tools:{register(){}},skills:{register(){}},
    commands:{register(c){command=c}}}
  apply(ctx)
  assert.equal(command.name,'sky')
  assert.equal((await command.handler({rawInput:'do not upload'})).kind,'error')
  assert.equal((await command.handler({rawInput:''})).kind,'success')
})

test('the vision role survives queue snapshots without API credentials',()=>{
  const queue=new TaskQueue({update(){}})
  queue.command({op:'hold'})
  const vision={...remote,vision:true,images:true}
  queue.add({goal:'Inspect the editor',remote:{...vision,base:'private',key:'private'}})
  assert.deepEqual(queue.jobs[0].remote,vision)
})

test('legacy vision assignments cannot switch provider or override the saved selection',async()=>{
  const {createEngine}=await import('../src/engine.mjs')
  const engine=createEngine(()=>{
    const {promise:closed,resolve:stop}=Promise.withResolvers()
    return {closed,stop,async send(request){
      assert.equal(request.op,'visionSelection')
      return {selection:'online',remote:{...remote,vision:true}}
    }}
  })
  const job={op:'vision',goal:'mark Save',mode:'guide'}
  await assert.rejects(engine.call({...job,model:'arbitrary'}),/Invalid field/)
  await assert.rejects(engine.call(job),/config/)
})

test('online failures identify the stage without disclosing transport details',async()=>{
  const cases = [
    ['API 400','API 400'],['API 429','API 429'],['API 502','API 502'],
    ['在线配置已改变，请重新创建任务。','online-config'],
    ['在线请求超时','online-timeout'],['在线服务连接失败','online-network'],
    ['API 返回格式异常，请核对模型和接口。','online-response'],
    ['untrusted provider content','online-failed']
  ]
  for(const [message,status] of cases) {
    const result=await runLocal(null,async req=>{
      if(req.op==='plan')throw Error(message)
      return screen
    },{mode:'guide',goal:'mark',remote},AbortSignal.timeout(1000))
    assert.deepEqual(result,{status,model:remote.model,completed:0})
  }
})
