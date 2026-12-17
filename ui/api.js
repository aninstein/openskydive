// Desktop, the current web Connection router and classic local WebServer all
// handle the same relative path. No new listener, login or secret in the URL.
const client = crypto.randomUUID()
export async function request(op, fields={}, keepalive=false) {
  const response = await fetch('api/openskydive.tasks', {
    method:'POST', credentials:'same-origin', redirect:'error', keepalive,
    headers:{'Content-Type':'application/json','X-OpenSkydive':'panel'},
    body:JSON.stringify({op,client,...fields})
  })
  if (!response.headers.get('content-type')?.includes('application/json')) {
    throw Error('请确认 DSH 已加载插件，并使用本机页面。')
  }
  const value = await response.json()
  if (!response.ok) throw Error(value.problem || '操作未完成，请重试。')
  return value
}
