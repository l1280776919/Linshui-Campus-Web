import {sphere} from './sphere.js'
import styles from './tour.css'
import controls from './tour.html'
import stops from '../data/entry.json'

const $=id=>document.getElementById(id)
const entries={orbit:{label:'云海 · 校园全景'},...stops}
const ids=Object.keys(entries)
const params=new URLSearchParams(location.search)
const direct=params.get('place')||location.hash.slice(1)
const initial=Object.hasOwn(entries,direct)?direct:'orbit'
const light=params.get('tour')==='1'
const loading=$('loading')
const upgrades=[]
let current=initial,engine,changed=false,chosen=false,loaded,closed=false,started=false,token=0
const listeners=new AbortController(),options={signal:listeners.signal}

function start(){
  if(started)return
  started=true
  if(light && /^https?:$/.test(location.protocol)){
    const url=new URL(location.href)
    url.searchParams.delete('tour')
    try{history.replaceState(null,'',url)}catch{}
  }
  if($('begin3d'))$('begin3d').hidden=true
  loading.classList.remove('panoramaOnly')
  const script=document.createElement('script')
  script.src='campus.js?v='+__BUILD__
  script.onerror=()=>{
    started=false
    if($('begin3d'))$('begin3d').hidden=false
    $('task').textContent='3D 暂未载入，请重试'
    if($('begin3d'))$('begin3d').textContent='重新载入 3D'
  }
  document.head.appendChild(script)
}

function setMenu(value){
  $('tourSheet').hidden=!value
  $('tourPicker').setAttribute('aria-expanded',String(value))
  if(value){
    const button=$('tourSheet').querySelector('[aria-current="true"]')
    button.scrollIntoView({block:'nearest'})
    button.focus({preventScroll:true})
  }
}
const angle=id=>{
  if(id==='orbit')return 1.313-Math.PI/2
  const x=entries[id].pose[3]
  return (x>180?x-360:x)*Math.PI/180
}
async function choose(id,user=false){
  if(closed||!Object.hasOwn(entries,id))return
  const key=++token
  current=id
  if(user){
    changed=true
    chosen=true
    const url=new URL(location.href)
    url.searchParams.delete('view')
    if(id==='orbit')url.searchParams.delete('place')
    else url.searchParams.set('place',id)
    url.hash=''
    try{history.replaceState(null,'',url)}catch{}
  }
  for(const b of $('tourGrid').children)b.setAttribute('aria-current',String(b.dataset.panorama===id))
  setMenu(false)
  $('tourTitle').textContent=entries[id].label
  $('tourIndex').textContent=String(ids.indexOf(id)+1).padStart(2,'0')+' / '+ids.length
  $('tourHint').textContent='正在打开全景'
  $('tourPhoto').classList.add('switching')
  const img=new Image()
  img.fetchPriority='high'
  img.src='views/'+id+'.webp'
  try{
    await img.decode()
    if(closed||key!==token)return
    if(!engine)engine=sphere($('tourPhoto'))
    engine.update(img,id==='orbit',angle(id))
    loaded=id
    $('tourPhoto').classList.add('ready')
    $('tourHint').textContent='拖动环顾 · 双击回正'
  }catch{
    if(closed||key!==token)return
    loaded=null
    $('tourPhoto').classList.remove('ready')
    $('tourHint').textContent='全景未载入 · 点击重试'
  }finally{
    if(!closed&&key===token)$('tourPhoto').classList.remove('switching')
  }
}
function step(delta){
  choose(ids[(ids.indexOf(current)+delta+ids.length)%ids.length],true)
}
function finish(){
  if(closed)return
  closed=true
  listeners.abort()
  setTimeout(()=>{
    engine?.dispose()
    engine=null
    for(const el of loading.querySelectorAll('[data-tour]'))el.remove()
    loading.classList.remove('tour')
    delete window.__campusTour
    for(const task of upgrades)task().catch(()=>{})
    upgrades.length=0
  },660)
}

function setup(){
  const css=document.createElement('style')
  css.textContent=styles
  document.head.appendChild(css)
  loading.insertAdjacentHTML('beforeend',controls)
  loading.classList.add('tour')
  loading.classList.toggle('panoramaOnly',light)
  $('begin3d').onclick=start
  $('tourBack').onclick=()=>step(-1)
  $('tourNext').onclick=()=>step(1)
  $('tourPicker').onclick=()=>setMenu($('tourSheet').hidden)
  $('tourClose').onclick=()=>{setMenu(false);$('tourPicker').focus()}
  $('tourPhoto').ondblclick=()=>engine?.reset(angle(current))
  $('tourPhoto').onpointerdown=()=>{if(!$('tourSheet').hidden)setMenu(false)}
  $('tourHint').onclick=()=>loaded===current?engine?.reset(angle(current)):choose(current)
  for(const [id,entry] of Object.entries(entries)){
    const button=document.createElement('button')
    button.type='button'
    button.dataset.panorama=id
    const thumb=new Image()
    thumb.loading='lazy'
    thumb.fetchPriority='high'
    thumb.alt=''
    thumb.src='places/'+id+'.webp'
    button.append(thumb,entry.label)
    button.onclick=()=>{choose(id,true);$('tourPicker').focus({preventScroll:true})}
    $('tourGrid').append(button)
  }
  window.addEventListener('keydown',e=>{
    if(closed||e.ctrlKey||e.metaKey||e.altKey)return
    if(e.key==='Escape'&&!$('tourSheet').hidden){$('tourClose').click();return}
    if(!$('tourSheet').hidden)return
    if(['ArrowRight','ArrowLeft','ArrowDown','ArrowUp'].includes(e.key)){
      e.preventDefault()
      engine?.turn(({ArrowLeft:-.09,ArrowRight:.09})[e.key]||0,({ArrowUp:.09,ArrowDown:-.09})[e.key]||0)
    }
  },options)
  choose(current)
  window.__campusTour={
    upgrade:fn=>upgrades.push(fn),
    apply(w){
      if(changed){
        if(current==='orbit')w.mode('orbit')
        else w.visit(current)
        changed=false
      }
      if(!params.has('view')||chosen){
        if(loaded===w.s.stop&&w.s.mode==='walk'&&engine){
          const view=engine.orientation()
          const yaw=-Math.PI/2-entries[loaded].pose[4]*Math.PI/180
          w.camera.rotation.set(view.pitch,yaw-view.yaw,0,'YXZ')
        }
      }
    },
    finish
  }
}
if(location.protocol==='http:'||location.protocol==='https:'){
  try{setup()}catch(e){console.warn('Preview unavailable',e)}
  if(!light||!window.__campusTour)start()
}else start()
