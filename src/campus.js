import * as THREE from 'three'
import {MeshoptDecoder as decoder} from 'meshoptimizer/decoder'
import {bytes,json} from './files.js'
import {finishes} from './finishes.js'
import {streetLights} from './lamps.js'

const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve))
const matrix=new THREE.Matrix4(),vs=new THREE.Vector3(),quat=new THREE.Quaternion(),scale=new THREE.Vector3()
const frustum=new THREE.Frustum()
function objectBounds(box) {
  return new THREE.Box3(new THREE.Vector3().fromArray(box),new THREE.Vector3().fromArray(box,3))
}
function decode(chunk,ref,box) {
  const [name,offset,len,vlen,nv,ni]=ref
  const v=new Uint8Array(nv*24)
  decoder.decodeVertexBuffer(v,nv,24,chunk.subarray(offset,offset+vlen))
  const indices=nv>65534?new Uint32Array(ni):new Uint16Array(ni)
  decoder.decodeIndexBuffer(new Uint8Array(indices.buffer),ni,indices.BYTES_PER_ELEMENT,chunk.subarray(offset+vlen,offset+len))
  // Quantized positions use a per-mesh origin. That matters for centimetre
  // details such as the clock hands and the engraved letters in the foyers.
  const raw16=new Uint16Array(v.buffer),snorm=new Int8Array(v.buffer)
  const pos=new Float32Array(nv*3), normals=new Int8Array(nv*3), pigments=new Uint8Array(nv*3)
  const uv=new Float32Array(nv*2), uv2=new Uint16Array(nv*2), role=new Uint8Array(nv*2)
  const dx=(box[3]-box[0])/65535,dy=(box[4]-box[1])/65535,dz=(box[5]-box[2])/65535
  const half=THREE.DataUtils.fromHalfFloat
  for(let a=0;a<nv;a++){
    const x=a*12,k=a*24,j=a*3,h=a*2
    pos[j]=box[0]+raw16[x]*dx
    pos[j+1]=box[1]+raw16[x+1]*dy
    pos[j+2]=box[2]+raw16[x+2]*dz
    normals[j]=snorm[k+8];normals[j+1]=snorm[k+9];normals[j+2]=snorm[k+10]
    pigments[j]=v[k+12];pigments[j+1]=v[k+13];pigments[j+2]=v[k+14]
    role[h]=v[k+6];role[h+1]=v[k+15]
    uv[h]=v[k+7]?raw16[x+8]/65535:half(raw16[x+8])
    uv[h+1]=v[k+7]?raw16[x+9]/65535:half(raw16[x+9])
    uv2[h]=raw16[x+10];uv2[h+1]=raw16[x+11]
  }
  const g=new THREE.BufferGeometry()
  for(const [name,array,size,norm] of [['position',pos,3,false],['normal',normals,3,true],
    ['color',pigments,3,true],['surface',role,2,false],['uv',uv,2,false],['visibilityUV',uv2,2,true]]){
    g.setAttribute(name,new THREE.BufferAttribute(array,size,norm))
  }
  g.setIndex(new THREE.BufferAttribute(indices,1))
  g.boundingBox=objectBounds(box)
  g.boundingSphere=g.boundingBox.getBoundingSphere(new THREE.Sphere())
  return g
}

function locations(group) {
  const bounds=objectBounds(group.box)
  return group.instances.map(a=>{
    const transform=new THREE.Matrix4().compose(vs.fromArray(a),quat.fromArray(a,3),scale.fromArray(a,7))
    return {transform,box:bounds.clone().applyMatrix4(transform),tier:-1}
  })
}
function dist(b,p,weight) {
  const x=Math.max(b.min.x-p.x,0,p.x-b.max.x),z=Math.max(b.min.z-p.z,0,p.z-b.max.z)
  const y=Math.max(b.min.y-p.y,0,p.y-b.max.y)*weight
  return Math.sqrt(x*x+y*y+z*z)
}
export async function createCampus({scene,quality,onError,renderer}) {
  const high=quality!=='low'
  const index=await json('site/index.json')
  if(index.version!==3)throw Error('校园模型版本不匹配')
  const [materials]=await Promise.all([finishes(index.roles,high),decoder.ready])
  const root=new THREE.Group()
  root.name='邻水中学 / Island'
  scene.add(root)
  const lamps=await streetLights(root)
  const parcels=new Map()
  const meshes=index.scene.map(spec=>{
    const {lo,hi,kind}=spec
    if(spec.group==='Desks')spec.near=high?7.4:4.2
    const group={spec,objects:locations(spec),slots:[null,null]}
    for(const [level,ref] of [lo,hi].entries()){
      if(!ref || (!high && level && spec.group!=='Desks'))continue
      const id=ref[0]
      if(!parcels.has(id))parcels.set(id,{id,entries:[],state:0})
      parcels.get(id).entries.push({group,level,ref,kind})
    }
    return group
  })
  let dirty=true, busy=0
  const queue=[],stats={draws:0,triangles:0,instances:0,loaded:0,pending:0,hero:0}
  function add(chunk,{group,level,ref,kind}){
    const part=group.spec
    const geometry=decode(chunk,ref,part.box)
    const mesh=new THREE.InstancedMesh(geometry,materials[kind],group.objects.length)
    mesh.name=part.name+(level?' / full':'')
    mesh.castShadow=!!part.cast
    mesh.receiveShadow=kind!=='range'
    mesh.visible=false
    mesh.matrixAutoUpdate=false
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    if(kind==='range'){
      // Lay down the nearest ridge depth *after* the sky. The colour pass
      // then fades into cloud without multiplying overlapping mountain layers.
      const occluder=new THREE.InstancedMesh(geometry,materials.ridgeDepth,group.objects.length)
      occluder.instanceMatrix=mesh.instanceMatrix
      occluder.name=part.name+' / ridge depth'
      occluder.renderOrder=1000001
      occluder.visible=false
      root.add(occluder)
      mesh.userData.depthPass=occluder
      mesh.renderOrder=-1
    }
    group.slots[level]=mesh
    root.add(mesh)
  }
  async function load(parcel,priority){
    parcel.state=2
    const chunk=await bytes('site/'+parcel.id+'.bin')
    let start=performance.now()
    for(const p of parcel.entries){
      add(chunk,p)
      if(performance.now()-start>(priority?35:9)){await frame();start=performance.now()}
    }
    parcel.state=3
    stats.loaded++
    dirty=true
  }
  function service(){
    while(busy<2 && queue.length){
      const parcel=queue.shift()
      busy++
      load(parcel,false).catch(onError).finally(()=>{
        busy--;stats.pending--
        service()
      })
    }
  }
  function request(ref,score) {
    const parcel=ref&&parcels.get(ref[0])
    if(!parcel || parcel.state>1)return
    if(!parcel.state){
      parcel.state=1
      parcel.score=score
      queue.push(parcel)
      stats.pending++
    }else parcel.score=Math.min(parcel.score,score)
  }
  // The initial pass needs only the exterior, cliff edge and mountain ranges.
  const essential=Array.from(parcels.values()).filter(p=>p.id.startsWith('campus-'))
  async function worker(){
    while(essential.length)await load(essential.shift(),true)
  }
  await Promise.all([worker(),worker(),worker()])
  const prev=new THREE.Vector3(), last=new THREE.Quaternion(),proj=new THREE.Matrix4()
  function update(camera,state,sky) {
    const evening=materials.update(state,sky)
    lamps(evening,renderer.domElement.height,state.wet)
    const eye=camera.position
    if(!dirty && prev.distanceToSquared(eye)<.0016 &&
       Math.abs(last.dot(camera.quaternion))>.999975 && proj.equals(camera.projectionMatrix))return
    frustum.setFromProjectionMatrix(matrix.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse))
    const aerial=eye.y>47
    let draws=0,instances=0,tris=0,hero=0
    for(const group of meshes) {
      const {objects,slots,spec}=group
      const {near,limit,cast,gate,kind,hi,lo}=spec
      let changed=dirty
      const cut=limit?limit*(high?1:.81):Infinity
      const weight=gate?5:1
      for(const obj of objects) {
        const d=dist(obj.box,eye,weight)
        const close=d<cut
        const visible=(close && (cast && d<(aerial?37:55) || frustum.intersectsBox(obj.box)))
        let tier=-1
        if(visible){
          if(!slots[0])request(lo,d*.018)
          else if((high || spec.group==='Desks') && hi && d<near) {
            if(slots[1])tier=1
            else {tier=0;request(hi,3+d/near)}
          }else tier=0
        }else if(limit && d<cut+4 && !slots[0])request(lo,2)
        if(obj.tier!==tier){changed=true;obj.tier=tier}
      }
      if(changed){
        for(const mesh of slots)if(mesh)mesh.count=0
        for(const obj of objects)if(obj.tier>=0) {
          const mesh=slots[obj.tier]
          mesh.setMatrixAt(mesh.count++,obj.transform)
        }
        for(const mesh of slots)if(mesh){
          mesh.visible=mesh.count>0
          const depth=mesh.userData.depthPass
          if(depth){depth.visible=mesh.visible;depth.count=mesh.count}
          if(mesh.visible) {
            mesh.instanceMatrix.needsUpdate=true
            mesh.computeBoundingSphere()
            if(depth)depth.boundingSphere=mesh.boundingSphere
          }
        }
      }
      for(let i=0;i<2;i++){
        const mesh=slots[i]
        if(mesh?.visible){
          draws++;instances+=mesh.count;tris+=mesh.count*mesh.geometry.index.count/3
          if(i)hero+=mesh.count
        }
      }
    }
    if(queue.length){queue.sort((a,b)=>a.score-b.score);service()}
    Object.assign(stats,{draws,instances,triangles:tris,hero})
    prev.copy(eye);last.copy(camera.quaternion);proj.copy(camera.projectionMatrix)
    dirty=false
  }
  const fans=index.scene.filter(g=>g.name.startsWith('Fans_')).flatMap(g=>g.instances)
  return {root,stats,update,fans}
}
