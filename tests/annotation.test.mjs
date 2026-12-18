import test from 'node:test'
import assert from 'node:assert/strict'
import { annotationPlan, explicitDesktop } from '../src/intent.mjs'
import { annotationStep } from '../src/realtime.mjs'
import { runLocal } from '../src/local.mjs'

const goal='先用文字标注「搜索框」为「输入文字，然后点击发送」，然后用指针指向「帮助」，再用箭头指向搜索框，最后圈出帮助按钮'
const screen=(n=0)=>({frame:String(n),mode:'control',width:740,height:480,controls:[
  {text:'搜索',role:'AXTextArea',at:[100+n,50]},
  {text:'帮助',role:'AXButton',at:[500+n,50]}
]})
const never=()=>assert.fail('unexpected inference')

test('quoted instructions stay in the caption, annotation sequences route to the desktop',()=>{
  assert.ok(explicitDesktop(goal))
  const cues=annotationPlan(goal)
  assert.deepEqual(cues.map(c=>c.tool),['text','pointer','arrow','ring'])
  assert.equal(cues[0].caption,'输入文字，然后点击发送')
  assert.equal(annotationPlan('请把「帮助」圈起来')[0].label,'帮助')
  assert.equal(annotationPlan('文字标注搜索框：填写查询词')[0].caption,'填写查询词')
  for(const other of ['不要圈出提交','怎么画箭头？','指针的原理是什么？','点击「帮助」','搜索引擎有哪些','指针有点慢','箭头颜色太浅','用指针指向'])assert.deepEqual(annotationPlan(other),[])
})

test('annotations use the latest unique control or OCR target',()=>{
  const [cue]=annotationPlan('圈出帮助')
  const control=screen().controls[1]
  assert.equal(annotationStep(cue,{controls:[control,control]}),undefined)
  assert.deepEqual(annotationStep(cue,{ocr:[control]}),{kind:'mark',id:1})
  assert.equal(annotationStep(cue,{...screen(),ocr:[control]}).id,2)
  const button={...control,text:'站内 搜索'}
  assert.equal(annotationStep({label:'搜索按钮'},{controls:[button]}).id,1)
  assert.equal(annotationStep({label:'搜索按钮'},{controls:[button,button]}),undefined)
})

test('one instruction displays all four tools on fresh coordinates with no input events',async()=>{
  const actions=[]
  const result=await runLocal(never,async request=>{
    if(request.op==='start'){
      assert.equal(request.mode,'guide')
      assert.equal(request.web,true)
      return screen()
    }
    assert.equal(request.op,'act')
    assert.equal(request.frame,String(actions.length))
    assert.equal(!!request.moreMarks,actions.length<3)
    actions.push(...request.actions)
    return {...screen(actions.length),completed:1}
  },{goal,mode:'control'},AbortSignal.timeout(3000))
  assert.equal(result.status,'marked')
  assert.equal(result.completed,4)
  assert.deepEqual(actions.map(a=>[a.kind,a.tool,a.x]),[
    ['mark','text',100],['mark','pointer',501],['mark','arrow',102],['mark','ring',503]])
  assert.equal(actions[0].text,'输入文字，然后点击发送')
})

test('a stale mark retries on a fresh frame and a correction drops the rest of the old sequence',async()=>{
  const actions=[]
  const result=await runLocal(never,async request=>{
    if(request.op==='start')return screen()
    actions.push(...request.actions)
    if(actions.length===1)return {...screen(40),stale:true,completed:0}
    if(actions.length===2)return {...screen(80),completed:1,userCorrection:'圈出帮助'}
    return {...screen(100),completed:1}
  },{goal,mode:'guide'},AbortSignal.timeout(3000))
  assert.equal(result.status,'marked')
  assert.deepEqual(actions.map(a=>[a.tool,a.x]),[['text',100],['text',140],['ring',580]])
})
