import React,{useState} from 'react'
import {request} from './api'

export function Settings({config,select}) {
  const [message,say]=useState('')
  async function configure(){
    try{
      await request('configureLive')
      say('请在 OpenSkydive 窗口中填写服务地址、模型 ID 和密钥并保存，返回这里即可使用。')
    }catch{say('请在终端运行 openskydive config 打开配置页。')}
  }
  return <section className="os-settings">
    <strong>Live · {config?.model||'未配置'}</strong>
    <p>Live 共用浮窗、CLI 和 MCP 的模型配置。可自定义服务地址、接口协议和模型 ID，也可从推荐列表填入。密钥保存在 Mac 钥匙串。</p>
    <p>任务和截图会发送给所选在线服务。部分任务还会发送语音转写和相关记忆。请先隐藏敏感信息。</p>
    <footer>
      <button onClick={configure}>打开 Live 配置</button>
      <button disabled={!config} className="os-primary" onClick={select}>使用此模型</button>
    </footer>
    {message&&<p role="status">{message}</p>}
  </section>
}
