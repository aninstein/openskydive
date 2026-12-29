import test from 'node:test'
import assert from 'node:assert/strict'
import {runLocal} from '../src/local.mjs'
import {instantStep} from '../src/realtime.mjs'
import {targets,prepareStep} from '../src/vision.mjs'
import {matched} from '../src/actions.mjs'
import {visibleLabels} from '../src/visual-locator.mjs'

const button=(text,x,layer)=>({role:'AXButton',text,layer,box:[x-10,40,20,20],at:[x,50]})
const scene={mode:'control',width:800,height:600,frame:'first',capabilities:{pageIdentity:1},
  controls:[button('星形图标',50),button('',150,'sheet'),button('',200,'sheet')],
  iconRegion:{box:[100,10,160,80],image:'crop'},jpeg:'full'}
const job={mode:'control',goal:'点击星形图标',rounds:3}
const answer=id=>new Response(JSON.stringify({done:true,message:{content:JSON.stringify({id})}}))
const signal=AbortSignal.timeout(12000)

test('active layer scopes ids, unique names and receipts, including OCR behind it',()=>{
  const dialog={...scene,controls:[button('北极光',50),button('北极光',240,'sheet'),button('旧记录',300)],
    ocr:[button('已完成',40)]}
  assert.equal(targets(dialog).length,1)
  const step=instantStep('点击北极光',dialog)
  assert.equal(prepareStep(step,dialog).x,240)
  assert.equal(prepareStep({kind:'click',id:1},dialog).x,240)
  assert.throws(()=>prepareStep({kind:'click',target:'旧记录'},dialog),/弹层/)
  assert.equal(matched(dialog,'旧记录'),false)
  assert.equal(matched(dialog,'已完成'),false)
  assert.equal(matched(dialog,'北极光'),true)
})
test('overlap merging retains distinct labels, siblings and OCR provenance',()=>{
  const row={...button('新功能',100),box:[40,30,120,40]}
  const echo={...row,at:[118,50],box:[58,30,120,40]}
  const labels=visibleLabels([row],[echo,{...echo,text:'另一个'},button('新功能',600)])
  assert.deepEqual(labels.map(t=>[t.role,t.text]),[['AXButton','新功能'],['OCR','另一个'],['OCR','新功能']])
})
test('single direct action can use links, tabs or menu items with arbitrary names',()=>{
  for(const role of ['AXLink','AXTab','AXMenuItem']){
    const state={...scene,controls:[{...button('轨道切片',500,'menu'),role}]}
    assert.equal(instantStep('点击轨道切片',state)?.kind,'click')
    assert.equal(instantStep('点击轨道切片然后拖动',state),undefined)
  }
})
test('explicit ordinal counts identical controls by position on the active layer only',()=>{
  const s={...scene,controls:[button('展开',5),button('展开',320,'sheet'),button('展开',120,'sheet')]}
  assert.equal(prepareStep(instantStep('点击第二个展开按钮',s),s).x,320)
  assert.equal(prepareStep(instantStep('点击第1个展开',s),s).x,120)
  assert.equal(instantStep('点击第三个展开',s),undefined)
  assert.equal(instantStep('点击展开',s),undefined)
})
test('one bounded choice only receives a crop, rebinds to native center and never clicks twice',async()=>{
  let calls=0,acts=0
  const result=await runLocal(async(path,body)=>{
    calls++
    assert.deepEqual(body.messages[1].images,['crop'])
    assert.deepEqual(body.format.properties.id.enum,[0,1,2])
    assert.deepEqual(JSON.parse(body.messages[1].content).items[1].at,[100,40])
    assert.ok(!JSON.stringify(body).includes('full'))
    return answer(2)
  },async req=>{
    if(req.op==='start'){assert.equal(req.iconRegion,true);return scene}
    assert.deepEqual(req.actions,[{kind:'click',x:200,y:50}])
    acts++
    return {...scene,frame:'second',completed:1}
  },job,signal)
  assert.deepEqual([result.status,calls,acts],['action-issued',1,1])
})
test('abstention and out-of-range ids dispatch nothing',async()=>{
  for(const id of [0,60]){
    const result=await runLocal(async()=>answer(id),async req=>{
      assert.equal(req.op,'start')
      return scene
    },job,signal)
    assert.equal(result.status,'blocked')
  }
})
test('uncertain dispatch never replays a visually selected icon',async()=>{
  let calls=0
  const result=await runLocal(async()=>answer(1),async req=>{
    if(req.op==='start')return scene
    calls++
    return {...scene,frame:'next',completed:0,dispatch:'unknown',stale:true}
  },job,signal)
  assert.deepEqual([result.status,calls],['interrupted',1])
})
test('cancel a pending selection and resolve the moved control on the fresh frame',async()=>{
  const pending=new AbortController()
  const actions=[]
  const result=await runLocal(async()=>{
    pending.abort('sceneChanged')
    return answer(2)
  },async req=>{
    if(req.op==='start')return scene
    if(req.op==='observe')return {...scene,frame:'new',controls:[button('星形图标',450)]}
    actions.push([req.frame,req.actions[0].x])
    return {...scene,frame:'done',completed:1}
  },{...job,turn:()=>pending.signal.aborted?undefined:pending.signal},signal)
  assert.deepEqual(actions,[['new',450]])
  assert.equal(result.status,'action-issued')
})
test('an unrelated overlay can be dismissed once, then the original goal resumes with fresh coordinates',async()=>{
  const actions=[]
  const result=await runLocal(async(_,body)=>{
    assert.deepEqual(body.format.properties.id.enum,[0,2])
    assert.equal(body.messages[1].images,undefined)
    assert.ok(!body.messages[1].content.includes('背景'))
    return answer(2)
  },async req=>{
    if(req.op==='start')return {...scene,controls:[button('背景',50),button('继续',125,'sheet'),button('稍后',200,'sheet')]}
    actions.push([req.frame,req.actions[0].x])
    return {...scene,frame:'fresh',completed:1,controls:[button('星形图标',500)]}
  },job,signal)
  assert.deepEqual(actions,[['first',200],['fresh',500]])
  assert.equal(result.status,'action-issued')
})
