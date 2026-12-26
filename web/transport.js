// The site can use fetch with partial progress, unlike a local file:// page.
// Limit the number of active transfers so a new panorama still has bandwidth.
const slots=4,queue=[],partial=new Map()
let active=0,received=0
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms))
function run(){
  while(active<slots&&queue.length){
    active++
    const {work,resolve,reject}=queue.shift()
    work().then(resolve,reject).finally(()=>{active--;run()})
  }
}
export function startDownloads(notify){
  const packet='globalThis.__campusAsset('
  function report(name,length){
    partial.set(name,length)
    let n=received
    for(const count of partial.values())n+=count
    notify(Math.round(n*.75),name)
  }
  async function read(name,attempt){
    let timer
    const controller=new AbortController()
    const arm=()=>{
      clearTimeout(timer)
      timer=setTimeout(()=>controller.abort(),50000)
    }
    try{
      arm()
      const url='packs/'+name+'.js'+(attempt?'?retry='+attempt:'')
      const res=await fetch(url,{signal:controller.signal,priority:'low'})
      if(!res.ok)throw Error('HTTP '+res.status)
      const reader=res.body.getReader(),decoder=new TextDecoder()
      const chunks=[]
      let size=0
      for(;;){
        const {value,done}=await reader.read()
        if(done)break
        arm()
        size+=value.byteLength
        chunks.push(decoder.decode(value,{stream:true}))
        report(name,size)
      }
      chunks.push(decoder.decode())
      const s=chunks.join('').trimEnd()
      if(!s.startsWith(packet)||!s.endsWith(');'))throw Error('Invalid response')
      const args=JSON.parse('['+s.slice(packet.length,-2)+']')
      if(args[0]!==name||typeof args[1]!=='string'||typeof args[2]!=='boolean'||!Number.isInteger(args[3]))throw Error('Invalid package')
      received+=size
      return args
    }finally{
      partial.delete(name)
      clearTimeout(timer)
    }
  }
  return name=>new Promise((resolve,reject)=>{
    const method=name.startsWith('site/')?'unshift':'push'
    queue[method]({resolve,reject,work:async()=>{
      for(let attempt=0;attempt<4;attempt++){
        try{return await read(name,attempt)}
        catch{
          if(attempt===3)throw Error('网络暂时无法载入 '+name+'。可继续看全景，或重新连接后再试。')
          await delay(600*2**attempt)
        }
      }
    }})
    run()
  })
}
