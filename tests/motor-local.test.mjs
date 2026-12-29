import assert from 'node:assert/strict'
import test from 'node:test'
import {mkdtempSync,rmSync,writeFileSync,readFileSync,mkdirSync,existsSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {motorAction} from '../src/motor.mjs'

const zero=()=>Array(6).fill(0)
const plan=(keys=[],dx=zero())=>({keys:Array.from({length:6},(_,i)=>keys[i]??[]),dx,dy:zero(),wheel:zero()})
const state={mode:'control',width:1280,height:720,cursor:[230,150]}
test('motor respects cursor and button edges, guide never injects input',()=>{
  const dx=[50,30,0,0,0,0]
  const move=motorAction(plan([],dx),state)
  assert.deepEqual(move.action,{kind:'move',x:310,y:150})
  assert.deepEqual(move.request.motorPath[5],[310,150])
  const click=plan([[],[],['LMB'],['LMB']],dx)
  assert.deepEqual(motorAction(click,state).action,{kind:'click',x:310,y:150})
  assert.deepEqual(motorAction(click,{...state,mode:'guide'}),{action:{kind:'mark',x:310,y:150}})
  assert.equal(motorAction(plan([['LMB'],[],['LMB']]),state).action.kind,'doubleClick')
  assert.equal(motorAction(plan([['ctrl','s']]),state).action.modifiers[0],'cmd')
  assert.equal(motorAction(plan([['LMB']]),{...state,mode:'read'}).action.kind,'blocked')
  assert.equal(motorAction({...click,dx:[10]},state).action.kind,'blocked')
  assert.equal(motorAction(click,{...state,cursor:[1250,150]}).action.kind,'blocked')
  assert.equal(motorAction(plan(),state).action.kind,'wait')
  assert.equal(motorAction({...plan(),wheel:[1,0,0,0,0,0]},state).action.kind,'scroll')
  assert.deepEqual(motorAction({...click,mode:'drag_start'},state).action,{kind:'drag',x:230,y:150,toX:310,toY:150})
})

test('motor takes a fresh frame between motion and press, uses the page receipt', async()=>{
  const {runLocal}=await import('../src/local.mjs')
  const calls=[], seen=[]
  const api={motor:async(goal,frame)=>{
    seen.push(frame.frame)
    return motorAction(seen.length===1 ? plan([], [50,30,0,0,0,0]) : plan([['LMB']]),frame)
  }}
  const send=async req=>{
    if(req.op==='stop')return {}
    if(req.op==='act')calls.push(req)
    return {...state,frame:'f'+calls.length,jpeg:'fixture',bundle:'app',app:'Demo',controls:[],
      cursor:calls.length?[310,150]:state.cursor,completed:req.op==='act'?1:0,
      ocr:calls.length===2?[{text:'Saved',at:[70,50]}]:[]}
  }
  const reply=await runLocal(api,send,{goal:'Click the blue disk icon',mode:'control',model:'openskydive-9b-preview',until:'Saved',rounds:3},AbortSignal.timeout(5000),()=>{})
  assert.deepEqual(seen,['f0','f1'])
  assert.deepEqual(calls.map(c=>[c.actions[0].kind,c.frame,c.motorOrigin]),[['move','f0',[230,150]],['click','f1',[310,150]]])
  assert.equal(reply.status,'matched')
})
