import test from 'node:test'
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync} from 'node:fs'
import {join,resolve} from 'node:path'
import {tmpdir} from 'node:os'

const plugin='plugins/openskydive'
const json=path=>JSON.parse(readFileSync(path,'utf8'))
const server=json(join(plugin,'codex.mcp.json')).mcpServers.openskydive

test('local marketplaces and plugin overlays share one identity and MCP configuration',()=>{
  const meta=json(join(plugin,'plugin.json'))
  const codex=json(join(plugin,'.codex-plugin/plugin.json'))
  assert.equal(meta.name,'openskydive')
  assert.deepEqual(codex.interface,meta.extensions['com.openai'].interface)
  assert.ok([...codex.interface.shortDescription].length<=30)
  for(const host of ['codex','claude','trae']){
    const overlay=json(join(plugin,'.'+host+'-plugin/plugin.json'))
    assert.equal(overlay.name,meta.name)
    assert.equal(overlay.version,meta.version)
  }
  for(const file of ['.agents/plugins/marketplace.json','.claude-plugin/marketplace.json']){
    const market=json(file)
    assert.equal(market.name,'openskydive-local')
    const entry=market.plugins.find(p=>p.name===meta.name)
    assert.equal(entry.source.path??entry.source,'./'+plugin)
  }
  for(const file of ['mcp.json','.mcp.json',codex.mcpServers])
    assert.deepEqual(json(join(plugin,file)).mcpServers,{openskydive:server})
  assert.equal(server.cwd,undefined)
  for(const name of ['desktop','tasks','memory','board']){
    const skill='openskydive-'+name
    assert.ok(readFileSync(join(plugin,codex.skills,skill,'SKILL.md'),'utf8').startsWith('---\nname: '+skill+'\n'))
  }
})

test('plugin launcher keeps project memory isolated, exposes host tools and enforces the task origin',t=>{
  const home=mkdtempSync(join(tmpdir(),'sky plugin '))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  const bin=join(home,'.local/bin')
  const first=join(home,'project A'), second=join(home,'project B')
  for(const dir of [first,second,join(bin,'node/bin')])mkdirSync(dir,{recursive:true})
  symlinkSync(process.execPath,join(bin,'node/bin/node'))
  symlinkSync(resolve('src/cli.mjs'),join(bin,'openskydive'))
  const env={HOME:home,PATH:'/usr/bin:/bin'}
  function request(cwd,args){
    const input=[{method:'initialize'},{method:'tools/list'},
      {method:'tools/call',params:{name:'openskydive',arguments:args}}]
      .map((body,id)=>JSON.stringify({jsonrpc:'2.0',id,...body})).join('\n')+'\n'
    const rows=execFileSync(server.command,server.args,{cwd,env,input,encoding:'utf8',timeout:15000})
      .trim().split('\n').map(line=>JSON.parse(line))
    assert.deepEqual(rows.find(row=>row.id===1).result.tools.map(t=>t.name).sort(),
      ['openskydive','openskydive_board','openskydive_task'])
    return rows.find(row=>row.id===2).result
  }
  assert.match(request(first,{op:'start',goal:'test'}).content[0].text,/SOURCE_AGENT_REQUIRED/)
  assert.equal(request(first,{op:'models'}).structuredContent.custom,true)
  const text='核对订单之前先筛选日期'
  const note=request(first,{op:'memory',operation:'remember',memory:{text}}).structuredContent
  const recall={op:'memory',operation:'recall',memory:{goal:'核对订单'}}
  assert.equal(request(first,recall).structuredContent[0].id,note.id)
  assert.deepEqual(request(second,recall).structuredContent,[])
  const cli=execFileSync(process.execPath,[join(bin,'openskydive'),'memory','recall',JSON.stringify(recall.memory)],{env,cwd:first})
  assert.equal(JSON.parse(cli)[0].text,text)
})
