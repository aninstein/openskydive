import {mkdtempSync,writeFileSync,rmSync,mkdirSync} from 'node:fs'
import {execFileSync} from 'node:child_process'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import assert from 'node:assert/strict'
import {codeJourney} from '../../src/vscode-host.mjs'
import {ShortcutMemory} from '../../../openskydive-desktop/agent/shortcut-memory.mjs'

const executable=process.argv[2]
const dir=mkdtempSync(join(tmpdir(),'opensky-test-'))
const project=join(dir,'SkyProject')
mkdirSync(project)
writeFileSync(join(project,'entry.ts'),`import { total, discount } from "./lib"
const x = total(12)

const y = discount(34)
`)
writeFileSync(join(project,'lib.ts'),`export function total(x:number){return x*2}

export function discount(x:number){return x-10}
`)
writeFileSync(join(project,'check.ts'),`import { total, discount } from "./lib"
const other = total(42) + discount(23)
`)
const custom=[
  {command:'workbench.action.switchWindow',key:'ctrl+shift+9'},
  {command:'workbench.action.findInFiles',key:'ctrl+shift+8'},
  {command:'editor.action.revealDefinition',key:'ctrl+k ctrl+7'},
  {command:'workbench.action.navigateBack',key:'ctrl+shift+6'}
]
try{
  for(let i=0;i<4;i++){
    const memory=new ShortcutMemory(dir)
    try{
      const query=i%2?'discount':'total'
      const result=await codeJourney({memory,project,executable,query,
        call:{path:'entry.ts'},
        input:process.argv.includes('--container') && process.platform==='linux'? async(page,chord)=>{
          for(const stroke of chord.split(' ')){
            const active=execFileSync('xdotool',['getactivewindow','getwindowname'],{encoding:'utf8'}).trim()
            assert.equal(active,await page.title())
            const key=stroke.split('+').map(k=>({'-':'minus',Enter:'Return',Control:'ctrl',Shift:'shift',Alt:'alt'})[k]??k).join('+')
            execFileSync('xdotool',['key','--delay','35',key])
          }
        }:undefined,
        bindings:i>=2?custom:[],fixture:true,container:process.argv.includes('--container'),
        onStep:async(step,r,page)=>{
          if(step==='stopped')console.log('stopped',r,(await page.locator('body').ariaSnapshot()).split('  - status:').at(-1).slice(-430))
          else console.log('verified',step,r)
          if(process.env.IDE_TEST_EVIDENCE){
            const path=join(process.env.IDE_TEST_EVIDENCE,(i+1)+'-'+step+'.png')
            await page.screenshot({path})
          }
        }})
      console.log(JSON.stringify(result))
      assert.equal(result.status,'matched')
      assert.equal(result.verified,5)
      assert.equal(result.version,i<2?1:2)
      assert.equal(result.persisted,true)
      assert.equal(result.receipts[1].files,3)
      assert.equal(result.receipts[2].line,i%2?4:2)
      assert.deepEqual(result.receipts[3],{action:'definition',file:'lib.ts',line:i%2?3:1,column:17,selected:0})
      assert.equal(result.route,i%2?'ide-memory':'ide-workbench')
      assert.deepEqual(result.receipts[2],{...result.receipts[4],action:'openResult'})
      assert.equal(memory.list()[0].successes,1+i%2)
      assert.doesNotMatch(JSON.stringify(memory.list()),/discount|total|SkyProject|entry\.ts|lib\.ts/)
      if(i>=2){
        assert.equal(memory.list()[1].disabled,1)
        assert.equal(result.keys[1],'Control+Shift+8')
        assert.equal(result.keys[2],'Control+k Control+7')
        if(i===3)assert.equal(result.reads,0)
      }
    }finally{memory.close()}
  }
}finally{rmSync(dir,{recursive:true,force:true,maxRetries:4})}
