import { planTasks } from './workflow.mjs'

export function fields(value,allowed) {
  if(!value || typeof value!=='object' || Array.isArray(value) ||
      Object.keys(value).some(k=>!allowed.includes(k)))throw Error('Invalid session fields')
}

function unique(list) {
  return Array.isArray(list) && new Set(list).size===list.length
}

const validID=id=>typeof id==='string' && /^[A-Za-z][0-9]{0,3}$/.test(id)
export const settled=n=>['verified','confirmed','cancelled'].includes(n.state)
export const ready=(nodes,node)=>node?.state==='held' && node.requires.every(id=>
  ['verified','confirmed'].includes(nodes.find(n=>n.nodeId===id)?.state)) &&
  node.after.every(id=>{
    const previous=nodes.find(n=>n.nodeId===id)
    return previous && settled(previous) && !previous.unresolved
  })

function dependencies(list=[]) {
  if(!unique(list) || !list.every(validID) || list.length>8)throw Error('Invalid dependencies')
  return [...list]
}

const operations={
  add:['goal','controller','requires','after','until'],
  insertBefore:['goal','controller','requires','after','until','before'],
  replace:['goal','controller','requires','after','until'],
  replaceDependencies:['requires','after'],
  cancel:[], hold:[], moveBefore:['before']
}

const nodeId={type:'string',pattern:'^[A-Za-z][0-9]{0,3}$'}
export const editsSchema={type:'array',minItems:1,maxItems:24,items:{
  type:'object',required:['op','nodeId'],additionalProperties:false,
  properties:{op:{type:'string',enum:Object.keys(operations)},nodeId,before:nodeId,
    after:{type:'array',items:nodeId,uniqueItems:true,maxItems:8},
    requires:{type:'array',items:nodeId,uniqueItems:true,maxItems:8},
    controller:{type:'string',enum:['vision','guide','read']},
    goal:{type:'string',maxLength:1500},until:{type:'string',maxLength:160}}
}}

async function stepFor(edit,signal) {
  const {goal,controller='vision',until}=edit
  if(!['vision','read','guide'].includes(controller))throw Error('Unsupported session controller')
  const plan=await planTasks({goal,host:[{controller,until}],signal})
  return plan.steps[0]
}

// Edits operate on a draft. Preserve stable IDs, never silently cancel
// dependants, and invalidate only results downstream of a changed target.
export async function editPlan(previous,edits,signal,{immutable=true}={}) {
  if(!Array.isArray(edits)||!edits.length||edits.length>24)throw Error('Expected 1–24 edits')
  const nodes=structuredClone(previous)
  const changed=new Set()
  const index=id=>nodes.findIndex(n=>n.nodeId===id)
  for(const edit of edits) {
    signal.throwIfAborted()
    const {op,nodeId,before}=edit??{}
    if(!validID(nodeId)||typeof op!=='string'||!Object.hasOwn(operations,op))throw Error('Invalid session edit')
    fields(edit,['op','nodeId',...operations[op]])
    const at=index(nodeId), node=nodes[at]
    if(op==='add'||op==='insertBefore') {
      if(node || (op==='insertBefore' && index(before)<0))throw Error('Duplicate or missing node')
      nodes.splice(op==='add'?nodes.length:index(before),0,{
        nodeId,version:1,state:'held',requires:dependencies(edit.requires),after:dependencies(edit.after),step:await stepFor(edit,signal)
      })
      continue
    }
    if(!node || node.state==='cancelled')throw Error('Missing node')
    if(immutable && (settled(node)||node.state==='review'))throw Error('Cannot edit a settled or unresolved effect')
    if(op==='moveBefore'){
      if(index(before)<0 || before===nodeId)throw Error('Invalid position')
      nodes.splice(at,1)
      nodes.splice(index(before),0,node)
    }else if(op==='hold'){
      if(settled(node))throw Error('Already settled')
      if(node.state!=='review')node.state='held'
    }else if(op==='cancel'){
      if(settled(node))throw Error('Already settled')
      node.state='cancelled'
      changed.add(nodeId)
    }else{
      if(node.state==='review')throw Error('Check the previous effect first')
      if(op==='replace')node.step=await stepFor(edit,signal)
      if(op==='replaceDependencies' && edit.requires===undefined && edit.after===undefined)throw Error('Expected dependencies')
      if(edit.after!==undefined)node.after=dependencies(edit.after)
      if(edit.requires!==undefined)node.requires=dependencies(edit.requires)
      changed.add(nodeId)
    }
  }
  if(nodes.length>96)throw Error('Session plan limit')
  const visiting=new Set(), done=new Set()
  function visit(node) {
    if(!node)throw Error('Missing dependency')
    if(done.has(node.nodeId))return
    if(visiting.has(node.nodeId))throw Error('Cyclic dependency')
    visiting.add(node.nodeId)
    // Ordering constraints block while unfinished but don't invalidate
    // verified data when an unrelated upstream result changes.
    for(const id of node.after){
      if(node.requires.includes(id))throw Error('Duplicate dependency')
      visit(nodes[index(id)])
    }
    for(const id of node.requires){
      visit(nodes[index(id)])
      if(changed.has(id) && !(immutable && settled(node)))changed.add(node.nodeId)
    }
    if(changed.has(node.nodeId)&&node.state!=='cancelled'){
      if(node.state==='review')throw Error('Check the previous effect first')
      node.version++
      node.state='held'
    }
    visiting.delete(node.nodeId)
    done.add(node.nodeId)
  }
  nodes.forEach(visit)
  if(nodes.filter(n=>!settled(n)).length>8)throw Error('At most eight unfinished tasks')
  return nodes
}

// A host proposes checkpoints, never a batch of inputs. Each checkpoint
// still needs a fresh frame, a one-use ticket and a separate host action.
export const hostPlanSchema={
  type:'array',minItems:1,maxItems:8,
  description:'Ordered host-authored checkpoints for start in control mode. Each until is a unique new visible label expected after one action. Requires no Live API.',
  items:{type:'object',additionalProperties:false,required:['goal','until'],properties:{
    goal:{type:'string',minLength:1,maxLength:1500},until:{type:'string',minLength:1,maxLength:160}
  }}
}
export async function hostCheckpoints(steps,signal){
  if(!Array.isArray(steps)||!steps.length||steps.length>8)throw Error('Expected 1–8 host checkpoints')
  const edits=steps.map((step,i)=>{
    fields(step,['goal','until'])
    if(typeof step.until!=='string'||!step.until.trim()||step.until.trim()!==step.until)
      throw Error('Expected a new visible label')
    return {...step,op:'add',nodeId:'H'+(i+1),requires:i?['H'+i]:[]}
  })
  return editPlan([],edits,signal)
}
