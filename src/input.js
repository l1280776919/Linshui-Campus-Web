const $=id=>document.getElementById(id)
const keys={
  Digit1:'orbit',Digit2:'walk',Digit3:'fly',KeyR:'reset',KeyM:'places',
  KeyT:'climate',KeyY:'nextWeather',KeyU:'auto',KeyP:'pause',
  BracketLeft:'earlier',BracketRight:'later',
  KeyH:'hide',KeyF:'fullscreen',KeyB:'audio',KeyC:'camera',Slash:'settings'
}
const moveKeys=new Set('KeyW KeyS KeyA KeyD ArrowLeft ArrowRight ArrowUp ArrowDown KeyE KeyQ Space ShiftLeft ShiftRight'.split(' '))
export function inputs(world,act,isOpen){
  const canvas=$('view')
  const fingers=new Map(),held=new Set()
  // After a quick touchscreen pan, Chromium may discard the next native
  // click as a scroll-stop. Accept a short, stationary pointer release, then
  // consume the corresponding compatibility click if the browser emits it.
  const presses=new Map(),handled=new Set()
  document.addEventListener('pointerdown',event=>{
    if(event.pointerType!=='touch')return
    handled.delete(event.pointerId)
    const button=event.target.closest('button')
    if(!button || button.disabled || button.closest('.touchActions'))return
    presses.set(event.pointerId,{button,x:event.clientX,y:event.clientY})
  },true)
  document.addEventListener('pointercancel',e=>presses.delete(e.pointerId),true)
  document.addEventListener('pointerup',e=>{
    const touch=presses.get(e.pointerId)
    if(!touch)return
    presses.delete(e.pointerId)
    if(Math.hypot(e.clientX-touch.x,e.clientY-touch.y)>10)return
    const hit=document.elementFromPoint(e.clientX,e.clientY)?.closest('button')
    if(hit!==touch.button)return
    handled.add(e.pointerId)
    setTimeout(()=>handled.delete(e.pointerId),550)
    e.preventDefault()
    touch.button.click()
  },true)
  document.addEventListener('click',e=>{
    if(e.pointerType==='touch' && handled.delete(e.pointerId)){
      e.stopImmediatePropagation()
      e.preventDefault()
    }
  },true)
  const stick=$('joystick'),thumb=stick.firstElementChild
  const move={x:0,y:0,z:0,run:false,jump:false}
  let joyX=0,joyZ=0,stickId=-1,restoreTimer=0
  const clear=()=>{
    held.clear();fingers.clear();joyX=joyZ=0;stickId=-1
    thumb.style.transform=''
  }
  function wake(){
    if(!document.body.classList.contains('clean'))return
    clearTimeout(restoreTimer)
    document.body.classList.add('showReturn')
    restoreTimer=setTimeout(()=>document.body.classList.remove('showReturn'),1950)
  }
  function movement(){
    if(isOpen())return null
    const has=(...names)=>Number(names.some(k=>held.has(k)))
    move.x=has('KeyD','ArrowRight')-has('KeyA','ArrowLeft')+joyX
    move.z=has('KeyW','ArrowUp')-has('KeyS','ArrowDown')+joyZ
    move.y=has('KeyE','Space','up')-has('KeyQ','down')
    move.jump=held.has('Space')||held.has('up')
    move.run=!!has('ShiftLeft','ShiftRight')||Math.hypot(joyX,joyZ)>.92
    return move
  }
  window.addEventListener('keydown',e=>{
    if(document.querySelector('dialog[open]'))return
    if(e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing)return
    if(e.code==='Escape'){
      if(document.pointerLockElement)document.exitPointerLock()
      else act('escape')
      clear();return
    }
    if(e.target?.tagName==='INPUT' && ['Space','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.code))return
    if(e.code==='Space' && e.target?.tagName==='BUTTON' && e.target.matches(':focus-visible'))return
    if(keys[e.code]){e.preventDefault();if(!e.repeat)act(keys[e.code]);return}
    if(isOpen())return
    if(moveKeys.has(e.code)){held.add(e.code);e.preventDefault()}
  })
  window.addEventListener('keyup',e=>held.delete(e.code))
  window.addEventListener('blur',clear)
  document.addEventListener('visibilitychange',clear)
  canvas.addEventListener('contextmenu',e=>e.preventDefault())
  canvas.addEventListener('wheel',e=>{
    e.preventDefault()
    if(!isOpen())world.zoom(Math.min(225,Math.max(-225,e.deltaY*(e.deltaMode===1?17:1))))
  },{passive:false})
  canvas.addEventListener('dblclick',e=>{
    if(world.s.mode==='orbit'||isOpen()||!canvas.requestPointerLock||e.sourceCapabilities?.firesTouchEvents)return
    try {canvas.requestPointerLock()?.catch(()=>{})}catch{}
  })
  document.addEventListener('pointerlockchange',()=>{
    clear()
    document.body.classList.toggle('locked',document.pointerLockElement===canvas)
  })
  document.addEventListener('mousemove',e=>{
    if(document.pointerLockElement===canvas&&!isOpen())world.look(e.movementX,e.movementY)
    else wake()
  })
  canvas.addEventListener('pointerdown',e=>{
    if(document.pointerLockElement||isOpen())return
    wake()
    canvas.focus({preventScroll:true})
    canvas.setPointerCapture(e.pointerId)
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY,pan:e.button!==0||e.shiftKey})
  })
  canvas.addEventListener('pointermove',e=>{
    const p=fingers.get(e.pointerId)
    if(!p||document.pointerLockElement||isOpen())return
    const dx=e.clientX-p.x,dy=e.clientY-p.y
    if(fingers.size===2 && world.s.mode==='orbit'){
      const q=Array.from(fingers.values()).find(v=>v!==p)
      const before=Math.hypot(p.x-q.x,p.y-q.y),after=Math.hypot(e.clientX-q.x,e.clientY-q.y)
      if(before>6&&after>6)world.zoom(Math.log(before/after)*880)
      world.look(dx*.5,dy*.5,true)
    }else{
      const rate=e.pointerType==='touch'?(world.s.mode==='orbit'?1.28:2.02):1
      world.look(dx*rate,dy*rate,p.pan)
    }
    p.x=e.clientX;p.y=e.clientY
  })
  for(const event of ['pointerup','pointercancel','lostpointercapture'])canvas.addEventListener(event,e=>fingers.delete(e.pointerId))
  function steer(e){
    if(stickId!==e.pointerId)return
    const box=stick.getBoundingClientRect()
    const x=e.clientX-box.x-box.width/2,y=e.clientY-box.y-box.height/2
    const radius=box.width*.315
    const scale=1/Math.max(radius,Math.hypot(x,y))
    joyX=x*scale;joyZ=-y*scale
    thumb.style.transform='translate('+joyX*radius+'px,'+(-joyZ*radius)+'px)'
  }
  stick.addEventListener('pointerdown',e=>{
    stick.setPointerCapture(e.pointerId)
    stickId=e.pointerId;steer(e)
  })
  stick.addEventListener('pointermove',steer)
  stick.addEventListener('lostpointercapture',e=>{
    if(e.pointerId===stickId){joyX=joyZ=0;stickId=-1;thumb.style.transform=''}
  })
  for(const name of ['ascend','descend']){
    const el=$(name)
    el.addEventListener('pointerdown',e=>{
      el.setPointerCapture(e.pointerId)
      held.add(el.dataset.do)
    })
    el.addEventListener('lostpointercapture',()=>held.delete(el.dataset.do))
  }
  return {clear,wake,movement}
}
