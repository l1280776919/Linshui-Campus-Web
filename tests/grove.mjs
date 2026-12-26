// Geometry and triangle budgets without a display or browser.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import * as THREE from 'three';
import {createGrove} from '../src/grove.js';

const places=[
  ['东门',164,2.1,-24.6, 125,4,-24.6],
  ['北廊',-110,9.5,-166, -56,9.4,-166],
  ['树梢',-101,15.1,-164, -90,13.8,-168],
  ['球场',0,1.7,-4, 23,5,85],
  ['东院',-55,5.4,-99,18,5.1,-99],
  ['西南',-160,5.4,101,-169,6,62],
  ['停车场',111.5,5.4,-24.4,128,4.5,-79],
  ['全校',0,382,0, 0,0,-20],
  ['远眺',221,133,312,-42,4,-51]
];
const assets=new Map();
const manifest=JSON.parse(await readFile(new URL('../data/grove/sources.json',import.meta.url)));
for(const item of manifest.assets){
  const input=await readFile(new URL('../data/grove/'+item.asset,import.meta.url));
  assert.equal(input.length,item.size);
  assert.equal(createHash('sha256').update(input).digest('hex'),item.sha256);
  assets.set('grove/'+item.asset,input);
}
for(const quality of ['high','low']){
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(65,16/9,.04,1000);
  let disposed=0;
  // A host may also hand over an unaligned slice from a larger asset pack.
  const bytes=quality==='high'?async path=>assets.get(path):
    path=>Buffer.concat([Buffer.alloc(1),assets.get(path)]).subarray(1);
  const texture=async path=>{
    const t=await bytes(path);
    assert.equal(t.subarray(8,12).toString(),'WEBP');
    const tex=new THREE.Texture();
    tex.addEventListener('dispose',()=>{disposed++;});
    return tex;
  };
  const grove=await createGrove({scene,bytes,texture,quality});
  assert.equal(grove.stats.trees,649);
  assert.equal(grove.stats.lawnPatches,81815);
  const canopy=grove.root.children.find(mesh=>mesh.castShadow);
  const shader={uniforms:{},vertexShader:'',fragmentShader:''};
  canopy.material.onBeforeCompile(shader);
  for(const [name,...p] of places){
    camera.position.fromArray(p);camera.lookAt(...p.slice(3));
    grove.update(camera,5,.1,0);
    const {visibleTrees,visiblePlants,draws,foliageTriangles}=grove.stats;
    let tris=0;
    scene.traverseVisible(mesh=>{
      if(!mesh.isInstancedMesh)return;
      const {count,instanceMatrix,geometry}=mesh;
      assert(count>0&&count<=instanceMatrix.count);
      assert(instanceMatrix.array.subarray(0,count*16).every(Number.isFinite));
      tris+=count*geometry.index.count/3;
    });
    assert.equal(tris,foliageTriangles);
    assert(visibleTrees>0 && visiblePlants>=visibleTrees);
    assert(tris<(quality==='high'?600000:200000));
    if(name==='全校') assert.equal(visibleTrees,649);
    console.log(quality,name,visibleTrees,visiblePlants,draws,tris);
  }
  const oldVersion=canopy.instanceMatrix.version;
  const {groveNow,groveWind,groveWet}=shader.uniforms;
  const elapsed=groveNow.value;
  grove.update(camera,5.065,1,.83);
  assert(groveNow.value>elapsed);
  assert.equal(groveWind.value,1);
  assert.equal(groveWet.value,.83);
  assert.equal(canopy.instanceMatrix.version,oldVersion);
  grove.dispose();
  assert.equal(disposed,6);
  assert.equal(scene.children.length,0);
}
