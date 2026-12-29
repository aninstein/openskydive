// A CLI-backed marketplace, separate from the standalone macOS release.
import {execFileSync} from 'node:child_process'
import {copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, lstatSync} from 'node:fs'
import {dirname, join, resolve} from 'node:path'
import {createHash} from 'node:crypto'
import {tmpdir} from 'node:os'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('..',import.meta.url))
const dir='plugins/openskydive'
const {name,version}=JSON.parse(readFileSync(join(root,dir,'plugin.json')))
if(name!=='openskydive'||!/^\d+\.\d+\.\d+$/.test(version))throw Error('Unexpected plugin identity')
const out=join(root,'dist/plugins')
mkdirSync(out,{recursive:true})
const tmp=mkdtempSync(join(tmpdir(),'openskydive-plugin-'))
const market='openskydive-local'
const staging=join(tmp,market)
const copy=file=>{
  const from=resolve(root,file),to=join(staging,file)
  if(!lstatSync(from).isFile())throw Error('Expected regular file: '+file)
  mkdirSync(dirname(to),{recursive:true})
  copyFileSync(from,to)
}
try{
  copy('.agents/plugins/marketplace.json')
  copy('.claude-plugin/marketplace.json')
  const files=['plugin.json','mcp.json','codex.mcp.json','.mcp.json','README.md','LICENSE','assets/icon.svg',
    '.codex-plugin/plugin.json','.claude-plugin/plugin.json','.trae-plugin/plugin.json',
    ...['desktop','board','tasks','memory'].map(s=>'skills/openskydive-'+s+'/SKILL.md')]
  for(const file of files)copy(join(dir,file))
  const options={env:{...process.env,COPYFILE_DISABLE:'1'}}
  const archive=market+'-'+version+'.tar.gz',zip=name+'-'+version+'.zip'
  // zip updates existing archives in place. Always start with a fresh file.
  execFileSync('zip',['-Xq',join(tmp,zip),...files],{...options,cwd:join(staging,dir)})
  execFileSync('tar',['-czf',archive,market],{...options,cwd:tmp})
  const entries=execFileSync('unzip',['-Z1',join(tmp,zip)],{encoding:'utf8'}).trim().split('\n')
  if(entries.length!==files.length||!files.every(x=>entries.includes(x)))throw Error('Unexpected ZIP contents')
  const sums=[archive,zip].map(file=>{
    copyFileSync(join(tmp,file),join(out,file))
    console.log(join(out,file))
    return createHash('sha256').update(readFileSync(join(out,file))).digest('hex')+'  '+file
  })
  writeFileSync(join(out,'SHA256SUMS'),sums.join('\n')+'\n')
}finally{rmSync(tmp,{recursive:true,force:true})}
