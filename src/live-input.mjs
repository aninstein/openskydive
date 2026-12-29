import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { open, rename, stat, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { journalDirectory } from './journal.mjs'

const day=86400000
let writing=Promise.resolve()
export function flushLiveLogs(){return writing}
function log(stream,event){
  if(process.env.OPENSKYDIVE_NO_LOG==='1')return
  const line=JSON.stringify({at:Date.now(),...event})+'\n'
  writing=writing.then(async()=>{
    const base=join(journalDirectory(),'live-'+stream+'.jsonl')
    const now=Date.now()
    const current=await stat(base).catch(()=>null)
    const roll=current && (current.size+Buffer.byteLength(line)>4194304 || Math.floor(current.mtimeMs/day)!==Math.floor(now/day))
    for(let i=3;i>=0;i--){
      const file=base+(i?'.'+i:'')
      const meta=i?await stat(file).catch(()=>null):current
      if(!meta)continue
      if(now-meta.mtimeMs>=7*day || (roll && i===3))await unlink(file)
      else if(roll)await rename(file,base+'.'+(i+1))
    }
    const fd=await open(base,constants.O_WRONLY|constants.O_APPEND|constants.O_NOFOLLOW|constants.O_CREAT|constants.O_NONBLOCK,0o600)
    try{
      const meta=await fd.stat()
      if(meta.isFile() && meta.nlink===1 && meta.uid===process.getuid() && !(meta.mode&0o077))await fd.writeFile(line)
    }finally{await fd.close()}
  }).catch(()=>{}) // diagnostics cannot hold up a stop
}

const graphemes=new Intl.Segmenter('zh',{granularity:'grapheme'})
export function units(text){
  const parts=[]
  for(const {segment,index} of graphemes.segment(text)){
    const last=parts.at(-1)
    if(last && /^[a-z0-9._-]+$/i.test(segment) && /^[a-z0-9][a-z0-9._-]*$/i.test(last.value)){
      last.value+=segment
    }else parts.push({value:segment,start:index,weight:/^\s+$/u.test(segment)?0:1})
  }
  return parts
}
export const inputLength=text=>units(text).reduce((n,u)=>n+u.weight,0)
const done=n=>['verified','confirmed','cancelled'].includes(n.state)

// Atoms are identified by their original position, never by matching text.
// Snapshots contain references only to the current tail, not recursively to
// other snapshots. This prevents one pending node retaining the entire session.
export class LiveInput {
  constructor({size=128,logging=true}={}){
    this.size=size
    this.logging=logging
    this.id=randomUUID()
    this.rev=0
    this.tail=[]
    this.atoms=[]
    this.length=0
    this.nodes=new Map()
    this.serial=0
    this.finishOrder=0
  }
  record(stream,event){
    if(this.logging)log(stream,{session:this.id,rev:this.rev,...event})
  }
  append(text,source='text'){
    if(!['text','voice'].includes(source)||typeof text!=='string'||!text.trim()||text.length>65536)throw Error('Invalid input')
    if(this.length+text.length>65536)throw Error('Resolve outstanding input first')
    const rev=++this.rev
    const atoms=units(text).map(u=>({...u,rev,source,links:[]}))
    this.length+=text.length
    this.atoms.push(...atoms)
    this.tail.push(...atoms)
    let count=0,i=this.tail.length
    while(i && count+this.tail[i-1].weight<=this.size)count+=this.tail[--i].weight
    this.tail=this.tail.slice(i)
    this.record('input',{event:'received',source,length:text.length})
    return rev
  }
  range(rev,start=0,end){
    const all=this.atoms.filter(a=>a.rev===rev)
    end??=all.at(-1)?.start+all.at(-1)?.value.length
    const selected=all.filter(a=>a.start>=start && a.start<end)
    if(!selected.length || selected[0].start!==start || selected.at(-1).start+selected.at(-1).value.length!==end)
      throw Error('Invalid source range')
    return selected
  }
  dismiss(rev,start,end){
    const range=this.range(rev,start,end)
    if(range.some(a=>a.links.length||a.dismissed))throw Error('Already processed')
    for(const atom of range)atom.dismissed=true
    this.record('input',{event:'no-action',origin:rev,start,end})
  }
  bind(key,rev,state='held',start=0,end,version=1,window=this.tail){
    const atoms=this.range(rev,start,end)
    if(atoms.some(a=>a.dismissed))throw Error('Input closed')
    let node=this.nodes.get(key)
    if(!node || node.version!==version){
      if(node){
        if(done(node))throw Error('Completed node is immutable')
        this.settle(key,'cancelled')
      }
      node={key,number:node?.number??++this.serial,version,state:'held',window:[...window],origin:rev}
      this.nodes.set(key,node)
    }
    for(const atom of atoms)if(!atom.links.includes(node))atom.links.push(node)
    this.record('input',{event:'delivered',origin:rev,node:node.number,start,end:end??atoms.at(-1).start+atoms.at(-1).value.length})
    this.settle(key,state)
  }
  settle(key,state){
    const node=this.nodes.get(key)
    if(!node||done(node))return
    node.state=state
    if(done(node)){
      node.order=++this.finishOrder
      node.window=[]
    }
    this.record('tasks',{node:node.number,version:node.version,state,origin:node.origin})
  }
  view(){
    const nodes=[...this.nodes.values()]
    const pending=nodes.filter(n=>!done(n))
    const visible=new Set(this.tail)
    for(const n of pending)for(const a of n.window)visible.add(a)
    // An unsubmitted segment and the exact source of an unfinished node
    // survive even when they predate the tail.
    this.atoms=this.atoms.filter(a=>visible.has(a)||(!a.links.length&&!a.dismissed)||a.links.some(n=>!done(n)))
    this.length=this.atoms.reduce((n,a)=>n+a.value.length,0)
    const segments=[]
    for(const a of this.atoms){
      const refs=a.links.map(n=>n.number)
      const completed=a.links.filter(n=>['verified','confirmed'].includes(n.state)).length
      const state=a.dismissed?'noAction':!refs.length?'unsubmitted':completed===refs.length?'completed':
        a.links.every(done)?'closed':completed?'partial':'submitted'
      const prev=segments.at(-1)
      if(a.private){
        if(!prev||prev.rev!==a.rev)segments.push({rev:a.rev,source:a.source,state:'deferred',text:'',refs:[]})
        continue
      }
      if(prev && prev.rev===a.rev && prev.end===a.start && prev.state===state && String(prev.refs)===String(refs)){
        prev.text+=a.value
        prev.end+=a.value.length
      }else segments.push({rev:a.rev,source:a.source,start:a.start,end:a.start+a.value.length,text:a.value,state,refs})
    }
    const history=nodes.filter(n=>n.order && n.state!=='cancelled').sort((a,b)=>a.order-b.order).slice(-11)
    const keep=new Set([...history,...pending,...this.atoms.flatMap(a=>a.links)])
    for(const n of nodes)if(!keep.has(n))this.nodes.delete(n.key)
    return {inputRev:this.rev,segments,nodes:[...history,...pending].map(({window,...n})=>n)}
  }
}

// A queued UI submission is not a delivered plan. Bind only after the
// workflow is validated. Keep the snapshot from submission, even if another
// utterance arrives while this one is waiting for the desktop.
export class LiveTurn {
  constructor(input,key,text,source){
    this.input=input
    this.key=key
    this.history=input.view()
    this.started=performance.now()
    this.rev=input.append(text,source)
    this.window=[...input.tail]
    this.keys=[]
    this.followups=[]
    this.cancellations=[]
  }
  receipt(op,response){
    if(!['routine','act'].includes(op))return
    const ms=Math.round(performance.now()-this.started)
    const completed=response.completed===1 && !response.partialInput && !response.interrupted
    this.input.record('tasks',{event:'receipt',origin:this.rev,op,ms,completed,
      ...(this.last!==undefined && {gapMs:ms-this.last})})
    if(completed)this.last=ms
  }
  plan(steps){
    if(this.keys.length)return
    const text=this.input.range(this.rev).map(a=>a.value).join('')
    let offset=0
    const starts=steps.map(step=>{
      const at=text.indexOf(step.goal,offset)
      offset=at+step.goal.length
      return at
    })
    const valid=starts.every((i,n)=>i>=0 && (!n||i>starts[n-1]))
    const ranges=steps.map((_,i)=>[valid&&i?starts[i]:0,valid?starts[i+1]:undefined])
    // Some normalized clauses no longer meet exact Unicode boundaries.
    // In that case they share the original utterance and its partial state.
    let exact=true
    try{for(const range of ranges)this.input.range(this.rev,...range)}catch{exact=false}
    for(const [i,range] of ranges.entries()){
      const key=this.key+'.'+i
      this.input.bind(key,this.rev,'held',...(exact?range:[0,undefined]),1,this.window)
      this.keys.push(key)
    }
  }
  replacePending(index,steps){
    for(let i=index;i<this.keys.length;i++)this.step(i,'cancelled')
    this.keys.length=index
    this.generation=(this.generation??0)+1
    for(let i=index;i<steps.length;i++){
      const key=this.key+'.'+i+'.r'+this.generation
      this.input.bind(key,this.rev,'held',0,undefined,1,this.window)
      this.keys.push(key)
    }
  }
  reviseMessage(index,rev){
    // Keep completed evidence. New contact selection gets a new identity.
    for(let i=index;i<this.keys.length;i++)this.step(i,'cancelled')
    this.keys.length=index
    for(let i=index;i<4;i++){
      const key=this.key+'.'+i+'.'+rev
      this.input.bind(key,this.rev)
      this.input.bind(key,rev)
      this.keys.push(key)
    }
  }
  async beforeStep(index,check,independent){
    while(this.followups.length){
      const next=this.followups.shift()
      if(next.closed)continue
      const decision=await check(next)
      if(next.closed||decision==='continue')continue
      if(decision==='review'||decision.index<index){
        next.review=true
        return false
      }
      if(independent && decision.explicit){
        const at=decision.index
        const key=this.keys[at],node=this.input.nodes.get(key)
        if(!node||done(node)){next.review=true;return false}
        if(decision.op==='cancel'){
          this.step(at,'cancelled')
          next.cancelledAt=at
          this.skipped??=new Set()
          this.skipped.add(at)
        }else{
          this.input.bind(key,next.rev,'held',0,undefined,node.version+1,next.window)
          next.replacedAt=at
        }
        independent(at,decision.goal)
        continue
      }
      this.cut=Math.min(this.cut??Infinity,decision.index)
      if(decision.op==='replace')next.review=true
      if(decision.op==='cancel')this.cancellations.push({next,at:decision.index})
    }
    if(index>=(this.cut??Infinity)){
      for(const {next,at} of this.cancellations){
        next.cancelledAt=at
        this.input.settle(this.keys[at],'cancelled')
      }
      return false
    }
    return true
  }
  step(index,state){
    if(this.keys[index])this.input.settle(this.keys[index],state)
  }
  finish(state){
    this.closed=true
    for(const {next} of this.cancellations)if(next.cancelledAt===undefined)next.review=true
    if(!this.keys.length && state==='cancelled' && this.input.atoms.some(a=>a.rev===this.rev&&!a.dismissed))this.input.dismiss(this.rev)
    for(const key of this.keys)this.input.settle(key,state)
    this.window=this.history=undefined
  }
}
