export function taskPanel(write) {
  let liveBridge, preferences, panelJob
  function connectPanel(job, bridge) {
    panelJob = job.id
    liveBridge = bridge
    bridge.preferences = preferences
    bridge.onPanel = ({mode, panel, paused, question, waiting}) => {
      if(liveBridge !== bridge) return
      if(panel) preferences = {...panel, recording:preferences?.recording ?? false, hidden:preferences?.hidden ?? false}
      write({panelEvent:mode, id:job.id, panel:preferences, paused, question, waiting})
    }
    bridge.closed.then(()=>{
      if(liveBridge !== bridge) return
      liveBridge = panelJob = undefined
      write({panelEvent:'closed',id:job.id})
    })
  }
  function control(command) {
    if(command.action==='preferences'){
      preferences=command.panel
      if(liveBridge) liveBridge.preferences=preferences
      liveBridge?.panel(preferences.recording?'recording':'muted')
    } else if(command.id===panelJob && ['show','pause','resume','hide','answer'].includes(command.action)){
      liveBridge?.panel(command.action,command.note)
    }
  }
  return {connectPanel,control,get preferences(){return preferences},liveText:text=>liveBridge?.liveText(text)}
}
