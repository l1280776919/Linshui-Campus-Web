import {report} from './files.js'
import {createWorld,weatherKeys,stamp} from './world.js'
import {inputs} from './input.js'
import {ambience} from './ambient.js'

const $=id=>document.getElementById(id), all=selector=>[...document.querySelectorAll(selector)]
const body=document.body, canvas=$('view')
const params=new URLSearchParams(location.search)
const compact=matchMedia('(pointer:coarse)').matches||innerWidth<680
const labels={
 Sun:['晴天','sun'],Cloud:['阴天','cloud'],Drizzle:['小雨','drop'],Rain:['雨天','cloud-rain'],
 Storm:['暴雨','cloud-lightning'],AfterRain:['雨后','cloud-sun']
}
const areas={study:'Classroom Qiwen Xiushen Gezhi Office Wusi Wugan Computer'.split(' '),
 path:'Island MainGate North Junction Yard Northeast EastLane Parking'.split(' '),
 life:'Stand West Canteen Dining'.split(' ')}
const limit=(a,x,b)=>Math.max(a,Math.min(x,b))
const pad=n=>String(n).padStart(2,'0')
let tipTimeout, stopped=false, world=null,menu='',movement,sound,cutTimer,currentFrame=0
const icons=(e,k)=>{e.className='ph ph-'+k}
function message(text){
  $('toast').textContent=text
  $('toast').classList.add('visible')
  clearTimeout(tipTimeout)
  tipTimeout=setTimeout(()=>$('toast').classList.remove('visible'),2220)
}
function progress(v,task){
  $('progress').style.transform='scaleX('+v/100+')'
  $('percent').textContent=Math.round(v)+'%'
  $('task').textContent=task
}
function fail(err){
  if(stopped)return
  stopped=true
  cancelAnimationFrame(currentFrame)
  console.error(err)
  body.classList.add('boot')
  progress(0,'校园暂时无法打开')
  $('failure').hidden=$('retry').hidden=false
  const reason=String(err.message||err)
  $('failure').textContent=/webgl|graphics|context/i.test(reason)?'需要 WebGL 2。请开启硬件加速，使用新版 Edge 或 Chrome 打开。':reason
}
function config(){
  const q=params.get('q')
  const quality=['high','low'].includes(q)?q:compact?'low':'high'
  const weather=weatherKeys.includes(params.get('weather'))?params.get('weather'):'Sun'
  const time=params.get('time')?.match(/^([01]?\d|2[0-3]):([0-5]\d)$/)
  const rate=Number(params.get('rate'))
  return {quality,weather,stop:params.get('place')||location.hash.slice(1),
    minutes:time?Number(time[1])*60+Number(time[2]):585,
    paused:params.get('paused')==='1',auto:params.get('auto')==='1',
    rate:[1,30,120,600].includes(rate)?rate:30}
}
function switchQuality(q){
  const url=new URL(location.href)
  if(world){
    if(q===world.s.quality&&!stopped)return
    const s=world.s,a=url.searchParams
    a.set('time',stamp(s.minutes));a.set('weather',s.weather);a.set('place',s.stop||'')
    a.set('auto',+s.auto);a.set('paused',+s.paused);a.set('rate',s.rate)
    a.set('view',world.positionData())
  }
  url.searchParams.set('q',q)
  url.hash=''
  location.replace(url.href)
}
function choose(target,key,value,attr='aria-pressed'){
  for(const btn of all(target))btn.setAttribute(attr,String(btn.dataset[key]===String(value)))
}
function setupPlaces(entries) {
  const dest=$('destinations')
  for(const [id,e] of Object.entries(entries)){
    const button=document.createElement('button')
    const [building,location]=e.label.split(' · ')
    button.type='button'
    button.dataset.place=id
    button.dataset.group=Object.keys(areas).find(k=>areas[k].includes(id))
    button.setAttribute('aria-label',e.label)
    const image=new Image()
    image.loading='lazy'; image.alt='';image.src=globalThis.__campusThumbs?.[id]??('places/'+id+'.webp')
    const tag=document.createElement('span')
    const title=document.createElement('b'),text=document.createElement('small')
    title.textContent=building;text.textContent=location
    tag.append(title,text)
    button.append(image,tag)
    dest.appendChild(button)
  }
  for(const [id,[label,icon]] of Object.entries(labels)){
    const btn=document.createElement('button')
    btn.type='button';btn.dataset.weather=id
    const i=document.createElement('i')
    icons(i,icon);btn.append(i,label)
    $('weathers').appendChild(btn)
  }
}
function filter(area){
  for(const btn of all('[data-place]'))btn.hidden=area!=='all' && btn.dataset.group!==area
  choose('[data-area]','area',area)
  $('destinations').scrollTop=0
}
function panel(name=''){
  const old=menu
  if(name&&name===menu)name=''
  if(document.pointerLockElement)document.exitPointerLock()
  movement.clear()
  if(name)body.classList.remove('clean')
  menu=name
  $('backdrop').hidden=!name
  for(const key of ['places','climate','settings']){
    const v=name===key
    $(key+'Panel').hidden=!v
    $(key).setAttribute('aria-expanded',String(v))
  }
  if(old && !name)canvas.focus({preventScroll:true})
  if(name){
    const content=$(name+'Panel')
    content.scrollTop=0
    content.querySelector('button').focus({preventScroll:true})
  }
  updateTime(true)
}
function showPlace(){
  const s=world.s
  body.dataset.mode=s.mode
  choose('.modes [data-mode]','mode',s.mode)
  choose('[data-place]','place',s.stop,'aria-current')
  $('address').textContent=world.entries[s.stop]?.label||'步行漫游'
  $('how').textContent=s.mode==='orbit'?'拖动旋转　滚轮缩放':
    s.mode==='walk'?'拖动环顾　WASD 移动':'WASD 移动　E / Q 升降'
}
function go(name){
  if(document.pointerLockElement)document.exitPointerLock()
  panel()
  if(name==='walk' && world.s.mode==='walk')return
  const veil=$('veil')
  veil.classList.remove('cut')
  void veil.offsetHeight
  const slow=!matchMedia('(prefers-reduced-motion: reduce)').matches
  if(slow)veil.classList.add('cut')
  clearTimeout(cutTimer)
  cutTimer=setTimeout(()=>{
    if(name==='orbit'||name==='walk'||name==='fly')world.mode(name)
    else world.visit(name)
    showPlace()
    movement.clear()
    canvas.focus({preventScroll:true})
    const s=world.s
    if(s.stop)message(world.entries[s.stop].label)
    else if(s.mode==='fly')message(compact?'摇杆移动，箭头升降':'WASD 飞行，E 上升，Q 下降')
  },slow?110:0)
}
let previous='',minuteMark=-1
function updateTime(force=false){
  const s=world.s
  const t=Math.floor(s.minutes)
  if(force||minuteMark!==t){
    minuteMark=t
    $('clock').textContent=$('timeBig').textContent=stamp(t)
    $('timeSlider').value=t
    $('timeSlider').setAttribute('aria-valuetext',stamp(t))
  }
  const dark=t<348||t>1177
  const signature=[s.weather,dark,s.paused,s.auto,s.rate].join('|')
  if(!force&&signature===previous)return
  previous=signature
  const [label,icon]=labels[s.weather]
  const show=dark&&icon==='sun'?'moon-stars':icon
  $('typeName').textContent=label
  icons($('weatherIcon'),show)
  $('weatherIcon').style.color=s.weather==='Sun'&&!dark?'#ffdc89':'#c8e3ec'
  $('pause').setAttribute('aria-label',s.paused?'继续时钟':'暂停时钟')
  $('pause').title=(s.paused?'继续':'暂停')+'时钟  P'
  icons($('pause').firstElementChild,s.paused?'play':'pause')
  $('auto').setAttribute('aria-checked',String(s.auto))
  $('forecast').hidden=!s.auto
  choose('[data-rate]','rate',s.rate)
  choose('[data-weather]','weather',s.weather)
}
function changeTime(delta){
  world.s.minutes=(world.s.minutes+delta+1440)%1440
  updateTime(true)
}
function weather(k){
  world.s.auto=false
  world.s.weather=k
  updateTime(true)
  if(!menu)message(labels[k][0])
}
function shoot(){
  const w=world
  panel()
  w.draw(0)
  canvas.toBlob(blob=>{
    if(!blob){message('照片保存失败');return}
    const link=document.createElement('a'),d=new Date()
    link.href=URL.createObjectURL(blob)
    link.download='邻中一日-'+(w.entries[w.s.stop]?.group||'校园')+'-'+stamp(w.s.minutes).replace(':','')+'-'+labels[w.s.weather][0]+'-'+pad(d.getSeconds())+'.png'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),12000)
    message('已拍摄校园照片')
  },'image/png')
}
function fullscreenState(){
  for(const b of all('.screen')){
    const text=document.fullscreenElement?'退出全屏':'全屏'
    b.setAttribute('aria-label',text)
    if(b.title)b.title=text+'  F'
    const i=b.firstElementChild
    icons(i,document.fullscreenElement?'corners-in':'corners-out')
    if(b.closest('.aux'))b.replaceChildren(i,text)
  }
}
async function act(name){
  if(name==='retry')return location.reload()
  if(!world || stopped)return
  const s=world.s
  switch(name){
    case 'places':case 'settings':case 'climate':return panel(name)
    case 'close':return panel()
    case 'escape':
      if(menu)return panel()
      if(body.classList.contains('clean')){body.classList.remove('clean');return}
      return panel('settings')
    case 'classroom':return go('Classroom')
    case 'home':case 'orbit':return go('orbit')
    case 'walk':case 'fly':return go(name)
    case 'reset':return go(s.stop||'orbit')
    case 'pause':s.paused=!s.paused;if(!menu)message(s.paused?'时钟已暂停':'时钟继续 · '+s.rate+'×');break
    case 'auto':s.auto=!s.auto;if(!menu)message(s.auto?'开启自动变天':'关闭自动变天');break
    case 'nextWeather':return weather(weatherKeys[(weatherKeys.indexOf(s.weather)+1)%weatherKeys.length])
    case 'earlier':return changeTime(-30)
    case 'later':return changeTime(30)
    case 'camera':return shoot()
    case 'hide':
      panel()
      body.classList.toggle('clean')
      movement.wake()
      return
    case 'audio':{
      const b=$('audio')
      b.disabled=true
      try{
        const enabled=await sound.toggle()
        icons(b.firstElementChild,enabled?'speaker-high':'speaker-slash')
        b.title=enabled?'关闭环境声  B':'开启环境声  B'
        b.setAttribute('aria-pressed',String(enabled))
        message(enabled?'已打开校园环境声':'已静音')
      }catch{message('浏览器未能播放环境声')}
      finally{b.disabled=false}
      return
    }
    case 'fullscreen':
      try {
        if(document.fullscreenElement)await document.exitFullscreen()
        else if(document.fullscreenEnabled)await document.documentElement.requestFullscreen()
        else message('当前浏览器不支持网页全屏')
      }catch{message('当前无法进入全屏')}
      return
  }
  updateTime(true)
}

document.addEventListener('click',e=>{
  const b=e.target.closest('button')
  if(!b)return
  const d=b.dataset
  if(d.quality)return switchQuality(d.quality)
  if(d.do)return act(d.do)
  if(!world||stopped)return
  if(d.mode)return go(d.mode)
  if(d.place)return go(d.place)
  if(d.area)return filter(d.area)
  if(d.weather)return weather(d.weather)
  if(d.rate){world.s.rate=Number(d.rate);world.s.paused=false}
  if(d.min)world.s.minutes=Number(d.min)
  updateTime(true)
})
document.addEventListener('fullscreenchange',fullscreenState)
$('backdrop').addEventListener('click',()=>panel())
$('timeSlider').addEventListener('input',e=>{
  world.s.minutes=Number(e.target.value)
  updateTime(true)
})
$('timeSlider').addEventListener('wheel',e=>{e.preventDefault();changeTime(e.deltaY>0?5:-5)},{passive:false})
document.addEventListener('keydown',e=>{
  if(!menu||e.key!=='Tab'||document.querySelector('dialog[open]'))return
  const elements=all('#'+menu+'Panel button, #'+menu+'Panel a, #'+menu+'Panel input').filter(b=>b.offsetWidth)
  const i=elements.indexOf(document.activeElement)
  if((i===0&&e.shiftKey)||(i===elements.length-1&&!e.shiftKey)){
    e.preventDefault();elements[e.shiftKey?elements.length-1:0].focus()
  }
})
canvas.addEventListener('webglcontextlost',e=>{
  e.preventDefault();fail(Error('显卡资源不足，绘图已中断。请使用流畅画质重新进入校园。'))
})
let waitStart=0, previousTime=0
function animate(now){
  if(stopped)return
  const dt=previousTime?limit(0,(now-previousTime)/1000,.15):0
  previousTime=now
  const w=world
  try{
    w.draw(dt,movement.movement())
    updateTime()
    sound.update()
    const yaw=w.camera.rotation.y
    if(w.s.mode!=='orbit')$('bearing').style.transform='rotate('+(yaw+.300197)+'rad)'
    if(w.campus.stats.pending){
      if(!waitStart)waitStart=now
      if(now-waitStart>410)$('stream').hidden=false
    }else{waitStart=0;$('stream').hidden=true}
    currentFrame=requestAnimationFrame(animate)
  }catch(e){fail(e)}
}
document.addEventListener('visibilitychange',()=>{previousTime=0})
async function open(){
  const settings=config()
  if(!window.WebAssembly||!window.DecompressionStream||!window.createImageBitmap)throw Error('当前浏览器不支持本地资源解码，请使用新版 Edge、Chrome 或 Firefox。')
  progress(4,'正在载入校园')
  let shown=4
  report(n=>{
    const expected=__PAGES__ && window.__campusTour
      ? (settings.quality==='high'?__HIGH_BYTES__:__LOW_BYTES__)
      : (settings.quality==='high'?62e6:57e6)
    const value=shown=Math.max(shown,Math.min(91,4+87*n/expected))
    progress(value,value<29?'正在载入校园':value<69?'铺设道路与绿荫':'正在还原楼宇与教室')
  })
  world=await createWorld(canvas,settings,fail)
  if(stopped)return
  report(()=>{})
  if(params.has('view'))world.restorePosition(params.get('view'))
  window.addEventListener('hashchange',()=>{
    const id=location.hash.slice(1)
    if(Object.hasOwn(world.entries,id))go(id)
    else if(!id)go('orbit')
  })
  if(__PAGES__)window.__campusTour?.apply(world)
  sound=ambience(world)
  movement=inputs(world,act,()=>Boolean(menu))
  setupPlaces(world.entries)
  showPlace()
  updateTime(true)
  choose('[data-quality]','quality',settings.quality)
  if(!document.fullscreenEnabled){
    for(const b of all('.screen'))b.hidden=true
  }
  progress(94,'准备光照与云海')
  world.draw(.01,null,true)
  const tick=()=>new Promise(resolve=>requestAnimationFrame(resolve))
  await tick()
  if(world.s.stop){
    const until=performance.now()+6500
    while(world.campus.stats.pending && performance.now()<until){
      world.draw(.016)
      await tick()
    }
  }
  if(__PAGES__ && window.__campusTour){
    window.__campusTour.apply(world)
    showPlace()
    window.__campusTour.finish()
  }
  progress(100,'校园已就绪')
  world.draw(.016)
  await tick()
  if(stopped)return
  body.classList.remove('boot')
  if(params.get('check')==='1')globalThis.__world=world
  currentFrame=requestAnimationFrame(animate)
}
open().catch(fail)
