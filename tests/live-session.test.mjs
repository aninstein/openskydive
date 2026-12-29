import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {Bridge} from '../src/bridge.mjs'
import {createEngine} from '../src/engine.mjs'
import {LiveSession} from '../src/live-session.mjs'
import {recoverSession} from '../src/session-store.mjs'
import {editPlan} from '../src/session-plan.mjs'

const signal=new AbortController().signal
const add=(nodeId,requires=[])=>({op:'add',nodeId,goal:'点击样本',until:'完成标记',requires})
const action={kind:'click',target:'样本'}
const start={op:'start',mode:'control',goal:'点击样本',collaboration:{voice:true}}
const before={frame:'before',scope:'s',windowID:2,bundle:'test',controlRev:3,controls:[{role:'AXButton',text:'样本',at:[10,20]}]}
const after=c=>({...before,frame:'after',completed:1,commandRev:3,commandID:c.commandID,
  dispatch:'complete',release:'posted',controls:[{role:'AXButton',text:'完成标记',at:[10,20]}]})
function setup(opts={voice:true}){
  const bridge={instanceID:'fixture',capabilities:{interruptWhileBusy:true},control:async op=>{
    bridge.panelPaused=op==='interrupt'
    if(bridge.panelPaused)bridge.onTakeover?.()
    return {controlRev:bridge.panelPaused?2:3}
  }}
  const session=new LiveSession(bridge,opts)
  let n=0
  const send=(event,data={})=>session.change({event,sessionId:session.sessionId,epoch:session.epoch,...data},signal)
  const edit=async(edits,restrictions=[])=>{
    const turnId='t'+(++n)
    await send('onset',{turnId,source:'text'})
    return send('final',{turnId,basePlanRev:session.planRev,edits,restrictions})
  }
  const resume=nodeId=>send('resume',{nodeId,basePlanRev:session.planRev})
  const begin=()=>session.begin(session.observe(before,session.epoch),before,action)
  return {session,bridge,send,edit,resume,begin}
}

test('turn edits insert, reorder, block dependants and preserve verified facts across cancellation',async()=>{
  const {edit,resume,session,send,begin}=setup()
  await edit([add('A'),add('B',['A'])])
  await assert.rejects(resume('B'),/blocked/)
  await resume('A')
  const a=begin()
  await session.finish(a,before,after(a))
  const second=await edit([{...add('C'),op:'insertBefore',before:'A'},add('D',['A','C']),
    {op:'replaceDependencies',nodeId:'B',requires:['D']}])
  assert.deepEqual(second.ready,['C'])
  assert.deepEqual(second.nodes.map(n=>n.nodeId),['C','A','B','D'])
  assert.equal((await send('final',{turnId:'t2',basePlanRev:0,edits:[add('Z')]})).duplicate,true)
  await assert.rejects(resume('D'),/blocked/)
  for(const id of ['C','D']){
    await resume(id)
    const c=begin()
    await session.finish(c,before,after(c))
  }
  const last=await edit([{op:'cancel',nodeId:'B'}])
  assert.deepEqual(last.nodes.map(n=>n.state),['verified','verified','cancelled','verified'])
  assert.equal(last.remaining,93)
  assert.equal(last.active,undefined)
  await edit([{op:'replace',nodeId:'A',goal:'点击其他目标'}])
  assert.deepEqual(session.nodes.map(n=>n.state),['verified','held','cancelled','held'])
})

test('invalid edits are atomic including cycles, ambiguous slots, overflow and stale versions',async()=>{
  const {edit,session,send}=setup()
  const first=await edit([add('A'),add('B',['A'])])
  await send('onset',{turnId:'new',source:'text'})
  for(const edits of [
    [add('C'),add('C')],[add('C',['D'])],[add('C',['C'])],[add('C',['A','A'])],
    [{op:'replaceDependencies',nodeId:'A',requires:['B']}],
    [{...add('X'),controller:'quick'}],[{...add('X'),goal:'点击甲然后点击乙'}],
    [{...add('C'),actions:[action]}],Array.from('CDEFGHI',id=>add(id))
  ]){
    await assert.rejects(send('final',{turnId:'new',basePlanRev:1,edits}))
    assert.deepEqual(session.snapshot().nodes,first.nodes)
  }
  await assert.rejects(send('final',{turnId:'new',basePlanRev:0,edits:[add('C')]}),/Stale/)
  await assert.rejects(send('resume',{nodeId:'A',basePlanRev:1}),/finished/)
  await assert.rejects(editPlan([],[],signal))
})

test('host voice only accepts a fresh generation, original turn, final and clear speech',async()=>{
  const {session,send}=setup()
  const audioToken=session.audioToken
  const onset={source:'voice',turnId:'v1',sequence:1,echo:false,audioToken}
  await send('onset',onset)
  assert.equal(session.nodes.length,0)
  assert.equal((await send('onset',onset)).duplicate,true)
  await assert.rejects(send('onset',{...onset,turnId:'old'}),/audio/)
  await send('mute')
  await assert.rejects(send('final',{turnId:'v1',basePlanRev:0,edits:[add('A')]}))
  await send('unmute')
  await assert.rejects(send('onset',{...onset,turnId:'late'}),/audio/)
  await send('playbackStart')
  await send('onset',{...onset,turnId:'echo'})
  await assert.rejects(send('final',{turnId:'echo',basePlanRev:0,edits:[add('A')]}))
  await send('playbackEnd')
  await send('onset',{...onset,turnId:'v2',audioToken:session.audioToken,echo:true})
  assert.equal(session.status().awaitingFinal,undefined)
  await send('onset',{...onset,sequence:2,turnId:'v3',audioToken:session.audioToken})
  await send('final',{turnId:'v3',basePlanRev:0,edits:[add('A')]})
  assert.equal(session.nodes.length,1)
  assert.equal((await send('pause')).muted,true)
  await assert.rejects(setup({}).send('unmute'),/Voice/)
})

test('an interruption supersedes an edit or handback already in flight',async()=>{
  const {session,send,bridge,resume}=setup()
  await send('onset',{turnId:'x',source:'text'})
  const edit=send('final',{turnId:'x',edits:[add('A')],basePlanRev:0})
  await send('onset',{turnId:'y',source:'text'})
  await assert.rejects(edit,/Superseded/)
  assert.equal(session.nodes.length,0)
  await send('final',{turnId:'y',edits:[add('A')],basePlanRev:0})
  const deferred=Promise.withResolvers()
  bridge.control=async op=>op==='handback'?deferred.promise:{}
  const opening=resume('A')
  await send('pause')
  deferred.resolve({})
  await assert.rejects(opening,/interrupted/)
  assert.equal(session.active,undefined)
})

test('late evidence belongs to the original command only, partial input needs a fresh human review',async()=>{
  for(const partial of [false,true]){
    const {session,send,edit,resume,begin}=setup()
    await edit([add('A'),add('B',['A'])])
    await resume('A')
    const command=begin()
    await send('onset',{turnId:'second',source:'text'})
    const plan={turnId:'second',edits:[add('C')],basePlanRev:1}
    await assert.rejects(send('final',plan),/receipt/)
    const result=after(command)
    if(partial)result.dispatch='partial'
    assert.equal(await session.finish(command,before,result),false)
    await send('final',plan)
    assert.equal(session.nodes[0].state,'review')
    assert.equal(command.outcome,partial?'unknown':'late-verified')
    await assert.rejects(resume('B'),/blocked/)
    {
      await assert.rejects(resume('C'),/previous effect/)
      await send('recheck',{basePlanRev:2})
      const review={nodeId:'A',basePlanRev:2,commandID:command.commandID,outcome:'applied',frame:'new'}
      await assert.rejects(send('review',review),/Observe/)
      session.observe({frame:'new'},session.epoch)
      await send('review',review)
      assert.equal(session.nodes[0].state,'confirmed')
      await assert.rejects(send('review',review))
    }
  }
})

test('a generic receipt cannot override an application verifier, duplicate label or changed context',async()=>{
  for(const patch of [{verification:{verified:false}}, {commandID:'old'}, {windowID:3}, {scope:undefined},
    {controlRev:4}, {frame:before.frame}, {stale:true},{release:'unknown'}, {userCorrection:'stop'},
    {controls:[{text:'完成标记'},{text:'完成标记'}]}]){
    const {session,edit,resume,begin}=setup()
    await edit([add('A')])
    await resume('A')
    const command=begin()
    await session.finish(command,before,{...after(command),...patch})
    assert.equal(session.nodes[0].state,'review')
  }
})

test('physical input revokes tickets and restrictions only tighten across turns',async()=>{
  const {session,bridge,edit,resume,send,begin}=setup()
  await edit([add('A')])
  await resume('A')
  const ticket=session.observe(before,session.epoch)
  bridge.onTakeover()
  assert.throws(()=>session.begin(ticket,before,action))
  await edit([add('B')],['no-send'])
  await edit([add('C')],['read-only'])
  await resume('A')
  assert.throws(begin,/restrictions/)
  assert.deepEqual(session.status().restrictions,['no-send','read-only'])
  await send('pause')
  session.deadline=0
  await assert.rejects(resume('A'),/budget/)
  assert.equal(session.commands.length,0)
})

test('read steps need explicit completion on a fresh frame, never allow input',async()=>{
  const {session,edit,resume,begin,send}=setup()
  await edit([{op:'add',nodeId:'A',goal:'读一下当前内容',controller:'read'}])
  await resume('A')
  assert.throws(begin,/Resume/)
  await send('review',{basePlanRev:1,nodeId:'A',frame:before.frame,outcome:'applied'})
  assert.equal(session.nodes[0].state,'confirmed')
})

test('checkpoint intent precedes input, crash recovery cannot run and excludes content',async t=>{
  const home=mkdtempSync(join(tmpdir(),'sky-session-'))
  const saved={...process.env}
  t.after(()=>{
    for(const key of ['HOME','OPENSKYDIVE_NO_LOG','OPENSKYDIVE_NO_MEMORY']){
      if(saved[key]===undefined)delete process.env[key]
      else process.env[key]=saved[key]
    }
    rmSync(home,{recursive:true,force:true})
  })
  Object.assign(process.env,{HOME:home,OPENSKYDIVE_NO_MEMORY:'0',OPENSKYDIVE_NO_LOG:'0'})
  const {session,edit,resume,begin}=setup({persist:true})
  await edit([add('A')])
  await resume('A')
  const command=begin()
  const check=()=>recoverSession(session.sessionId)
  assert.equal(check().commands[0].outcome,'unknown')
  assert.equal(check().nodes[0].state,'review')
  assert.equal(check().readOnly,true)
  await session.finish(command,before,after(command))
  assert.equal(check().nodes[0].state,'verified')
  session.close()
  assert.equal(check().ended,true)
  const dir=join(home,'.openskydive','logs')
  const data=readFileSync(join(dir,readdirSync(dir)[0]),'utf8')
  assert.doesNotMatch(data,/样本|完成标记|before|ticket|audioToken|frame|goal/)
  assert.throws(()=>recoverSession('../../foo'))
  for(const key of ['OPENSKYDIVE_NO_MEMORY','OPENSKYDIVE_NO_LOG']){
    process.env[key]='1'
    assert.equal(setup({persist:true}).session.status().persistent,false)
    process.env[key]='0'
  }
  assert.equal(readdirSync(dir).length,1)
})

test('old helpers keep the original path, never opt into session control',async t=>{
  const closed=Promise.withResolvers()
  const engine=createEngine(()=>({closed:closed.promise,stop:closed.resolve,send:async()=>before}))
  t.after(()=>engine.stop())
  await assert.rejects(engine.call(start),/interruption/)
  await assert.rejects(engine.call({...start,mode:'guide'}),/explicit/)
  await assert.rejects(engine.call({...start,collaboration:{voice:'yes'}}))
  await assert.rejects(engine.call({op:'session',change:{event:'onset'}}))
})

// A separate process models a busy native reader. Send an unrelated ack,
// the actual cleanup receipt and then the old act reply, on different ticks.
function service(t,behavior){
  const script=`
    const reply=x=>console.log(JSON.stringify(x))
    let rev=1, seq=0, act
    const frame=()=>({... ${JSON.stringify(before)},width:100,height:100,mode:'control',
      frame:'f'+(++seq),controlRev:rev,instanceID:'native-one',
      capabilities:{controlRevision:1,commandTiming:1,interruptWhileBusy:true,interruptVersion:1}})
    require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
      const r=JSON.parse(line)
      if (r.op==='act'){
        act=r
        if('${behavior}'==='lost')process.exit(0)
        if('${behavior}'==='success')reply({...frame(),commandID:r.commandID,commandRev:rev,completed:1,
          controls:[{role:'AXButton',text:'完成标记'}],dispatch:'complete',release:'posted'})
        return
      }
      if(['interrupt','handback'].includes(r.op)){
        const ack={event:'controlAck',commandID:r.commandID,instanceID:r.instanceID,epoch:r.epoch,accepted:true}
        if(r.op==='interrupt'){
          reply({event:'panelPaused'})
          reply({event:'takeover',controlRev:++rev})
        }else{
          rev++
          reply({event:'panelResumed'})
        }
        reply({...ack,instanceID:'wrong',controlRev:999})
        reply({...ack,epoch:r.epoch+1,controlRev:888})
        reply({...ack,commandID:'wrong',controlRev:777})
        if('${behavior}'==='timeout')return
        reply({...ack,controlRev:rev})
        if(act)setTimeout(()=>{
          reply({...frame(),commandID:act.commandID,commandRev:act.controlRev,
                 completed:0,dispatch:'partial',release:'posted'})
          act=null
        },80)
        return
      }
      reply(frame())
    })
  `
  const bridge=new Bridge(process.execPath,['-e',script])
  const engine=createEngine(()=>bridge)
  t.after(()=>engine.stop())
  return {engine,bridge}
}

async function prepare(t,behavior){
  const {engine,bridge}=service(t,behavior)
  const {call}=engine
  const first=await call(start)
  const {sessionId}=first.session
  const event=(event,epoch,fields)=>call({op:'session',change:{event,epoch,sessionId,...fields}})
  await assert.rejects(call({op:'act',frame:first.frame,actions:[action]}),/Resume/)
  await assert.rejects(event('onset',0,{sessionId:'other',turnId:'x',source:'text'}),/Invalid/)
  const firstAck=await event('onset',0,{turnId:'one',source:'text'})
  assert.equal(firstAck.ack.controlRev,2)
  await event('final',1,{turnId:'one',basePlanRev:0,edits:[add('A'),add('B',['A'])]})
  await event('resume',1,{nodeId:'A',basePlanRev:1})
  const stale=await call({op:'observe'})
  const fresh=await call({op:'observe'})
  const act=ticket=>call({op:'act',frame:fresh.frame,actions:[action],ticket})
  await assert.rejects(act(stale.ticket),/Resume/)
  return {event,bridge,act:()=>act(fresh.ticket),call}
}

test('busy RPC does not block authenticated interrupt ack or consume its message',async t=>{
  const {event,act,bridge}=await prepare(t,'late')
  const pending=act()
  assert.equal(bridge.pending.op,'act')
  const interrupted=await event('onset',1,{turnId:'two',source:'text'})
  assert.equal(interrupted.ack.controlRev,4)
  const edit={basePlanRev:1,turnId:'two',edits:[add('C')]}
  await assert.rejects(event('final',2,edit),/release/)
  const old=await pending
  assert.equal(old.frame,undefined)
  assert.equal(old.dispatch,'partial')
  assert.equal(old.release,'posted')
  assert.equal(old.session.commands.length,1)
  const plan=await event('final',2,edit)
  assert.equal(plan.nodes[0].state,'review')
  await assert.rejects(event('resume',2,{nodeId:'C',basePlanRev:2}),/previous effect/)
})

test('successful native reply commits once and requires a new ticket for the next node',async t=>{
  const {act,event}=await prepare(t,'success')
  const result=await act()
  assert.equal(result.session.nodes[0].state,'verified')
  assert.deepEqual(result.session.ready,['B'])
  await assert.rejects(act(),/Stale frame/)
  const next=await event('resume',1,{nodeId:'B',basePlanRev:2})
  assert.equal(next.commands.length,1)
  assert.equal(next.active,'B')
})

test('losing native service mid-command aborts the run without a retry',async t=>{
  const {act,bridge}=await prepare(t,'lost')
  await assert.rejects(act(),/已停止/)
  assert.equal(bridge.ended,true)
  await assert.rejects(act())
})

test('without a correlated ack, stop the helper instead of granting control',{timeout:5000},async t=>{
  const {engine,bridge}=service(t,'timeout')
  const {session}=await engine.call(start)
  await assert.rejects(engine.call({op:'session',change:{
    event:'onset',epoch:0,source:'text',turnId:'x',sessionId:session.sessionId}}),/交回/)
  assert.equal(bridge.ended,true)
})

test('order-only edges block early dispatch without invalidating unrelated verified results',async()=>{
  const {session,edit,resume,begin}=setup()
  await edit([add('A'),{...add('B'),after:['A']},add('C',['A'])])
  await assert.rejects(resume('B'),/blocked/)
  for(const id of ['A','B','C']){
    await resume(id)
    const c=begin()
    session.finish(c,before,after(c))
  }
  await edit([{op:'replace',nodeId:'A',goal:'点击新样本'}])
  assert.deepEqual(session.nodes.map(n=>n.state),['held','verified','held'])
  await assert.rejects(edit([{op:'replaceDependencies',nodeId:'A',after:['C']}]),/Cyclic/)
})

test('SIGKILL at checkpoint boundaries leaves only read-only evidence, recovery never executes',async t=>{
  const {spawnSync,execFileSync}=await import('node:child_process')
  const home=mkdtempSync(join(tmpdir(),'sky-crash-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const env={...process.env,HOME:home,OPENSKYDIVE_NO_MEMORY:'0',OPENSKYDIVE_NO_LOG:'0'}
  const cwd=new URL('../',import.meta.url)
  for(const phase of ['prepared','intent','result']){
    const script=`
      import { LiveSession } from './src/live-session.mjs'
      import { writeSync } from 'node:fs'
      const s=new LiveSession({capabilities:{interruptWhileBusy:true},instanceID:'test',control:async()=>({})},{persist:true})
      const run=(event,fields)=>s.change({event,sessionId:s.sessionId,epoch:s.epoch,...fields},new AbortController().signal)
      await run('onset',{turnId:'t',source:'text'})
      await run('final',{turnId:'t',basePlanRev:0,edits:[${JSON.stringify(add('A'))}]})
      await run('resume',{nodeId:'A',basePlanRev:1})
      const before=${JSON.stringify(before)}
      if('${phase}'!=='prepared'){
        const c=s.begin(s.observe(before,1),before,${JSON.stringify(action)})
        if('${phase}'==='result')s.finish(c,before,{...${JSON.stringify(after({}))},commandID:c.commandID})
      }
      writeSync(1,s.sessionId)
      process.kill(process.pid,'SIGKILL')
    `
    const child=spawnSync(process.execPath,['--input-type=module','-e',script],{cwd,env,encoding:'utf8'})
    assert.equal(child.signal,'SIGKILL',child.stderr)
    const recover=()=>JSON.parse(execFileSync(process.execPath,['src/cli.mjs','recover',child.stdout],{cwd,env,encoding:'utf8'}))
    const state=recover()
    assert.deepEqual(recover(),state)
    assert.equal(state.readOnly,true)
    assert.equal(state.nodes[0].state,{prepared:'held',intent:'review',result:'verified'}[phase])
    assert.equal(state.commands[0]?.outcome,{intent:'unknown',result:'verified'}[phase])
  }
})

test('navigation introduced by a voice edit requests fresh key bindings without sending the transcript',async t=>{
  for(const goal of ['点击样本','只能用鼠标点击样本']){
    const {engine,bridge}=service(t,'success')
    const requests=[]
    const send=bridge.send.bind(bridge)
    bridge.send=(request,...args)=>{requests.push(request);return send(request,...args)}
    const {session:{sessionId,audioToken}}=await engine.call({...start,goal})
    const event=(event,epoch,data)=>engine.call({op:'session',change:{sessionId,event,epoch,...data}})
    await event('onset',0,{turnId:'change',source:'voice',audioToken,sequence:1,echo:false})
    await event('final',1,{turnId:'change',basePlanRev:0,edits:[{op:'add',nodeId:'B',goal:'打开下载内容',until:'下载内容'}]})
    await event('resume',1,{basePlanRev:1,nodeId:'B'})
    await engine.call({op:'observe'})
    assert.equal(requests.at(-1).op,'observe')
    assert.equal(requests.at(-1).navigationKeys,goal==='点击样本'?true:undefined)
    assert.doesNotMatch(JSON.stringify(requests),/下载内容/)
    await engine.stop()
  }
})

test('automatic handback resumes only the same physical yield and requires a fresh ticket',async()=>{
  const {session,bridge,edit,resume}=setup()
  await edit([add('A')])
  await resume('A')
  const ticket=session.observe(before,session.epoch)
  bridge.onTakeover(true)
  assert.equal(session.status().yieldedNodeId,'A')
  assert.deepEqual(session.status().ready,[])
  assert.equal((await resume('A')).waitingForInput,true)
  assert.equal(session.active,undefined)
  bridge.onPhysicalResume()
  assert.equal(session.status().yieldedNodeId,undefined)
  assert.equal(session.active.nodeId,'A')
  assert.throws(()=>session.begin(ticket,before,action))
  const fresh=session.observe({...before,controlRev:5,frame:'fresh'},session.epoch)
  assert.ok(fresh&&fresh!==ticket)
  bridge.onTakeover(true)
  await edit([add('B')])
  bridge.onPhysicalResume()
  assert.equal(session.active,undefined)
  assert.equal(session.status().ended,false)
})

test('handback racing an action waits for its receipt and never repeats uncertain effects',async()=>{
  for(const dispatch of ['none','partial','unknown','complete']){
    const {session,bridge,edit,resume,begin}=setup()
    await edit([add('A')])
    await resume('A')
    const command=begin()
    bridge.onTakeover(true)
    bridge.onPhysicalResume()
    assert.equal(session.active,undefined)
    session.finish(command,before,{commandID:command.commandID,commandRev:command.controlRev,dispatch,
      release:'none',completed:dispatch==='complete'?1:0,takeover:true})
    assert.equal(session.active?.nodeId,dispatch==='none'?'A':undefined)
    assert.equal(session.commands.length,1)
    assert.equal(session.status().ended,false)
  }
})

test('physical input preserves dictated turns and handback waits for idle without replay',async()=>{
  const {session,bridge,send,resume}=setup()
  const turnId='speech'
  const {epoch}=await send('onset',{turnId,source:'voice',echo:false,audioToken:session.audioToken,sequence:1})
  bridge.onTakeover(true)
  assert.equal(session.status().awaitingFinal,turnId)
  await send('final',{epoch,turnId,edits:[add('A')],basePlanRev:0})
  const control=bridge.control
  let waits=0
  bridge.control=async op=>{
    assert.equal(op,'handback')
    if(!waits++)return {waitingForInput:true}
    return control(op)
  }
  const state=await resume('A')
  assert.equal(waits,2)
  assert.equal(state.active,'A')
  assert.equal(state.muted,false)
  assert.equal(state.commands.length,0)
  assert.throws(()=>session.begin('stale',before,action))
})

test('new voice onset supersedes an idle wait, explicit pause still invalidates the turn',async()=>{
  const {session,bridge,send,resume,edit}=setup()
  await edit([add('A')])
  const control=bridge.control
  let calls=0
  bridge.control=async op=>{
    if(op!=='handback')return control(op)
    calls++
    return {waitingForInput:true}
  }
  const waiting=resume('A')
  const result=assert.rejects(waiting,/interrupted/)
  await send('onset',{turnId:'new',source:'voice',echo:false,audioToken:session.audioToken,sequence:1})
  await result
  assert.equal(calls,1)
  assert.equal(session.status().awaitingFinal,'new')
  bridge.onTakeover(false)
  assert.equal(session.status().awaitingFinal,undefined)
  assert.equal(session.active,undefined)
})
