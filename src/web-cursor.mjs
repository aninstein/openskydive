// Match native/AgentCursor.swift in viewport CSS pixels. The marker belongs to the
// isolated tab, so it survives tab-only recording without affecting other apps.
export function makeWebCursor() {
  const host=document.createElement('div')
  host.setAttribute('aria-hidden','true')
  host.style.cssText='all:initial!important;position:fixed!important;inset:0!important;pointer-events:none!important;z-index:2147483647!important;overflow:hidden!important'
  const canvas=document.createElement('canvas')
  canvas.style.cssText='width:100%;height:100%;pointer-events:none'
  host.attachShadow({mode:'closed'}).append(canvas)
  const ctx=canvas.getContext('2d')
  const arrow=new Path2D('M0 0L6 26L11 18L17 28L22 25L16 15L26 14Z')
  let x=innerWidth*0.5,y=innerHeight*0.5,animation,timeout,events
  return ({toX,toY,action,speed=1})=>{
    cancelAnimationFrame(animation)
    clearTimeout(timeout)
    events?.abort()
    events=new AbortController()
    if (!host.isConnected) document.documentElement.append(host)
    const scale=Math.min(2,devicePixelRatio)
    canvas.width=innerWidth*scale
    canvas.height=innerHeight*scale
    ctx.scale(scale,scale)
    const dx=toX-x,dy=toY-y,dist=Math.hypot(dx,dy),sx=x,sy=y
    const start=performance.now()
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches
    const duration=reduced||action==='drag' ? 0 : Math.min(650,180+dist/1.85)*speed
    const bend=Math.min(68,dist*0.115)*((sy+toY)/2<130 ? 1 : -1)
    // A denied or stale target must never flash a click. Only react to the
    // browser's real mouse input, after the host's final permission check.
    let pressed=Infinity
    if (['click','doubleClick','rightClick'].includes(action)) {
      window.addEventListener('pointerdown',event=>{
        if (event.isTrusted && event.button===(action==='rightClick'?2:0) &&
            Math.hypot(event.clientX-toX,event.clientY-toY)<5)
          pressed=Math.min(pressed,performance.now())
      },{capture:true,signal:events.signal})
    }
    function position(ms) {
      const u=duration ? Math.max(0,Math.min(1,ms/duration)) : 1
      const t=u*u*(3-2*u)
      return [sx+dx*t,sy+dy*t+bend*4*t*(1-t)]
    }
    function draw() {
      const elapsed=performance.now()-start
      const age=elapsed-duration
      ;[x,y]=position(elapsed)
      ctx.clearRect(0,0,innerWidth,innerHeight)
      if(age>1250){host.remove();return}
      ctx.save()
      ctx.globalAlpha=Math.min(1,(1250-age)/220)
      if (!reduced && duration && age<180) {
        ctx.lineCap='round'
        for(let i=0;i<28;i++) {
          const a=(i+1)/28,t=elapsed-(1-a)*180
          ctx.strokeStyle='rgba(46,92,252,'+(0.58*a)+')'
          ctx.lineWidth=1+4*a
          ctx.beginPath();ctx.moveTo(...position(t-180/28));ctx.lineTo(...position(t));ctx.stroke()
        }
      }
      ctx.translate(x,y)
      const radius=reduced ? 16 : 16+2.6*Math.sin(age*0.0045)
      ctx.beginPath();ctx.arc(0,0,radius,0,2*Math.PI)
      ctx.fillStyle='rgba(46,92,252,.13)';ctx.fill()
      ctx.lineWidth=1.5;ctx.strokeStyle='rgba(46,92,252,.46)';ctx.stroke()
      const sincePress=performance.now()-pressed
      const pulse=action==='doubleClick' && sincePress>210 ? sincePress-210 : sincePress
      if (pulse>=0 && pulse<600) {
        const t=pulse/600
        ctx.beginPath();ctx.arc(0,0,reduced?20:7+32*(1-(1-t)**3),0,2*Math.PI)
        ctx.lineWidth=3.6-2*t;ctx.strokeStyle='rgba(46,92,252,'+(1-t)+')';ctx.stroke()
      }
      if(action==='rightClick'||action==='doubleClick') {
        const left=x>innerWidth-120?-96:31
        ctx.fillStyle='#2659db';ctx.beginPath();ctx.roundRect(left,-16,76,28,10);ctx.fill()
        ctx.fillStyle='white';ctx.font='bold 13px system-ui';ctx.textAlign='center'
        ctx.fillText(action==='rightClick'?'右键点击':'双击这里',left+38,3)
      }
      if (!reduced && pulse>=0 && pulse<240) {
        const k=1-0.22*Math.sin(pulse*Math.PI/240)
        ctx.scale(k,k)
      }
      ctx.lineJoin='round';ctx.lineWidth=3.4;ctx.strokeStyle='white'
      ctx.shadowColor='rgba(0,0,0,.48)';ctx.shadowBlur=4;ctx.shadowOffsetY=1
      ctx.stroke(arrow);ctx.shadowColor='transparent'
      const gradient=ctx.createLinearGradient(0,0,20,28)
      gradient.addColorStop(0,'#2e5cfc');gradient.addColorStop(1,'#5f2bd9')
      ctx.fillStyle=gradient;ctx.fill(arrow)
      ctx.restore()
      animation=requestAnimationFrame(draw)
    }
    draw()
    timeout=setTimeout(()=>{cancelAnimationFrame(animation);events.abort();host.remove()},duration+1300)
    return duration
  }
}
