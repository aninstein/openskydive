import test from 'node:test'
import assert from 'node:assert/strict'
import {PassThrough} from 'node:stream'
import {EventEmitter} from 'node:events'
import {createInterface} from 'node:readline'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'

test('native floating protocol sends only committed input and reuses the configured Live pipe', {timeout:12000},async t=>{
  const home=mkdtempSync(join(tmpdir(),'sky-live-panel-'))
  const before=process.env.HOME
  process.env.HOME=home
  t.after(()=>{process.env.HOME=before;rmSync(home,{recursive:true,force:true})})
  const dir=join(home,'Library/Application Support/OpenSkydive')
  mkdirSync(dir,{recursive:true})
  const config={model:'team/assistant-v3:preview',transport:'chat',revision:randomUUID()}
  writeFileSync(join(dir,'realtime.json'),JSON.stringify({...config,endpoint:'https://example.org/v1/chat/completions'}))
  const {launchAssistant}=await import('../src/assistant.mjs')
  const panel=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.emit('close')}})
  let connections=0,closed=0
  const calls=[]
  const connectLive=()=>{
    connections++
    return {async send(request){
      calls.push(request)
      return {content:calls.length%2?'{"intent":"host"}':'文字回复'}
    },stop(){closed++}}
  }
  let response=Promise.withResolvers()
  createInterface({input:panel.stdin}).on('line',line=>{
    const data=JSON.parse(line)
    if(data.error)response.reject(Error(data.error))
    if(data.taskAnswer)response.resolve(data.taskAnswer)
    if(data.conversationEnded)response.resolve('ended')
  })
  const assistant=launchAssistant({transport:panel,connectLive})
  const send=data=>panel.stdout.write(JSON.stringify(data)+'\n')
  try{
    send({op:'ready'})
    await assistant.started
    send({op:'inputPreview',goal:'private draft'})
    for(const dictated of [false,true]){
      response=Promise.withResolvers()
      send({op:'floatTask',goal:dictated?'什么是继承':'什么是多态',mode:'guide',until:'',dictated,liveRevision:config.revision})
      assert.equal(await response.promise,'文字回复')
    }
    assert.equal(connections,1)
    assert.equal(calls.length,4)
    for(const request of calls){
      assert.equal(request.op,'liveGenerate')
      assert.deepEqual(request.liveConfig,config)
      assert.doesNotMatch(JSON.stringify(request),/private draft/)
    }
    response=Promise.withResolvers()
    send({op:'endConversation'})
    assert.equal(await response.promise,'ended')
    assert.equal(closed,1)
  }finally{
    await assistant.stop()
    panel.stdin.end()
    panel.stdout.end()
  }
})

test('without Live the floating panel hands complex goals back to the host without connecting', {timeout:10000},async t=>{
  const home=mkdtempSync(join(tmpdir(),'sky-host-panel-'))
  const before=process.env.HOME
  process.env.HOME=home
  t.after(()=>{process.env.HOME=before;rmSync(home,{recursive:true,force:true})})
  const {launchAssistant}=await import('../src/assistant.mjs')
  const panel=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill(){this.emit('close')}})
  let connections=0
  const response=Promise.withResolvers()
  createInterface({input:panel.stdin}).on('line',line=>{
    const data=JSON.parse(line)
    if(data.error)response.reject(Error(data.error))
    if(data.taskAnswer)response.resolve(data.taskAnswer)
  })
  const assistant=launchAssistant({transport:panel,connectLive:()=>{connections++;throw Error('Unexpected Live connection')}})
  const send=data=>panel.stdout.write(JSON.stringify(data)+'\n')
  try{
    send({op:'ready'})
    await assistant.started
    send({op:'floatTask',goal:'打开计算器，然后点击按钮',mode:'guide',until:'',hostOnly:true})
    assert.match(await response.promise,/Codex.*Claude/)
    assert.equal(connections,0)
  }finally{
    await assistant.stop()
    panel.stdin.end()
    panel.stdout.end()
  }
})
