import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'

test('CLI and stdio MCP expose a custom selection independently of recommendations',t=>{
  const home=mkdtempSync(join(tmpdir(),'sky-host-model-'))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const dir=join(home,'Library/Application Support/OpenSkydive')
  mkdirSync(dir,{recursive:true})
  const model='vendor/preview:vision'
  writeFileSync(join(dir,'realtime.json'),JSON.stringify({
    model,transport:'chat',revision:randomUUID(),endpoint:'https://private.example.org/v1',key:'fake-private-key'
  }))
  const run=(args,input)=>execFileSync(process.execPath,['src/cli.mjs',...args],{
    env:{...process.env,HOME:home},encoding:'utf8',input,timeout:12000
  })
  const cli=JSON.parse(run(['models','list']))
  const reply=run(['mcp','--require-source-agent'],[
    {method:'initialize'}, {method:'tools/call',params:{name:'openskydive',arguments:{op:'models'}}}
  ].map((body,id)=>JSON.stringify({jsonrpc:'2.0',id,...body})).join('\n')+'\n')
  const mcp=reply.trim().split('\n').map(x=>JSON.parse(x)).find(r=>r.id===1).result.structuredContent
  assert.deepEqual(mcp,cli)
  assert.equal(cli.custom,true)
  assert.equal(cli.selected,model)
  assert.equal(cli.transport,'chat')
  assert.ok(cli.available.some(row=>row.id===model))
  assert.ok(!cli.recommended.some(row=>row.id===model))
  assert.doesNotMatch(reply,/private\.example|fake-private-key/)
})
