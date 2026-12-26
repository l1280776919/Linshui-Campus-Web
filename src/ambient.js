import {bytes} from './files.js'
import {MathUtils} from 'three'

export function ambience(world) {
  let ctx,pending,listening=false,last=-1
  const bank={}
  async function layer(id) {
    const encoded=await bytes('sound/'+id+'.mp3')
    const buffer=await ctx.decodeAudioData(encoded.buffer)
    const node=ctx.createBufferSource(), gain=ctx.createGain(), filter=ctx.createBiquadFilter()
    node.buffer=buffer
    node.loop=true
    gain.gain.value=0
    filter.type='lowpass'
    filter.frequency.value=16000
    node.connect(filter).connect(gain).connect(ctx.destination)
    node.start()
    bank[id]={node,gain,filter}
  }
  function tune(id,amount,hz,rate=1){
    const fx=bank[id]
    if(!fx)return
    const t=ctx.currentTime
    fx.gain.gain.setTargetAtTime(amount,t,.27)
    fx.filter.frequency.setTargetAtTime(hz,t,.25)
    fx.node.playbackRate.setTargetAtTime(rate,t,.315)
  }
  async function toggle() {
    if(!ctx)ctx=new AudioContext()
    listening=!listening
    if(!listening)await ctx.suspend()
    else {
      await ctx.resume()
      pending??=Promise.all(['Trees','Fans','Courtyard'].map(layer))
      try {await pending}
      catch(e){listening=false;await ctx.suspend();throw e}
      last=-1
    }
    return listening
  }
  function update() {
    if(!listening || ctx.state!=='running')return
    const {s,sky,camera,campus}=world
    if(s.time-last<.085)return
    last=s.time
    const {x,y,z}=camera.position
    const inside=sky.roofAt(x,z)>y+.2
    const nearGround=1-MathUtils.smoothstep(y,25,185)*.78
    const active=MathUtils.smoothstep(s.minutes,355,378)*(1-MathUtils.smoothstep(s.minutes,1310,1340))
    let breeze=0
    if(inside && active){
      for(const [fx,fy,fz] of campus.fans){
        const vert=fy-y
        if(vert<.2||vert>3.6)continue
        const d=Math.hypot((x-fx)*.86,z-fz)
        breeze=Math.max(breeze,1-MathUtils.smoothstep(d,2.96,5.67))
      }
    }
    const birds=MathUtils.smoothstep(s.minutes,305,395)*(1-MathUtils.smoothstep(s.minutes,1110,1210))
    tune('Trees',(.065+.34*birds)*(inside?.35:1)*nearGround*(1-.94*s.rain),inside?1830:17300)
    tune('Fans',.33*breeze*active,8100)
    tune('Courtyard',(inside?.29:.69)*Math.sqrt(s.rain)*nearGround,inside?1330:14800,.827+.19*s.rain)
  }
  document.addEventListener('visibilitychange',()=>{
    if(listening)(document.hidden?ctx.suspend():ctx.resume()).catch(()=>{})
  })
  return {toggle,update,get enabled(){return listening}}
}
