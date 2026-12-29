// Foreground macOS test. Only gesture on unique icons inside our own temporary folder.
import {mkdtempSync,mkdirSync,writeFileSync,readFileSync,rmSync,existsSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {join,basename} from 'node:path'
import {tmpdir} from 'node:os'
import assert from 'node:assert/strict'
import {setTimeout as wait} from 'node:timers/promises'
import {Bridge,executable} from '../../src/bridge.mjs'
import {applicationGoal,verifyApplication} from '../../src/verification.mjs'

const dir=mkdtempSync(join(tmpdir(),'SkyFinder-'))
const bridge=new Bridge(process.env.KEY_TEST_BINARY||executable,['--service','--immediate','--cli'])
const files=['SkyAlpha.txt','SkyBeta.txt','SkyGamma.txt']
const goal='多选「SkyAlpha.txt」和「SkyGamma.txt」'
const send=req=>bridge.send({...req,image:false,ocr:false},AbortSignal.timeout(10000))
try{
  for(const file of files)writeFileSync(join(dir,file),file)
  mkdirSync(join(dir,'SkyFolder'))
  execFileSync('open',[dir])
  await wait(900)
  let state=await send({op:'start',goal,mode:'control',display:'main',local:true})
  const window=state.windowID
  function check(){
    assert.ok(window && state.windowID===window && state.bundle==='com.apple.finder')
    assert.ok(state.controls.some(c=>c.text===basename(dir))&&!state.controls.some(c=>c.layer))
  }
  async function act(action){
    check()
    const before=state
    state=await send({op:'act',frame:state.frame,actions:[action]})
    assert.equal(state.completed,1,state.interrupted)
    check()
    return verifyApplication(applicationGoal(action.kind==='drag'?'复制':goal,before),before,state,action)
  }
  await act({kind:'key',key:'1',modifiers:['cmd']})
  function icon(name){
    const matches=state.controls.filter(c=>c.role==='AXImage'&&c.text===name&&c.parentKey)
    assert.equal(matches.length,1,name)
    return matches[0].at
  }
  for(const n of [0,2]){
    const [x,y]=icon(files[n])
    const result=await act({kind:'click',x,y,modifiers:['cmd']})
    assert.equal(result.kind,n===0?'selection-progress':'selection')
    assert.equal(result.verified,n===2)
  }
  const [x,y]=icon(files[0]),[toX,toY]=icon('SkyFolder')
  const result=await act({kind:'drag',x,y,toX,toY,modifiers:['alt']})
  const copy=name=>join(dir,'SkyFolder',name)
  for(let i=0;i<20&&!existsSync(copy(files[2]));i++)await wait(100)
  for(const file of files)assert.equal(readFileSync(join(dir,file),'utf8'),file)
  for(const i of [0,2])assert.equal(readFileSync(copy(files[i]),'utf8'),files[i])
  assert.equal(existsSync(copy(files[1])),false)
  console.log('Finder selection matched. Verified copies and originals independently, AX receipt',result)
}finally{
  await bridge.stop()
  rmSync(dir,{recursive:true,force:true})
}
