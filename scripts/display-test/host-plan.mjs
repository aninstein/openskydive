// Opt-in Mac fixture only. Neither desktop capture nor commands leave the Mac.
import {readFileSync,mkdirSync} from 'node:fs'
import {dirname,join,resolve} from 'node:path'
import {spawn,execFileSync} from 'node:child_process'
import {createInterface} from 'node:readline'
import assert from 'node:assert/strict'

const hits=()=>readFileSync(process.argv[2],'utf8')
const windowID=Number(hits().match(/fixture 1 (\d+)/)?.[1])
assert.ok(windowID)
const home=join(dirname(process.argv[2]),'home')
mkdirSync(home,{mode:0o700})
const env={...process.env,HOME:home,OPENSKYDIVE_NO_LOG:'0',OPENSKYDIVE_NO_MEMORY:'0'}
const cli=process.env.HOST_PLAN_BINARY??resolve('src/cli.mjs')
const bundle='test.opensky.fixture'
const note=JSON.stringify({bundle,text:'测试窗口先点击保存，再按住 Shift 选择样本。'})
execFileSync(cli,['memory','remember',note],{env})
const service=spawn(cli,['mcp','--require-source-agent'],{env,stdio:['pipe','pipe','inherit']})
const lines=createInterface({input:service.stdout})[Symbol.asyncIterator]()
let serial=0
async function call(args){
  service.stdin.write(JSON.stringify({jsonrpc:'2.0',id:++serial,method:args?'tools/call':'initialize',
    params:args?{name:'openskydive',arguments:args}:{}})+'\n')
  const {result,error}=JSON.parse((await lines.next()).value)
  if(error||result.isError)throw Error(error?.message??result.content[0].text)
  return result.structuredContent
}
const hostPlan=[{goal:'点击保存',until:'已保存'},{goal:'按住 Shift 点击选择样本',until:'样本已选择'}]
const deadline=setTimeout(()=>service.kill(),30000)
try{
  await call()
  let state=await call({op:'start',sourceAgent:'codex',mode:'control',goal:'测试窗口点击保存，再按住 Shift 选择样本',
    display:'1',lockDisplay:true,ocr:false,hostPlan,recallNotes:true})
  assert.equal(state.untrustedNotes.application.length,1)
  for(const [i,target] of ['保存','选择样本'].entries()){
    assert.equal(state.bundle,bundle)
    assert.equal(state.windowID,windowID)
    assert.equal(state.session.active,'H'+(i+1))
    assert.ok(state.ticket)
    assert.equal(state.controls.filter(c=>c.text===target).length,1)
    state=await call({op:'act',frame:state.frame,ticket:state.ticket,ocr:false,actions:[{kind:'click',target,...(i===1&&{modifiers:['shift']})}]})
    console.log(target,state.session.nodes.map(n=>n.state),state.session.commands.at(-1)?.outcome)
    assert.equal(state.session.nodes[i].state,'verified')
    if(i===0){
      await call({op:'session',change:state.session.nextResume})
      state=await call({op:'observe',ocr:false})
    }
  }
  assert.match(hits(),/clicked 1[\s\S]*modified true/)
  console.log('Host MCP: scoped memory and two native actions verified')
}finally{
  if(service.exitCode===null&&!service.killed)await call({op:'stop'}).catch(()=>{})
  clearTimeout(deadline)
  service.stdin.end()
}
