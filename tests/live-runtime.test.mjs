import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {qualifyLive,alignedEvent} from '../src/live-runtime.mjs'
import {Perception} from '../src/perception.mjs'
import {predict,runLocal} from '../src/local.mjs'
import {createEngine} from '../src/engine.mjs'
const signal=new AbortController().signal
const model='host'
const frame=(sequence,pageRev=1)=>({scope:'preview',pageRev,viewRev:1,sequence,revision:sequence,
  captured:sequence/4,captureUptimeMs:10000+sequence*250,jpeg:'private'+sequence,live:true})
const scene={...frame(4),mode:'guide',frame:'current',width:600,height:300,ocr:[{text:'abc',at:[24,36]}]}
function adapter(overrides={}){
  const frames=[],audio=[],closed=[],opened=[]
  const runtime={
    describe:()=>({version:1,local:true,continuousFrames:true,systemAudioEvents:true,cancel:true,reset:true,close:true}),
    openLive:options=>{
      opened.push(options)
      return {
        async sendFrame(f,s){
          frames.push(f)
          if(f.sequence===3 && f.scope==='probe')return new Promise((_,reject)=>s.addEventListener('abort',()=>reject(s.reason)))
          return 'panel loaded'
        },
        sendAudio(event){audio.push(event);return true},
        reset(){return true},
        close(){closed.push(options)},
        ...overrides
      }
    }
  }
  return {frames,audio,opened,closed,runtime}
}
test('live handshake exercises sample frames, audio event, cancel, reset, close and reconnect',async()=>{
  const {runtime,opened,closed,frames,audio}=adapter()
  const caps=await qualifyLive(runtime,model,signal)
  assert.deepEqual(caps,{continuousFrames:true,cancel:true,reset:true,close:true,systemAudioEvents:true})
  assert.equal(opened.length,2)
  assert.notEqual(opened[0].turnId,opened[1].turnId)
  assert.deepEqual(closed,opened)
  assert.ok(closed.every(x=>x.signal.aborted))
  assert.ok(frames.every(x=>x.scope==='probe' && x.jpeg.startsWith('iVBOR')))
  assert.equal(audio.length,2)
  for(const bad of [{sendFrame:()=>({kind:'click'})},{sendFrame:()=> 'ignores abort'},{reset:()=>false},
    {close(){throw Error()}},{sendAudio:()=>false},{sendFrame:()=>'{"kind":"click"}'}]){
    const sample=adapter(bad)
    assert.equal(await qualifyLive(sample.runtime,model,signal),undefined)
  }
  const abort=new AbortController()
  const pending=qualifyLive({describe:()=>new Promise(()=>{})},model,abort.signal)
  abort.abort()
  await assert.rejects(pending,/abort/i)
})
test('page change releases hung frames and audio synchronously and never accepts stale results',async()=>{
  const hold=Promise.withResolvers(),calls=[],taps=[]
  const {runtime,audio,closed}=adapter({sendFrame:f=>{calls.push(f);return f.sequence===1?hold.promise:'new'}})
  const tap=async(signal,receive,task,timed)=>{taps.push({signal,receive,timed});return task(signal)}
  const live=new Perception(runtime,model,signal,undefined,tap)
  live.push(frame(1))
  live.push(frame(2))
  live.push(frame(3,2))
  assert.equal(taps[0].signal.aborted,true)
  assert.equal(closed.length,1)
  await tick()
  assert.deepEqual(calls.map(x=>x.sequence),[1,3])
  assert.notEqual(calls[0].turnId,calls[1].turnId)
  const event={hz:440,midi:69,confidence:0.9,pcm:'secret',text:'secret'}
  taps[1].receive(event,{startMs:10900})
  taps[0].receive({...event,hz:220},{startMs:10950})
  live.push(frame(4,2))
  hold.resolve('old')
  await tick()
  assert.equal(audio.length,1)
  assert.deepEqual(audio[0],{scope:'preview',pageRev:2,viewRev:1,turnId:calls[1].turnId,sequence:4,hz:440,midi:69,confidence:0.9,offsetMs:-100})
  assert.equal(live.context(frame(4,2)).length,2)
  assert.equal(live.context(frame(4)),undefined)
  for(const ms of [1000,10749,11001,NaN])assert.equal(alignedEvent(event,{startMs:ms},10000,11000),undefined)
  live.clear()
  assert.equal(taps[1].signal.aborted,true)
  assert.equal(live.context(frame(4,2)),undefined)
  live.close()
  assert.equal(closed.length,2)
})
test('opt-in live sessions disconnect once and never retry input or leak observations',async()=>{
  for(const kind of ['off','missing','disconnect','ok']){
    const {runtime,opened,closed}=adapter()
    const open=runtime.openLive
    runtime.openLive=opts=>{
      const session=open(opts)
      if(kind==='disconnect' && opts.scope!=='probe')session.sendFrame=()=>{throw Error('offline')}
      return session
    }
    const bridge={}
    let actions=0
    const api=async(_,body)=>{
      const context=JSON.parse(body.messages.at(-1).content).recentViews
      assert.equal(context?.[0]?.description,kind==='ok'?'panel loaded':undefined)
      return Response.json({message:{content:'{"kind":"mark","id":1}'},done:true})
    }
    const result=await runLocal(api,async request=>{
      if(request.op==='start'){
        bridge.onStreamFrame?.(frame(1))
        await tick()
        bridge.onStreamFrame?.(frame(2))
        await tick()
        return scene
      }
      assert.equal(request.op,'act')
      actions++
      return {...scene,completed:1}
    },{mode:'guide',goal:'find the third item',bridge,video:true,live:kind!=='off',liveRuntime:kind==='missing'?undefined:runtime},signal)
    assert.equal(actions,1)
    assert.equal(result.live?.status,({missing:'unavailable',ok:'observed',disconnect:'disconnected'})[kind])
    assert.equal(opened.length,kind==='off'||kind==='missing'?0:3)
    assert.equal(opened.length,closed.length)
    assert.equal(bridge.onStreamFrame,undefined)
    assert.doesNotMatch(JSON.stringify(result),/private|panel loaded/)
  }
})
test('only rejected local image requests fall back to current image then visible labels',async()=>{
  const state={...scene,video:[{...frame(2),at:performance.now()}]}
  for(const content of ['{"kind":"mark","id":1}','{"kind":"mark","x":2,"y":2}']){
    const seen=[]
    const result=await predict(async(_,body)=>{
      const message=body.messages.at(-1)
      seen.push(message.images?.length??0)
      if(message.images)throw Object.assign(Error(),{code:'IMAGE_UNSUPPORTED'})
      assert.equal(JSON.parse(message.content).timeline,undefined)
      return Response.json({message:{content},done:true})
    },'locate',state,[],model)
    assert.deepEqual(seen,[2,1,0])
    assert.equal(result.kind,content.includes('"x"')?'blocked':'mark')
  }
  let calls=0
  await assert.rejects(predict(async()=>{calls++;throw Error('unknown')},'locate',state,[],model))
  assert.equal(calls,1)
})
test('CLI/MCP live keys cannot enable online video, delayed work or implicit audio',async()=>{
  const engine=createEngine(()=>assert.fail('no bridge'))
  for(const args of [{op:'vision',live:true},{op:'local',live:true,video:false},{op:'local',liveAudio:true},
    {op:'local',live:true,spec:{}},{op:'local',liveRuntime:'path'},{op:'local',live:1},{op:'start',live:true}]){
    await assert.rejects(engine.call(args),/Invalid field|Live/)
  }
})
