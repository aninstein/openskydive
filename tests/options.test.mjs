import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { selectedModel, selectModel, catalog, defaultModel } from '../src/models.mjs'
import { decodeStep, runLocal } from '../src/local.mjs'
import { TaskQueue } from '../src/tasks.mjs'
import { apply } from '../src/index.mjs'

const remote = { provider:'DeepSeek', model:'sample', images:false, fingerprint:'a'.repeat(64) }
const control = { role:'AXButton', text:'保存', at:[125,345] }
const screen = { mode:'guide', frame:'1', controls:[control], jpeg:'private-frame' }

test('local choice persists, is validated and is independent of queued work', t => {
  const dir = mkdtempSync(join(tmpdir(),'sky-model-'))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  const file = join(dir,'model.json')
  assert.equal(selectedModel(file),defaultModel)
  const queue = new TaskQueue({update(){}})
  queue.command({op:'hold'})
  for (const {id} of catalog) {
    selectModel(id,file)
    queue.add({goal:'mark',model:selectedModel(file)})
  }
  assert.throws(()=>selectModel('../../untrusted',file))
  assert.equal(statSync(file).mode & 0o777,0o600)
  assert.deepEqual(queue.jobs.map(j=>j.model),catalog.map(m=>m.id))
  queue.add({goal:'online',remote:{...remote,key:'not-stored',base:'not-stored'}})
  assert.deepEqual(queue.jobs.at(-1).remote,remote)
})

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

test('configured vision uses the selected endpoint and its screenshot policy, without Ollama',async()=>{
  const {createEngine}=await import('../src/engine.mjs')
  for (const images of [true,false]){
    const calls=[]
    const profile={...remote,vision:true,images}
    const engine=createEngine(()=>{
      const {promise:closed,resolve:stop}=Promise.withResolvers()
      return {closed,stop,async send(command){
        calls.push(command)
        if(command.op==='visionSelection')return {selection:'online',remote:profile}
        if(command.op==='plan')return {content:'{"kind":"mark","target":"保存"}'}
        return {...screen,completed:1}
      }}
    })
    const job={op:'vision',mode:'guide',goal:'mark Save'}
    await assert.rejects(engine.call({...job,model:defaultModel}),/overrides/)
    const result=await engine.call(job)
    assert.equal(result.status,'marked')
    assert.equal(result.model,profile.model)
    assert.deepEqual(calls.map(c=>c.op),['visionSelection','start','plan','act'])
    assert.deepEqual(calls[1].remote,profile)
    assert.equal(calls[1].local,false)
    assert.equal(calls[1].image,images)
    assert.equal(calls[2].jpeg,images?screen.jpeg:undefined)
    assert.ok(!JSON.stringify(result).includes(screen.jpeg))
  }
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
