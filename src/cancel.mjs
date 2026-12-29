// Revoke the wait even if an embedding host loses the request or ignores abort.
export async function cancellable(work,signal){
  signal.throwIfAborted()
  let cancel
  const stopped=new Promise((_,reject)=>{
    cancel=()=>reject(signal.reason)
    signal.addEventListener('abort',cancel,{once:true})
  })
  try {
    const value=await Promise.race([stopped,work()])
    signal.throwIfAborted()
    return value
  } finally {signal.removeEventListener('abort',cancel)}
}
