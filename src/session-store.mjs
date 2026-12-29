import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { constants, openSync, closeSync, fstatSync, readFileSync, writeFileSync, renameSync, unlinkSync } from 'node:fs'
import { journalDirectory } from './journal.mjs'

function path(id) {
  if (typeof id!=='string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw Error('Invalid session ID')
  return join(journalDirectory(),id+'.session')
}

// One writer per random session ID. Never persist utterances, screens,
// actionable frames, targets, or a capability for returning control.
export function saveSession(snapshot) {
  const target=path(snapshot.sessionId)
  const tmp=target+'.'+randomUUID()
  writeFileSync(tmp,JSON.stringify(snapshot),{flag:'wx',mode:0o600,flush:true})
  try {renameSync(tmp,target)} catch(error){unlinkSync(tmp);throw error}
}

export function recoverSession(id) {
  const fd=openSync(path(id),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK)
  try {
    const stat=fstatSync(fd)
    if(!stat.isFile()||stat.uid!==process.getuid()||stat.nlink!==1||(stat.mode&0o077)||stat.size>256*1024)
      throw Error('Unsafe session file')
    const data=JSON.parse(readFileSync(fd,'utf8'))
    if(data.version!==1||data.sessionId!==id)throw Error('Invalid checkpoint')
    // A surviving process might still own this session. Never attach or
    // turn a snapshot into a runnable plan, even after a clean shutdown.
    for(const command of data.commands)if(command.outcome==='pending')command.outcome='unknown'
    for(const node of data.nodes)if(node.state==='active'){
      node.state=data.commands.some(c=>c.nodeId===node.nodeId&&c.outcome==='unknown')?'review':'held'
    }
    return {...data,readOnly:true,requiresReview:true}
  }finally{closeSync(fd)}
}
