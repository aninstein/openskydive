// Only derived geometry and contrast leave this process. No screenshots or
// accessibility values are returned to the host or written to the journal.
import { createHash, randomUUID } from 'node:crypto'
import { PNG } from 'pngjs'

export function scrollNodes() {
  const root = document.scrollingElement
  const nodes = [root]
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_ELEMENT)
  for (let count=0; count<3500 && nodes.length<25 && walker.nextNode(); count++) {
    const el = walker.currentNode
    if (el === root || el.clientWidth<30 || el.clientHeight<24 ||
        el.closest('input,textarea,select,[contenteditable],[aria-hidden=true]')) continue
    if (el.scrollWidth<=el.clientWidth+1 && el.scrollHeight<=el.clientHeight+1) continue
    const s = getComputedStyle(el)
    if ((el.scrollWidth>el.clientWidth+1 && /auto|scroll/.test(s.overflowX)) ||
        (el.scrollHeight>el.clientHeight+1 && /auto|scroll/.test(s.overflowY))) nodes.push(el)
  }
  return nodes
}

export function readRegions(nodes) {
  return nodes.flatMap((el,id)=>{
    if (!el?.isConnected) return []
    const root = el === document.scrollingElement
    const {left,top,right,bottom} = root ? {left:0,top:0,right:innerWidth,bottom:innerHeight} : el.getBoundingClientRect()
    const x=Math.max(0,left), y=Math.max(0,top)
    const w=Math.min(innerWidth,right)-x, h=Math.min(innerHeight,bottom)-y
    if (w<2 || h<2) return []
    const style=getComputedStyle(el)
    const maxX=root || /auto|scroll/.test(style.overflowX) ? el.scrollWidth-el.clientWidth : 0
    const maxY=root || /auto|scroll/.test(style.overflowY) ? el.scrollHeight-el.clientHeight : 0
    if (maxX<=1 && maxY<=1) return []
    const offsetX=style.direction==='rtl' ? maxX+el.scrollLeft : el.scrollLeft
    const directions=[]
    if (offsetX>1) directions.push('left')
    if (offsetX<maxX-1) directions.push('right')
    if (el.scrollTop>1) directions.push('up')
    if (el.scrollTop<maxY-1) directions.push('down')
    const box=[x,y,w,h].map(Math.round)
    const at=[[.5,.5],[.1,.1],[.9,.8],[.1,.9]].map(([a,b])=>[Math.floor(x+a*w),Math.floor(y+b*h)])
      .find(([px,py])=>{
        const hit=document.elementFromPoint(px,py)
        return hit && el.contains(hit) && !nodes.some(n=>n!==el && el.contains(n) && n.contains(hit))
      })
    return [{id,box,at,directions,offset:[el.scrollLeft,el.scrollTop].map(Math.round),extent:[maxX,maxY]}]
  })
}

function contrast(image,[x,y,w,h]) {
  const left=Math.max(0,x), top=Math.max(0,y)
  const right=Math.min(x+w,image.width), bottom=Math.min(y+h,image.height)
  if (right<=left || bottom<=top) return
  let low=255, high=0
  for (let j=top;j<bottom;j+=Math.max(1,Math.floor(h/48))) {
    for (let i=left;i<right;i+=Math.max(1,Math.floor(w/48))) {
      const k=4*(j*image.width+i)
      const l=(image.data[k]*3+image.data[k+1]*6+image.data[k+2])/10
      low=Math.min(low,l); high=Math.max(high,l)
    }
  }
  return Math.round(high-low)
}

export async function mapPage(page,doc,safe) {
  const session=await page.context().newCDPSession(page)
  try {
    const [tree,bytes]=await Promise.all([
      session.send('Accessibility.getFullAXTree',{depth:16}),
      page.screenshot({type:'png',scale:'css',timeout:2500,mask:[page.locator('input,textarea,select,[contenteditable]')]})
    ])
    const image=PNG.sync.read(bytes)
    const roles=new Set(['heading','navigation','main','region','tablist','list','article','banner','dialog','complementary','form','table','contentinfo'])
    const structure=tree.nodes.filter(n=>!n.ignored && roles.has(n.role?.value)).slice(0,60)
      .map(n=>({role:n.role.value,name:safe(n.name?.value||'',100)}))
    const labels=new Map()
    for(const n of tree.nodes) {
      if(!n.ignored && n.name?.value && ['button','link','radio','tab','checkbox','searchbox','textbox','combobox'].includes(n.role?.value))
        labels.set(n.name.value,n.role.value)
    }
    for (const c of doc.controls) {
      if (labels.has(c.text)) c.accessibleRole=labels.get(c.text)
      if (c.visible && !['input','textarea','select'].includes(c.role)) c.contrast=contrast(image,c.box)
    }
    return {viewport:[image.width,image.height],structure,
      surfaces:doc.surfaces.map(box=>({box,contrast:contrast(image,box)}))}
  } finally { await session.detach().catch(()=>{}) }
}

// Equality stays inside this run. Do not expose URL parameters or DOM IDs.
const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
export class WebPageState {
  scope=randomUUID()
  epoch=0
  pageRev=0
  viewRev=0
  navigate(){this.epoch++}
  observe(url,doc,overview,regions) {
    const page=digest([this.epoch,url,doc.title,overview.structure?.filter(n=>n.role==='main'||n.role==='heading')])
    const view=digest([overview.viewport,overview.structure,regions,doc.controls,doc.text])
    if(page!==this.page)this.pageRev++
    if(page!==this.page || view!==this.view)this.viewRev++
    this.page=page
    this.view=view
    return {scope:this.scope,pageRev:this.pageRev,viewRev:this.viewRev,pageKnown:true}
  }
}
