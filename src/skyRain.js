// GPU precipitation. The spatial seed belongs to a point of impact, not to
// the camera. Translating the eye wraps only distant, already faded drops.
import * as THREE from 'three';
import { unzlibSync } from 'three/addons/libs/fflate.module.js';

const SITE_SIZE = 2048;
const MISSING = -32768;

export function decodeRoofs(payload) {
  const bytes = unzlibSync(payload);
  if (bytes.byteLength !== SITE_SIZE * SITE_SIZE * 2) {
    throw new Error('Invalid Linshui roof coverage field');
  }
  const values = new Int16Array(bytes.buffer,bytes.byteOffset,bytes.byteLength/2);
  if (new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) {
    const view = new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    for(let i=0;i<values.length;++i) values[i]=view.getInt16(i*2,true);
  }
  return values;
}

// glTF horizontal XZ coordinates. CPU mirror for inspection and camera audio.
export function coverHeight(grid,x,z) {
  const col=Math.floor((x+280)*4), row=Math.floor((200-z)*4);
  if(col<0||row<0||col>=SITE_SIZE||row>=SITE_SIZE) return null;
  const cm=grid[row*SITE_SIZE+col];
  return cm===MISSING ? null : cm*.01;
}

function heightTexture(grid) {
  const map=new THREE.DataTexture(grid,SITE_SIZE,SITE_SIZE,THREE.RedIntegerFormat,THREE.ShortType);
  map.name='Linshui / Roofs in cm';
  map.internalFormat='R16I';
  map.magFilter=map.minFilter=THREE.NearestFilter;
  map.unpackAlignment=1;
  map.generateMipmaps=false;
  map.flipY=false;
  map.needsUpdate=true;
  return map;
}

const commonVertex = /* glsl */ `
  precision highp isampler2D;
  uniform isampler2D roofs;
  uniform vec3 weather;
  uniform vec3 phases;
  uniform vec4 motion; // seconds, down travel, wind slope, range
  uniform float aperture; // approximate 1.0 physical pixel in view space at 1m
  attribute vec4 seed;
  varying vec2 vUv;
  varying vec3 vLight;
  varying float vFade;

  float ground(vec2 p) {
    ivec2 cell=ivec2(floor(vec2(p.x+280.,200.-p.y)*4.));
    if(any(lessThan(cell,ivec2(0))) || any(greaterThanEqual(cell,ivec2(2048)))) return -327.68;
    return float(texelFetch(roofs,cell,0).r)*.01;
  }

  vec2 wrapAround(vec2 anchor,float width) {
    // Same point before and after traversing an adjacent grid cell.
    return anchor+width*floor((cameraPosition.xz-anchor)/width+.5);
  }

  vec3 scatter(vec3 p,float day) {
    vec3 light=mix(vec3(.114,.171,.248),vec3(.641,.757,.889),day);
    // Street luminaires along the surveyed east gate and avenue.
    if(day<.95 || weather.y>.64) {
      float a=clamp(round((p.x-120.6)/18.94),0.,2.);
      float cX=120.6+a*18.94;
      float y=20.+(cX-108.)/12.;
      float lateral=abs(p.z+y)-4.63;
      vec2 d=vec2(p.x-cX,lateral);
      float entry=max(0.,1.-dot(d,d)*.019)*smoothstep(0.,1.,p.y)*(1.-smoothstep(8.,12.,p.y));
      float drift=abs(p.x+110.045)-9.935;
      float run=min(min(abs(p.z+35.6),abs(p.z+56.35)),abs(p.z+71.72));
      float avenue=max(0.,1.-.036*(drift*drift+run*run))*(1.-smoothstep(7.,10.,p.y));
      float glow=max(avenue*avenue,entry*entry);
      light+=vec3(.917,.501,.183)*glow*(1.-day+weather.y*.21);
    }
    return light;
  }
`;

const rainVertex=commonVertex+/* glsl */ `
  void main() {
    gl_Position=vec4(2.,2.,2.,1.);
    vUv=position.xy;
    vFade=0.;
    vLight=vec3(0.);
    float amount=weather.y;
    float range=motion.w;
    vec2 landing=wrapAround((seed.xy-.5)*(2.*range),2.*range);
    vec2 delta=landing-cameraPosition.xz;
    if(dot(delta,delta)>range*range) return;
    float floorHeight=ground(landing);
    if(floorHeight<-300.) {
      // Free airborne rain above the cloud bank. Never form a splash in space.
      if(cameraPosition.y<38.) return;
      floorHeight=-34.;
    }
    if(floorHeight>cameraPosition.y+17.2) return;
    float fine=seed.z;
    float travel=mix(22.7,35.4,fract(fine*21.713));
    float low=max(floorHeight,cameraPosition.y-14.3);
    float phase=travel*seed.w-motion.y-motion.x*(1.96*fine);
    float y=phase+travel*ceil((low-phase)/travel);
    if(y>cameraPosition.y+17.2) return;
    float height=y-floorHeight;
    float lean=motion.z*(.817+.391*fine);
    vec2 tilt=vec2(-lean,.36*lean);
    vec2 w=landing+min(17.3,height)*tilt;
    vec3 world=vec3(w.x,y,w.y);
    vec3 diff=world-cameraPosition;
    float dist=length(diff);
    if(dist<.74 || dist>range) return;
    vec4 viewCenter=viewMatrix*vec4(world,1.);
    if(viewCenter.z>-.22) return;
    float speed=4.55+2.73*amount+1.96*fine;
    float lengthHalf=min(.939*height,speed*(.0093+.0054*fine));
    if(lengthHalf<.003) return;
    // Test the wind-displaced body and lower endpoint too, so diagonal rain
    // cannot float through the wall above a low outdoor landing.
    if(ground(w)>y-.014 || ground(w-lengthHalf*tilt)>y-lengthHalf-.007) return;
    vec3 up=vec3(tilt.x,1.,tilt.y);
    vec3 side=cross(diff,up);
    float sz=length(side);
    if(sz<.001) return;
    float radius=clamp(.00041+dist*max(.000537,.507*aperture),.00097,.0206)*(.85+.29*fine);
    world+=position.x*(radius/sz)*side+position.y*lengthHalf*up;
    float fade=smoothstep(.74,2.13,dist)*(1.-smoothstep(.66*range,range,dist));
    float sharpness=.38+.62*smoothstep(1.4,6.33,dist);
    vFade=(.131+.243*fine)*(.623+.457*amount)*fade*sharpness*min(1.,amount*6.4);
    vLight=scatter(world,phases.x);
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
    #include <logdepthbuf_vertex>
  }
`;

const splashVertex=commonVertex+/* glsl */ `
  varying float vAge;
  void main() {
    gl_Position=vec4(2.,2.,2.,1.);
    vUv=position.xy;
    vAge=0.;
    vFade=0.;
    vLight=vec3(0.);
    float frequency=1.11+seed.z*1.60;
    float cycle=motion.x*frequency+seed.w;
    float t=fract(cycle);
    if(t>.461) return;
    vec2 shift=fract(seed.xy+floor(cycle)*vec2(.43197,.15343));
    vec2 hit=wrapAround((shift-.5)*27.8,27.8);
    float g=ground(hit);
    if(g<-300. || g>cameraPosition.y-.09 || g<cameraPosition.y-11.) return;
    vec3 center=vec3(hit.x,g+.006,hit.y);
    float dist=distance(center,cameraPosition);
    if(dist>13.65 || dist<.51) return;
    float fade=(1.-smoothstep(8.3,13.63,dist))*min(1.,weather.y*5.3);
    if(fade<.001) return;
    float age=t/frequency;
    vAge=t/.461;
    vLight=scatter(center,phases.x);
    vFade=fade*pow(1.-vAge,1.43);
    vec3 world;
    #ifdef SECONDARY
      // Ballistic secondary drops at the actual contact, in metres/seconds.
      float speed=.34+.53*fract(seed.w*37.1);
      float altitude=age*(speed-4.905*age);
      if(altitude<.002 || weather.y<.23) return;
      float theta=seed.z*317.+floor(cycle);
      vec2 v=vec2(cos(theta),sin(theta))*(.24+.33*seed.w);
      world=center+vec3(age*v.x,altitude,age*v.y);
      vec3 right=vec3(viewMatrix[0].x,viewMatrix[1].x,viewMatrix[2].x);
      world+=right*position.x*.004+vec3(0.,.008*position.y,0.);
      vFade*=.54*smoothstep(.22,.61,weather.y);
    #else
      float r=.009+age*(.286+.135*seed.z);
      vec2 q=hit+position.xy*r;
      float height=ground(q);
      if(abs(height-g)>.068) height=g;
      world=vec3(q.x,height+.008,q.y);
      vFade*=.414;
    #endif
    gl_Position=projectionMatrix*viewMatrix*vec4(world,1.);
    #include <logdepthbuf_vertex>
  }
`;

const waterFragment=/* glsl */ `
  #include <logdepthbuf_pars_fragment>
  varying vec2 vUv;
  varying vec3 vLight;
  varying float vFade;
  #ifdef RING
    varying float vAge;
  #endif
  void main() {
    #include <logdepthbuf_fragment>
    float alpha=vFade;
    #ifdef RING
      float d=length(vUv);
      float edge=max(.052,min(.21,fwidth(d)));
      float crest=1.-smoothstep(0.,.052+edge,abs(d-.756));
      float inner=1.-smoothstep(.014,.071+edge,abs(d-.378));
      alpha*=crest+.36*inner*(1.-vAge);
    #else
      alpha*=(1.-smoothstep(.027,1.,abs(vUv.x)))*(1.-smoothstep(.12,1.,abs(vUv.y)));
    #endif
    if(alpha<.0035) discard;
    gl_FragColor=vec4(vLight,alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

function buildSheet(kind, seeds, uniforms) {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position',new THREE.Float32BufferAttribute([
    -1,-1,0, 1,-1,0, 1,1,0, -1,1,0
  ],3));
  geometry.setAttribute('seed',new THREE.InstancedBufferAttribute(seeds,4));
  geometry.setIndex([0,1,2,0,2,3]);
  geometry.instanceCount=0;
  const material=new THREE.ShaderMaterial({
    name:'Linshui / '+kind, uniforms,
    transparent:true, depthTest:true, depthWrite:false, fog:false,
    blending:THREE.NormalBlending, side:THREE.DoubleSide, forceSinglePass:true,
    defines:kind==='Drops' ? {} : (kind==='Ripples' ? {RING:1} : {SECONDARY:1}),
    vertexShader:'#include <common>\n#include <logdepthbuf_pars_vertex>\n'+
                 (kind==='Drops' ? rainVertex : splashVertex),
    fragmentShader:waterFragment
  });
  const mesh=new THREE.Mesh(geometry,material);
  mesh.name='Linshui / '+kind;
  mesh.frustumCulled=false;
  mesh.visible=false;
  mesh.renderOrder=41;
  mesh.raycast=()=>{};
  return mesh;
}

function anchors(count,seed) {
  // Stable prefix sampling keeps the same population when rain intensifies.
  const data=new Float32Array(count*4);
  let word=seed>>>0;
  for(let i=0;i<data.length;++i) {
    word=(Math.imul(word,1664525)+1013904223)>>>0;
    data[i]=(word>>>8)/16777216;
  }
  return data;
}

export function createRain(scene,renderer,camera,payload,high,frame) {
  const grid=decodeRoofs(payload);
  const roofs=heightTexture(grid);
  const range=high?32:23;
  const maxDrops=high?23040:7200, maxRings=high?826:295;
  const motion=new THREE.Vector4(0,0,.041,range);
  const uniforms={roofs:{value:roofs},weather:{value:frame.weather},
                  phases:{value:frame.phases},motion:{value:motion},aperture:{value:.0014}};
  const hits=anchors(maxRings,7413);
  const drops=buildSheet('Drops',anchors(maxDrops,57378),uniforms);
  const rings=buildSheet('Ripples',hits,uniforms);
  const jets=high ? buildSheet('Droplets',hits,uniforms) : null;
  const sheets=jets?[drops,rings,jets]:[drops,rings];
  scene.add(...sheets);
  let travel=0, seconds=0, active=false;

  function update(dt,wind) {
    const rain=frame.weather.y;
    const now=rain>=.006;
    if(now!==active) {
      for(const m of sheets) m.visible=now;
      active=now;
    }
    if(!active) return;
    seconds+=dt;
    travel+=dt*(4.55+2.73*rain);
    const tilt=.031+.055*wind+.107*rain+.018*Math.sin(seconds*.74)+.008*Math.cos(seconds*.39);
    motion.set(seconds,travel,tilt,range);
    const height=renderer.domElement?.height || 900;
    uniforms.aperture.value=2/(height*Math.max(.2,camera.projectionMatrix.elements[5]));
    drops.geometry.instanceCount=Math.ceil(maxDrops*(.073+.927*rain));
    rings.geometry.instanceCount=Math.ceil(maxRings*rain);
    if(jets) {
      jets.visible=rain>.23;
      jets.geometry.instanceCount=rings.geometry.instanceCount;
    }
  }

  return {
    update,
    roofAt:(x,z)=>coverHeight(grid,x,z),
    dispose() {
      for(const m of sheets) {
        m.removeFromParent();
        m.geometry.dispose();
        m.material.dispose();
      }
      roofs.dispose();
    }
  };
}
