import {test} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {boardConfig,boardRequest,boardTool} from '../src/board.mjs'
import {inkIntent,explainCode} from '../src/ink.mjs'
import {serveMcp} from '../src/mcp.mjs'
import {PassThrough} from 'node:stream'
import {once} from 'node:events'

test('shared board preferences support partial changes, invalid input preserves the file',t=>{
  const folder=mkdtempSync(join(tmpdir(),'sky-board-'))
  t.after(()=>rmSync(folder,{recursive:true,force:true}))
  const path=join(folder,'board.json')
  assert.deepEqual(boardConfig({},path),{background:5,elements:15,path})
  boardConfig({elements:0},path)
  assert.deepEqual(boardConfig({background:10},path),{background:10,elements:0,path})
  for(const background of [0,9,null,31,1.25,'10'])assert.throws(()=>boardConfig({background},path))
  assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),{background:10,elements:0})
  writeFileSync(path,'{')
  assert.throws(()=>boardConfig({},path))
  assert.equal(readFileSync(path,'utf8'),'{')
})

test('bounded scene data and references, no file or executable arguments',()=>{
  const a={id:'a',type:'circle',x:.4,y:.3,label:'输入'}
  const b={id:'b',type:'rect',x:.7,y:.3,frames:[{ms:900,x:.8,label:'完成'}]}
  const valid={command:'show',items:[a,b],edges:[['a','b']],speech:['输入数据']}
  assert.deepEqual(boardRequest(valid),valid)
  for(const patch of [{items:[]},{items:[a,a]},{edges:[['a','c']]},{edges:[['a','a']]},{speech:['<img>']},{pass:1},{script:'code'},{items:[a,{...b,x:2}]},{items:[a,{...b,frames:[{ms:100},{ms:10}]}]}])
    assert.throws(()=>boardRequest({...valid,...patch}))
  for(const type of ['line','gantt','timeline','pie']){
    const chart={...b,type,data:[3,5],labels:['甲','乙']}
    boardRequest({...valid,items:[a,chart]})
    assert.throws(()=>boardRequest({...valid,items:[a,{...chart,labels:['甲','乙','丙']}]}))
  }
  assert.throws(()=>boardRequest({command:'save',path:'/tmp/file'}))
  assert.throws(()=>boardRequest({command:'config',background:0}))
  assert.throws(()=>boardRequest({command:'close',items:[a]}))
})

test('board activation and contextual tasks have no preset gallery',()=>{
  assert.equal(inkIntent('帮我拉起画板'),'open')
  assert.equal(inkIntent('请帮我保存画板截图'),'save')
  assert.equal(inkIntent('如何保存画板截图'),undefined)
  assert.equal(inkIntent('解说当前的代码'),'code')
  assert.equal(inkIntent('在屏幕上画出占比'),'pie')
  assert.equal(inkIntent('在屏幕上画销售趋势'),'line')
  assert.throws(()=>boardRequest({command:'demo'}))
})

test('current-code flow anchors reference actual local lines and reject missing context',async()=>{
  const source='def total(x):\n    return sum(x)'
  const read=()=>({source,pid:123})
  const goal='讲解这段代码'
  const steps=[{label:'输入',line:1,speech:'接受一组数。'},{label:'求和',line:2,speech:'返回总和。'}]
  const result=await explainCode(goal,async (_,prompt)=>{
    assert.equal(JSON.parse(prompt).lines[1][1],'return sum(x)')
    return JSON.stringify({steps})
  },read)
  assert.deepEqual(result.lines,['def total(x):','return sum(x)'])
  assert.equal(result.sourcePID,123)
  await assert.rejects(explainCode(goal,()=>assert.fail(),()=>({})),/选中代码/)
  steps[1].line=5
  await assert.rejects(explainCode(goal,()=>JSON.stringify({steps}),read),/代码步骤/)
})

test('MCP advertises the native board, rejects malformed requests before opening a UI',async()=>{
  const input=new PassThrough(),output=new PassThrough()
  const run=serveMcp(input,output,{definition:{name:'openskydive'},stop(){}})
  let id=0
  async function rpc(method,params){
    const event=once(output,'data')
    input.write(JSON.stringify({jsonrpc:'2.0',id:++id,method,params})+'\n')
    return JSON.parse((await event)[0]).result
  }
  try {
    await rpc('initialize',{})
    const tools=(await rpc('tools/list')).tools
    assert.deepEqual(tools.find(t=>t.name==='openskydive_board'),boardTool)
    assert.equal((await rpc('tools/call',{name:boardTool.name,arguments:{command:'save',url:'bad'}})).isError,true)
  } finally {input.end();await run}
})
