// Exercise a real Codex MCP client in an ephemeral thread. No model turn,
// desktop input, account credentials or changes to the user's configuration.
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {randomBytes,randomUUID} from 'node:crypto'
import {mkdtempSync,writeFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,resolve} from 'node:path'
import {createInterface} from 'node:readline'
import {openHandoff} from '../src/handoff.mjs'
import {hostRequest,proposalScope,runHostStep} from '../src/host-window.mjs'
import {TaskQueue} from '../src/tasks.mjs'
import {LiveInput,LiveTurn} from '../src/live-input.mjs'
import {SpeechGate} from '../src/live-control.mjs'

const home=realpathSync(mkdtempSync(join(tmpdir(),'openskydive-codex-')))
const root=realpathSync('.')
const file=role=>join(home,role)
const binding={agent:'codex',instance:randomUUID(),project:'Local test',account:'offline',workspace:root,
  expires:Date.now()+120000,secret:randomBytes(32).toString('hex')}
function bind(role,session){
  writeFileSync(file(role),JSON.stringify({...binding,role,session}),{mode:0o600})
}
bind('origin',randomUUID())
process.env.OPENSKYDIVE_HANDOFF_BINDING=file('origin')
const str=JSON.stringify
writeFileSync(join(home,'config.toml'),`
# No model is used. Restrict speculative connection warmup to loopback.
openai_base_url = "http://127.0.0.1:1/v1"
[mcp_servers.review]
command = ${str(process.execPath)}
args = [${str(resolve('src/cli.mjs'))}, "mcp", "--require-source-agent"]
cwd = ${str(root)}
[mcp_servers.review.env]
OPENSKYDIVE_HANDOFF_ROLE = "receiver"
OPENSKYDIVE_HANDOFF_BINDING = ${str(file('receiver'))}
`,{mode:0o600})
const codex=spawn('codex',['app-server','--listen','stdio://'],{
  cwd:home,env:{PATH:process.env.PATH,HOME:home,CODEX_HOME:home},stdio:['pipe','pipe','inherit']})
const requests=new Map()
let seq=0
function stop(reason){for(const req of requests.values())req.reject(reason)}
codex.on('error',stop)
codex.on('close',()=>stop(Error('Codex closed')))
createInterface({input:codex.stdout}).on('line',line=>{
  const msg=JSON.parse(line)
  const p=requests.get(msg.id)
  if(!p)return
  requests.delete(msg.id)
  if(msg.error)p.reject(Error(msg.error.message))
  else p.resolve(msg.result)
})
function call(method,params){
  const id=++seq,p=Promise.withResolvers()
  requests.set(id,p)
  codex.stdin.write(str({jsonrpc:'2.0',id,method,params})+'\n')
  return p.promise
}
const timer=setTimeout(()=>stop(Error('Codex client timeout')),45000)
let link
try{
  await call('initialize',{clientInfo:{name:'openskydive_verify',version:'1.0'},capabilities:{experimentalApi:true}})
  codex.stdin.write('{"jsonrpc":"2.0","method":"initialized"}\n')
  const {thread}=await call('thread/start',{ephemeral:true,cwd:root,sandbox:'read-only',approvalPolicy:'never'})
  const threadId=thread.id
  assert.ok(threadId)
  bind('receiver',threadId)
  const {data}=await call('mcpServerStatus/list',{threadId})
  const tools=Object.keys(data.find(x=>x.name==='review')?.tools??{})
  assert.deepEqual(tools,['openskydive_handoff'])
  console.log('Codex loaded the proposal-only receiver')
  const revision=2
  link=await openHandoff('codex',revision,AbortSignal.timeout(15000))
  const invoke=args=>call('mcpServer/tool/call',{threadId,server:'review',tool:tools[0],
    arguments:{sourceAgent:'codex',handoffId:link.handoffId,...args}})
  const claim={command:'claim'}
  assert.ok((await invoke(claim)).isError)
  link.dispatched() // Simulated boundary. This script does not send a prompt.
  const other=await call('thread/start',{ephemeral:true,cwd:root,sandbox:'read-only',approvalPolicy:'never'})
  assert.notEqual(other.thread.id,threadId)
  const wrong=await call('mcpServer/tool/call',{threadId:other.thread.id,server:'review',tool:tools[0],
    arguments:{sourceAgent:'codex',handoffId:link.handoffId,...claim}})
  assert.equal(wrong.isError,true)
  assert.match(wrong.content[0].text,/Wrong Codex conversation/)
  console.log('Second Codex thread rejected')
  const receipt=await invoke(claim)
  if(receipt.isError)throw Error(receipt.content[0].text)
  assert.equal(receipt.structuredContent.revision,revision)
  const proposal={type:'plan',summary:'按原顺序打开两个应用',steps:['打开访达','打开计算器']}
  const submit={...proposal,command:'submit',revision,decisionId:randomUUID()}
  assert.ok((await invoke({...submit,revision:1})).isError)
  const response=await invoke(submit)
  assert.equal(response.structuredContent.executed,false)
  const returned=await link.wait()
  assert.deepEqual(returned,proposal)
  const host=hostRequest('交给 Codex 规划：打开访达然后打开计算器')
  assert.equal(proposalScope(host,returned),host.scope)
  assert.deepEqual((await invoke(submit)).structuredContent,response.structuredContent)
  assert.ok((await invoke({...submit,summary:'another'})).isError)
  console.log('Claim and submit OK, replay idempotent, changed/stale/pre-send rejected, executed=false')
  link.close()

  // Repeat through the real queue. Supply only the desktop frames and
  // the proposal content. Codex must return to the original job after release.
  let answer,approval,stagedInput,frame=0,typed='',actions=0,returnedId
  const bridge={
    async send(req,active){
      if(req.op==='act'){
        await this.beforeDispatch(req,active)
        const [a]=req.actions
        if(a.kind==='type')typed+=a.text
        actions++
        return {completed:1}
      }
      const controls=[{text:binding.account,at:[90,30]},{text:binding.project,at:[440,25]}]
      if(!actions)controls.push({text:'New chat',at:[90,100]})
      else controls.push({text:'Ask Codex',at:[380,480]},{text:'Send',at:[670,480]})
      return {frame:String(++frame),windowID:7,displayID:1,bundle:'com.openai.codex',controls,windowBox:[0,0,800,600],
        editor:{role:'AXTextArea',box:[300,450,300,80],matches:req.expected===(actions===3?typed:'')}}
    },
    async stop(){
      assert.equal(actions,4)
      assert.ok(typed.startsWith(host.raw))
      assert.ok(!typed.includes(binding.secret))
      const handoffId=/handoffId=([0-9a-f-]{36})/.exec(typed)[1]
      const receipt=await invoke({...claim,handoffId})
      assert.equal(receipt.structuredContent.revision,stagedInput.rev)
      const accepted=await invoke({...submit,handoffId,revision:stagedInput.rev,decisionId:randomUUID()})
      assert.equal(accepted.structuredContent.executed,false)
    }
  }
  const queue=new TaskQueue({file:null,update(){},run:(job,signal,progress,trace)=>
    runHostStep({job,signal,trace,stagedInput,createBridge:()=>bridge,panel:{connectPanel(){}},
      speech:new SpeechGate(),blocked:()=>false,offer:text=>{approval=text},
      answer:text=>{answer=text;returnedId=job.id}})})
  const id=queue.add({goal:host.raw,kind:'conversation',mode:'control',composer:'floatTask'},null,null,false,job=>{
    job.sourceAgent='codex'
    stagedInput=new LiveTurn(new LiveInput({logging:false}),job.id,job.goal,'text')
    stagedInput.host=host
  })
  await queue.idle
  assert.equal(returnedId,id)
  assert.equal(queue.jobs.length,1)
  assert.equal(queue.jobs[0].result,'handoff-ready')
  assert.equal(queue.jobs[0].state,'review')
  assert.equal(approval,host.scope)
  assert.ok(answer.includes(proposal.summary))
  assert.deepEqual(queue.currentPlan.steps.map(s=>s.state),Array(5).fill('done'))
  console.log('Original task received proposal, 5 checkpoints, review pending, no follow-on task')
}finally{
  clearTimeout(timer)
  link?.close()
  codex.stdin.end()
  codex.kill()
  rmSync(home,{recursive:true,force:true})
}
