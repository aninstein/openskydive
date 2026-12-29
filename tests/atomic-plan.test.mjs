import test from 'node:test'
import assert from 'node:assert/strict'
import {planTasks,executePlan} from '../src/workflow.mjs'
import {atomicAction,atomicReceipt,observation,pendingChoice} from '../src/atomic-plan.mjs'
import {LiveInput,LiveTurn} from '../src/live-input.mjs'

const signal=new AbortController().signal
const atom=(target,action='click',value='')=>({target,action,value,expected:'出现'+target})
const output=(...tasks)=>({success:'显示结果',tasks})
const api=data=>async()=>Response.json({message:{content:JSON.stringify(data)}})

test('full original goes to one model call, including short goals, quotes, conditions, whitespace and >12 tasks',async()=>{
  for(const goal of ['查账','如果存在就查看','  搜索“然后保存”，不要提交  ','打开设置然后查看更新','展开；核对\n选择']){
    const data=output(...Array.from({length:15},(_,i)=>atom('目标'+i)))
    let calls=0
    const plan=await planTasks({goal,signal,api:async(route,body)=>{
      calls++
      const request=JSON.parse(body.messages[1].content)
      assert.equal(request.user_request,goal)
      assert.equal(request.slots,undefined)
      assert.equal(body.format.properties.tasks.maxItems,undefined)
      return api(data)()
    }})
    assert.equal(calls,1)
    assert.equal(plan.steps.length,15)
    assert.equal(plan.steps[14].goal,'点击目标14')
  }
})

test('structured host plan uses the same validator without coordinates or control escalation',async()=>{
  const goal='按更新时间排序'
  const host=output(atom('排序'),atom('更新时间'))
  const plan=await planTasks({goal,signal,host})
  assert.equal(plan.source,'host')
  assert.equal(plan.steps.length,2)
  await assert.rejects(planTasks({goal,signal,host,mode:'guide'}))
  await assert.rejects(planTasks({goal,signal,host:output({...atom('排序'),x:1})}))
  await assert.rejects(planTasks({goal,signal,host:output(atom('日期','type','invented'))}))
})

test('repair replaces the suffix once and preserves immutable execution receipts',async()=>{
  const goal='看明细'
  const plan=await planTasks({goal,signal,api:api(output(atom('列表'),atom('明细')))})
  const seen=[],settled=[]
  const result=await executePlan(plan,signal,async step=>{
    seen.push(step.target)
    if(seen.length===2)return {status:'target-obscured',completed:0,environment:{overlay:true,controls:['返回']}}
    return {status:'matched',completed:1}
  },(index,status)=>settled.push([index,status]),async({completed,pending,failures,environment})=>{
    assert.deepEqual(completed.map(s=>s.target),['列表'])
    assert.equal(pending[0].target,'明细')
    assert.equal(failures[0].status,'target-obscured')
    return planTasks({goal,signal,context:{environment},revision:{completed,pending,failures},
      api:api({...output(atom('返回'),atom('明细')),reason:'先关闭遮挡'})})
  })
  assert.deepEqual(seen,['列表','明细','返回','明细'])
  assert.deepEqual(settled,[[0,'matched'],[1,'matched'],[2,'matched']])
  assert.equal(result.completed,3)
  assert.equal(JSON.stringify(result).includes('controls'),false)
})

test('do not replay uncertain effects, late revisions, or a previously failed identical plan',async()=>{
  for(const result of [{status:'target-missing',completed:1},{status:'blocked',partialInput:true},
    {status:'send-unknown'},{status:'user-stopped'},{status:'unstable',dispatch:'partial'},{status:'blocked',uncertain:true}]){
    const plan=await planTasks({goal:'查看',signal,api:api(output(atom('详情')))})
    assert.equal((await executePlan(plan,signal,async()=>result,undefined,assert.fail)).status,result.status)
  }
  const plan=await planTasks({goal:'查看',signal,api:api(output(atom('详情')))})
  const miss=async()=>({status:'target-missing',completed:0})
  const same=await executePlan(plan,signal,miss,undefined,async()=>plan)
  assert.equal(same.status,'target-missing')
  const controller=new AbortController()
  await assert.rejects(executePlan(plan,controller.signal,miss,undefined,async()=>{
    controller.abort()
    return {steps:[atom('其他')]}
  }),{name:'AbortError'})
  assert.equal(plan.steps[0].target,'详情')
})

test('grounding requires unique button, scoped editor and observable evidence',()=>{
  const step=atom('筛选')
  const button={text:'筛选',role:'AXButton',at:[55,24]}
  const before={frame:'1',bundle:'demo',controls:[button]}
  assert.equal(atomicAction({step},before).id,1)
  assert.equal(atomicAction({step},{...before,controls:[button,button]}),undefined)
  const next=atom('日期')
  const after={...before,frame:'2',completed:1,controls:[{...button,text:'日期'}]}
  assert.equal(atomicReceipt({step,next},before,after),true)
  assert.equal(atomicReceipt({step},before,after),false)
  assert.equal(atomicReceipt({step,next},before,{...after,takeover:true}),false)
  const editor={role:'AXTextField',matches:true,box:[1,1,60,30]}
  const field={...before,editor,controls:[{...editor,text:'主题',at:[10,10]}]}
  const type=atom('主题','type','开会')
  assert.deepEqual(atomicAction({step:type},field),{kind:'type',text:'开会'})
  assert.equal(atomicAction({step:type},{...field,editor:{...editor,matches:false}}).kind,'blocked')
  assert.deepEqual(observation(field).controls,[])
})

test('live plan replacements keep verified keys, supersede remaining keys and bind derived actions',()=>{
  const input=new LiveInput({logging:false})
  const turn=new LiveTurn(input,'request','查明细','text')
  turn.plan([{goal:'点击列表'},{goal:'点击明细'}])
  turn.step(0,'verified')
  const original=[...turn.keys]
  turn.replacePending(1,[{},{},{}])
  assert.equal(turn.keys[0],original[0])
  assert.equal(input.nodes.get(original[0]).state,'verified')
  assert.equal(input.nodes.get(original[1]).state,'cancelled')
  assert.equal(turn.keys.length,3)
  assert.equal(input.nodes.get(turn.keys[2]).state,'held')
})

test('a planner cannot add coordinates to a semantic step',async()=>{
  await assert.rejects(planTasks({signal,api:api(output({...atom('详情'),coordinates:[0,0]})),goal:'查看'}))
})

test('an exact text echo is distinct from selecting the corresponding candidate',async()=>{
  const row={role:'AXRow',text:'目标甲',at:[5,10]}
  const frame={frame:'2',controls:[row],editor:{matches:true}}
  const type=atom('候选人','type','目标甲'),save=atom('完成')
  const choice=pendingChoice(type,save,frame)
  assert.deepEqual(choice,{value:'目标甲',ambiguous:false})
  assert.equal(pendingChoice(type,atom('目标甲'),frame),undefined)
  assert.equal(pendingChoice(type,save,{...frame,controls:[row,row]}).ambiguous,true)
  const revision={completed:[type],pending:[save],choice}
  await assert.rejects(planTasks({goal:'选择目标甲',signal,revision,api:api({...output(save),reason:'已输入'})}))
  const plan=await planTasks({goal:'选择目标甲',signal,revision,
    api:api({...output(atom('目标甲'),save),reason:'仍需选择候选人'})})
  assert.deepEqual(plan.steps.map(s=>s.target),['目标甲','完成'])
})

test('correction is sent as a complete revision and may change a non-launch goal',async()=>{
  const {planBoundary}=await import('../src/live-planner.mjs')
  const input=new LiveInput({logging:false})
  const turn=new LiveTurn(input,'request','查看本月记录','text')
  const steps=[{goal:'点击列表',controller:'vision'},{goal:'点击本月',controller:'vision'}]
  turn.plan(steps)
  turn.step(0,'verified')
  const next=new LiveTurn(input,'update','改成上个月','voice')
  const choice=await planBoundary(turn,next,steps,1,'model',async(_,work)=>work(async(_,body)=>{
    assert.equal(JSON.parse(body.messages[1].content).user_request,'改成上个月')
    return api({updates:[{relation:'replace:T2',goal:'点击上个月'}]})()
  }),signal)
  assert.deepEqual(choice,{index:1,op:'replace',correction:'改成上个月'})
  const edit=new LiveTurn(input,'explicit','第二步改成点击季度','text')
  assert.equal((await planBoundary(turn,edit,steps,1,'model',assert.fail,signal)).index,1)
})

test('selected navigation is observation only and duplicate toolbar commands remain ambiguous',async()=>{
  const {alreadySelected}=await import('../src/atomic-plan.mjs')
  const selected={role:'AXRadioButton',text:'主页',selected:true,at:[15,50]}
  const add={role:'AXButton',text:'创建',at:[85,38]}
  const scene={frame:'f',height:500,controls:[selected,add]}
  const step=atom('主页'),next=atom('新建（+）')
  assert.equal(alreadySelected({step,next},scene),true)
  assert.equal(alreadySelected({step},scene),false)
  assert.equal(atomicAction({step:next},scene).id,2)
  assert.equal(atomicAction({step:next},{...scene,controls:[selected,add,add]}),undefined)
  assert.equal(atomicAction({step:next},{...scene,controls:[selected,{...add,layer:'dialog'}]}),undefined)
})

test('a diagnostic screen description cannot complete a failed control request',async()=>{
  const plan=await planTasks({goal:'新建记录',signal,api:api(output(atom('新建')))})
  const diagnostic=await planTasks({goal:'新建记录',signal,api:api(output(atom('当前页面','read')))})
  const result=await executePlan(plan,signal,async step=>step.controller==='read'?
    {status:'read-answered',answer:'当前页面无此功能'}:{status:'target-missing'},undefined,async()=>diagnostic)
  assert.equal(result.status,'unverified')
  assert.ok(result.results.at(-1).answer)
})

test('menu alias resolution is scoped, local and cannot invent actions or choose destructive entries',async()=>{
  const {navigationMatch}=await import('../src/atomic-plan.mjs')
  const task={step:atom('新建项目'),next:atom('标题')}
  const frame={frame:'a',capabilities:{pageIdentity:true},controls:['Menu-NEW_PROJECT','Menu-DELETE'].map((text,i)=>
    ({role:'AXButton',text,at:[40,15+i*30],layer:'dialog'}))}
  const run=(state,id)=>navigationMatch(task,state,api({id}),'local',signal)
  assert.deepEqual(await run(frame,1),{kind:'click',id:1})
  for(const id of [0,2,3])assert.equal(await run(frame,id),undefined)
  assert.equal(await run({...frame,stale:true},1),undefined)
  const dismiss=atom('Esc','key')
  assert.deepEqual(atomicAction({step:dismiss},frame),{kind:'key',key:'esc'})
  assert.equal(atomicAction({step:dismiss},{...frame,controls:[]}),undefined)
})

test('focused anonymous editors are disambiguated by adjacent captions inside the active layer',async()=>{
  const {alreadySelected}=await import('../src/atomic-plan.mjs')
  const controls=['名称','成员'].flatMap((text,i)=>[
    {role:'AXStaticText',text,layer:'dialog',at:[40,40+i*80],box:[20,32+i*80,40,16]},
    {role:'AXTextField',text:'输入框',layer:'dialog',at:[180,40+i*80],box:[100,30+i*80,160,20]},
  ])
  const state={controls,capabilities:{pageIdentity:true},frame:'1',editor:{role:'AXTextField',box:controls[3].box,matches:true}}
  assert.deepEqual(observation(state).fields,['名称','成员'])
  const step=atom('成员'),next=atom('成员','type','小李')
  assert.equal(alreadySelected({step,next},state),true)
  assert.equal(atomicAction({step:next},state).text,'小李')
  assert.equal(atomicAction({step:atom('名称','type','小李')},state).kind,'blocked')
  assert.equal(atomicAction({step:atom('名称')},state).id,2)
})

test('a related form can resume from a live caption without replacing the literal',async()=>{
  const {resumeForm}=await import('../src/atomic-plan.mjs')
  const pending=[atom('进入'),atom('搜索框'),atom('搜索框','type','小林'),atom('小林')]
  const environment={overlay:true,controls:['新增记录'],fields:['名称','负责人']}
  const form={pending,environment,request:'新增记录，负责人小林'}
  const plan=await resumeForm(form,api({field:2}),'local',signal)
  assert.deepEqual(plan.steps.map(s=>s.target),['负责人','负责人','小林'])
  assert.equal(plan.steps[1].value,'小林')
  assert.equal(await resumeForm(form,api({field:0}),'local',signal),undefined)
  assert.equal(await resumeForm({...form,pending:[atom('是否存在','read'),...pending]},assert.fail,'local',signal),undefined)
})

test('late menu evidence never substitutes a new window or a different control lease',()=>{
  const before={frame:'a',bundle:'app',controls:[]}
  const dispatch={frame:'b',bundle:'app',windowID:22,displayID:4,controlRev:3,completed:1}
  const current={...dispatch,frame:'c',completed:0,controls:[{text:'Menu-NEW',role:'AXButton',layer:'popup',at:[3,4]}]}
  const task={step:atom('新建'),next:atom('项目')}
  assert.equal(atomicReceipt(task,before,current,dispatch),true)
  for(const change of [{windowID:23},{controlRev:4},{displayID:3},{interrupted:true},{frame:'b'}])
    assert.equal(atomicReceipt(task,before,{...current,...change},dispatch),false)
})
