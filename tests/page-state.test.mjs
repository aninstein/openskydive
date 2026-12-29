import test from 'node:test'
import assert from 'node:assert/strict'
import { setImmediate as tick } from 'node:timers/promises'
import { VideoWindow,localVideo } from '../src/video.mjs'
import { Perception } from '../src/perception.mjs'
import { PageMemory,pageKey } from '../src/page-state.mjs'
import { WebPageState } from '../src/web-map.mjs'
import { Bridge } from '../src/bridge.mjs'
import { prepareStep } from '../src/vision.mjs'
import { AudioClock,sameRound } from '../src/audio-clock.mjs'
import { createDetector } from '../src/audio.mjs'

const frame=(n,extra={})=>({scope:'window',pageRev:1,viewRev:1,live:true,frame:'f'+n,
  sequence:n,revision:n,captured:n/4,jpeg:'image'+n,...extra})

test('window equality alone never grants thumbnail or summary reuse',async()=>{
  const history=new VideoWindow()
  history.push(frame(1))
  const vision=new Perception({openLive:()=>({sendFrame:async()=> 'old',close(){}})},'local',new AbortController().signal)
  vision.push(frame(1))
  await tick()
  for (const extra of [{scope:'other'},{pageKnown:false},{pageRev:undefined},{viewRev:2},
      {pageRev:2},{userCorrection:''},{obsolete:true},{takeover:true},{captured:10}]) {
    const next=frame(2,extra)
    assert.deepEqual(history.prior(next),[])
    assert.equal(vision.context(next),undefined)
    assert.deepEqual(localVideo({...next,video:history.frames}).images,['image2'])
  }
  assert.deepEqual(localVideo({...frame(2),video:history.prior(frame(2))}).images,['image1','image2'])
  assert.equal(vision.context(frame(2))[0].description,'old')
  assert.equal(pageKey(frame(3,{pageKnown:false})),undefined)
  vision.close()
})

test('late model results expire by capture time and cannot restore an older page',async()=>{
  const delayed=Promise.withResolvers(), seen=[]
  const api={openLive:()=>({sendFrame:async({sequence},signal)=>{
    seen.push(signal)
    return sequence===1?delayed.promise:'new'
  },close(){}})}
  const live=new Perception(api,'local',new AbortController().signal)
  live.push(frame(1))
  live.push(frame(2,{pageRev:2}))
  delayed.resolve('old')
  await tick()
  assert.equal(seen[0].aborted,true)
  assert.equal(live.context(frame(2,{pageRev:2}))[0].description,'new')
  live.push(frame(3,{pageRev:2,captureAgeMs:8001}))
  await tick()
  assert.equal(seen.length,2)
  live.close()
})

test('a stream cannot reopen a previous document after the next observation',async t=>{
  const proc=`const send=x=>console.log(JSON.stringify(x))
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    if(JSON.parse(line).op==='start')return send(${JSON.stringify(frame(1))})
    send(${JSON.stringify({...frame(2),event:'streamFrame'})})
    send(${JSON.stringify(frame(3,{pageRev:2}))})
    send(${JSON.stringify({...frame(4),event:'streamFrame'})})
  })`
  const b=new Bridge(process.execPath,['-e',proc])
  t.after(()=>b.stop())
  const out=[]
  b.onStreamFrame=s=>out.push(s?.sequence)
  const signal=AbortSignal.timeout(4000)
  await b.send({op:'start'},signal)
  const result=await b.send({op:'observe'},signal)
  assert.deepEqual(result.video,[])
  await b.stop()
  assert.deepEqual(out,[2,undefined])
})

test('historical order requires unique identities, expires on layer or page changes and carries no coordinates',()=>{
  const memory=new PageMemory()
  const item=(text,key=text)=>({text,objectKey:key,role:'AXRow',at:[100,40]})
  const read=(n,controls,extra)=>memory.observe(frame(n,{controls,...extra}))
  const [a,b,c]=['甲','乙','丙'].map(t=>item(t))
  read(1,[c,b,a])
  const delta=read(2,[a,c,item('丁','乙')],{viewRev:2})
  assert.equal(delta.reordered,true)
  assert.deepEqual(delta.previousOrder.map(c=>c.text),['丙','甲'])
  assert.equal(delta.noLongerVisible,1)
  assert.doesNotMatch(JSON.stringify(delta),/objectKey|100|frame|at"/)
  assert.equal(read(3,[a,a]),undefined)
  assert.equal(read(4,[a]),undefined)
  assert.equal(read(5,[a],{pageRev:2}),undefined)
  assert.equal(read(6,[a,{...b,layer:'sheet'}],{pageRev:2}),undefined)
  assert.equal(read(7,[a],{pageKnown:false}),undefined)
})

test('a modal dialog disallows underlying controls and ungrounded points',()=>{
  const state={...frame(1),mode:'control',width:200,height:200,capabilities:{pageIdentity:1},
    controls:[{text:'里面',role:'AXButton',at:[20,30],layer:'sheet'},{text:'外面',role:'AXButton',at:[20,80]}]}
  assert.throws(()=>prepareStep({kind:'click',target:'外面'},state),/弹层/)
  assert.throws(()=>prepareStep({kind:'click',x:10,y:10},state),/弹层/)
  assert.equal(prepareStep({kind:'click',target:'里面'},state).y,30)
})

test('web navigation including reload rotates page while scroll only rotates view',()=>{
  const pages=new WebPageState()
  const read=offset=>pages.observe('https://example.test/?private',{title:'sample',controls:[]},{},[{offset}])
  const a=read(1),b=read(2)
  assert.equal(a.pageRev,b.pageRev)
  assert.notEqual(a.viewRev,b.viewRev)
  pages.navigate()
  assert.notEqual(b.pageRev,read(2).pageRev)
  assert.doesNotMatch(JSON.stringify(pages),/private/)
})

test('audio sample clock joins fragmented PCM and metadata and discards discontinuous windows',()=>{
  const pcm=Buffer.from(Float32Array.from({length:2880},(_,i)=>Math.sin(i*2*Math.PI*440/48000)*0.3).buffer)
  const meta=(seq,startMs)=>({version:1,instance:'stream',seq,samples:1440,startMs})
  for(const gap of [0,100]){
    const events=[]
    const clock=new AudioClock((event,time)=>events.push({event,time}),createDetector)
    clock.pcm(pcm.subarray(0,3))
    clock.metadata(meta(1,1000))
    clock.pcm(pcm.subarray(3))
    clock.metadata(meta(2,1030+gap))
    assert.equal(events.length,gap?0:1)
    if(!gap){
      assert.equal(events[0].time.startMs,1000)
      assert.equal(events[0].event.midi,69)
      assert.deepEqual(Object.keys(events[0].event),['onsetMs','peakRms','hz','midi','confidence'])
    }
    clock.metadata(meta(5,1100))
    assert.throws(()=>clock.pcm(pcm),/changed/)
  }
})

test('pre-playback cues, stale frames, changed scope, page or ownership cannot trigger sound actions',()=>{
  const round={instance:'capture',startMs:100,scope:'window',pageRev:1,controlRev:1}
  const cue={instance:'capture',startMs:140}
  const fresh={...round,observedMs:208}
  assert.equal(sameRound(round,cue,fresh),true)
  for(const extra of [{scope:'other'},{controlRev:3},{pageRev:2},{observedMs:139},{observedMs:391}])
    assert.equal(sameRound(round,cue,{...fresh,...extra}),false)
  assert.equal(sameRound(round,{...cue,startMs:99},fresh),false)
  assert.equal(sameRound(round,{...cue,instance:'other'},fresh),false)
})
