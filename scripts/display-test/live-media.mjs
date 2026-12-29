// Real screen capture and optional system audio. A slow observing adapter
// checks transport only. No model, microphone, input, or captured files.
import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {setTimeout as sleep} from 'node:timers/promises'
import {Bridge,executable} from '../../src/bridge.mjs'
import {Perception} from '../../src/perception.mjs'
import {withAudio} from '../../src/audio.mjs'

const audio=process.env.MEDIA_AUDIO==='1'
const bridge=new Bridge(executable,['--service','--immediate','--cli'])
const signal=AbortSignal.timeout(22000)
const hits=readFileSync(process.argv[2],'utf8')
const id=Number(hits.match(/fixture 1 (\d+)/)[1])
const sequences=[]
let closed=0,received=0,overlap=0,tones=0,stopped=false,active=false
const observer={openLive({signal}){
  signal.addEventListener('abort',()=>{stopped=true})
  return {
    async sendFrame(frame,abort){
      if(active)overlap++
      active=true
      sequences.push(frame.sequence)
      try{await sleep(420,null,{signal:abort})}finally{active=false}
      return 'fixture'
    },
    sendAudio({offsetMs,hz}){
      assert.ok(offsetMs>=-250&&offsetMs<=0)
      if(hz&&Math.abs(hz-440)<6)tones++
      return true
    },
    close(){closed++}
  }
}}
const live=new Perception(observer,'test',signal,undefined,audio?withAudio:undefined)
async function play(){
  const rate=48000,bytes=rate*2*4
  const wav=Buffer.alloc(44+bytes)
  wav.write('RIFF');wav.writeUInt32LE(36+bytes,4);wav.write('WAVEfmt ',8)
  wav.writeUInt32LE(16,16);wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22)
  wav.writeUInt32LE(rate,24);wav.writeUInt32LE(rate*2,28)
  wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34)
  wav.write('data',36);wav.writeUInt32LE(bytes,40)
  for(let i=0;i<bytes/2;i++){
    if(i%24000<12000)wav.writeInt16LE(Math.round(8000*Math.sin(880*Math.PI*i/rate)),44+2*i)
  }
  const path=join(dirname(process.argv[2]),'signal.wav')
  writeFileSync(path,wav)
  await promisify(execFile)('/usr/bin/afplay',['-v','0.1',path],{signal})
}
try{
  const first=await bridge.send({op:'start',mode:'control',local:true,realtime:true,video:true,display:'1',
    goal:'核对测试窗口',ocr:true,image:true},signal)
  assert.equal(first.bundle,'test.opensky.fixture')
  assert.equal(first.windowID,id)
  assert.ok(first.live&&first.scope&&first.pageKnown)
  bridge.onStreamFrame=frame=>{
    if(!frame||frame.scope!==first.scope)return live.clear()
    if(Number.isFinite(frame.captureUptimeMs))received++
    live.push(frame)
  }
  await sleep(1600)
  if(audio&&received)await play()
  else await sleep(2400)
  console.log({received,processed:sequences.length,tones,overlap,audioFailed:!!live.audioFailed})
  assert.ok(sequences.length>=2&&received>=sequences.length)
  assert.ok(sequences.every((n,i)=>!i||n>sequences[i-1]))
  assert.equal(overlap,0)
  assert.ok(live.history.length&&live.history.length<=2)
  if(audio)assert.ok(tones>0&&live.audioSent)
  await bridge.control('interrupt',1)
  await sleep(300)
  assert.ok(closed&&stopped&&!live.history.length&&!live.pending&&!live.inflight)
  console.log('Verified real frame delivery and native interrupt with test adapter')
}finally{live.close();await bridge.stop()}
