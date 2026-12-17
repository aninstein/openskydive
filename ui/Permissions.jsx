import React,{useState,useEffect,useRef} from 'react'
import demo from '../docs/media/permissions.gif'
import {request} from './api'
import {Icon} from './icons'

const items=[
  ['accessibility','辅助功能','读取控件，允许操作时还用来点击和输入'],
  ['screen','屏幕录制','识别屏幕文字和图像'],
  ['microphone','麦克风','点「语音」时收音'],
  ['speech','语音识别','在本机把语音转成文字']
]

export function usePermissions(visible){
  const [status,set]=useState(null),[error,warn]=useState('')
  const [pending,wait]=useState(''),[asked,mark]=useState({})
  const inFlight=useRef(false)
  async function check(op='accessStatus',permission){
    if(inFlight.current)return
    inFlight.current=true
    wait(permission||'status');warn('')
    try {
      const result=await request(op,{permission})
      set(result)
      if(op==='accessPrompt')mark(prev=>({...prev,[permission]:true}))
    }catch(e){warn(e.message)}
    finally{inFlight.current=false;wait('')}
  }
  useEffect(()=>{
    if(!visible)return
    const refresh=()=>{if(!document.hidden)check()}
    refresh()
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[visible])
  return {status,pending,asked,error,check}
}

function Walkthrough({openDSH}){
  const [playing,play]=useState(()=>!window.matchMedia('(prefers-reduced-motion: reduce)').matches)
  return <section className="os-walk">
    <div className="os-access-line">
      <strong>在 DSH 中开启键鼠请求</strong>
      {openDSH&&<button className="os-primary" onClick={openDSH}>打开 DSH 设置</button>}
    </div>
    <p>插件 → 自动电脑操作 → 向下滚动到「偏好设置」→ 打开「允许请求使用系统鼠标和键盘」。</p>
    {playing&&<img src={demo} width="952" height="304" alt="演示：打开自动电脑操作，在偏好设置第二行找到键鼠开关"/>}
    <div className="os-access-line">
      <small>手动开启后，回到原会话点纸飞机。仅指引可跳过。</small>
      <button onClick={()=>play(!playing)}>
        <Icon name={playing?'close':'play'} size={14}/>{playing?'收起演示':'播放演示'}
      </button>
    </div>
  </section>
}

export function Permissions({access,blocked,openDSH,voiceError}){
  const {status,pending,asked,error,check}=access
  function row([id,title,usage]){
    const state=status?.[id]
    const prompt=state==='missing'&&!asked[id]
    return <div className="os-access-line os-grant" key={id}>
      <div><strong>{title}</strong><small>{usage}</small></div>
      {state==='allowed'?<span className="os-allowed"><Icon name="check"/>已允许</span>:
       state==='restricted'?<small>受系统限制</small>:<>
        {prompt&&<button disabled={!!pending} onClick={()=>check('accessPrompt',id)} aria-label={'请求授权'+title}>请求授权</button>}
        <button disabled={!!pending} onClick={()=>check('accessSettings',id)} aria-label={'打开'+title+'设置'}>打开设置</button>
       </>}
    </div>
  }
  const desktop=<section key="desktop">
    <h3>桌面任务</h3>
    <p>仅指引可用其中一项。要点击或打字，请允许辅助功能。</p>
    {items.slice(0,2).map(row)}
  </section>
  const voice=<section key="voice">
    <h3>语音输入 · 可选</h3>
    {voiceError&&<p role="alert">{voiceError}</p>}
    {items.slice(2).map(row)}
  </section>
  return <div className="os-access">
    {blocked&&<Walkthrough openDSH={openDSH}/>}
    <div className="os-access-line">
      <strong>这台 Mac 的权限</strong>
      <button disabled={!!pending} onClick={()=>check()}><Icon name="retry" size={15}/>{pending?'正在检查…':'重新检查'}</button>
    </div>
    <p>点「请求授权」后按系统提示操作。没弹窗？点「打开设置」，在「隐私与安全性」中允许启动插件的应用（桌面版通常是 DeepSeek Harness，网页版可能是终端）。按系统提示重启后再检查。</p>
    {error&&<p role="alert">{error}</p>}
    {voiceError?[voice,desktop]:[desktop,voice]}
  </div>
}
