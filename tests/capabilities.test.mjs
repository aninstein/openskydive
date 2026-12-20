import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('CLI and stdio MCP keep task tools but do not expose or initialize the Desktop agent',t=>{
  const home=mkdtempSync(join(tmpdir(),'sky-base-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const cli=(args,input)=> {
    const result=spawnSync(process.execPath,['src/cli.mjs',...args],{
      env:{...process.env,HOME:home},encoding:'utf8',timeout:10000,input
    })
    assert.ifError(result.error)
    return result
  }
  const absent=['memory','strategy','personal','desktop']
  const help=cli(['--help'])
  assert.equal(help.status,0)
  for(const op of absent) {
    assert.ok(!help.stdout.includes('openskydive '+op+' '))
    const res=cli([op])
    assert.equal(res.status,1)
    assert.match(res.stderr,/Unknown command/)
  }
  const schema=JSON.parse(cli(['schema']).stdout)
  const properties=schema.inputSchema.properties
  for (const key of [...absent,'index','forget']) {
    assert.ok(!properties.op.enum.includes(key))
    assert.ok(!Object.hasOwn(properties,key))
  }
  for(const op of ['start','act','local','web','task','report'])assert.ok(properties.op.enum.includes(op))
  const legacy={op:'local',goal:'inspect',memory:true}
  assert.match(cli(['local',JSON.stringify(legacy)]).stderr,/Invalid field: memory/)
  const calls=[...absent.map(op=>({op})),legacy,{op:'status',index:true},{op:'start',forget:'any'}]
  const input=[{method:'initialize'},{method:'tools/list'},...calls.map(args=>({
    method:'tools/call',params:{name:schema.name,arguments:args}
  }))].map((request,id)=>JSON.stringify({jsonrpc:'2.0',id,...request})).join('\n')+'\n'
  const mcp=cli(['mcp'],input)
  assert.equal(mcp.status,0,mcp.stderr)
  const results=new Map(mcp.stdout.trim().split('\n').map(line=>{
    const {id,result}=JSON.parse(line)
    return [id,result]
  }))
  const tools=results.get(1).tools
  assert.deepEqual(tools.map(t=>t.name).sort(),['openskydive','openskydive_board','openskydive_task'])
  assert.deepEqual(tools.find(t=>t.name===schema.name),schema)
  calls.forEach((_,i)=>assert.equal(results.get(i+2).isError,true))
  for(const folder of ['.openskydive/strategies','Library/Application Support/OpenSkydive/Desktop',
    'Library/Application Support/OpenSkydive/Personal']) assert.ok(!existsSync(join(home,folder)))
})
