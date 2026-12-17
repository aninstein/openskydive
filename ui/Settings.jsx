import React,{useState,useEffect} from 'react'
import {request} from './api'
const providers=['DeepSeek','智谱 GLM','Google Gemini','xAI Grok','OpenAI','自定义兼容接口']

export function Settings({current,select}) {
  const [provider,pick]=useState(current?.provider ?? providers[0])
  const [data,set]=useState(null)
  const [busy,wait]=useState(false)
  const [message,say]=useState('')
  const [confirm,ask]=useState(false)
  const patch=fields=>{set({...data,...fields});say('');ask(false)}
  useEffect(()=>{
    let live=true
    set(null);say('');ask(false)
    request('profile',{profile:{provider}}).then(profile=>{
      if(live)set({...profile,provider,key:''})
    }).catch(e=>{if(live)say(e.message)})
    return ()=>{live=false}
  },[provider])
  async function act(op) {
    if(op==='forget'&&!confirm){ask(true);return}
    wait(true); say('')
    try {
      const res=await request(op,{profile:op==='forget'?{provider}:data})
      if(op==='test')say('已收到文字回复，可以保存。')
      else select(res.remote ?? null)
    } catch(e){say(e.message)} finally{wait(false)}
  }
  return <section className="os-settings">
    <label>服务商<select value={provider} disabled={busy} onChange={e=>pick(e.target.value)}>
      {providers.map(p=><option key={p}>{p}</option>)}</select></label>
    {data && <>
      <label>Base URL<input value={data.base} readOnly={provider!==providers.at(-1)} placeholder="https://example.com/v1" onChange={e=>patch({base:e.target.value})}/></label>
      <div className="os-pair">
        <label>模型 ID<input value={data.model} placeholder="按服务商控制台填写" onChange={e=>patch({model:e.target.value})}/></label>
        <label>API Key<input type="password" value={data.key} autoComplete="new-password" placeholder={data.saved?'已保存，留空继续使用':'输入密钥'} onChange={e=>patch({key:e.target.value})}/></label>
      </div>
      <label className="os-inline"><input type="checkbox" checked={data.images} onChange={e=>patch({images:e.target.checked})}/>发送整张主屏截图，仅适用于视觉模型</label>
      <p>密钥保存到 Mac 钥匙串。在线任务会发送目标、控件、OCR 和操作记录。测试只发送一条文字消息，可能计费。</p>
      <footer>
        {data.saved && <button className="os-danger" disabled={busy} onClick={()=>act('forget')}>{confirm?'确认删除':'删除配置'}</button>}
        <span style={{flex:1}}/>
        <button disabled={busy} onClick={()=>act('test')}>测试连接</button>
        <button className="os-primary" disabled={busy} onClick={()=>act('save')}>保存并使用</button>
      </footer>
    </>}
    {message && <p role="status">{message}</p>}
  </section>
}
