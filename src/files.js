import * as THREE from 'three'
import {startDownloads} from '../web/transport.js'

// Browsers permit adjacent classic scripts from file:// even when fetch and
// module imports are blocked. Each script carries one immutable, named asset.
// Drop its script node and base64 text as soon as the payload has been read.
const waiting=new Map()
let received=0, notify=()=>{}
export function report(fn){ notify=fn }
globalThis.__campusAsset=(name,string,gzip,length)=>{
  const job=waiting.get(name)
  if(!job)return
  job.called=true
  async function read(){
    const packed=Uint8Array.fromBase64?Uint8Array.fromBase64(string):fromString(string)
    string=''
    let out=packed
    if(gzip){
      const stream=new Blob([packed]).stream().pipeThrough(new DecompressionStream('gzip'))
      out=new Uint8Array(await new Response(stream).arrayBuffer())
    }
    if(out.byteLength!==length)throw Error('资源长度错误 · '+name)
    notify(received+=packed.byteLength,name)
    return out
  }
  read().then(job.resolve,job.reject)
}
function fromString(s) {
  const raw=atob(s), data=new Uint8Array(raw.length)
  for(let i=0;i<raw.length;i++)data[i]=raw.charCodeAt(i)
  return data
}
let remote
export function bytes(name){
  if(waiting.has(name))return waiting.get(name).promise
  const job={called:false}
  job.promise=new Promise((resolve,reject)=>{
    Object.assign(job,{resolve,reject})
    const embedded=document.getElementById('asset/'+name)
    if(embedded){
      queueMicrotask(()=>globalThis.__campusAsset(name,embedded.textContent,embedded.dataset.gzip==='true',Number(embedded.dataset.length)))
      return
    }
    if(__PAGES__ && /^https?:$/.test(location.protocol)){
      const get=remote??=startDownloads((n,key)=>notify(n,key))
      get(name).then(args=>globalThis.__campusAsset(...args),reject)
      return
    }
    const s=document.createElement('script')
    s.async=true
    s.src='packs/'+name+'.js'
    s.onload=s.onerror=()=>{
      s.remove()
      if(!job.called)reject(Error('无法读取 '+name+'，请确认 packs 文件夹与网页在一起。'))
    }
    document.head.appendChild(s)
  }).finally(()=>waiting.delete(name))
  waiting.set(name,job)
  return job.promise
}
export async function json(name){
  return JSON.parse(new TextDecoder().decode(await bytes(name)))
}
export async function texture(name,options={}) {
  let blob
  if(__PAGES__ && name.startsWith('mips/')){
    const response=await fetch(name,{signal:AbortSignal.timeout(45000),priority:'low'})
    if(!response.ok)throw Error('Failed to fetch '+name)
    blob=await response.blob()
  }else blob=new Blob([await bytes(name)],{type:'image/webp'})
  const bitmap=await createImageBitmap(blob,{
    imageOrientation:'none',colorSpaceConversion:'none',premultiplyAlpha:'none',...options
  })
  const tex=new THREE.Texture(bitmap)
  tex.flipY=false
  tex.name=name
  tex.colorSpace=THREE.SRGBColorSpace
  tex.needsUpdate=true
  return tex
}
