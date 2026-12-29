import { DatabaseSync } from 'node:sqlite'
import { createHash,randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync, lstatSync, writeFileSync, readFileSync, unlinkSync, existsSync, watch, realpathSync } from 'node:fs'
import { clean } from './journal.mjs'

const hash=s=>createHash('sha256').update(s).digest('hex')
const kinds={knowledge:'knowledge',preference:'preferences',experience:'experiences',skill:'skills'}
const safeID=id=>typeof id==='string' && /^[a-f0-9-]{36}$/.test(id)
function privatePath(path,dir=false){
  if(dir)mkdirSync(path,{recursive:true,mode:0o700})
  const s=lstatSync(path)
  if(s.uid!==process.getuid() || (dir?!s.isDirectory():!s.isFile()||s.nlink!==1) || (s.mode&0o077))
    throw Error('Expected private memory storage')
  return path
}
function terms(text){
  const tokens=new Set()
  for(const m of text.normalize('NFKC').toLowerCase().matchAll(/[a-z0-9_]+|[\p{Script=Han}]+/gu)){
    const t=m[0]
    if(/^[a-z0-9_]/.test(t)||t.length===1)tokens.add(t)
    else for(let i=1;i<t.length;i++)tokens.add(t.slice(i-1,i+1))
  }
  return [...tokens].slice(0,512)
}
function acceptable(text){
  return typeof text==='string' && text.trim() && text.length<=4096 &&
    !text.includes('\0') && !/密码|密钥|验证码|口令|身份证|银行卡|password|bearer|api.?key|token|secret|cookie|otp|-----BEGIN /i.test(text) &&
    clean(text,4096)===text
}
const now=()=>Date.now()
const day=86400000
// Authority lives in state.sqlite. A manually edited header cannot change
// scope, expiry, visibility, evidence, or create executable permissions.
export class LiveMemoryStore {
  constructor({home=homedir(),cwd=process.cwd(),listen=false}={}){
    if(process.env.OPENSKYDIVE_NO_MEMORY==='1'||process.env.OPENSKYDIVE_NO_LOG==='1')throw Error('Memory disabled')
    this.workspace=hash(realpathSync(cwd))
    const root=privatePath(join(home,'.openskydive'),true)
    this.dir=privatePath(join(root,'memory'),true)
    for(const kind of Object.values(kinds))privatePath(join(this.dir,kind),true)
    const file=name=>{
      const path=join(this.dir,name+'.sqlite')
      if(!existsSync(path)){
        try{writeFileSync(path,'',{flag:'wx',mode:0o600})}catch(e){if(e.code!=='EEXIST')throw e}
      }
      return privatePath(path)
    }
    this.db=new DatabaseSync(file('state'))
    this.db.prepare('ATTACH DATABASE ? AS idx').run(file('index'))
    this.db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=800; PRAGMA secure_delete=ON; PRAGMA idx.secure_delete=ON;"+
      "CREATE TABLE IF NOT EXISTS docs(id TEXT PRIMARY KEY,scope TEXT,kind TEXT,rev INTEGER,digest TEXT,expires INTEGER,status TEXT,lesson TEXT);"+
      "CREATE TABLE IF NOT EXISTS fingerprints(id TEXT PRIMARY KEY, scope TEXT, kind TEXT, content TEXT);"+
      "CREATE INDEX IF NOT EXISTS same_content ON fingerprints(scope,kind,content);"+
      "CREATE TABLE IF NOT EXISTS sequences(id TEXT PRIMARY KEY,scope TEXT,pattern TEXT,success INTEGER,expires INTEGER);"+
      "CREATE TABLE IF NOT EXISTS drafts(scope TEXT,pattern TEXT,id TEXT,PRIMARY KEY(scope,pattern));"+
      "CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY,scope TEXT,method TEXT,outcome TEXT,elapsed INTEGER,expires INTEGER);"+
      "CREATE TABLE IF NOT EXISTS feedback(id TEXT PRIMARY KEY,scope TEXT,topic TEXT,route TEXT,failed INTEGER,expires INTEGER);"+
      "CREATE INDEX IF NOT EXISTS feedback_scope ON feedback(scope,topic,expires);"+
      "CREATE VIRTUAL TABLE IF NOT EXISTS idx.search USING fts5(id UNINDEXED, scope UNINDEXED, terms);")
    this.db.prepare('DELETE FROM attempts WHERE expires<?').run(now())
    this.db.prepare('DELETE FROM feedback WHERE expires<?').run(now())
    this.db.prepare('DELETE FROM sequences WHERE expires<?').run(now())
    this.sync()
    this.watchers=[]
    if(listen)for(const kind of Object.values(kinds)){
      const watcher=watch(join(this.dir,kind),{persistent:false},(_,name)=>{
        const id=name?.replace(/\.md$/,'')
        if(!safeID(id))return
        clearTimeout(this.timers.get(id))
        this.timers.set(id,setTimeout(()=>{
          this.timers.delete(id)
          try{this.sync(id)}catch{} // re-check the file again on lookup
        },80))
      })
      watcher.on('error',()=>watcher.close())
      this.watchers.push(watcher)
    }
  }
  timers=new Map()
  close(){
    for(const w of this.watchers)w.close()
    for(const t of this.timers.values())clearTimeout(t)
    this.db.close()
  }
  scope(bundle){
    if(bundle!==undefined && (typeof bundle!=='string'||!/^[a-z0-9][a-z0-9._-]{1,159}$/i.test(bundle)))throw Error('Invalid app scope')
    return hash(this.workspace+'\n'+(bundle??''))
  }
  file({id,kind}){
    if(!safeID(id)||!Object.hasOwn(kinds,kind))throw Error('Invalid memory reference')
    return join(privatePath(join(this.dir,kinds[kind]),true),id+'.md')
  }
  transaction(fn){
    this.db.exec('BEGIN IMMEDIATE')
    try{
      const result=fn()
      this.db.exec('COMMIT')
      return result
    }catch(e){this.db.exec('ROLLBACK');throw e}
  }
  header(row){return '---\nschema: 1\nid: '+row.id+'\ntype: '+row.kind+'\nscope_ref: '+row.scope+'\n---\n'}
  read(row){
    const file=privatePath(this.file(row))
    if(lstatSync(file).size>20000)throw Error('Document too large')
    const data=readFileSync(file,'utf8')
    const header=this.header(row)
    const text=data.slice(header.length).trim()
    if(!data.startsWith(header)||!acceptable(text))throw Error('Invalid document')
    return {text,digest:hash(data)}
  }
  index(row,force=false){
    let doc
    try{doc=this.read(row)}catch{}
    const status=!doc?'unavailable':row.expires<=now()?'expired':'active'
    if(!force && status===row.status && (doc?.digest??'')===row.digest)return
    this.db.prepare('DELETE FROM idx.search WHERE id=?').run(row.id)
    this.db.prepare('DELETE FROM fingerprints WHERE id=?').run(row.id)
    if(status==='active')this.db.prepare('INSERT INTO fingerprints VALUES(?,?,?,?)').run(row.id,row.scope,row.kind,hash(doc.text))
    if(status==='active')this.db.prepare('INSERT INTO idx.search VALUES(?,?,?)').run(row.id,row.scope,terms(doc.text).join(' '))
    const rev=row.rev+Number(row.digest!==(doc?.digest??'')||status!==row.status)
    this.db.prepare('UPDATE docs SET digest=?,status=?,rev=? WHERE id=?').run(doc?.digest??'',status,rev,row.id)
    Object.assign(row,{status,rev,digest:doc?.digest??''})
  }
  sync(id,rebuild=false){
    return this.transaction(()=>{
      if(rebuild)this.db.exec('DELETE FROM idx.search')
      const rows=id?this.db.prepare('SELECT * FROM docs WHERE id=?').all(id):this.db.prepare('SELECT * FROM docs').all()
      const indexed=new Set(id?[]:this.db.prepare('SELECT id FROM idx.search').all().map(r=>r.id))
      for(const row of rows)this.index(row,rebuild||!indexed.has(row.id))
      return {checked:rows.length}
    })
  }
  remember({text,type='knowledge',bundle,lesson},internal=false){
    if((!(internal && type==='skill')&&!['knowledge','preference'].includes(type))||!acceptable(text))throw Error('Provide a short non-sensitive rule')
    const scope=this.scope(bundle)
    const fingerprint=hash(text.trim())
    const existing=this.db.prepare("SELECT d.* FROM docs d JOIN fingerprints f ON f.id=d.id WHERE f.scope=? AND f.kind=? AND f.content=? AND d.status='active'").all(scope,type,fingerprint)
    for(const r of existing){
      if(r.expires<=now() || r.digest!==hash(this.header(r)+text.trim()+'\n'))continue
      try{
        if(hash(this.read(r).text)===fingerprint)return {id:r.id,version:r.rev,type,document:this.file(r),index:r.status,duplicate:true}
      }catch{}
    }
    const id=randomUUID()
    const data='---\nschema: 1\nid: '+id+'\ntype: '+type+'\nscope_ref: '+scope+'\n---\n'+text.trim()+'\n'
    const row={id,scope,kind:type,rev:0,status:'new',digest:'',expires:type==='preference'?Number.MAX_SAFE_INTEGER:now()+180*day}
    const file=this.file(row)
    writeFileSync(file,data,{mode:0o600,flag:'wx',flush:true})
    try{
      return this.transaction(()=>{
        this.db.prepare('INSERT INTO docs VALUES(?,?,?,?,?,?,?,?)').run(id,scope,type,0,'',row.expires,'new',lesson??null)
        this.index(row,true)
        return {id,version:row.rev,type,document:file,index:row.status}
      })
    }catch(e){unlinkSync(file);throw e}
  }
  call({operation,goal='',bundle,id,version,limit=3,...rest}){
    const scope=this.scope(bundle)
    if(operation==='forget_experience'){
      if(!acceptable(goal))throw Error('Expected exact goal')
      return {removed:this.db.prepare('DELETE FROM feedback WHERE scope=? AND topic=?').run(scope,hash(scope+goal.trim())).changes}
    }
    if(operation==='remember')return this.remember({...rest,bundle})
    if(operation==='rebuild')return this.sync(undefined,true)
    if(operation==='refresh'||operation==='sync_status'){
      if(id && !this.db.prepare('SELECT 1 FROM docs WHERE id=? AND scope=?').get(id,scope))throw Error('Unknown memory')
      this.sync(id)
      return this.db.prepare('SELECT id,rev AS version,kind,status FROM docs WHERE scope=? LIMIT 100').all(scope)
    }
    if(operation==='forget')return this.transaction(()=>{
      const row=this.db.prepare('SELECT * FROM docs WHERE id=? AND scope=?').get(id,scope)
      if(!row)throw Error('Unknown memory')
      this.index(row)
      if(row.rev!==version)throw Error('Stale memory revision')
      this.db.prepare('DELETE FROM idx.search WHERE id=?').run(id)
      this.db.prepare('DELETE FROM sequences WHERE scope=? AND pattern IN (SELECT pattern FROM drafts WHERE id=?)').run(scope,id)
      this.db.prepare('DELETE FROM drafts WHERE id=?').run(id)
      this.db.prepare('DELETE FROM fingerprints WHERE id=?').run(id)
      this.db.prepare('DELETE FROM docs WHERE id=?').run(id)
      const path=this.file(row)
      if(existsSync(path))unlinkSync(privatePath(path))
      return {forgotten:id}
    })
    if(operation==='drafts')return this.db.prepare("SELECT d.id,d.rev AS version,d.status FROM drafts s JOIN docs d ON s.id=d.id WHERE s.scope=?").all(scope)
    if(operation==='stats')return this.db.prepare('SELECT method,outcome,count(*) AS samples,round(avg(elapsed)) AS meanMs FROM attempts WHERE scope=? AND expires>? GROUP BY method,outcome').all(scope,now())
    if(!['recall','search','get'].includes(operation)||typeof goal!=='string'||goal.length>1500||
       !Number.isSafeInteger(limit)||limit<1||limit>10)throw Error('Invalid memory query')
    const q=terms(goal).slice(0,40).map(t=>'"'+t+'"').join(' OR ')
    const rows=operation==='get'?this.db.prepare('SELECT * FROM docs WHERE id=? AND scope=?').all(id,scope):
      q?this.db.prepare('SELECT d.* FROM idx.search s JOIN docs d ON d.id=s.id WHERE search MATCH ? AND d.scope=? ORDER BY rank LIMIT 12').all(q,scope):[]
    const results=[]
    for(const r of rows){
      if(r.status!=='active'||r.expires<=now()||r.kind==='skill' && operation!=='get')continue
      let doc
      try{doc=this.read(r)}catch{continue}
      if(doc.digest!==r.digest){this.sync(r.id);continue}
      results.push({id:r.id,version:r.rev,type:r.kind,text:doc.text.slice(0,operation==='get'?4096:300)})
      if(results.length===limit)break
    }
    return results
  }
  // Local planning only. Same workspace, exact request and distinct roots.
  // This lookup never supplies a command, a target or an approved action.
  planningNotes(goal) {
    const notes=this.call({operation:'recall',goal})
    if(process.env.OPENSKYDIVE_EXPERIENCE!=='1'||!acceptable(goal))return notes
    const scope=this.scope()
    const last=this.db.prepare('SELECT route,failed FROM feedback WHERE scope=? AND topic=? AND expires>? ORDER BY rowid DESC LIMIT 3')
      .all(scope,hash(scope+goal.trim()),now())
    if(!last.length)return notes
    const {route,failed}=last[0]
    if(!failed && last.filter(r=>!r.failed&&r.route===route).length<2)return notes
    const text=failed?'相同请求上次使用 '+route+' 时第 '+failed+' 步缺少完成回执。重新判断任务边界，避免重放未确认的动作。'
      :'相同请求有多次独立完成回执，控制器顺序为 '+route+'。仍须根据本轮原文和现场验证。'
    return [...notes,{type:'experience',text}]
  }
  feedback({attempt,goal,route,failed}) {
    if(!safeID(attempt)||!acceptable(goal)||!Array.isArray(route)||!route.length||route.length>12||
      !route.every(s=>['quick','vision','guide','search','read','game'].includes(s))||
      !Number.isSafeInteger(failed)||failed<0||failed>route.length)return
    const scope=this.scope()
    this.db.prepare('INSERT OR IGNORE INTO feedback VALUES(?,?,?,?,?,?)')
      .run(attempt,scope,hash(scope+goal.trim()),route.join(' → '),failed,now()+7*day)
  }
  // Internal, receipt-derived statistics only. No prompts, contents,
  // identifiers of UI elements, or caller-provided "verified" evidence.
  sequence({attempt,bundle,steps,success}){
    // Drafts contain controller classes and receipt types only. A draft is
    // never eligible for automatic recall, activation or publication.
    if(!safeID(attempt)||!Array.isArray(steps)||steps.length<2||steps.length>12||
        !steps.every(step=>/^(quick|vision|guide|search|read|game)\/(opened|matched|navigated|calculated|marked|web-verified|read-answered|game-verified)$/.test(step)))
      return
    const scope=this.scope(bundle),pattern=steps.join(' → ')
    this.db.prepare('INSERT OR IGNORE INTO sequences VALUES(?,?,?,?,?)').run(attempt,scope,pattern,Number(success),now()+30*day)
    const {total,wins}=this.db.prepare('SELECT count(*) AS total,sum(success) AS wins FROM sequences WHERE scope=? AND pattern=? AND expires>?').get(scope,pattern,now())
    if(total<3||total!==wins||this.db.prepare('SELECT 1 FROM drafts WHERE scope=? AND pattern=?').get(scope,pattern))return
    const text='# 流程草稿 · 仅供复核\n\n'+steps.map((step,i)=>{
      const [method,receipt]=step.split('/')
      return (i+1)+'. 使用 '+method+' 核对第 '+(i+1)+' 个当前目标，需取得 '+receipt+' 回执。'
    }).join('\n')+'\n\n每次从用户本轮请求绑定目标和参数。现有证据只说明操作类型与回执顺序相同，尚未核实业务语义及独立样本。禁止自动执行。'
    const note=this.remember({type:'skill',text,bundle},true)
    this.db.prepare('INSERT OR IGNORE INTO drafts VALUES(?,?,?)').run(scope,pattern,note.id)
    return note
  }
  settle({attempt,bundle,method,outcome,elapsed,steps,route,goal,failed}){
    if(route)return this.feedback({attempt,goal,route,failed})
    if(steps)return this.sequence({attempt,bundle,steps,success:outcome==='verified'})
    if(!safeID(attempt)||!['quick','search','read','guide','vision','game'].includes(method)||
       !['verified','unknown','interrupted'].includes(outcome)||!Number.isFinite(elapsed)||elapsed<0)throw Error('Invalid receipt')
    this.db.prepare('INSERT OR IGNORE INTO attempts VALUES(?,?,?,?,?,?)')
      .run(attempt,this.scope(bundle),method,outcome,Math.round(elapsed),now()+7*day)
  }
}
