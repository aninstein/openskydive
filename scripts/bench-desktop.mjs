// Same offscreen AppKit frames for both runners. No system input or screen permissions.
import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import {pathToFileURL} from 'node:url'
import {Bridge} from '../src/bridge.mjs'
import {withModel} from '../src/ollama.mjs'
import {defaultModel as model} from '../src/models.mjs'
import {runLocal} from '../src/local.mjs'
import {mkdirSync} from 'node:fs'

const runners = {current:runLocal}
if (process.argv[2]) runners.baseline=(await import(pathToFileURL(resolve(process.argv[2],'local.mjs')))).runLocal
const binary=resolve('bin/desktop-replay')
mkdirSync('bin',{recursive:true})
execFileSync('xcrun',['swiftc','-target',process.arch+'-apple-macosx14.0','scripts/visual-fixture.swift','-o',binary])
const signal=AbortSignal.timeout(360000)
await withModel(signal,async api=>{
  const cases=[
    {type:'exact',goal:'点击「PINE」按钮',until:'Round 2'},
    {type:'vision',goal:'看每一轮画面里 Select 后面的英文单词，点击下方同名单词按钮，完成三轮。',until:'Round complete'},
    {type:'moved',goal:'点击「PINE」按钮',until:'Round 2'}
  ]
  async function trial(run,{type,goal,until}){
    const bridge=new Bridge(binary,type==='moved'?['--replay','--relocate']:['--replay'])
    let calls=0, repairs=0
    const send=req=>bridge.send(req,signal)
    try{
      const t=performance.now()
      const result=await run((...args)=>{calls++;return api(...args)},send,{
        goal,until,model,rounds:5,mode:'control',trace:phase=>{if(phase==='repair')repairs++}
      },signal)
      const ms=Math.round(performance.now()-t)
      const proof=await bridge.send({op:'finish'},signal)
      return {type,status:result.status,pass:result.status==='matched' &&
        (type==='vision'?proof.pass:proof.matches.length===1 && proof.matches[0]==='PINE' && (type!=='moved'||repairs===1)),calls,repairs,ms}
    } finally {await bridge.stop()}
  }
  await trial(runLocal,cases[1]) // warm up the 4B model
  let failed=false
  for(let i=0;i<3;i++)for(const test of cases){
    const entries=Object.entries(runners)
    for(const [name,run] of i%2?entries.reverse():entries){
      const row=await trial(run,test)
      console.log(JSON.stringify({name,round:i+1,...row}))
      if(name==='current'&&!row.pass)failed=true
    }
  }
  if(failed)process.exitCode=1
})
