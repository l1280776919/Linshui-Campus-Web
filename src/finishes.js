import * as THREE from 'three'
import {bytes,texture,json} from './files.js'

// Atlas index, repeat per metre, pigment contrast, surface roughness, metal,
// relief, joint spacing U/V, width and contact-mask channel.
const styles={
  Turf:[9,.5,.74,.95,0,.83], Stone:[7,.51,.51,.84,0,.72],
  Ceramic:[15,.43,.16,.61,0,.27], Metal:[3,1,.31,.4,.43,.36],
  Inside:[6,.8,.24,.89], Glass:[-1,1,0,.19,.1], Pane:[-1,1,0,.12,.18],
  Track:[12,1.1,.80,.87,0,.66], Pitch:[9,1.1,.49,.89,0,.76],
  Plaster:[6,.88,.36,.85,0,.64], Roof:[7,.36,.6,.80,0,.59],
  Granite:[11,.59,.59,.72,0,.65], Leaf:[9,1,.33,.8],
  Paving:[13,.5,.61,.82,0,.74], Asphalt:[8,.55,.85,.89,0,.8],
  Rock:[14,.45,.74,.88,0,.91], Court:[12,1,.53,.81,0,.88],
  Shale:[14,.4,.77,.87,0,.83], Bark:[14,.52,.8,.8], Grain:[6,1,.36,.75],
  Fine:[6,2,.2,.73], Light:[-1,1,0,.31], Square:[10,.63,.74,.74,0,.78],
  Powder:[3,1.13,.164,.606,.022,.25], Maple:[1,1,1.76,.559,0,.67],
  Motto:[-1,1,0,.68], Lime:[6,.89,.195,.806,0,.268,0,0,0,3],
  ShortBrick:[6,.933,.213,.61,0,.32,.195,.057,.00148,3],
  SmallTile:[6,1.07,.15,.54,0,.22,.1,.1,.00136,3],
  Terrazzo:[0,1.47,1.07,.571,0,.58,.92,.92,.0025],
  Tin:[3,1.83,.181,.424,.54,.27],Pebble:[0,1.8,1.31,.78,0,.74],
  Tile:[6,1.2,.16,.511,0,.24,.3,.3,.0019,3],
  Drape:[2,3.69,.96,.89,0,.65],Linen:[2,3.69,.97,.86,0,.72],
  Matte:[6,1.8,.16,.77],Roofsheet:[5,.5,.56,.65,.21,.74],
  Index:[-1,1,0,.67],DeskIndex:[-1,1,0,.69,0,0,0,0,0,1],Lampbox:[-1,1,0,.39],
  Ink:[6,1.13,.12,.55],Binding:[-1,1,0,.63], DeskMaple:[1,1,1.8,.56,0,.57,0,0,0,1],
  Rotor:[3,1,.16,.49,.09], ShadeTerrazzo:[0,1.47,1.13,.57,0,.59,.92,.92,.0025,2],
  Steel:[3,1.56,.47,.4,.61,.49],FlatRoof:[7,.29,.48,.83,0,.56,3,3,.012,3],
  Slab:[7,.5,.29,.69,0,.39,.6,.6,.0032,3],FlowerLinen:[2,3.69,.48,.86,0,.44],
  DeskSteel:[3,1.56,.62,.4,.58,.57,0,0,0,1],Fleck:[4,.25,.53,.52,0,.35],
  ShadeFleck:[4,.25,.53,.52,0,.35,0,0,0,2],ShadeTile:[6,1.2,.14,.49,0,.24,.3,.3,.0019,2],
  Glaze:[6,21,.04,.25],Meal:[-1,1,0,.47],Broth:[-1,1,0,.18],StirFry:[6,32,.21,.35],
  NorthLoam:[9,.39,.9,.86,0,.84], Evergreen:[9,.6,.49,.88,0,.56]
}
const U=value=>({value})
function table(roles,meta) {
  const data=new Float32Array(roles.length*16)
  roles.forEach((key,i)=>{
    const prop=meta.props.findIndex(t=>t.key===key)
    const [sheet=-1,zoom=1,detail=0,rough=.73,m=0,bump=.32,dx=0,dy=0,w=0,ao=0]=styles[key]||[]
    const color=sheet>=0?meta.means[sheet]:meta.props[prop]?.m??[1,1,1]
    data.set([sheet,zoom,detail,rough,m,bump,prop,ao,dx,dy,w,0,...color,1],i*16)
  })
  const t=new THREE.DataTexture(data,4,roles.length,THREE.RGBAFormat,THREE.FloatType)
  t.needsUpdate=true
  return t
}
const vertexPars=`
attribute vec2 surface;
attribute vec2 visibilityUV;
varying vec3 campusP;
varying vec2 texUV;
varying vec2 maskUV;
flat varying int pigment;
uniform float seconds;
uniform float airMotion;
uniform float rotorTime;
uniform vec3 hands;
mat2 turn2(float r){return mat2(cos(r),sin(r),-sin(r),cos(r));}
`
const geometry=`
  pigment=int(surface.x+.5);
  texUV=uv;
  maskUV=visibilityUV;
  vec3 slide=vec3(0.);
  if(pigment==idRotor){
    float k=floor(uv.x*.5+.5);
    vec2 p=vec2(uv.x-2.*k,uv.y);
    mat2 rotation=turn2(rotorTime*(1.+.013*k)+k*2.19);
    slide.xz=rotation*p-p;
    objectNormal.xz=rotation*objectNormal.xz;
  }else if(pigment==idDrape){
    float u=smoothstep(.15,2.87,uv.y);
    float beat=.681*sin(seconds*1.62+uv.x*.58+uv.y*1.37)+.26*sin(seconds*2.17+uv.x*2.21);
    slide.xz=vec2(.0036*sin(.884*seconds+uv.x*2.),.0126-.0133*beat)*u*(.418+.925*airMotion);
  }else if(pigment==idModelClock0){
    vec2 p=position.xy-vec2(0.,.160245);
    slide.xy=turn2(-dot(hands,color))*p-p;
  }
`
const fragmentPars=`
varying vec3 campusP;
varying vec2 texUV;
varying vec2 maskUV;
flat varying int pigment;
uniform sampler2D surfaceTable, finishMap, microMap, propsMap, typeMap, booksMap, maskMap, courtMap;
uniform highp sampler3D lightField, streetField;
uniform float outsidePower;
uniform vec3 airColor;
uniform float damp, downpour, seconds, nocturnal, lightsOn;
vec3 lines(vec3 tint,vec2 coord,bool football){
  vec2 p=abs(coord);
  float px=clamp(max(length(dFdx(p)),length(dFdy(p))),.02,1.05);
  if(football){
    vec2 ext=p-vec2(48.5,31.4);
    float d=abs(max(ext.x,ext.y));
    d=min(d,max(p.x,ext.y));
    d=min(d,abs(length(p)-9.13));
    vec2 big=abs(p-vec2(40.25,0))-vec2(8.25,20.16);
    vec2 small=abs(p-vec2(45.75,0))-vec2(2.75,9.16);
    d=min(d,min(abs(max(big.x,big.y)),abs(max(small.x,small.y))));
    float r=length(p-vec2(37.5,0));
    d=min(d,max(abs(r-9.1),p.x-32.0));
    d=min(d,r-.09);
    d=min(d,length(p)-.1);
    float coverage=(1.-smoothstep(.0,.076+.64*px,d))*min(1.,.196/px);
    float mow=.965+.042*sin(p.x*.637);
    return mix(tint*vec3(.65,.69,.74)*mow,vec3(.84,.83,.72),coverage);
  }
  float r=length(vec2(max(p.x-46.2,0.),p.y));
  float d=abs(r-34.15-1.22*clamp(round((r-34.15)/1.22),0.,8.));
  float coverage=(1.-smoothstep(.0,.047+.59*px,d))*min(1.,.141/px);
  return mix(tint,vec3(.84,.78,.65),coverage);
}
float grout(vec2 p,vec2 widths){
  vec2 h=max(vec2(.0003), fwidth(p));
  vec2 edge=abs(fract(p+.5)-.5);
  vec2 t=(1.-smoothstep(widths*.45,widths*1.325+h*.39,edge))*clamp(widths*2.35/h,0.,1.);
  float grain=fract(sin(dot(floor(p),vec2(37.1,41.7)))*194.64);
  return 1.-.389*max(t.x,t.y)-.079*mix(.5,grain,min(1.,.748/max(h.x,h.y)));
}
vec4 sheet(sampler2D tex,vec2 p,float i,float tiles,float margin){
  vec2 cell=vec2(mod(i,tiles),floor(i/tiles));
  vec2 x=dFdx(p),y=dFdy(p);
  // Keep the footprint of every mip level inside its own tile, including
  // elongated footprints on roads and running lanes at grazing angles.
  vec2 guard=clamp((abs(x)+abs(y))*.85+margin,vec2(margin),vec2(.235));
  vec2 st=(cell+clamp(fract(p),guard,1.-guard))/tiles;
  return textureGrad(tex,st,x/tiles,y/tiles);
}
vec4 properties(int k){return texelFetch(surfaceTable,ivec2(k,pigment),0);}
vec3 detailNormal(vec3 n,vec3 pos,vec2 p,vec2 delta){
  vec3 x=dFdx(pos),y=dFdy(pos);
  vec2 dx=dFdx(p),dy=dFdy(p);
  vec3 a=cross(y,n),b=cross(n,x);
  vec3 t=a*dx.x+b*dy.x;
  vec3 s=a*dx.y+b*dy.y;
  float inv=inversesqrt(max(1.e-11,max(dot(t,t),dot(s,s))));
  return normalize(n+(t*delta.x+s*delta.y)*inv);
}
`
const albedo=`
int id=pigment;
vec4 a=properties(0),b=properties(1),c=properties(2);
vec3 avg=properties(3).rgb;
vec3 pigmentColor=vColor.rgb;
vec2 perturb=vec2(0.);
float rough=a.w;
float metallic=b.x;
float interior=0.;
float lampPower=0.;
vec3 P=campusP;
if(a.x>=0.){
  vec2 coord=texUV*a.y;
  float footprint=max(length(dFdx(coord)),length(dFdy(coord)));
  float clarity=1.-smoothstep(.039,.245,footprint);
  vec3 grain=sheet(finishMap,coord,a.x,4.,.002).rgb;
  vec3 scan=mix(vec3(1.),clamp(grain/avg,.09,2.7),clarity);
  float contrast=dot(scan,vec3(.2126,.7152,.0722));
  pigmentColor*=max(vec3(.08),1.+a.z*(mix(vec3(contrast),scan,.26)-1.));
  rough+=clamp(.13*(1.-contrast),-.15,.17);
  #ifdef CAMPUS_NORMALS
    if(length(vViewPosition)<92.)
      perturb=(sheet(microMap,coord,a.x,4.,.003).rg*2.-1.)*b.y*clarity;
  #endif
  if(c.x>0.)pigmentColor*=grout(texUV/c.xy,vec2(c.z)/c.xy);
  if(id==idDeskMaple || id==idMaple){
     float x=coord.y*148.;
     float yr=.5+.5*sin(x+2.2*sin(.3*x)+.61*sin(coord.x*6.2+coord.y*4.1));
     float polish=.5+.5*sin(3.89*coord.x+1.723*sin(.55*x));
     pigmentColor*=vec3(.964,.936,.905)*(.91+.102*yr+.056*polish);
  }else if(id==idLinen || id==idDrape || id==idFlowerLinen){
     vec2 p=coord*vec2(.678,.59);
     vec2 weave=abs(fract(p+.5)-.5);
     float seam=1.-smoothstep(.006,.017+fwidth(p.y),weave.y);
     float thread=1.-smoothstep(.007,.024,abs(weave.x-.11*cos(p.y*6.283)));
     pigmentColor=mix(pigmentColor,pigmentColor*1.17+.028,(.21*seam+.53*thread)*saturate(.07/max(.002,fwidth(p.y))));
     if(id==idFlowerLinen){
       vec2 cell=coord*vec2(5.2,2.85);cell.x+=fract(floor(cell.y)*.5);
       vec2 leaf=fract(cell)-.5;
       float petal=.208+.107*cos(atan(leaf.y,leaf.x)*6.);
       float stroke=abs(length(leaf*vec2(.8,1.03))-petal);
       pigmentColor+=.165*(1.-smoothstep(.005,.032,stroke));
     }
  }else if(id==idPitch || id==idTrack) pigmentColor=lines(pigmentColor,P.xz,id==idPitch);
}else if(b.z>=0.){
  vec4 sampleColor=sheet(propsMap,texUV,b.z,5.,.002);
  if(sampleColor.a<.39) discard;
  pigmentColor=sampleColor.rgb*avg;
  if(id==idModelClock0)rough=.45;
}else if(id==idLampbox || id==idIndex || id==idDeskIndex){
  pigmentColor*=texture2D(typeMap,texUV).rgb;
  if(id==idLampbox)totalEmissiveRadiance+=pigmentColor*.74;
}else if(id==idBinding){
  pigmentColor=(.351+.649*pigmentColor)*texture2D(booksMap,texUV).rgb;
}else if(id==idMotto){
  float ink=sheet(propsMap,texUV,22.,5.,.0008).r;
  pigmentColor=mix(pigmentColor,vec3(.47,.024,.014),smoothstep(.14,.69,ink));
}else if(id==idMeal){
  pigmentColor=sheet(propsMap,texUV,21.,5.,.001).rgb;
  totalEmissiveRadiance+=pigmentColor*.39;
}
if(b.w>0. && max(maskUV.x,maskUV.y)>.0001){
  vec3 values=texture2D(maskMap,maskUV).rgb;
  float reach=b.w<1.5?values.r:(b.w<2.5?values.g:values.b);
  if(b.w>2.5)pigmentColor*=mix(.34,1.,pow(reach,1.24));
  else pigmentColor*=mix(.127,1.,pow(reach,1.52));
}
if(P.y<6.5 && P.y>-4.){
  vec3 court=texture2D(courtMap,(vec2(P.x,-P.z)+vec2(280.,200.))/512.).rgb;
  float shadow=1.-smoothstep(.11,.386,abs(P.y+4.-court.b*10.));
  pigmentColor*=1.-.724*court.r*shadow;
}
vec3 lampUVW=(P+vec3(192.,4.,192.))/vec3(384.,40.,288.);
if(P.y<36. && P.y>-.2 && lampUVW.z<1. && lampUVW.z>0. && lampUVW.x>0. && lampUVW.x<1.){
  vec2 recorded=texture(lightField,lampUVW).rg;
  lampPower=recorded.r*2.;
  interior=recorded.g;
}
if(id==idLight)totalEmissiveRadiance+=pigmentColor*mix(.45,3.4,lightsOn);
vec3 look=normalize(P-cameraPosition);
vec3 wN=inverseTransformDirection(normalize(vNormal),viewMatrix);
float facing=1.-abs(dot(wN,look));
vec3 reflectedDir=reflect(look,wN);
vec3 skyReflect=airColor*mix(.16,.92,smoothstep(-.22,.32,reflectedDir.y));
if(id==idGlass||id==idPane){
   float edge=pow(max(.0,facing),3.);
   float grain=.96+.035*sin(dot(reflectedDir,vec3(0.,64.,53.)));
   totalEmissiveRadiance+=skyReflect*(.095+.49*edge)*grain;
   pigmentColor*=id==idGlass?.82:.4;
   if(id==idPane)diffuseColor.a=clamp(.13+edge*.52+.12*downpour,.08,.72);
}else if(metallic>.04){
   totalEmissiveRadiance+=pigmentColor*skyReflect*(.15+.36*facing)*metallic;
}
bool outside=id==idTurf || id==idAsphalt || id==idGranite || id==idSquare || id==idPaving ||
     id==idPitch || id==idTrack || id==idRock || id==idFlatRoof || id==idRoof || id==idCourt || id==idRoofsheet;
float wetFilm=0.;
if(damp>.005 && outside){
  float film=smoothstep(.28,.95,abs(wN.y))*damp;
  float ripples=sin(P.x*137.+P.z*71.+seconds*17.)*sin(P.z*101.-seconds*22.);
  float pool=.68+.14*sin(P.z*.68+P.x*1.3)+.11*sin(P.x*.39-2.71*P.z)+.08*ripples*downpour;
  float puddle=film*smoothstep(.48,.911,pool);
  pigmentColor*=1.-.25*damp-.18*puddle;
  if(id!=idPitch && id!=idTurf){
    wetFilm=(.50*film+.50*puddle)*(.52+.48*smoothstep(.01,.77,facing))*(1.-.96*interior);
    rough=mix(rough,.165,film*(.43+.54*puddle));
    perturb*=1.-.67*puddle;
    totalEmissiveRadiance+=skyReflect*(.016+.247*pow(max(0.,facing),3.))*puddle;
  }
}
vec3 glow=vec3(1.,.853,.665)*(lampPower*.59+.037*interior)*lightsOn;
if(id==idGlass || id==idPane){
  float window=step(.55,fract(sin(dot(floor(P.xy*vec2(.237,.29)),vec2(4.5,67.6)))*784.13));
  glow+=vec3(.875,.515,.225)*window*nocturnal*smoothstep(30.,139.,length(vViewPosition))*.91*lightsOn;
}
if(outsidePower>.005 && P.y<36. && P.y>-.2 && lampUVW.x>0. && lampUVW.x<1. && lampUVW.z>0. && lampUVW.z<1.){
  vec2 rays=texture(streetField,lampUVW).rg*1.889;
  rays*=rays;
  vec3 lamps=vec3(1.,.637,.312)*rays.x*.435+vec3(.737,.844,1.)*rays.y*.371;
  glow+=lamps*outsidePower*(1.-.9*interior);
  if(outside && damp>.03)totalEmissiveRadiance+=lamps*.12*damp*outsidePower*(.23+.77*facing);
}
totalEmissiveRadiance+=pigmentColor*glow;
diffuseColor.rgb=clamp(pigmentColor,.001,1.);
`
function landscape(uniforms){
  return new THREE.ShaderMaterial({
    side:THREE.DoubleSide,vertexColors:true,uniforms,transparent:true,depthWrite:false,forceSinglePass:true,
    vertexShader:`
    varying vec3 pointW, plant, hillside;
    void main(){
      vec4 p=modelMatrix*instanceMatrix*vec4(position,1.);
      pointW=p.xyz;
      plant=color;
      hillside=normalize(mat3(modelMatrix*instanceMatrix)*normal);
      gl_Position=projectionMatrix*viewMatrix*p;
    }
    `,
    fragmentShader:`
    varying vec3 pointW, plant, hillside;
    uniform vec3 airColor, sunAxis;
    uniform float nocturnal, cloudiness, downpour;
    void main(){
      float d=max(1.,length(pointW.xz));
      vec3 ray=normalize(pointW-cameraPosition);
      float slope=max(0.,dot(normalize(hillside),sunAxis));
      float stream=sin(pointW.x*.024-pointW.z*.064)*sin(pointW.z*.109)*sin(pointW.x*.198+pointW.z*.116);
      vec3 terrain=plant*(.65+.93*slope)*(.958+.098*stream)*(1.-.938*nocturnal);
      float fall=exp2(-d*.001/(6.8-3.35*cloudiness));
      float mist=.004*sin(pointW.x*.011-pointW.z*.003)+.003*cos(pointW.z*.028+pointW.x*.003);
      float edge=smoothstep(-.047,.001,ray.y+mist)*(1.-smoothstep(15600.,20790.,d));
      float valley=smoothstep(-.041,.062,ray.y+.074*pointW.y/d);
      vec3 hills=mix(airColor*vec3(.62,.71,.79),terrain,fall);
      float reveal=valley*edge*mix(.19,1.,smoothstep(1204.,1371.,d))*(1.-downpour*.83);
      if(reveal<.004)discard;
      gl_FragColor=vec4(hills,reveal);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`
  })
}
export async function finishes(roles,high){
  const maps={finishMap:'base',microMap:'normals',maskMap:'mask',typeMap:'type',booksMap:'books',courtMap:'court',propsMap:'props'}
  const widths={base:1536,normals:1024,mask:1536,type:2048,books:1024,court:1024,props:1280}
  const uniforms={seconds:U(0),airMotion:U(.14),rotorTime:U(0),hands:U(new THREE.Vector3()),
     airColor:U(new THREE.Color()),sunAxis:U(new THREE.Vector3()),damp:U(0),downpour:U(0),nocturnal:U(0),
     lightsOn:U(1),cloudiness:U(0)}
  await Promise.all([
    ...Object.entries(maps).map(async([key,name])=>{
      if(!high && name==='normals')return
      const full=()=>texture('finish/'+name+'.webp',high?{}:{resizeWidth:widths[name],resizeQuality:'high'})
      function configure(t){
        if(['normals','mask','court'].includes(name))t.colorSpace=THREE.NoColorSpace
        t.anisotropy=high?(key==='typeMap'?8:4):2
        return t
      }
      if(__PAGES__ && window.__campusTour && name!=='court'){
        let first
        try{first=await texture('mips/'+name+'.webp')}catch{}
        if(first){
          uniforms[key]=U(configure(first))
          // Keep the original high-resolution artwork. The smaller texture
          // is already usable if the background transfer is interrupted.
          if(high)window.__campusTour.upgrade(async()=>{
            const next=configure(await full())
            uniforms[key].value=next
            first.dispose()
            first.image.close()
          })
          return
        }
      }
      uniforms[key]=U(configure(await full()))
    }),
    json('finish/materials.json').then(meta=>{uniforms.surfaceTable=U(table(roles,meta))}),
    bytes('finish/streets.bin').then(data=>{
      const outdoor=new THREE.Data3DTexture(data,256,40,192)
      outdoor.format=THREE.RGFormat
      outdoor.minFilter=outdoor.magFilter=THREE.LinearFilter
      outdoor.unpackAlignment=1
      outdoor.needsUpdate=true
      uniforms.streetField=U(outdoor)
      uniforms.outsidePower=U(0)
    }),
    bytes('finish/lights.bin').then(data=>{
      const lamp=new THREE.Data3DTexture(data,512,80,384)
      lamp.format=THREE.RGFormat
      lamp.minFilter=lamp.magFilter=THREE.LinearFilter
      lamp.unpackAlignment=1
      lamp.needsUpdate=true
      uniforms.lightField=U(lamp)
    })
  ])
  const tags=roles.map((name,i)=>'#define id'+name+' '+i).join('\n')+'\n'+(high?'#define CAMPUS_NORMALS\n':'')
  function make(pane=false){
    const mat=new THREE.MeshStandardMaterial({side:THREE.DoubleSide,vertexColors:true,roughness:1,
       transparent:pane,depthWrite:!pane,forceSinglePass:true})
    mat.name=pane?'Campus / panes':'Campus / plaster, masonry and ink'
    mat.customProgramCacheKey=()=>'academy'+Number(high)+Number(pane)
    mat.onBeforeCompile=program=>{
      Object.assign(program.uniforms,uniforms)
      program.vertexShader=tags+vertexPars+program.vertexShader
        .replace('#include <beginnormal_vertex>','#include <beginnormal_vertex>\n'+geometry)
        .replace('#include <begin_vertex>','vec3 transformed=position+slide;campusP=(modelMatrix*instanceMatrix*vec4(transformed,1.)).xyz;')
      program.fragmentShader=tags+fragmentPars+program.fragmentShader
        .replace('#include <color_fragment>',albedo)
        .replace('#include <roughnessmap_fragment>','float roughnessFactor=clamp(rough,.11,.98);')
        .replace('#include <metalnessmap_fragment>','float metalnessFactor=metallic;')
        .replace('#include <opaque_fragment>',pane||!high?'#include <opaque_fragment>':
          '#include <opaque_fragment>\n gl_FragColor.a=1.-.95*wetFilm;')
        .replace('#include <aomap_fragment>',`
          reflectedLight.indirectDiffuse*=mix(vec3(1.),vec3(.44,.462,.485),interior);
          reflectedLight.indirectSpecular*=1.-.52*interior;
          reflectedLight.directDiffuse*=1.-.21*interior;
        `)
        .replace('#include <normal_fragment_maps>',high?'normal=detailNormal(normal,-vViewPosition,texUV,perturb);':'')
    }
    return mat
  }
  const solid=make(),pane=make(true),range=landscape(uniforms)
  const ridgeDepth=new THREE.ShaderMaterial({side:THREE.DoubleSide,colorWrite:false,vertexShader:range.vertexShader,vertexColors:true,fragmentShader:'void main(){gl_FragColor=vec4(0.);}'})
  let previous=0
  const update=(s,f)=>{
    const t=s.minutes
    const powered=THREE.MathUtils.smoothstep(t,355,378)*(1-THREE.MathUtils.smoothstep(t,1310,1340))
    uniforms.seconds.value=s.time
    uniforms.airMotion.value=s.wind
    uniforms.rotorTime.value+=Math.min(.15,s.time-previous)*(-5.9)*powered
    previous=s.time
    uniforms.hands.value.set(t*Math.PI/360,t*Math.PI/30,t*2*Math.PI)
    uniforms.damp.value=s.wet
    uniforms.downpour.value=s.rain
    uniforms.cloudiness.value=s.cloud
    uniforms.nocturnal.value=f.night
    uniforms.lightsOn.value=.03+powered*(.367+.31*s.cloud+1.04*(1-f.day))
    uniforms.sunAxis.value.copy(f.sun)
    uniforms.airColor.value.copy(f.horizon)
    uniforms.outsidePower.value=Math.max(1.-THREE.MathUtils.smoothstep(f.elevation,-.6,7.7),.463*THREE.MathUtils.smoothstep(s.rain,.655,1))
    return uniforms.outsidePower.value
  }
  return {solid,pane,range,ridgeDepth,update}
}
