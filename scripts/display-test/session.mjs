// Only dispatch to the unique fixture window. Microphone only with TEACH_VOICE=1, TEACH_SPEECH_BINARY or VOICE_TEST_BINARY.
// Exercise the actual CLI socket or MCP stdio transport and packaged helper.
import assert from 'node:assert/strict'
import {existsSync,writeFileSync,mkdtempSync,readFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline'
import {promisify} from 'node:util'
import {execFileSync,execFile,spawn} from 'node:child_process'
const home=mkdtempSync(join(tmpdir(),'sky-session-'))
const env={...process.env,HOME:home,OPENSKYDIVE_NO_LOG:'0',OPENSKYDIVE_NO_MEMORY:'0'}
delete env.CFFIXED_USER_HOME
const hits=()=>readFileSync(process.argv[2],'utf8')
const cli=(...args)=>JSON.parse(execFileSync(process.execPath,['src/cli.mjs',...args],{env,timeout:15000,encoding:'utf8',stdio:'pipe'}))
const mcp=process.env.SESSION_TEST==='mcp'
const child=mcp&&spawn(process.execPath,['src/cli.mjs','mcp'],{env,stdio:['pipe','pipe','inherit']})
// Onset must overtake a pending act. MCP responses can arrive out of order.
const pending=new Map()
let id=0,run
if(child){
  const lines=createInterface({input:child.stdout})
  lines.on('line',line=>{
    const data=JSON.parse(line)
    const waiter=pending.get(data.id)
    assert.ok(waiter,'unexpected MCP receipt')
    pending.delete(data.id)
    if(data.error||data.result.isError)waiter.reject(Error(data.error?.message??data.result.content[0].text))
    else waiter.resolve(data.result.structuredContent)
  })
  lines.once('close',()=>{for(const waiter of pending.values())waiter.reject(Error('MCP closed'))})
}
async function rpc(method,params){
  const waiter=Promise.withResolvers()
  pending.set(++id,waiter)
  child.stdin.write(JSON.stringify({id,method,params,jsonrpc:'2.0'})+'\n')
  return waiter.promise
}
async function call(op,args={}){
  if(mcp)return rpc('tools/call',{name:'openskydive',arguments:{op,...args}})
  if(op==='act' && process.env.COMMAND_SPEECH_BINARY){
    const result=await promisify(execFile)(process.execPath,['src/cli.mjs',op,run,JSON.stringify(args)],{env,timeout:15000})
    return JSON.parse(result.stdout)
  }
  if(op==='start')return cli(op,JSON.stringify(args))
  if(op==='session')return cli(op,run,JSON.stringify(args.change))
  return cli(op,run,JSON.stringify(args))
}
try{
  if(child)await rpc('initialize',{})
  if(process.env.COMMAND_SPEECH_BINARY){
    const {voiceCommands}=await import('./voice-commands.mjs')
    const first=await call('start',{mode:'control',display:'1',ocr:false,goal:'等待后点击重置样本',collaboration:{voice:true}})
    run=first.run
    await voiceCommands({first,call,hits})
  }else if(process.env.TEACH_VOICE==='1'||process.env.TEACH_SPEECH_BINARY)await voiceTeaching()
  else if(process.env.TEACH_BOUNDARY==='1')await boundary()
  else if(process.env.TEACH_TEST==='1')await teaching()
  else await interruption()
}finally{
  try{if(run)await call('stop')}finally{
    if(child)child.stdin.end()
    rmSync(home,{force:true,recursive:true})
  }
}
async function interruption(){
  const first=await call('start',{mode:'control',display:'1',ocr:false,goal:'点击测试窗口里的保存',collaboration:{voice:true,persist:true}})
  run=first.run
  let {sessionId,audioToken,epoch}=first.session
  const event=(event,epoch,extra)=>call('session',{change:{sessionId,event,epoch,...extra}})
  const voice=process.env.VOICE_TEST_BINARY
  if(voice){
    const playing=await event('playbackStart',epoch)
    const player=spawn(voice,[],{timeout:12000,stdio:['ignore','pipe','inherit']})
    const reader=createInterface({input:player.stdout})[Symbol.asyncIterator]()
    assert.equal((await reader.next()).value,'overlap','No matching acoustic loopback during TTS')
    const echo=await event('onset',playing.epoch,{turnId:'echo',source:'voice',echo:true})
    assert.equal(echo.awaitingFinal,undefined)
    assert.equal(echo.nodes.length,0)
    assert.equal((await reader.next()).value,'ended')
    const ended=await event('playbackEnd',echo.epoch)
    console.log('Mic + local ASR during TTS, host stop receipt (ms)',ended.timing.hostPlaybackStopMs)
    const muted=await event('mute',ended.epoch)
    const listening=await event('unmute',muted.epoch)
    assert.notEqual(listening.audioToken,audioToken)
    await assert.rejects(event('onset',listening.epoch,{source:'voice',turnId:'old',sequence:1,audioToken,echo:false}),/Stale audio/)
    ;({epoch,audioToken}=listening)
  }
  const onset=await event('onset',epoch,{turnId:'v1',source:'voice',audioToken,sequence:1,echo:false})
  epoch=onset.epoch
  assert.ok(onset.ack.controlRev>=2)
  // Physical activity during dictation must not consume the user turn or
  // make the host pause permanent. The same observation still needs renewal.
  if(process.env.HANDOFF_TEST==='1'){
    for(const input of ['pointer','keyboard']){
      writeFileSync(join(process.argv[2],'../input'),input)
      for(let n=0;n<30&&!hits().includes('physical '+input);n++)await new Promise(r=>setTimeout(r,40))
      assert.ok(hits().includes('physical '+input))
      const during=await event('status',undefined)
      assert.equal(during.awaitingFinal,'v1')
      assert.equal(during.muted,false)
      assert.equal(during.ended,false)
    }
  }
  const final={turnId:'v1',basePlanRev:0,edits:[{op:'add',nodeId:'A',goal:'点击保存',until:'已保存'}]}
  assert.equal((await event('final',epoch,final)).planRev,1)
  assert.equal((await event('final',epoch,final)).duplicate,true)
  const resumed=await event('resume',epoch,{basePlanRev:1,nodeId:'A'})
  assert.equal(resumed.active,'A')
  if(process.env.HANDOFF_TEST==='1')console.log('Verified host handback after pointer and keyboard during speech')
  let s=await call('observe',{ocr:false})
  assert.equal(s.bundle,'test.opensky.fixture')
  assert.equal(s.windowID,Number(hits().match(/fixture 1 (\d+)/)[1]))
  assert.equal(s.controlRev,onset.ack.controlRev+1)
  assert.ok(s.ticket)
  for(const input of process.env.HANDOFF_TEST==='1'?['pointer','keyboard']:[]){
    const old=s
    writeFileSync(join(process.argv[2],'../input'),input)
    const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))
    let status
    for(let i=0;i<45;i++){
      await wait(100)
      status=await event('status',undefined)
      if(status.epoch>epoch&&!status.localPause&&status.active==='A')break
    }
    assert.equal(hits().split("physical "+input).length-1,2)
    assert.ok(status.epoch>epoch&&!status.ended&&!status.localPause)
    assert.equal(status.active,'A')
    assert.doesNotMatch(hits(),/clicked 1/)
    s=await call('observe',{ocr:false})
    assert.equal(s.windowID,old.windowID)
    assert.ok(s.controlRev>old.controlRev&&s.ticket&&s.ticket!==old.ticket)
    epoch=status.epoch
    console.log('Verified',input,'yield, automatic handback and fresh observation')
  }
  const result=await call('act',{ticket:s.ticket,frame:s.frame,ocr:false,actions:[{kind:'click',target:'保存'}]})
  assert.equal(hits().match(/clicked 1\b/g)?.length,1)
  assert.equal(result.session.nodes[0].state,'verified')
  assert.equal(result.session.commands[0].commandID,result.commandID)
  await call('stop')
  run=undefined
  const snapshot=mcp?await event('recover',undefined):cli('recover',sessionId)
  assert.equal(snapshot.readOnly,true)
  assert.equal(snapshot.nodes[0].state,'verified')
  assert.doesNotMatch(JSON.stringify(snapshot),/保存|ticket|audioToken/)
  console.log('Verified',mcp?'MCP':'CLI','host onset, deduplication, handback, one native click and read-only recovery')
}
async function teaching(){
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const input=text=>writeFileSync(join(process.argv[2],'../input'),text)
  const goal='Shift 点击选择样本', until='样本已选择'
  const multi=process.env.TEACH_KEYS==='1'
  const buttons=process.env.TEACH_BUTTONS==='1'
  let strategy
  for(let round=0;round<3;round++){
    if(round){input('next');await wait(350);assert.equal(hits().match(/next/g)?.length,round)}
    const first=await call('start',{mode:'control',display:'1',ocr:false,goal:multi?'选择样本并打开下载内容':goal,collaboration:{teaching:true}})
    run=first.run
    assert.equal(first.bundle,'test.opensky.fixture')
    assert.equal(first.windowID,Number(hits().match(/fixture 1 (\d+)/)[1]))
    let state=first.session
    const event=async(event,extra={})=>state=await call('session',{change:{
      sessionId:state.sessionId,epoch:state.epoch,event,...extra}})
    const teach=(mode,extra)=>event('lesson',{mode,lessonId:state.lesson?.id,revision:state.lesson?.revision,...extra})
    const press=async (command,phase)=>{
      const helper=join(process.cwd(),'bin/compat/OpenSkydive.app/Contents/MacOS/OpenSkydive')
      const list=execFileSync('ps',['-axo','pid,command'],{encoding:'utf8'}).split('\n')
      const workers=list.filter(line=>line.trim().replace(/^\d+\s+/,'')===helper+' --service --immediate '+(mcp?'--mcp':'--cli'))
      assert.equal(workers.length,1)
      input(command+' '+workers[0].trim().split(/\s+/)[0])
      for(let i=0;i<12;i++){
        await wait(160)
        await event('status')
        if(state.lesson?.phase===phase && (command!=='explain'||state.lesson.steps[0]?.kind==='note'))return
      }
      assert.fail('Did not enter '+phase+' '+hits())
    }
    if(!round){
      if(buttons)await press('teach','recording')
      else await teach('begin')
      assert.equal(state.lesson.phase,'recording')
      if(buttons) {
        await press('explain','recording')
        assert.equal(state.lesson.steps.length,1)
        console.log('Verified typed explanation via the teaching keyboard')
      } else await teach('note',{note:'只选择样本'})
      await teach('pause')
      assert.equal(state.lesson.phase,'paused')
      await teach('continue')
      await teach('cue',{note:'提示音'})
      input('demo')
      for(let i=0;i<12;i++){
        await wait(240)
        await event('status')
        if(state.lesson.steps.length>2 || state.lesson.phase==='paused')break
      }
      console.log('Demo',state.lesson.phase,state.lesson.steps.map(s=>s.kind),hits().match(/modified \w+/g))
      assert.equal(state.lesson.steps[2]?.until,until)
      assert.deepEqual(state.lesson.steps[2].modifiers,['shift'])
      if(multi){
        await teach('shortcut')
        input('shortcut')
        for(let i=0;i<12;i++){
          await wait(240)
          await event('status')
          if(state.lesson.steps.length>3)break
        }
        assert.equal(state.lesson.steps[3]?.command,'downloads')
        assert.equal(state.lesson.steps[3]?.until,'下载内容')
      }
      if(buttons)await press('done','review')
      else await teach('finish')
      assert.equal(state.lesson.phase,'review')
      await teach('edit',{edit:'delete',step:1})
      await teach('save')
      assert.equal(state.saved.state,'candidate')
      assert.ok(state.localPause)
      strategy={planId:state.saved.planId,version:state.saved.version,step:0}
    }else{
      await event('onset',{source:'text',turnId:'a'})
      const edits=[{op:'add',nodeId:'A',goal,until}]
      if(multi)edits.push({op:'add',nodeId:'B',goal:'打开下载内容',until:'下载内容',requires:['A']})
      await event('final',{turnId:'a',basePlanRev:0,edits})
      await event('resume',{basePlanRev:1,nodeId:'A'})
      const {ticket,frame,bundle,windowID}=await call('observe',{ocr:false})
      assert.equal(bundle,first.bundle)
      assert.equal(windowID,first.windowID)
      const {preview}=await event('strategy',{mode:'preview',...strategy})
      assert.equal(preview.state,round===1?'candidate':'verified')
      const actions=round===1?[{kind:'click',target:'选择样本',modifiers:['shift']}]:undefined
      const result=await call('act',{ticket,frame,ocr:false,lessonStep:strategy,actions})
      assert.equal(result.session.nodes[0].state,'verified')
      if(multi){
        assert.equal((await event('strategy',{mode:'list'})).strategies[0].wins,round-1)
        await event('resume',{basePlanRev:2,nodeId:'B'})
        const current=await call('observe',{ocr:false})
        assert.equal(current.bundle,first.bundle)
        assert.equal(current.windowID,first.windowID)
        const actions=round===1?[{kind:'key',key:'j',modifiers:['cmd','shift'],command:'downloads'}]:undefined
        const second=await call('act',{ticket:current.ticket,frame:current.frame,lessonStep:{...strategy,step:1},actions,ocr:false})
        assert.equal(second.session.nodes[1].state,'verified')
      }
      const {strategies}=await event('strategy',{mode:'list'})
      assert.equal(strategies[0].wins,round)
      if(round===2){
        await event('strategy',{mode:'forget',...strategy})
        assert.deepEqual((await event('strategy',{mode:'list'})).strategies,[])
      }
    }
    await call('stop')
    run=undefined
    assert.equal(hits().match(/modified true/g)?.length,round+1)
    assert.doesNotMatch(hits(),/modified false/)
    if(multi)assert.equal(hits().match(/key downloads/g)?.length,round+1)
  }
  console.log('Verified',mcp?'MCP':'CLI','demonstration, independent trial, verified reuse on moved target and forget')
}
async function boundary(){
  const wait=ms=>new Promise(r=>setTimeout(r,ms))
  const first=await call('start',{mode:'control',display:'1',ocr:false,goal:'选择样本',collaboration:{teaching:true}})
  run=first.run
  assert.equal(first.bundle,'test.opensky.fixture')
  assert.equal(first.windowID,Number(hits().match(/fixture 1 (\d+)/)[1]))
  let state=first.session
  const event=async(event,extra={})=>state=await call('session',{change:{
    event,sessionId:state.sessionId,epoch:state.epoch,...extra}})
  const teach=(mode,extra)=>event('lesson',{mode,lessonId:state.lesson?.id,revision:state.lesson?.revision,...extra})
  await teach('begin')
  await teach('note',{note:'这是错误说明'})
  await teach('note',{note:'上一步不算'})
  assert.equal(state.lesson.steps.length,0)
  for(const input of ['mismatch','demo']){
    writeFileSync(join(process.argv[2],'../input'),input)
    await wait(800)
    await event('status')
    assert.equal(state.lesson.phase,'paused')
    assert.equal(state.lesson.steps.length,0)
  }
  assert.equal(hits().match(/modified /g)?.length,2)
  await teach('continue')
  await teach('shortcut')
  assert.ok(state.lesson.busy)
  await assert.rejects(teach('finish'))
  await event('pause')
  assert.equal(state.lesson.phase,'paused')
  assert.equal(state.lesson.busy,false)
  await teach('continue')
  for(let i=0;i<8;i++)await teach('note',{note:'示范'+i})
  assert.equal(state.lesson.phase,'paused')
  assert.deepEqual(state.lesson.steps.map(s=>s.text),Array.from({length:8},(_,i)=>'示范'+i))
  await teach('discard')
  assert.equal(state.lesson,undefined)
  assert.equal(state.localPause,true)
  await call('stop')
  run=undefined
  assert.ok(!existsSync(join(home,'.openskydive/strategies/navigation.sqlite')))
  console.log('Verified correction, modifier mismatch, paused input exclusion, shortcut seal, interruption, eight-step cutoff and discard')
}

// Opt-in acoustic loopback. Do not print audio, recognition text or the session.
async function voiceTeaching(){
  const first=await call('start',{mode:'control',display:'1',ocr:false,goal:'示范选择样本',collaboration:{teaching:true,voice:true}})
  run=first.run
  assert.equal(first.bundle,'test.opensky.fixture')
  assert.equal(first.windowID,Number(hits().match(/fixture 1 (\d+)/)[1]))
  let state=first.session
  const event=async(event,extra={})=>state=await call('session',{change:{
    event,sessionId:state.sessionId,epoch:state.epoch,...extra}})
  const teach=(mode,extra)=>event('lesson',{mode,lessonId:state.lesson?.id,revision:state.lesson?.revision,...extra})
  async function until(ok){
    for(let i=0;i<25;i++){
      await new Promise(r=>setTimeout(r,240))
      await event('status')
      assert.equal(state.lesson.phase,'recording')
      if(ok(state.lesson))return
    }
    console.log('Audio status',state.lesson.listening,state.lesson.busy,state.lesson.steps.length)
    assert.fail('Timed out waiting for microphone or matching speech')
  }
  await teach('begin')
  assert.equal(state.lesson.listening,false)
  await teach('listen')
  await until(l=>l.listening)
  const speech=process.env.TEACH_SPEECH_BINARY
  if(speech){
    await teach('unlisten')
    assert.equal(state.lesson.listening,false)
  }
  for(const [phrase,pattern] of [['你好，正在测试本机语音识别。测试结束。',/测试|本机|语音|识别/],['打开日历，查看日期。打开日历。',/打开|日历|查看|日期/]]){
    const from=state.lesson.steps.length
    if(speech){
      const note=execFileSync(speech,[phrase],{encoding:'utf8',timeout:20000}).trim()
      assert.ok(pattern.test(note))
      await teach('note',{note})
    }else{
      await new Promise(r=>setTimeout(r,650))
      execFileSync('/usr/bin/say',['-v','Tingting',phrase],{timeout:8000})
    }
    await until(l=>!l.busy&&l.steps.slice(from).some(s=>s.kind==='note'&&pattern.test(s.text)))
  }
  if(speech){
    await teach('listen')
    await until(l=>l.listening)
  }
  await event('mute')
  assert.equal(state.lesson.listening,false)
  assert.equal(state.lesson.phase,'paused')
  const count=state.lesson.steps.length
  await new Promise(r=>setTimeout(r,1200))
  await event('status')
  assert.equal(state.lesson.steps.length,count)
  await teach('discard')
  console.log(speech?'Two synthesized ASR notes':'Two acoustic microphone turns','plus microphone mute and discard passed')
}
