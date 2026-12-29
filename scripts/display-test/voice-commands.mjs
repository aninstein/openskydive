// A bounded test host, not a general voice agent. Only dispatch to this
// invocation's fixture, and only if actual local ASR and planning match.
import assert from 'node:assert/strict'
import {writeFileSync,renameSync} from 'node:fs'
import {join} from 'node:path'
import {spawn} from 'node:child_process'
import {createInterface} from 'node:readline'
import {setTimeout as sleep} from 'node:timers/promises'
import {withModel,model,ready} from '../live-client.mjs'
import {inferIntent} from '../../src/floating-answer.mjs'
import {planTasks} from '../../src/workflow.mjs'
import {instantStep} from '../../src/realtime.mjs'
import {navigationKey} from '../../src/navigation-keys.mjs'

const human=process.env.COMMAND_HUMAN==='1'
const chainOnly=human && process.env.COMMAND_CHAIN_ONLY==='1'
const stopOnly=human && process.env.COMMAND_STOP_ONLY==='1'
assert.ok(!(stopOnly && chainOnly))
const mic=human || process.env.COMMAND_MIC==='1'
const exerciseInput=!mic && process.env.HANDOFF_TEST==='1'
function show(title,body){
  if(!human)return
  const path=join(process.argv[2],'../input')
  writeFileSync(path+'.new',title+'\n'+body)
  renameSync(path+'.new',path)
}
const receipts=['已保存','偏好设置','下载内容']

async function utterance(kind,before,onset,buttons=[],prepare){
  const worker=spawn(process.env.COMMAND_SPEECH_BINARY,[human?'--human':mic?'--mic':'--file',kind],{timeout:80000,stdio:['pipe','pipe','inherit']})
  const lines=createInterface({input:worker.stdout})[Symbol.asyncIterator]()
  const first=kind==='stop'
  const step=stopOnly?'执行中打断':chainOnly?'连续操作':first?'1 / 2':'2 / 2'
  const phrase=stopOnly?'停止。':chainOnly?'点击保存，然后点击设置，最后打开下载页。':first?'取消当前任务。':'先点击保存，然后点击设置，最后打开下载内容。'
  async function receive(event){
    const {value,done}=await lines.next()
    assert.ok(!done,'Speech host closed')
    const message=JSON.parse(value)
    if(message.event==='progress'){
      const labels=['保存','设置','下载'].map((word,i)=>((message.targets>>i)&1?'✓ ':'○ ')+word)
      show('已开麦 · '+labels.join('   '),phrase)
      return receive(event)
    }
    if(message.event==='failed')console.log('Recognition failed',message)
    assert.equal(message.event,event,'Missing '+event+' for '+kind)
    return message
  }
  try{
    await receive('ready')
    if(prepare)await prepare()
    if(human){
      for(let n=first||chainOnly?8:6;n>0;n--){
        show(step+'   请准备 · '+n+' 秒后开麦',phrase)
        await sleep(1000)
      }
    }
    await before()
    worker.stdin.end(JSON.stringify(buttons)+'\n')
    if(mic){
      await receive('listening')
      show(step+'   已开麦 · 开始说',phrase)
    }
    await receive('onset')
    const start=performance.now()
    const revoked=await onset()
    const elapsed=Math.round(performance.now()-start)
    if(first)console.log('Waiting action interrupted before final, checked receipt ms',elapsed)
    const final=await receive('final')
    show('已听完 · 麦克风已关闭',stopOnly?'正在核对打断回执':first?'请准备第二句':'正在核对并操作测试窗口，请稍候')
    console.log(kind,'onset to checked receipt ms',elapsed,'native RPC ms',revoked.ack.elapsedMs,
      'onset to final received ms',Math.round(performance.now()-start),'partials',final.partials)
    assert.ok(final.partials>0)
    return final
  }finally{if(worker.exitCode===null)worker.kill()}
}

export async function voiceCommands(context){
  try{
    await exercise(context)
    show('测试完成 · 麦克风已关闭',stopOnly?'已取消测试动作，会话仍可接收指令':'已验证两次点击和一次快捷键')
  }catch(error){
    show('本轮已停止 · 麦克风已关闭','未完成全部核验，请等待下一次提示')
    throw error
  }finally{if(human)await sleep(2200)}
}
async function exercise({first,call,hits}){
  assert.ok(ready(model),'Install the local model before testing')
  function fixture(state){
    assert.equal(state.bundle,'test.opensky.fixture')
    assert.equal(state.windowID,Number(hits().match(/fixture 1 (\d+)/)[1]))
    assert.equal(state.displayID,first.displayID)
    assert.ok(state.frame && !state.stale && !state.takeover)
  }
  fixture(first)
  let session=first.session,seq=0
  const event=async(event,data={})=>session=await call('session',{change:{
    event,sessionId:session.sessionId,epoch:session.epoch,...data}})
  async function onset(turnId){
    const data={turnId,source:'voice',echo:false,audioToken:session.audioToken,sequence:++seq}
    try{return await event('onset',data)}catch(error){
      if(!/Stale session epoch/.test(error.message))throw error
      const {planRev}=session
      await event('status')
      if(session.planRev!==planRev || session.awaitingFinal || session.audioToken!==data.audioToken)throw error
      return event('onset',data)
    }
  }
  const commit=(turnId,edits)=>event('final',{turnId,edits,basePlanRev:session.planRev})
  async function observe(nodeId){
    const deadline=performance.now()+45000
    while(performance.now()<deadline){
      await event('status')
      assert.ok(!session.ended && !session.awaitingFinal)
      if(!session.yieldedNodeId && !session.active && session.ready.includes(nodeId)){
        await event('resume',{nodeId,basePlanRev:session.planRev})
      }
      if(session.active===nodeId && !session.localPause){
        let state
        try{
          state=await call('observe',{ocr:false})
        }catch(error){
          if(!/焦点窗口不在目标屏|正在切换应用|Return control before observing/.test(error.message))throw error
          show('已保留任务 · 等待原窗口恢复','请在方便时回到第一屏测试窗，暂不派发动作')
          await sleep(400)
          continue
        }
        if(state.ticket && !state.takeover){
          fixture(state)
          return state
        }
      }
      if(session.localPause || !session.active)show('正在等待键鼠空闲','任务已保留，空闲后会重新观察窗口')
      await sleep(150)
    }
    assert.fail('No fresh fixture ticket')
  }
  const act=({frame,ticket},action)=>call('act',{frame,ticket,ocr:false,actions:[action]})
  if(!chainOnly){
    let old,waiting,initialEpoch
    async function prepareTask(){
      await event('status')
      await event('onset',{turnId:'initial',source:'text'})
      await commit('initial',[{op:'add',nodeId:'Z',goal:'点击重置样本',until:'已重置'}])
      old=await observe('Z')
      initialEpoch=old.session.epoch
      if(exerciseInput){
        for(const input of ['pointer','keyboard']){
          writeFileSync(join(process.argv[2],'../input'),input)
          for(let n=0;n<30&&!hits().includes('physical '+input);n++)await sleep(50)
          assert.ok(hits().includes('physical '+input))
        }
      }
      if(stopOnly){
        show('任务运行中 · 现在可动鼠标和敲 Shift','先别说话，键鼠操作后仍会继续倒计时')
        await sleep(4000)
      }
    }
    const stop=await utterance('stop',async()=>{
      // Reobserve the same task after real physical activity. Never carry a
      // ticket through the countdown, or mistake a revoked wait for speech.
      if(stopOnly || exerciseInput){
        show('正在核对原任务 · 先别说','停止。')
        old=await observe('Z')
        assert.equal(old.session.nodes[0].state,'active')
        assert.equal(old.session.planRev,1)
        assert.equal(old.session.commands.length,0)
        if(exerciseInput)assert.ok(old.session.epoch>initialEpoch)
        console.log('Physical yield observed before speech',old.session.epoch>initialEpoch,'same active task',old.session.active)
      }else await prepareTask()
      waiting=act(old,{kind:'wait',ms:2000}).then(result=>({result}),error=>({error}))
      for(let n=0;n<20;n++){
        if((await event('status')).commands[0]?.outcome==='pending')return
        await sleep(15)
      }
      assert.fail('No pending native command')
    },async()=>{
      // No status RPC ahead of the interrupt. Check the generation and
      // receipt afterwards so keyboard takeover cannot count as voice.
      const epoch=old.session.epoch
      const paused=await onset('stop')
      assert.equal(paused.epoch,epoch+1,'Another takeover preceded speech')
      assert.equal(paused.awaitingFinal,'stop')
      assert.equal(paused.active,undefined)
      const {result,error}=await waiting
      if(error)throw error
      assert.ok(result.interrupted)
      assert.equal(result.frame,undefined)
      assert.equal(result.release,'none')
      assert.equal(result.dispatch,'none')
      return paused
    },[],stopOnly||exerciseInput?prepareTask:undefined)
    assert.equal(stop.stop,true)
    await commit('stop',[{op:'cancel',nodeId:'Z'}])
    assert.equal(session.nodes[0].state,'cancelled')
    assert.ok(!session.muted && !session.ended)
    await assert.rejects(act(old,{kind:'wait',ms:1}),/Stale frame|Resume and observe/)
    assert.doesNotMatch(hits(),/modified|clicked|settings opened|key downloads/)
  }
  if(stopOnly){
    console.log('Verified',process.env.SESSION_TEST,'human speech cancel during wait and stale rejection')
    return
  }
  const buttons=first.controls.filter(c=>c.role==='AXButton' && c.text.length<=24).map(c=>c.text)
  const next=await utterance('chain',async()=>{},()=>onset('chain'),buttons)
  assert.equal(session.awaitingFinal,'chain')
  const signal=AbortSignal.timeout(45000)
  const {steps}=await withModel(signal,async api=>{
    assert.equal((await inferIntent(api,model,next.text,signal,true)).intent,'control')
    return planTasks({goal:next.text,api,model,signal})
  })
  assert.equal(steps.length,3)
  assert.match(steps[0].goal,/^先?点击保存[。！!]?$/u)
  assert.match(steps[1].goal,/^点击设置[。！!]?$/u)
  assert.match(steps[2].goal,/^打开下载(?:内容|页|记录|项)[。！!]?$/u)
  assert.ok(steps.every(s=>s.mode==='control'))
  assert.doesNotMatch(hits(),/modified|clicked|settings opened|key downloads/)
  const edits=steps.map(({goal},i)=>({op:'add',nodeId:'N'+i,goal,until:receipts[i],requires:i?['N'+(i-1)]:[]}))
  const revision=session.planRev
  await commit('chain',edits)
  assert.equal((await event('final',{turnId:'chain',edits,basePlanRev:revision})).duplicate,true)
  for(const [i,node] of edits.entries()){
    assert.deepEqual(session.ready,[node.nodeId])
    const state=await observe(node.nodeId)
    const action=instantStep(node.goal.replace(/^先/u,''),state)??navigationKey(node.goal,state,node.until)?.action
    if(i<2)assert.deepEqual(action,{kind:'click',target:['保存','设置'][i]})
    else assert.deepEqual(action,{kind:'key',key:'j',modifiers:['cmd','shift'],command:'downloads'})
    const result=await act(state,action)
    fixture(result)
    session=result.session
    assert.equal(session.commands.at(-1).outcome,'verified')
    assert.equal(session.nodes.find(n=>n.nodeId===node.nodeId).state,'verified')
    assert.equal(session.active,undefined)
  }
  assert.deepEqual(hits().match(/modified \w+|clicked \d+|settings opened|key downloads/g),['clicked 1','settings opened','key downloads'])
  assert.equal(session.commands.length,chainOnly?3:4)
  console.log('Verified',process.env.SESSION_TEST,human?'human speech':mic?'acoustic loopback':'generated file',chainOnly?'chain only':'cancel during wait and stale rejection','three dependent mouse and keyboard actions')
}
