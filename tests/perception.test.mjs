import test from 'node:test'
import assert from 'node:assert/strict'
import {setImmediate as tick} from 'node:timers/promises'
import {Perception,promptLabels} from '../src/perception.mjs'
import {runLocal,predict} from '../src/local.mjs'
import {targets,prepareStep} from '../src/vision.mjs'
import {annotationStep} from '../src/realtime.mjs'
import {VideoWindow} from '../src/video.mjs'

const ocr=Array.from({length:160},(_,n)=>({text:n===159?'审核完成':'区域'+n,at:[90,n+50]}))
const scene={live:true,pageRev:1,viewRev:1,scope:'a',windowID:1,frame:'current',sequence:4,mode:'guide',width:600,height:300,ocr}
const sample=(n,scope='a')=>({scope,pageRev:1,viewRev:1,sequence:n,revision:n,jpeg:'picture'+n,captured:n/4,words:['区域119','旧屏标签']})

test('local screen map preserves late matches, fresh IDs, overlay priority and duplicate detection',async()=>{
  const controls=Array.from({length:100},(_,i)=>({role:'AXButton',text:'按钮'+i,at:[300,i],...(i===99&&{layer:'sheet'})}))
  const state={...scene,controls}
  const all=targets(state)
  assert.equal(all.length,260)
  const video=new VideoWindow()
  video.push(sample(1))
  const prior=video.prior(sample(4))
  const visible=promptLabels(all,'请标出审核完成',prior)
  assert.equal(visible.length,145)
  assert.equal(visible[0].layer,'sheet')
  assert.ok(visible.some(row=>row.text==='区域119'))
  assert.ok(!visible.some(row=>row.text==='旧屏标签'))
  assert.equal(visible[80].id,260)
  const step=annotationStep({label:'审核完成'},state)
  assert.deepEqual(prepareStep(step,state),{kind:'mark',x:90,y:209})
  assert.equal(annotationStep({label:'审核完成'},{...state,ocr:[...ocr,{text:'审核完成',at:[50,51]}]}),undefined)
  assert.equal(targets({...state,live:false}).length,145)
  const action=await predict(async(_,body)=>{
    const {visible}=JSON.parse(body.messages.at(-1).content)
    assert.equal(visible[80].text,'审核完成')
    return Response.json({message:{content:'{"kind":"mark","id":259}'},done:true})
  },'审核完成',state,[])
  assert.equal(action.kind,'blocked')
})

test('live backend sees only the newest pending frame, resets on window change and rejects late answers',async()=>{
  const hold=Promise.withResolvers()
  const sessions=[],calls=[]
  const api={openLive:({signal,model})=>{
    sessions.push({signal,model})
    return {sendFrame:async frame=>{
      calls.push(frame.sequence)
      if(calls.length===1)await hold.promise
      return 'summary '+frame.sequence
    },close(){assert.ok(signal.aborted)}}
  }}
  const vision=new Perception(api,'future-live',new AbortController().signal)
  vision.push(sample(1))
  vision.push(sample(2))
  vision.push(sample(3))
  hold.resolve()
  await tick()
  assert.deepEqual(calls,[1,3])
  assert.equal(sessions.length,1)
  assert.equal(vision.context(scene).length,2)
  assert.equal(vision.context({...scene,sequence:2}).length,1)
  assert.equal(vision.context({...scene,obsolete:true}),undefined)
  vision.push(sample(1,'b'))
  await tick()
  assert.equal(vision.context(scene),undefined)
  assert.equal(sessions.length,2)
  assert.ok(sessions[0].signal.aborted)
  vision.close()
  assert.ok(sessions[1].signal.aborted)
})

test('local task connects an installed runtime live hook, never publishes screen data and cleans up',async()=>{
  const bridge={}
  let closed=0
  const api=async(path,body)=>{
    const prompt=JSON.parse(body.messages.at(-1).content)
    assert.equal(prompt.recentViews[0].description,'panel loaded')
    assert.ok(prompt.visible.some(t=>t.id===160))
    return Response.json({message:{content:'{"kind":"mark","id":160}'},done:true})
  }
  api.openLive=()=>({sendFrame:async frame=>frame.words.length?'panel loaded':'',close(){closed++}})
  const result=await runLocal(api,async request=>{
    if(request.op==='start'){
      bridge.onStreamFrame(sample(1))
      await tick()
      return scene
    }
    assert.deepEqual(request.actions,[{kind:'mark',x:90,y:209}])
    return {...scene,completed:1}
  },{mode:'guide',goal:'找到审核完成',video:true,bridge},new AbortController().signal)
  assert.equal(result.status,'marked')
  assert.equal(closed,1)
  assert.equal(bridge.onStreamFrame,undefined)
  assert.doesNotMatch(JSON.stringify(result),/panel loaded|picture|审核完成/)
})

test('late answers cannot follow a same-app window switch or survive close',async()=>{
  const hold=Promise.withResolvers()
  const calls=[]
  const api={openLive:()=>({
    async sendFrame(frame,signal) {
      calls.push(signal)
      return calls.length===1 ? hold.promise : 'current'
    },
    close() {}
  })}
  const vision=new Perception(api,'live',new AbortController().signal)
  const view={live:true,pageRev:1,viewRev:1,sequence:1,bundle:'app',displayID:2,liveWindow:'first',jpeg:'a'}
  const next={...view,liveWindow:'second',jpeg:'b'}
  vision.push(view)
  vision.push(next)
  assert.equal(calls[0].aborted,true)
  hold.resolve('out of date')
  await tick()
  assert.deepEqual(vision.context(next),[{description:'current',sequence:1}])
  assert.equal(vision.context(view),undefined)
  vision.close()
  vision.push({...next,sequence:2})
  assert.equal(calls.length,2)
})

test('remote and video-disabled tasks cannot subscribe to local changed frames',async()=>{
  for(const remote of [undefined,{model:'online',images:false}]){
    const bridge={}
    const api=async()=>Response.json({message:{content:'{"kind":"blocked"}'},done:true})
    api.openLive=()=>assert.fail('unexpected subscription')
    await runLocal(api,async request=>{
      assert.equal(bridge.onStreamFrame,undefined)
      if(request.op==='plan')return {content:'{"kind":"blocked"}'}
      assert.equal(request.video,undefined)
      return {...scene,live:false}
    },{mode:'guide',goal:'locate',remote,video:!!remote,bridge},new AbortController().signal)
  }
})
