import * as THREE from 'three'

// Screen-space diffuse occlusion. Reconstruct a camera-space normal from
// the better of the two one-sided slopes on each axis. This keeps the black
// silhouette of a desk from leaking out onto the view through a window.
// Positions, depth bias and neighbourhood radii are all in metres.
const vertexShader=`
  varying vec2 st;
  void main(){
    st=position.xy*.5+.5;
    gl_Position=vec4(position.xy,0.,1.);
  }
`
const shared=`
  varying vec2 st;
  uniform sampler2D zImage;
  uniform vec2 inverseSize;
  uniform vec2 focal;
  uniform vec2 clipping;
  float eyeDepth(vec2 q){
    float z=textureLod(zImage,q,0.).r;
    return clipping.x*clipping.y/(clipping.y-z*(clipping.y-clipping.x));
  }
  vec3 pointAt(vec2 q){
    return eyeDepth(q)*vec3((2.*q-1.)*focal,-1.);
  }
`
const obscurance=shared+`
  float residue(vec2 p){
    return fract(52.982*fract(dot(p,vec2(.06711056,.00583715))));
  }
  void main(){
    vec3 c=pointAt(st);
    float dist=-c.z;
    if(dist>850.){gl_FragColor=vec4(1.);return;}
    vec3 dx=pointAt(st+vec2(inverseSize.x,0.))-c;
    vec3 dx2=c-pointAt(st-vec2(inverseSize.x,0.));
    vec3 dy=pointAt(st+vec2(0.,inverseSize.y))-c;
    vec3 dy2=c-pointAt(st-vec2(0.,inverseSize.y));
    vec3 normal=normalize(cross(abs(dx.z)<abs(dx2.z)?dx:dx2,abs(dy.z)<abs(dy2.z)?dy:dy2));
    float random=residue(gl_FragCoord.xy);
    float phi=random*6.2831853;
    vec2 spin=vec2(cos(phi),sin(phi));
    mat2 golden=mat2(-.73737,.67549,-.67549,-.73737);
    float metrePerPixel=2.*focal.y*inverseSize.y*dist;
    float radius=.57+.031*min(dist,300.);
    float count=0.;
    float amplitude=0.;
    for(int i=0;i<20;i++){
      float f=(float(i)+random)/20.;
      float pixels=2.+min(104.,radius/metrePerPixel)*f*f;
      vec2 p=st+floor(spin*pixels+.5)*inverseSize;
      vec3 delta=pointAt(p)-c;
      float r2=dot(delta,delta);
      float angle=dot(normal,delta)*inversesqrt(r2+1.e-6);
      float expected=metrePerPixel*pixels;
      // Fade unrelated depth layers and reject samples across an opening.
      float drop=1.-smoothstep(radius*.4,radius*1.3,sqrt(r2));
      float stable=smoothstep(.16,.79,expected/sqrt(r2+.0000001));
      float bias=.064+.11/pixels;
      float weight=mix(1.,.75,f);
      amplitude+=max(0.,angle-bias)*drop*(.52+.48*stable)*weight;
      count+=weight;
      spin=golden*spin;
    }
    float factor=exp2(-5.35*amplitude/count);
    gl_FragColor=vec4(clamp(factor,.27,1.),0.,0.,1.);
  }
`
const develop=shared+`
  uniform sampler2D plate;
  uniform sampler2D edge;
  uniform vec3 skyUp;
  uniform float wetness;
  uniform float rain;
  uniform float phase;
  // Reflect the actual buildings, goal posts and lamps visible in the frame.
  // The material pass stores wet ground coverage in the otherwise opaque alpha.
  vec3 reflectStreet(vec3 color,float water,float z){
    vec3 eye=vec3((st*2.-1.)*focal,-1.);
    vec3 p=eye*z;
    vec3 w=normalize(eye);
    if(dot(w,skyUp)>-.026)return color;
    float grain=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    vec2 ripples=vec2(sin(64.*p.x+52.*p.y+11.3*phase),cos(25.*p.z+8.2*phase));
    vec3 n=normalize(skyUp+vec3(ripples*(.010*rain),0.)+vec3(.011,-.005,.013)*(grain-.5));
    vec3 ray=reflect(w,n);
    vec3 base=p+skyUp*(.021+z*.001);
    float t=.09+grain*.067;
    float previous=0.;
    float weight=0.;
    vec2 hit=st;
    for(int i=0;i<25;i++){
      vec3 point=base+ray*t;
      if(point.z>-.2 || t>64.)break;
      vec2 uv=point.xy/(-point.z*focal)*.5+.5;
      if(any(lessThan(uv,vec2(.005)))||any(greaterThan(uv,vec2(.995))))break;
      float depth=eyeDepth(uv);
      float gap=-point.z-depth;
      if(gap>0. && gap<.18+.24*t){
        float lo=previous,hi=t;
        for(int j=0;j<4;j++){
           float mid=.5*(lo+hi);
           vec3 q=base+ray*mid;
           vec2 sampleAt=q.xy/(-q.z*focal)*.5+.5;
           if(-q.z>eyeDepth(sampleAt))hi=mid;else lo=mid;
        }
        vec3 q=base+ray*hi;
        hit=q.xy/(-q.z*focal)*.5+.5;
        float diff=abs(-q.z-eyeDepth(hit));
        float margin=min(min(hit.x,1.-hit.x),min(hit.y,1.-hit.y));
        weight=(1.-smoothstep(.08,.29+.032*t,diff))*smoothstep(.007,.07,margin);
        weight*=smoothstep(.1,.41,hi)*(1.-smoothstep(34.,64.,t));
        break;
      }
      previous=t;
      t=t*1.173+.23;
    }
    if(weight<.004)return color;
    vec2 blur=inverseSize*(.89+1.21*rain);
    vec3 tint=textureLod(plate,hit,0.).rgb*2.;
    tint+=textureLod(plate,hit+vec2(blur.x,0.),0.).rgb+textureLod(plate,hit-vec2(blur.x,0.),0.).rgb;
    tint+=textureLod(plate,hit+vec2(0.,blur.y),0.).rgb+textureLod(plate,hit-vec2(0.,blur.y),0.).rgb;
    float glancing=pow(max(0.,1.+dot(skyUp,w)),2.);
    return mix(color,min(tint/6.,vec3(2.8)),water*weight*(.135+.32*glancing));
  }
  uniform float covered;
  void main(){
    vec4 raw=texture2D(plate,st);
    vec3 color=raw.rgb;
    float z=eyeDepth(st);
    if(z<850.){
      float sum=0.,wt=0.;
      for(int j=-1;j<=1;j++){
        for(int i=-1;i<=1;i++){
          vec2 p=st+inverseSize*vec2(float(i),float(j))*1.43;
          float dd=abs(eyeDepth(p)-z);
          float range=.008+z*.005;
          float w=(1.-smoothstep(range,range*2.9,dd))*(i==0&&j==0?1.43:1.);
          sum+=textureLod(edge,p,0.).r*w;
          wt+=w;
        }
      }
      float ao=sum/max(wt,.001);
      vec3 attenuation=mix(vec3(.053,.071,.099),vec3(1.),pow(ao,1.18));
      color*=attenuation;
      if(wetness>.04 && raw.a<.97 && z<53.)color=reflectStreet(color,1.-raw.a,z);
    }
    vec2 v=st*2.-1.;
    float vignette=1.-.13*pow(.5*dot(v,v),1.4);
    float lum=dot(color,vec3(.2126,.7152,.0722));
    color=mix(vec3(lum),color,.923);
    color*=mix(vec3(1.025,1.009,.998),vec3(.98,1.,1.024),covered*.62);
    color*=vignette;
    gl_FragColor=vec4(max(color,.0),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    float noise=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
    gl_FragColor.rgb+=noise/255.;
  }
`
export function makeCameraPass(renderer,scene,camera,high) {
  if(!high || !renderer.extensions.has('EXT_color_buffer_float'))return null
  const depthTexture=new THREE.DepthTexture(4,4,THREE.UnsignedIntType)
  const target=new THREE.WebGLRenderTarget(4,4,{
    type:THREE.HalfFloatType,depthTexture,samples:Math.min(4,renderer.capabilities.maxSamples)
  })
  const contact=new THREE.WebGLRenderTarget(4,4,{format:THREE.RedFormat,depthBuffer:false})
  const uniforms={
    zImage:{value:depthTexture},plate:{value:target.texture},edge:{value:contact.texture},
    focal:{value:new THREE.Vector2()},clipping:{value:new THREE.Vector2()},
    inverseSize:{value:new THREE.Vector2()},skyUp:{value:new THREE.Vector3()},wetness:{value:0},rain:{value:0},phase:{value:0},covered:{value:0}
  }
  const tri=new THREE.BufferGeometry()
  tri.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0,3,-1,0,-1,3,0],3))
  const stage=new THREE.Scene(), flat=new THREE.OrthographicCamera(-1,1,1,-1,0,1)
  function material(fragmentShader){
    return new THREE.ShaderMaterial({vertexShader,fragmentShader,uniforms,depthWrite:false,depthTest:false})
  }
  const ao=material(obscurance),film=material(develop)
  const screen=new THREE.Mesh(tri,ao)
  screen.frustumCulled=false
  stage.add(screen)
  renderer.info.autoReset=false
  return (s,sky)=>{
    const {width,height}=renderer.domElement
    if(target.width!==width || target.height!==height){
      target.setSize(width,height)
      contact.setSize(width,height)
      uniforms.inverseSize.value.set(1/width,1/height)
    }
    uniforms.focal.value.set(1/camera.projectionMatrix.elements[0],1/camera.projectionMatrix.elements[5])
    uniforms.clipping.value.set(camera.near,camera.far)
    uniforms.skyUp.value.set(0,1,0).transformDirection(camera.matrixWorldInverse)
    uniforms.wetness.value=s.wet
    uniforms.rain.value=s.rain
    uniforms.phase.value=s.time
    uniforms.covered.value=s.cloud
    renderer.info.reset()
    // Render everything in scene-linear light and apply ACES just once.
    scene.fog.color.copy(sky.horizon)
    renderer.setRenderTarget(target)
    renderer.render(scene,camera)
    renderer.setRenderTarget(contact)
    screen.material=ao
    renderer.render(stage,flat)
    renderer.setRenderTarget(null)
    screen.material=film
    renderer.render(stage,flat)
  }
}
