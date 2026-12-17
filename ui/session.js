// Use the same admission API as the composer, without modifying its draft.
export function sessionPort(ctx,id){
  const sessions=()=>ctx.get?.('sessions')
  function binding(){
    const service=sessions()
    const selected=service?.list?.getSnapshot?.()?.current
    if(!id||(selected!==undefined&&selected!==id))return
    const b=service?.binding?.(id)
    if(b?.session?.sessionId!==id||typeof b.session.prompt!=='function')return
    return b.session
  }
  return {
    receiver(){
      try{
        if(!binding())return ''
        const selection=ctx.get?.('modelDirectories')?.directoryFor(id)?.store?.getSnapshot()?.current
        return selection?.model?[selection.provider,selection.model].filter(Boolean).join(' / '):'DSH 当前会话模型'
      }catch{return ''}
    },
    async send(text,receiver){
      const session=binding()
      if(!session||!receiver||this.receiver()!==receiver)throw Error('会话或模型已切换，请重新核对后提交')
      const state=session.getSnapshot?.()
      if(state?.removed||state?.subagent)throw Error('请在可用的主会话中提交')
      const result=await session.prompt([{type:'text',text}],'queue')
      if(!result?.ok)throw Error('DSH 未接收任务，请检查当前会话和模型配置')
    }
  }
}
