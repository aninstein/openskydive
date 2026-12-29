// macOS isolated acceptance. Use the real resident, model and native helper.
// Submit synthetic panel events via its transport. Never attach to a user's UI.
import {mkdtempSync,rmSync,mkdirSync,symlinkSync,existsSync} from 'node:fs'
import {tmpdir,homedir} from 'node:os'
import {join} from 'node:path'
const homedirBefore=homedir()
const profile=mkdtempSync(join(tmpdir(),'os-v3-'))
process.once('exit',()=>rmSync(profile,{recursive:true,force:true}))
for(const product of ['dsh-spacedive','dsh-openskydive']){
  const root=join('Library/Caches',product)
  mkdirSync(join(profile,root),{recursive:true})
  for(const entry of ['models','ollama-0.40.23']){
    const source=join(homedir(),root,entry)
    if(existsSync(source))symlinkSync(source,join(profile,root,entry))
  }
}
process.env.HOME=process.env.CFFIXED_USER_HOME=profile
delete process.env.OPENSKYDIVE_HANDOFF_BINDING
import {spawn,execFileSync} from 'node:child_process'
import {PassThrough} from 'node:stream'
import {EventEmitter} from 'node:events'
import {setTimeout as sleep} from 'node:timers/promises'
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'
const {launchAssistant}=await import(process.cwd()+'/src/assistant.mjs')
const {executable}=await import(process.cwd()+'/src/bridge.mjs')
const child=spawn(executable,['--assistant','--float'],{stdio:['pipe','pipe','inherit']})
const transport=Object.assign(new EventEmitter(),{stdin:new PassThrough(),stdout:new PassThrough(),kill:()=>child.kill()})
child.stdout.pipe(transport.stdout)
transport.stdin.pipe(child.stdin)
child.once('close',()=>transport.emit('close'))
const send=cmd=>transport.stdout.write(JSON.stringify(cmd)+'\n')
let last,answer,stopped
createInterface({input:transport.stdin}).on('line',line=>{
  const data=JSON.parse(line)
  if(data.jobs)last=data
  if(data.controlNotice)stopped=data.controlNotice
  if(data.taskAnswer)answer=data.taskAnswer
  if(data.error)console.log('problem',data.error)
})
const app=launchAssistant({transport})
const until=async(fn,timeout=35000)=>{let start=Date.now();while(!fn()){if(Date.now()-start>timeout)throw Error('timeout '+JSON.stringify(last?.jobs?.at(-1)?.state));await sleep(15)}}
try{
  assert.notEqual(await app.started,'existing')
  console.log('native',child.pid,'model',last?.model,last?.ready)
  const run=async (goal,interrupt=false,token=crypto.randomUUID())=>{
    const at=Date.now(),n=last?.jobs?.length??0
    answer=undefined
    const payload={op:'floatTask',mode:'guide',goal,until:'',submissionId:token}
    send(payload)
    if(interrupt){await until(()=>last?.jobs?.[n]?.state==='running',3000);send({op:'floating',text:'停一下'});await until(()=>stopped)}
    await until(()=>last?.jobs?.[n]?.ended)
    const j=last.jobs[n]
    console.log(JSON.stringify({len:goal.length,goal:goal.slice(0,20),state:j.state,result:j.result,ms:Date.now()-at,answer:answer?.slice(0,48),steps:last?.taskPlan?.steps?.length}))
    return j
  }
  if(process.argv[2]==='--interrupt'){
    // Use the actual local analyzer. Only the audio source and the panel
    // transport are substituted. Never send an unrecognized utterance.
    const replay=spawn(process.argv[3],[process.argv[4]],{
      env:{...process.env,HOME:homedirBefore,CFFIXED_USER_HOME:homedirBefore,OPENSKYDIVE_REPLAY_INTERRUPT:'1'},
      stdio:['pipe','pipe','inherit']})
    try{
      const lines=createInterface({input:replay.stdout})[Symbol.asyncIterator]()
      const next=()=>Promise.race([lines.next().then(r=>r.value),sleep(18000,null,{ref:false}).then(()=>{throw Error('ASR timeout')})])
      assert.equal(await next(),'ready')
      const n=last?.jobs?.length??0
      send({op:'floatTask',mode:'guide',goal:'帮我详细比较两种编程语言各自适合的开发场景',until:''})
      await until(()=>last.jobs[n]?.state==='running')
      replay.stdin.end('start\n')
      const onset=await next()
      assert.match(onset,/^onset [0-9]+$/)
      send({op:'speechEdge',event:'start',at:Number(onset.split(' ')[1])})
      const word=await next()
      assert.match(word,/^haltFloating /)
      assert.equal(last.jobs[n].state,'running')
      const began=Date.now()
      send({op:'haltFloating'})
      send({op:'speechEdge',event:'end',at:2000})
      await until(()=>stopped && last.jobs[n].state==='cancelled',5000)
      console.log(onset,word,'cancelled after recognition (ms)',Date.now()-began)
      assert.equal((await run('你会干什么？')).result,'answered')
      assert.equal(last.jobs[n].state,'cancelled')
    }finally{replay.kill()}
  }else{
  assert.equal((await run('你会干什么？')).result,'answered')
  await run('我能把哪些工作交给你来做？')
  await run('不要打开计算器，我只是想知道你能做什么。')
  await run('把退出 OpenSkydive 写进文档是什么意思？')
  for(const n of [127,128,129,1750]){
    const text='交给 Codex 分析：\n核对表格。'.padEnd(n,'甲')
    const j=await run(text)
    assert.equal(j.result,'handoff-unbound')
    assert.equal(j.goal.length,n)
  }
  assert.equal((await run("交给 Codex 分析：先别发，核对订单")).result,"handoff-restricted")
  const token=crypto.randomUUID()
  await run("你会干什么？",false,token)
  const size=last.jobs.length
  send({op:'floatTask',mode:'guide',goal:'你会干什么？',until:'',submissionId:token})
  await sleep(150)
  assert.equal(last.jobs.length,size)
  console.log('replayed-id unchanged',size)
  if(process.argv.includes('--locked-check'))for(const q of ['嗯，用计算器加一下 128+36。','打开 Codex','打开访达然后打开计算器']){
    if(execFileSync('ioreg',['-n','Root','-d1'],{encoding:'utf8'}).includes('CGSSessionScreenIsLocked"=Yes'))assert.equal((await run(q)).result,'locked')
  }
  assert.equal((await run('帮我比较两个方案的优点',true)).state,'cancelled')
  await run('你能做什么？')
  const n=last.jobs.length
  send({op:'floatTask',mode:'guide',goal:'请分析下这个任务需要做哪几件事',until:''})
  await until(()=>last.jobs[n]?.state==='running',3000)
  const began=Date.now()
  send({op:'floating',text:'把你自己关掉'})
  await until(()=>child.exitCode!==null,6000)
  assert.equal(last.jobs[n].state,'cancelled')
  assert.equal(child.exitCode,0)
  console.log('ui-exit',child.exitCode,'exitMs',Date.now()-began,'outstanding',last.jobs[n].state)
  }
}finally{await app.stop()}
