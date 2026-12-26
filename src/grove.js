// Compact metric forest. All movement is in world metres and real seconds.
// The geometry has fixed orientations, including the distant crowns. No
// camera-facing billboard rotates when walking under a tree.
import * as THREE from 'three';

const SPECIES = ['Elm0', 'Maple', 'Crown', 'WindowTree1', 'Olive0', 'beds'];
const aligned = n => (n + 3) & ~3;
const clamp = (x,a,b) => Math.min(b, Math.max(a,x));

function decode(input) {
  let a = input;
  if (a.byteOffset % 4) a = Uint8Array.from(input);
  const header = new Uint32Array(a.buffer, a.byteOffset, 2);
  if (header[0] !== 0x33565247 || header[1] + 8 > a.byteLength) throw Error('Invalid grove data');
  const rows = JSON.parse(new TextDecoder().decode(a.subarray(8,8+header[1])));
  const start = a.byteOffset+8+header[1];
  function geometry([offset,n,count,bx,by,bz,sx,sy,sz]) {
    let cursor = start+offset;
    const block = (Type,len) => {
      if (cursor+len*Type.BYTES_PER_ELEMENT > a.byteOffset+a.byteLength) throw Error('Truncated grove mesh');
      const v = new Type(a.buffer,cursor,len);
      cursor += aligned(v.byteLength);
      return v;
    };
    const source = block(Uint16Array,3*n);
    const positions = new Float32Array(3*n);
    for (let i=0; i<n; i++) {
      positions[i*3]   = bx+source[i*3]   * (sx/65535);
      positions[i*3+1] = by+source[i*3+1] * (sy/65535);
      positions[i*3+2] = bz+source[i*3+2] * (sz/65535);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.BufferAttribute(positions,3));
    g.setAttribute('uv',new THREE.BufferAttribute(block(Uint16Array,2*n),2,true));
    g.setAttribute('normal',new THREE.BufferAttribute(block(Int8Array,3*n),3,true));
    g.setAttribute('color',new THREE.BufferAttribute(block(Uint8Array,3*n),3,true));
    g.setAttribute('sway',new THREE.BufferAttribute(block(Uint8Array,2*n),2,true));
    g.setIndex(new THREE.BufferAttribute(block(Uint16Array,count*3),1));
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
  return rows.map(([name,kind,levels,offset,n,atlas]) => ({
    name,kind,atlas,lods:levels.map(geometry),
    poses:new Float32Array(a.buffer,start+offset,n*11)
  }));
}

function decodeLawn(input) {
  const b = new DataView(input.buffer,input.byteOffset,input.byteLength);
  const count = b.getUint32(4,true);
  if (b.getUint32(0,true)!==0x324c5247 || count*10+8 !== b.byteLength) throw Error('Invalid short grass');
  const tpl = [];
  let current;
  for (let i=0,j=8;i<count;i++,j+=10) {
    const x=b.getInt16(j,true)*.01, z=b.getInt16(j+4,true)*.01;
    const cx=(Math.floor(x/6)+.5)*6, cz=(Math.floor(z/6)+.5)*6;
    if (!current || current.x!==cx || current.z!==cz) {
      current={ x:cx,z:cz,first:j,stop:j+10 };
      tpl.push(current);
    } else current.stop=j+10;
  }
  return {b,cells:tpl,count};
}

const bendCode = `
  vec3 groveWorld = (instanceMatrix*vec4(position,1.0)).xyz;
  float wave = sin(groveNow*1.439+groveWorld.x*.337+groveWorld.z*.412)
             + .53*sin(groveNow*2.857+groveWorld.z*.720-groveWorld.x*.541+groveWorld.y*.25);
  float tips = sin(groveNow*4.216+groveWorld.x*2.59+groveWorld.z*1.81+groveWorld.y*1.8);
  float move = sway.y*(wave+.29*tips*sway.x)*(.013+.048*groveWind);
  // Apply one common world displacement to neighbouring, differently scaled
  // instances. The base stays locked to the scanned root collar.
  mat3 trunkBasis = mat3(instanceMatrix);
  vec3 rootLen = max(vec3(.001),vec3(dot(trunkBasis[0],trunkBasis[0]),
                       dot(trunkBasis[1],trunkBasis[1]),dot(trunkBasis[2],trunkBasis[2])));
  transformed += (vec3(move,.092*move,.49*move) * trunkBasis) / rootLen;
`;
function vegetationMaterial(tex,uniforms,depth) {
  const params={map:tex,side:THREE.DoubleSide,alphaTest:depth ? .435 : .265};
  const material = depth ? new THREE.MeshDepthMaterial({...params,depthPacking:THREE.RGBADepthPacking})
                         : new THREE.MeshLambertMaterial({...params,vertexColors:true});
  material.name = 'Linshui / '+(depth?'Foliage shadows':'Tree canopies and groundcover');
  material.customProgramCacheKey=()=>depth?'grove-depth-3':'grove-albedo-3';
  material.onBeforeCompile = function(shader) {
    Object.assign(shader.uniforms,uniforms);
    shader.vertexShader = `
      uniform float groveNow, groveWind;
      attribute vec2 sway;
      varying vec3 vGrove;
      ` + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n'+bendCode);
    if (depth) return;
    // The packed instance colour carries the whitewashed-stem flag and
    // sun-exposed/deep shade pigment variance; the vertex RGB stores AO.
    shader.vertexShader = shader.vertexShader
      .replace('#include <color_vertex>',`
        vColor = color * 1.5625;
        vColor *= vec3(instanceColor.r, instanceColor.g, 1.044-.21*(instanceColor.r-1.0));`)
      .replace('#include <project_vertex>',`
        vGrove=vec3(sway.x,groveWorld.y-instanceMatrix[3].y,
                    instanceColor.b*step(sway.x,.1));
        #include <project_vertex>`);
    shader.fragmentShader = `
      varying vec3 vGrove;
      uniform float groveWet;
      ` + shader.fragmentShader
      .replace('#include <alphatest_fragment>',`
        float leafCut=mix(alphaTest, .475-.107*smoothstep(25.,123.,length(vViewPosition)), step(.85,vGrove.x));
        if(diffuseColor.a<leafCut)discard;`)
      .replace('#include <color_fragment>',`
        #include <color_fragment>
        float foliage=clamp(vGrove.x*1.4,0.,1.);
        float lime=vGrove.z*(1.-smoothstep(1.04,1.098,vGrove.y+
             .011*sin(vMapUv.x*70.)+.006*sin(vMapUv.x*163.)));
        diffuseColor.rgb=mix(diffuseColor.rgb,diffuseColor.rgb*.32+vec3(.389,.394,.365),lime);
        float lum=dot(diffuseColor.rgb,vec3(.26,.64,.10));
        vec3 canopy=mix(diffuseColor.rgb,lum*vec3(1.06,1.,.89),.215);
        canopy*=vec3(1.08,.925,.87);
        diffuseColor.rgb=mix(diffuseColor.rgb,canopy,foliage);
        diffuseColor.rgb*=mix(vec3(1.),vec3(.72,.83,.784),groveWet);
      `)
      .replace('#include <normal_fragment_begin>',`
        #include <normal_fragment_begin>
        if (foliage>.1) normal=normalize(vNormal);
      `)
      .replace('#include <lights_lambert_pars_fragment>',
        THREE.ShaderChunk.lights_lambert_pars_fragment.replace(
          'float dotNL = saturate( dot( geometryNormal, directLight.direction ) );',
          `float d=dot(geometryNormal,directLight.direction);
           float wrap=max(0.,d*.78+.22)+max(0.,-d)*.32;
           float dotNL=mix(max(d,0.),wrap,clamp(vGrove.x*1.4,0.,1.));`));
  };
  return material;
}

function makeLayer(root,name,mat,depth,geometry,count,shadow) {
  const mesh=new THREE.InstancedMesh(geometry,mat,count);
  mesh.count=0;
  mesh.name='Grove / '+name;
  mesh.frustumCulled=false;
  mesh.castShadow=shadow;
  mesh.receiveShadow=true;
  mesh.customDepthMaterial=depth;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  mesh.instanceColor=new THREE.InstancedBufferAttribute(new Float32Array(count*3),3)
    .setUsage(THREE.DynamicDrawUsage);
  root.add(mesh);
  return {mesh,tri:geometry.index.count/3,capacity:count};
}

function put(layer,data,off,r,g,lime) {
  const m=layer.mesh;
  if (m.count>=layer.capacity) return;
  const i=m.count++,base=16*i;
  const dst=m.instanceMatrix.array;
  for(let j=0;j<16;j++) dst[base+j]=data[off+j];
  const c=m.instanceColor.array;
  c[3*i]=r; c[3*i+1]=g; c[3*i+2]=lime;
}

function contacts(root,capacity) {
  const n=64;
  const rgba=new Uint8Array(n*n*4);
  for (let y=0;y<n;y++) for(let x=0;x<n;x++) {
    const r=Math.hypot((x+.5)*2/n-1,(y+.5)*2/n-1);
    const i=4*(y*n+x);
    rgba[i]=rgba[i+1]=rgba[i+2]=255;
    rgba[i+3]=Math.round(255*Math.max(0.,.31*(1-r*r)**2+.46*Math.exp(-r*r*24))*(r<1));
  }
  const map=new THREE.DataTexture(rgba,n,n);
  map.generateMipmaps=true;
  map.minFilter=THREE.LinearMipmapLinearFilter; map.magFilter=THREE.LinearFilter;
  map.needsUpdate=true;
  const mat=new THREE.MeshBasicMaterial({map,color:0x111811,transparent:true,
      opacity:.73,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-.5,polygonOffsetUnits:-1});
  const geo=new THREE.PlaneGeometry(2,2).rotateX(-Math.PI/2);
  const mesh=new THREE.InstancedMesh(geo,mat,capacity);
  mesh.frustumCulled=false;
  mesh.count=0;
  mesh.name='Grove / Root contact';
  mesh.renderOrder=-4;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  root.add(mesh);
  return mesh;
}

function addContact(mesh,x,y,z,rx,rz) {
  const i=16*mesh.count++;
  const a=mesh.instanceMatrix.array;
  a[i]=rx; a[i+5]=1; a[i+10]=rz; a[i+12]=x; a[i+13]=y; a[i+14]=z; a[i+15]=1;
}
function updateBuffer(b,n) {
  b.clearUpdateRanges();
  b.addUpdateRange(0,n);
  b.needsUpdate=true;
}
function finish(mesh) {
  mesh.visible=mesh.count>0;
  if (mesh.visible) {
    updateBuffer(mesh.instanceMatrix,mesh.count*16);
    if(mesh.instanceColor) updateBuffer(mesh.instanceColor,mesh.count*3);
  }
}

const scope={
  tree:    [16, 87, 830],
  shrub:   [10, 88,   0],
  herb:    [ 7, 30,   0],
  flower:  [ 5, 17,   0],
  stone:   [23,  0,   0],
  border:  [38,  0,   0],
  lawn:    [ 3, 11,   0]
};
function preparePlant(obj,root,mats,high,layers,plants) {
  const type=obj.kind;
  const tree=type==='tree', shrub=type==='shrub', lawn=type==='lawn';
  const count=lawn?2350:obj.poses.length/11;
  const m=mats[obj.atlas];
  obj.layers=obj.lods.map((g,i)=>{
    const shadow=tree ? (i<2||high) : i===0 && high && shrub;
    const layer=makeLayer(root,obj.name+' / '+i,m.mat,m.depth,g,count,shadow);
    layers.push(layer);
    return layer;
  });
  if (lawn) return;
  const scale=new THREE.Vector3(),q=new THREE.Quaternion(),matrix=new THREE.Matrix4();
  const center=new THREE.Vector3(),size=new THREE.Vector3();
  const s=obj.lods[0].boundingSphere;
  obj.lods[0].boundingBox.getSize(size);
  const packed=new Float32Array(count*16);
  const tr=obj.poses;
  for(let i=0;i<count;i++) {
    const t=i*11;
    center.fromArray(tr,t);
    q.fromArray(tr,t+3);
    scale.fromArray(tr,t+7);
    matrix.compose(center,q,scale).toArray(packed,i*16);
    center.copy(s.center).applyMatrix4(matrix);
    const season=Math.sin(center.x*1.017+center.z*.746);
    const radius=s.radius*Math.max(scale.x,scale.y,scale.z);
    const h=scale.y*size.y;
    const adjust=tree?clamp(.71+h*.038,.7,1.38):clamp(.65+h*.52,.62,1.52);
    const ranges=scope[type].map(v=>v*adjust*(high?1:tree ? .64 : .59));
    const elevated=tree && tr[t+1]>7.3 && tr[t+2]<-167 && tr[t+2]>-170;
    const rootHeight=elevated?8.115:tr[t+1]+(tree ? .035 : .018);
    const scaleGround = tree ? Math.max(.46,Math.min(2.25,h*.175)) :
      clamp((size.x*scale.x+size.z*scale.z)*.37,.12,1.21);
    plants.push({sphere:new THREE.Sphere(center.clone(),radius+.38),rad:radius,
      tree,shrub,type,levels:obj.layers,ranges,data:packed,offset:i*16,
      r:1+season*.14,g:.99+season*.068,lime:tr[t+10],size:scaleGround,
      footX:tree?tr[t]:center.x,footZ:tree?tr[t+2]:center.z,footY:rootHeight,
      distance:0,level:-1,rank:0});
  }
}

function lawnLayer(surface,geo,camera,high,frustum,remaining) {
  const {b,cells}=surface;
  const origin=camera.position;
  const radius=high ? 10.2 : 6.4;
  const blades=geo.layers;
  const dir=new THREE.Vector3(),axis=new THREE.Vector3(0,1,0),loc=new THREE.Vector3();
  const quat=new THREE.Quaternion(),tilt=new THREE.Quaternion(),scale=new THREE.Vector3();
  const mat=new THREE.Matrix4();
  const bound=new THREE.Sphere(loc,.3);
  let used=0, count=0;
  for(const cell of cells) {
    if (Math.abs(origin.x-cell.x)>radius+3.3 || Math.abs(origin.z-cell.z)>radius+3.3) continue;
    for(let j=cell.first;j<cell.stop;j+=10) {
      if(!high && ((j/10|0)%2)) continue;
      loc.set(b.getInt16(j,true)*.01,b.getInt16(j+2,true)*.001,b.getInt16(j+4,true)*.01);
      const d2=loc.distanceToSquared(origin);
      if(d2>radius*radius || !frustum.intersectsSphere(bound))continue;
      const d=Math.sqrt(d2);
      const slopeX=b.getInt8(j+6)/110, slopeZ=b.getInt8(j+7)/110;
      const angle=b.getUint8(j+8)/255*Math.PI*2-Math.PI;
      const size=b.getUint8(j+9);
      let gain=clamp((radius-d)*.52,0.,1.);
      gain*=gain*(3-2*gain);
      if(gain<.03)continue;
      const sc=(size&127)/85*(high?1:1.22);
      const layer=blades[high && d<2.9 && used<remaining*.65 ? 0 : 1];
      if(used+layer.tri>remaining || layer.mesh.count>=layer.capacity)continue;
      dir.set(slopeX,1,slopeZ).normalize();
      tilt.setFromUnitVectors(axis,dir);
      quat.setFromAxisAngle(axis,angle).premultiply(tilt);
      scale.set(sc,sc*gain*(size>=128?1.41:1.08),sc);
      mat.compose(loc,quat,scale);
      put(layer,mat.elements,0,.89+.099*Math.sin(angle),1.03,0);
      used+=layer.tri;
      count++;
    }
  }
  return {used,count};
}

export async function createGrove({scene,bytes,texture,quality='high'}) {
  const high=quality!=='low';
  const uniforms={groveNow:{value:0},groveWind:{value:0},groveWet:{value:0}};
  const load=async (name,parse)=>parse(await bytes('grove/'+name+'.bin'));
  const [trees,beds,sward,materials]=await Promise.all([
    load('trees',decode),load('beds',decode),load('lawn',decodeLawn),
    Promise.all(SPECIES.map(async name=>{
      const tex=await texture('grove/'+name+(high?'':'-s')+'.webp');
      tex.flipY=false;
      tex.colorSpace=THREE.SRGBColorSpace;
      tex.anisotropy=high?4:1;
      tex.magFilter=THREE.LinearFilter;
      tex.minFilter=THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps=true;
      tex.needsUpdate=true;
      return [name,{tex,mat:vegetationMaterial(tex,uniforms,false),
               depth:vegetationMaterial(tex,uniforms,true)}];
    })).then(a=>Object.fromEntries(a))
  ]);
  const root=new THREE.Group();
  root.name='Linshui / Campus trees and gardens';
  const vegetation=[], layers=[];
  for(const item of [...trees,...beds]) preparePlant(item,root,materials,high,layers,vegetation);
  const lawn=beds.find(o=>o.kind==='lawn');
  const contact=contacts(root,vegetation.length);
  const candidates=[];
  const frustum=new THREE.Frustum(), projection=new THREE.Matrix4();
  const stats={quality,trees:vegetation.filter(p=>p.tree).length,
      plantCount:vegetation.length,lawnPatches:sward.count,
      foliageTriangles:0,visibleTrees:0,visiblePlants:0,draws:0};
  const limit=high?585000:194000;
  // Hysteresis on each resident handles small head movements without thrashing
  // LODs. When airborne, reserve the whole island silhouette before detail.
  function display(camera) {
    camera.updateWorldMatrix(true,false);
    projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    frustum.setFromProjectionMatrix(projection);
    const eye=camera.position;
    for (const b of layers) b.mesh.count=0;
    contact.count=0;
    candidates.length=0;
    let used=0, visibleTrees=0;
    for(const p of vegetation) {
      const ds=p.sphere.center.distanceToSquared(eye);
      const end=p.tree ? 1800 : p.ranges[p.levels.length-1];
      if(ds>(end+p.rad)*(end+p.rad)) continue;
      const d=Math.max(0,Math.sqrt(ds)-p.rad*(p.tree ? .34 : .75));
      if (d>end) continue;
      const visible=frustum.intersectsSphere(p.sphere);
      if(!visible && !(p.tree && d<(high?22:14)) && !(p.shrub && high && d<7)) continue;
      p.distance=d;
      const far=p.levels.length-1;
      const last=p.level;
      p.rank=far;
      for(let l=0;l<far;l++) {
        if(d<p.ranges[l]*(last>=0&&last<=l?1.08:1) || (high && p.tree && l===1 && eye.y>54 && d<410)) {
          p.rank=l;
          break;
        }
      }
      if(!high && p.tree) p.rank=Math.max(1,p.rank);
      if(!visible && p.tree)p.rank=Math.max(1,p.rank);
      p.level=far;
      if (used+p.levels[far].tri>limit) continue;
      used+=p.levels[far].tri;
      if(p.tree) visibleTrees++;
      if(p.tree||p.shrub||p.type==='herb'){
        if(d<(p.tree?(high?500:88):(high?30:18))) addContact(contact,p.footX,p.footY,p.footZ,p.size,p.size*.92);
      }
      candidates.push(p);
    }
    candidates.sort((a,b)=>a.distance-b.distance);
    const contactCost=2*contact.count;
    const threshold=limit-contactCost- (high?24000:7000);
    for(const p of candidates){
      let l=p.level;
      while(l>p.rank) {
        const delta=p.levels[l-1].tri-p.levels[l].tri;
        if(used+delta>threshold) break;
        used+=delta;
        l--;
      }
      p.level=l;
      put(p.levels[l],p.data,p.offset,p.r,p.g,p.lime);
    }
    const grass=lawnLayer(sward,lawn,camera,high,frustum,Math.min(high?52000:12500,limit-used-contactCost));
    let calls=0;
    for (const b of layers) {finish(b.mesh); if(b.mesh.visible) calls++;}
    finish(contact);
    stats.draws=calls+Number(contact.visible);
    stats.foliageTriangles=used+grass.used+contactCost;
    stats.visibleTrees=visibleTrees;
    stats.visiblePlants=candidates.length+grass.count;
    stats.visibleGrass=grass.count;
  }
  let oldTime=-1, oldProjection=null, oldCamera=null, oldRotation=null;
  const current=new THREE.Vector3(), aim=new THREE.Quaternion();
  const previous=new THREE.Matrix4();
  function update(camera,time=0,wind=.14,wet=0) {
    const dt=oldTime<0?0:clamp(time-oldTime,0,.175);
    oldTime=time;
    uniforms.groveNow.value=(uniforms.groveNow.value+dt*(.70+wind*.63))%6283.185307;
    uniforms.groveWind.value=clamp(wind,0,1);
    uniforms.groveWet.value=clamp(wet,0,1);
    // The wind only modifies shader uniforms. Avoid touching instance buffers
    // when the player stands still, including accelerated day/night cycles.
    if(oldCamera && oldCamera.distanceToSquared(camera.position)<.0016 &&
       Math.abs(oldRotation.dot(camera.quaternion))>.9999992 && oldProjection.equals(camera.projectionMatrix))return;
    display(camera);
    oldCamera=current.copy(camera.position);
    oldRotation=aim.copy(camera.quaternion);
    oldProjection=previous.copy(camera.projectionMatrix);
  }
  scene.add(root);
  function dispose(){
    root.removeFromParent();
    for(const {mesh} of layers) {
      mesh.dispose();
      mesh.geometry.dispose();
    }
    contact.dispose();
    contact.geometry.dispose();
    contact.material.map.dispose();
    contact.material.dispose();
    for(const {mat,depth,tex} of Object.values(materials)) {
      mat.dispose();
      depth.dispose();
      tex.dispose();
      tex.image?.close?.();
    }
  }
  return {update,dispose,stats,root};
}
