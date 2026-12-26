import * as THREE from 'three'
import {makeCameraPass} from './photography.js'
import {bytes,texture,json} from './files.js'
import {createCampus} from './campus.js'
import {createWalker} from './walk.js'
import {createGrove} from './grove.js'
import {createSky} from './sky.js'

const pi=Math.PI, rad=pi/180
const presets={
  Sun:[.022,0,0,.11],Cloud:[.958,0,0,.39],Drizzle:[.821,.247,.568,.54],
  Rain:[.938,.609,.911,.71], Storm:[1,1,1,1],AfterRain:[.462,0,1,.254]
}
function forecast(t){
  return t<660?'Sun':t<780?'Cloud':t<825?'Drizzle':t<870?'Rain':
    t<930?'Storm':t<990?'Rain':t<1095?'AfterRain':'Sun'
}
export const weatherKeys=Object.keys(presets)
export const stamp=t=>[Math.floor(t/60)%24,Math.floor(t)%60].map(x=>('0'+x).slice(-2)).join(':')
export function climate(s,dt,jump=false) {
  s.time+=dt
  if(!s.paused)s.minutes+=s.rate*dt/60
  s.minutes=(s.minutes%1440+1440)%1440
  if(s.auto)s.weather=forecast(s.minutes)
  const values=presets[s.weather]||presets.Sun
  for(const [i,key] of ['cloud','rain','wet','wind'].entries()){
    const rate=key==='wet' && values[i]<s[key] ? .14 : 1.26
    const w=jump?1:1-Math.exp(-rate*dt)
    s[key]+=(values[i]-s[key])*w
  }
}

export async function createWorld(canvas,settings,onError){
  const high=settings.quality==='high'
  const s={time:0,minutes:585,rate:30,paused:false,auto:false,
    weather:'Sun',wind:.11,cloud:.022,wet:0,rain:0,mode:'orbit',stop:'',...settings}
  const renderer=new THREE.WebGLRenderer({canvas,antialias:high,powerPreference:'high-performance',alpha:false})
  renderer.toneMapping=THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure=1
  renderer.shadowMap.enabled=true
  renderer.shadowMap.type=THREE.PCFSoftShadowMap
  const camera=new THREE.PerspectiveCamera(42,1,.10,27500)
  camera.rotation.order='YXZ'
  const scene=new THREE.Scene()
  const options={scene,camera,renderer,bytes,texture,quality:s.quality,onError}
  const [campus,grove,sky,walker,entries]=await Promise.all([
     createCampus(options),createGrove(options),createSky(options),createWalker(bytes),json('entry.json')
  ])
  const photograph=makeCameraPass(renderer,scene,camera,high)
  const target=new THREE.Vector3(-28,0,-40),lookAt=new THREE.Vector3()
  const spherical=new THREE.Spherical(422,1.313,.704)
  const home=spherical.clone()
  const origin=target.clone()
  const v=new THREE.Vector3(), forward=new THREE.Vector3(),side=new THREE.Vector3()
  let orbitScale=1,screenW=0,screenH=0
  function frameOrbit(){
    const r=spherical.radius*orbitScale
    lookAt.copy(target)
    lookAt.y+=8*(1.-THREE.MathUtils.smoothstep(r,20,200))
    camera.position.setFromSpherical(spherical).multiplyScalar(orbitScale).add(lookAt)
    camera.position.y=Math.max(17,camera.position.y)
    camera.lookAt(lookAt)
  }
  function projection(){
    const angle=2*Math.atan(Math.tan(33*rad)/camera.aspect)/rad
    orbitScale=angle>64?Math.tan(angle*rad/2)/Math.tan(32*rad):1
    if(s.mode==='orbit'){
      // Portrait framing keeps the full width without moving the camera into
      // the far fog. A narrower vertical field replaces excessive dolly-back.
      let fov=Math.min(62,Math.max(angle,34))
      if(camera.aspect<1){
        fov=Math.min(114,2*Math.atan(.60/camera.aspect)/rad)
        orbitScale=Math.max(1,.639/(camera.aspect*Math.tan(.5*fov*rad)))
      }
      camera.fov=fov
      frameOrbit()
    }else camera.fov=THREE.MathUtils.clamp(2*Math.atan(Math.tan(47*rad)/camera.aspect)/rad,54,78)
    camera.updateProjectionMatrix()
  }
  function resize(force=false){
    const w=canvas.clientWidth||innerWidth,h=canvas.clientHeight||innerHeight
    if(w===screenW&&h===screenH&&!force)return
    screenW=w;screenH=h
    const dpr=Math.min(devicePixelRatio||1,high?1.65:1.25,Math.sqrt((high?3100000:1180000)/(w*h)))
    renderer.setPixelRatio(dpr)
    renderer.setSize(w,h,false)
    camera.aspect=w/h
    projection()
  }
  function visit(key){
    if(!Object.hasOwn(entries,key))return false
    const entry=entries[key]
    const [x,y,z,pitch,yaw]=entry.pose
    camera.position.set(x*.01,z*.01+.63,y*.01)
    walker.teleport(camera.position)
    camera.rotation.set((pitch>180?pitch-360:pitch)*rad,-pi/2-yaw*rad,0,'YXZ')
    s.stop=key
    s.mode='walk'
    projection()
    return true
  }
  function mode(m){
    if(m==='orbit'){
      target.copy(origin)
      spherical.copy(home)
      s.stop=''
    }else if(m==='walk'){
      if(s.mode==='orbit')return visit('Island')
      if(s.mode!=='walk'&&!walker.teleport(camera.position))return visit('Island')
    }else if(m==='fly'){
      if(s.mode==='orbit')camera.rotation.z=0
      s.stop=''
    }else return false
    s.mode=m
    projection()
    return true
  }
  function look(x,y,pan=false){
    if(s.mode==='orbit'){
      if(pan){
        side.set(1,0,0).applyQuaternion(camera.quaternion)
        forward.set(side.z,0,-side.x)
        const rate=2*Math.tan(camera.fov*rad*.5)*spherical.radius*orbitScale/screenH
        target.addScaledVector(side,-x*rate).addScaledVector(forward,y*rate)
        target.x=THREE.MathUtils.clamp(target.x,-200,173)
        target.z=THREE.MathUtils.clamp(target.z,-176,122)
      }else{
        spherical.theta-=x*.0042
        spherical.phi=THREE.MathUtils.clamp(spherical.phi-y*.0037,.024,1.518)
      }
      frameOrbit()
    }else{
      camera.rotation.y-=x*.00245
      camera.rotation.x=THREE.MathUtils.clamp(camera.rotation.x-y*.00245,-1.54,1.54)
    }
  }
  function zoom(d){
    if(s.mode!=='orbit')return
    spherical.radius=THREE.MathUtils.clamp(spherical.radius*Math.exp(d*.00113),16/orbitScale,637)
    frameOrbit()
  }
  function movement(move,dt){
    if(!move)return
    const {x,z,y,run,jump}=move
    if(s.mode==='orbit'){
      if(x||z)look(-x*206*dt,z*184*dt,true)
      if(y)zoom(-y*690*dt)
      return
    }
    side.set(1,0,0).applyQuaternion(camera.quaternion)
    camera.getWorldDirection(forward)
    const walk=s.mode==='walk'
    if(walk){forward.y=0;forward.normalize()}
    v.copy(side).multiplyScalar(x).addScaledVector(forward,z)
    if(!walk)v.y+=y
    if(v.lengthSq()>1)v.normalize()
    v.multiplyScalar(walk?(run?5.65:2.47):(run?40:13.4))
    if(walk)walker.step(camera.position,v,dt,jump)
    else {
      camera.position.addScaledVector(v,dt)
      camera.position.y=THREE.MathUtils.clamp(camera.position.y,-80,600)
      camera.position.x=THREE.MathUtils.clamp(camera.position.x,-670,670)
      camera.position.z=THREE.MathUtils.clamp(camera.position.z,-670,670)
    }
  }
  function draw(dt=0,move,instant=false){
    resize()
    movement(move,Math.min(dt,.125))
    const near=s.mode==='walk' ? .091 : Math.max(.11,Math.min(22,(camera.position.y-36)*.36))
    if(Math.abs(camera.near-near)>.002){camera.near=near;camera.updateProjectionMatrix()}
    climate(s,dt,instant)
    camera.updateMatrixWorld()
    const frame=sky.update(s,dt)
    campus.update(camera,s,frame)
    grove.update(camera,s.time,s.wind,s.wet)
    if(photograph)photograph(s,frame)
    else renderer.render(scene,camera)
  }
  // One short, numeric camera record is carried only through a quality switch.
  function positionData(){
    const n=s.mode==='orbit'?[...target.toArray(),spherical.radius,spherical.phi,spherical.theta]:
      [...camera.position.toArray(),camera.rotation.x,camera.rotation.y]
    return [s.mode,...n.map(v=>v.toFixed(5))].join(',')
  }
  function restorePosition(data){
    const [key,...values]=data.split(','),n=values.map(Number)
    if(!n.every(v=>Number.isFinite(v)&&Math.abs(v)<1e5))return
    if(key==='orbit'&&n.length===6){
      if(Math.abs(n[0])>205||Math.abs(n[2])>183||n[3]<.1||n[3]>650||n[4]<0||n[4]>1.56)return
      target.fromArray(n);spherical.set(n[3],n[4],n[5]);s.mode='orbit'
      frameOrbit()
    }else if((key==='walk'||key==='fly')&&n.length===5){
      if(Math.abs(n[0])>670||Math.abs(n[2])>670||n[1]<-80||n[1]>600)return
      s.mode=key
      camera.position.fromArray(n)
      camera.rotation.set(n[3],n[4],0,'YXZ')
      if(key==='walk'&&!walker.teleport(camera.position))visit(s.stop||'Island')
    }
    projection()
  }
  climate(s,0,true)
  resize(true)
  mode('orbit')
  if(settings.stop)visit(settings.stop)
  return {entries,s,scene,camera,renderer,campus,grove,sky,walker,draw,mode,visit,look,zoom,resize,positionData,restorePosition}
}
