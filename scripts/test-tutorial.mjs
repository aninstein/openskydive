// Runs the local model against two different pages, without opening a
// browser, using the microphone, or posting any system input.
import assert from 'node:assert/strict'
import { tutorial } from '../src/tutorial.mjs'
import { lessonPlan } from '../src/intent.mjs'
import { withModel } from '../src/ollama.mjs'
import { defaultModel } from '../src/models.mjs'
const signal=AbortSignal.timeout(90000)
const recordings=[]
await withModel(signal,async api=>{
  for (const [goal,label,button,done,x] of [
    ['教我在这个页面搜索一本书','书名','搜索','搜索结果共 3 本书',340],
    ['教我在当前页面按编号查询快递','快递单号','查询','物流信息已显示',420]
  ]) {
    const marks=[],captions=[],notes=[]
    const views=()=>({app:'练习',frame:String(marks.length),bundle:'practice',width:900,height:500,mode:'guide',
      controls:marks.length===2?[{role:'AXStaticText',text:done,at:[220,165]}]:[
        {role:'AXButton',text:'返回',at:[50,60]},
        {role:'AXTextField',text:label+(marks.length?'（已输入）':''),at:[x,150]},
        {role:'AXButton',text:button,at:[x+181,150]}]})
    const send=async req=>{
      if(req.op==='start'||req.op==='observe')return views()
      assert.equal(req.op,'coach')
      marks.push([req.mode,req.actions[0].x,req.actions[0].y])
      notes.push(req.note)
      console.log(req.mode,req.note)
      return {status:'acted'}
    }
    const result=await tutorial(api,send,{goal,model:defaultModel,limit:6},lessonPlan(goal),signal,()=>signal,
      ()=>{},()=>{},caption=>captions.push(caption))
    console.log({result,marks,chunks:captions.length})
    assert.deepEqual(marks,[['input',x,150],['click',x+181,150]])
    assert.equal(result.status,'taught')
    assert.ok(captions.length>3)
    recordings.push({goal,label,button,done,marks,notes,captions,result})
  }
})
if(process.argv[2]) (await import('node:fs')).writeFileSync(process.argv[2],JSON.stringify(recordings))
