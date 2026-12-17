import {execFileSync} from 'node:child_process'
import {resolve} from 'node:path'
import assert from 'node:assert/strict'
import {Bridge} from '../src/bridge.mjs'
import {runLocal} from '../src/local.mjs'
import {withModel} from '../src/ollama.mjs'
const binary=resolve('bin/visual-fixture')
execFileSync('xcrun',['swiftc','-target',process.arch==='arm64'?'arm64-apple-macosx14.0':'x86_64-apple-macosx14.0','scripts/visual-fixture.swift','-o',binary],{stdio:'inherit'})
const bridge=new Bridge(binary)
const signal=AbortSignal.timeout(160000)
const send=req=>bridge.send(req,signal)
try{
  const result=await withModel(signal,api=>runLocal(api,send,{
    mode:'control',goal:'看每一轮画面里 Select 后面的英文单词，点击下方同名单词按钮，完成三轮。',until:'Round complete',rounds:5,
    activity:async info=>console.log(info.note)
  },signal))
  const proof=await send({op:'finish'})
  console.log(result,proof)
  assert.ok(proof.pass)
  assert.equal(result.status,'matched')
}finally{await bridge.stop()}
