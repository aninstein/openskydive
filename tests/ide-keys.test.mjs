import test from 'node:test'
import assert from 'node:assert/strict'
import {accelerator,navigationOverrides,checkedBindings,ideCommands} from '../src/ide-keys.mjs'
import {navigateCode} from '../src/ide-navigation.mjs'
test('macOS, Windows and Linux labels are parsed literally including a second chord',()=>{
  for(const [label,want] of [['⌃-','Control+-'],['⇧⌘F','Shift+Meta+f'],['Ctrl+Alt+-','Control+Alt+-'],
    ['Alt+Left','Alt+ArrowLeft'],['Ctrl+K Ctrl+7','Control+k Control+7'],['F12','F12']])
    assert.equal(accelerator(label),want)
  for(const text of ['','x','Ctrl+K T','Cmd+Q','Ctrl+Enter','Alt+F4','Ctrl+Ctrl+X','Alt+J Alt+K Alt+L'])
    assert.throws(()=>accelerator(text))
})
test('import only unambiguous navigation bindings from user JSONC',()=>{
  const row={command:ideCommands[1],key:'ctrl+shift+8'}
  const extra={command:'other',args:'https://example.invalid/file',key:'ctrl+shift+u'}
  assert.deepEqual(navigationOverrides('[// comments\n'+JSON.stringify(extra)+','+JSON.stringify(row)+', /* end */ ]'),[row])
  for(const change of [{when:'editorFocus'},{args:'anything'},{command:'-'+row.command},{key:'f1'}])
    assert.throws(()=>navigationOverrides(JSON.stringify([{...row,...change}])))
  assert.throws(()=>navigationOverrides(JSON.stringify([row,{...extra,key:'shift+ctrl+8'}])))
  assert.throws(()=>checkedBindings([row,row]))
  assert.throws(()=>checkedBindings([extra]))
})
test('a disabled workflow stops before touching an editor',async()=>{
  await assert.rejects(navigateCode({memory:{ide:()=>({blocked:true})}}),/disabled/)
})
