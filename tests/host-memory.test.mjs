import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {mkdtempSync,rmSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'

test('CLI and stdio MCP share scoped, durable working notes without model setup',t=>{
  const home=mkdtempSync(join(tmpdir(),'sky-host-memory-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const run=(args,input)=>{
    const p=spawnSync(process.execPath,['src/cli.mjs',...args],{env:{...process.env,HOME:home},input,encoding:'utf8',timeout:12000})
    assert.equal(p.status,0,p.stderr)
    return p.stdout.trim().split('\n').map(line=>JSON.parse(line))
  }
  const invoke=(operation,memory)=>{
    const responses=run(['mcp','--require-source-agent'],[
      {method:'initialize'}, {method:'tools/call',params:{name:'openskydive',arguments:{op:'memory',operation,memory}}}
    ].map((body,id)=>JSON.stringify({jsonrpc:'2.0',id,...body})).join('\n')+'\n')
    const value=responses.find(r=>r.id===1)?.result
    assert.ok(value&&!value.isError,JSON.stringify(responses).slice(-260))
    return value.structuredContent
  }
  const bundle='app.sample',text='核对订单时先按日期筛选，再检查订单号'
  const [record]=run(['memory','remember',JSON.stringify({bundle,text})])
  assert.equal(invoke('recall',{bundle,goal:'核对订单'})[0].id,record.id)
  assert.deepEqual(invoke('recall',{bundle:'app.other',goal:'核对订单'}),[])
  const next=invoke('remember',{bundle,text:'查看结算结果时先确认币种'})
  assert.equal(run(['memory','get',JSON.stringify({bundle,id:next.id})])[0][0].text,'查看结算结果时先确认币种')
})
