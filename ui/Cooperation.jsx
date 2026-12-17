import React from 'react'

const phases={pending:'等待提交',sent:'已交给 DSH',thinking:'DSH 处理中',desktop:'本机执行中',returned:'已回传状态',ended:'本轮已结束',stopped:'本轮已停止',error:'DSH 请求出错',expired:'授权已过期'}

export function SessionTasks({items=[],select}){
  if(!items.length)return null
  const item=items.at(-1)
  return <details className="os-session">
    <summary>当前会话 · {phases[item.phase]}　{item.goal.slice(0,20)}</summary>
    <small>对话的回复、工具调用及停止按钮在 DSH 会话中。这里只显示本面板近期提交的任务。</small>
    {[...items].reverse().map(j=><div className="os-job" key={j.id}>
      <div><strong>{j.goal}</strong><small>{j.receiver}</small></div>
      <details><summary>{phases[j.phase]}</summary>
        {j.history?.map((e,i)=><small key={i}>{new Date(e.at).toLocaleTimeString()} · {phases[e.phase]}</small>)}
        {j.desktopId&&<button onClick={()=>select(j.desktopId)}>本机执行链路</button>}
      </details>
    </div>)}
  </details>
}

export function Engines({value,change,busy}){
  return <div className="os-engines" role="group" aria-label="执行方式">
    {Object.entries({dsh:'DSH 协同',local:'纯本地',api:'在线 API'}).map(([id,title])=>
      <button key={id} disabled={busy} aria-pressed={value===id} onClick={()=>change(id)}>{title}</button>)}
  </div>
}
