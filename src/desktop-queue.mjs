import { homedir } from 'node:os'
import { join } from 'node:path'
import { mkdirSync,lstatSync,openSync,closeSync,constants } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { randomUUID } from 'node:crypto'

// Only a position, PID and random ID cross the process boundary. Each
// request keeps its own input, capabilities and abort signal in memory.
function openQueue(home){
  const root=join(home,'.openskydive')
  const dir=join(root,'runtime')
  for(const path of [root,dir]){
    mkdirSync(path,{recursive:true,mode:0o700})
    const s=lstatSync(path)
    if(!s.isDirectory()||s.uid!==process.getuid()||(s.mode&0o077))throw Error('Expected private desktop queue')
  }
  const path=join(dir,'execution.sqlite')
  for(const suffix of ['','-journal','-wal','-shm']){
    const s=lstatSync(path+suffix,{throwIfNoEntry:false})
    if(s&&(!s.isFile()||s.nlink!==1||s.uid!==process.getuid()||(s.mode&0o077)))throw Error('Unsafe queue file')
  }
  closeSync(openSync(path,constants.O_CREAT|constants.O_RDWR|constants.O_NOFOLLOW,0o600))
  const {DatabaseSync}=process.getBuiltinModule('node:sqlite')
  const db=new DatabaseSync(path)
  try{
    db.exec('PRAGMA busy_timeout=40; PRAGMA trusted_schema=OFF; CREATE TABLE IF NOT EXISTS waiting(seq INTEGER PRIMARY KEY, pid INTEGER, id TEXT UNIQUE)')
    return db
  }catch(e){db.close();throw e}
}

export async function acquireDesktop(signal,home=homedir()){
  signal.throwIfAborted()
  const db=openQueue(home),id=randomUUID()
  let closed=false
  const release=()=>{
    if(closed)return
    closed=true
    try{db.prepare('DELETE FROM waiting WHERE id=?').run(id)}finally{db.close()}
  }
  try{
    db.prepare('INSERT INTO waiting(pid,id) VALUES(?,?)').run(process.pid,id)
    const head=db.prepare('SELECT id,pid FROM waiting ORDER BY seq LIMIT 1')
    for(;;){
      signal.throwIfAborted()
      const owner=head.get()
      if(!owner)throw Error('Desktop ticket lost')
      if(owner.id===id)return release
      try{process.kill(owner.pid,0)}catch(e){
        if(e.code==='ESRCH'){
          db.prepare('DELETE FROM waiting WHERE id=?').run(owner.id)
          continue
        }
        throw e
      }
      await sleep(45,undefined,{signal})
    }
  }catch(e){release();throw e}
}
