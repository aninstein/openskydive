// Isolated to the IDE test process. A new keymap must be explored again.
// Only complete trips with all five receipts may supply the next trial.
import {createHash} from 'node:crypto'

export function journeyMemory() {
  const records=[]
  return {
    list:()=>structuredClone(records),
    ide(context) {
      const scope=createHash('sha256').update(JSON.stringify(context)).digest('hex')
      const last=records[0]
      const saved=last && !last.disabled && last.scope===scope ? last : undefined
      const version=saved?.version ?? records.length+1
      return {
        version,origin:saved?'memory':'explore',keys:saved?.keys.slice(),
        finish({status,verified,keys}) {
          if(status!=='matched'||verified!==5||keys?.length!==4) {
            if(saved && status==='unverified')saved.disabled=1
            return false
          }
          if(saved) saved.successes++
          else {
            if(last)last.disabled=1
            records.unshift({scope,version,keys:keys.slice(),successes:1,disabled:0})
          }
          return true
        },
      }
    },
  }
}
