// A demonstration never writes to routes. Keep keys and pointer bindings
// separate, and invalidate outstanding trials on every version transition.
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { enabled, openStore } from './navigation-store.mjs'
import { fingerprint as hash } from './navigation-library.mjs'
import { allowedAction, methodGoal, navigationKey, requestedGesture } from './navigation-keys.mjs'

const ttl=30*86400000
const tables=['gesture_bindings','key_bindings']
function transaction(use){
  if(!enabled())throw Error('Strategy memory disabled')
  const db=openStore(homedir(),false)
  try{
    db.exec(`PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON; BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS lesson_plans(
        plan_id TEXT,scope TEXT,version INTEGER,token TEXT,origin TEXT,created INTEGER,
        state TEXT,wins INTEGER,steps INTEGER, PRIMARY KEY(plan_id,scope,version), UNIQUE(plan_id,version));`)
    for(const table of tables)db.exec(`CREATE TABLE IF NOT EXISTS ${table}(
      plan_id TEXT,scope TEXT,version INTEGER,position INTEGER,binding TEXT,
      PRIMARY KEY(plan_id,scope,version,position),
      FOREIGN KEY(plan_id,scope,version) REFERENCES lesson_plans ON DELETE CASCADE)`)
    db.prepare("DELETE FROM lesson_plans WHERE wins=0 AND created<?").run(Date.now()-ttl)
    const result=use(db)
    db.exec('COMMIT')
    return result
  }finally{db.close()}
}
const summary=({plan_id:planId,version,state,wins,steps})=>({planId,version,state,wins,steps})
function read(db,{planId,version}){
  if(typeof planId!=='string'||!Number.isSafeInteger(version))throw Error('Expected strategy version')
  const row=db.prepare('SELECT * FROM lesson_plans WHERE plan_id=? AND version=?').get(planId,version)
  if(!row)throw Error('Unknown or expired strategy')
  return row
}
function deactivate(db,planId){
  db.prepare("UPDATE lesson_plans SET state='disabled',token=? WHERE plan_id=?").run(randomUUID(),planId)
}
export function manage(mode,ref){
  return transaction(db=>{
    if(mode==='list')return db.prepare('SELECT * FROM lesson_plans ORDER BY created DESC').all().map(summary)
    const row=read(db,ref)
    if(mode==='forget'){
      db.prepare('DELETE FROM lesson_plans WHERE plan_id=?').run(ref.planId)
      return {forgotten:true}
    }
    if(mode==='rollback'){
      if(row.state!=='disabled')throw Error('Select a disabled version')
      deactivate(db,ref.planId)
    }else if(mode!=='disable')throw Error('Unknown strategy operation')
    db.prepare('UPDATE lesson_plans SET state=?,token=? WHERE plan_id=? AND version=?')
      .run(mode==='rollback'?'candidate':'disabled',randomUUID(),ref.planId,ref.version)
    return summary(read(db,ref))
  })
}
function environment({system,version,layout,focus,bindings},bundle){
  if(![system,version,layout,focus,bundle].every(v=>typeof v==='string' && v && !v.includes('unknown')) ||
     !Array.isArray(bindings)||/secure|password|terminal|remote|keychain/i.test(bundle+focus))throw Error('Missing safe binding')
  return hash([bundle,system,version,layout,focus])
}
const buttons=['click','doubleClick','rightClick']
const safe=text=>typeof text==='string' && text.trim() && text.length<=100 &&
  !/发送|付款|支付|删除|授权|购买|转账|密码|验证码|密钥|send|pay|delete|allow|purchase|transfer|password|secret|token|otp/i.test(text)
function keymap(keyboard){
  return hash(keyboard.bindings.map(b=>[b.command,b.key,b.modifiers,b.source]).sort())
}
function encode(step){
  const {kind,keyboard,until,target,role,modifiers,key,command}=step
  if(!keyboard || !safe(until) || step.manual || step.parameter ||
     !Array.isArray(modifiers)||new Set(modifiers).size!==modifiers.length||
     !modifiers.every(m=>['cmd','ctrl','shift','alt'].includes(m)))throw Error('Step needs manual review')
  const context=environment(keyboard,keyboard.bundle)
  const common={kind,context,keymap:keymap(keyboard),until:hash(until),modifiers:modifiers.slice().sort()}
  if(kind==='key'){
    if(typeof key!=='string'||!/^[a-z0-9,./]$/.test(key)||key==='q'||!keyboard.bindings.some(b=>b.source==='menu'&&b.key===key&&
        b.command===command&&String(b.modifiers.slice().sort())===String(common.modifiers)))throw Error('Unbound shortcut')
    return {...common,key,command:hash(command)}
  }
  if(role==='AXMethodCall'){
    if(kind!=='click'||String(modifiers)!=='cmd'||keyboard.bundle!=='com.jetbrains.intellij'||
       keyboard.focus!=='AXTextArea'||until!=='已定位方法声明')throw Error('Unverified declaration')
    return {...common,role}
  }
  if(!buttons.includes(kind)||!safe(target)||!/^AX(Button|Link|CheckBox|RadioButton|MenuItem|Row|Tab|Cell|StaticText|Icon)$/.test(role))
    throw Error('Unsupported target')
  return {...common,target:hash(target),role}
}
export function saveLesson(steps,sessionId,ref={}){
  const bindings=steps.filter(s=>!['note','cue'].includes(s.kind)).map(encode)
  if(!bindings.length||bindings.length>8)throw Error('Expected complete demonstration')
  const scope=hash(bindings.map(b=>b.context))
  return transaction(db=>{
    const planId=ref.planId??randomUUID()
    let version=1
    if(ref.planId!==undefined || ref.version!==undefined){
      const old=read(db,ref)
      if(old.state==='disabled'||old.scope!==scope)throw Error('Stale strategy or different environment')
      version=db.prepare('SELECT MAX(version)+1 v FROM lesson_plans WHERE plan_id=?').get(planId).v
      deactivate(db,planId)
    }
    db.prepare('INSERT INTO lesson_plans VALUES(?,?,?,?,?,?,?,?,?)')
      .run(planId,scope,version,randomUUID(),hash(sessionId),Date.now(),'candidate',0,bindings.length)
    bindings.forEach((binding,i)=>{
      const table=tables[Number(binding.kind==='key')]
      db.prepare('INSERT INTO '+table+' VALUES(?,?,?,?,?)').run(planId,scope,version,i,JSON.stringify(binding))
    })
    return summary(read(db,{planId,version}))
  })
}

// Re-resolve from this observation, never from recorded coordinates. Even a
// verified route only supplies one action under a new task's existing grant.
export function resolveBinding(ref,scene,step,sessionId,progress){
  const resolved=transaction(db=>match(db,read(db,ref),ref,scene,step,sessionId,progress))
  if(!resolved)throw Error('Shortcut changed, version disabled')
  return resolved
}

export function suggestBindings(scene,step,sessionId,progress){
  return transaction(db=>{
    const suggestions=[]
    const plans=db.prepare("SELECT * FROM lesson_plans WHERE state!='disabled' ORDER BY wins DESC, created DESC").iterate()
    for(const row of plans){
      const ref={planId:row.plan_id,version:row.version,step:progress?.next??0}
      let trial
      try{trial=match(db,row,ref,scene,step,sessionId,progress)}catch{continue}
      if(trial){
        const {token,...item}=trial
        suggestions.push(item)
      }
    }
    return suggestions
  })
}

function match(db,row,ref,scene,step,sessionId,progress){
  const position=progress?.token===row.token ? progress.next:0
  if(!['candidate','verified'].includes(row.state)||row.origin===hash(sessionId)||ref.step!==position||
     !scene?.scope||!scene.keyboard||!step?.until||step.controller!=='vision')throw Error('Strategy not applicable')
  const rows=tables.flatMap(table=>db.prepare('SELECT binding FROM '+table+' WHERE plan_id=? AND version=? AND position=?')
    .all(ref.planId,ref.version,position))
  if(rows.length!==1)throw Error('Invalid strategy step')
  const b=JSON.parse(rows[0].binding)
  if(b.context!==environment(scene.keyboard,scene.bundle)||b.until!==hash(step.until)||
      scene.controls?.some(c=>c.text===step.until))throw Error('Recheck environment and expected result')
  let action
  if(b.kind==='key'){
    action=navigationKey(step.goal,scene,step.until)?.action
    if(!action||hash(action.command)!==b.command)throw Error('Shortcut not confirmed')
    if(action.key!==b.key||String(action.modifiers.slice().sort())!==String(b.modifiers)){
      db.prepare("UPDATE lesson_plans SET state='disabled',token=? WHERE token=?").run(randomUUID(),row.token)
      return
    }
  }else if(b.role==='AXMethodCall'){
    const calls=scene.controls?.filter(c=>c.role===b.role)??[]
    if(calls.length!==1 || scene.bundle!=='com.jetbrains.intellij'||step.until!=='已定位方法声明'||
       !methodGoal(step.goal,calls[0].text)||
       !requestedGesture(step.goal)||b.kind!=='click'||String(b.modifiers)!=='cmd')throw Error('Check current method and gesture')
    action={kind:'click',target:calls[0].text,modifiers:['cmd']}
  }else{
    const hits=scene.controls?.filter(c=>hash(c.text)===b.target)??[]
    if(!buttons.includes(b.kind)||hits.length!==1||hits[0].role!==b.role||!safe(hits[0].text)||
       !step.goal.includes(hits[0].text))throw Error('Recheck unique current target')
    action={kind:b.kind,target:hits[0].text,...(b.modifiers.length&&{modifiers:b.modifiers})}
  }
  if(keymap(scene.keyboard)!==b.keymap||!allowedAction(step.goal,action))throw Error('Check current bindings and intent')
  const explicit=action.kind==='key'||!!requestedGesture(step.goal)||
    (action.kind==='click'&&!action.modifiers?.length&&/点击|单击|click/i.test(step.goal))
  return {...summary(row),token:row.token,position,action,explicit,...(b.role==='AXMethodCall'&&{method:true})}
}

export function settleBinding(trial){
  return transaction(db=>{
    const {planId,version,token}=trial
    const row=read(db,trial)
    if(row.token!==token||row.state==='disabled')return
    if(trial.position+1<row.steps)return {token,next:trial.position+1}
    db.prepare("UPDATE lesson_plans SET state='verified',wins=wins+1,token=? WHERE plan_id=? AND version=? AND token=?")
      .run(randomUUID(),planId,version,token)
  })
}
