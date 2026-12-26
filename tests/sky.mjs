// Local data and motion tests. Run via node tests/sky.mjs.
import * as THREE from 'three';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createSky, solarAt } from '../src/sky.js';
import { coverHeight, decodeRoofs } from '../src/skyRain.js';

const workspace = new URL('../', import.meta.url);
const read = path => readFile(new URL(path, workspace));
const bytes = path => read('data/' + path);
const near = (a,b,e=1e-9) => assert.ok(Math.abs(a-b)<e, a+' vs '+b);
const manifest = JSON.parse(await bytes('sky/sources.json'));
let packed = 0;
for (const item of manifest.assets) {
  const payload = await bytes('sky/' + item.asset);
  assert.equal(payload.byteLength,item.size,item.asset);
  assert.equal(createHash('sha256').update(payload).digest('hex'),item.sha256,item.asset);
  packed += item.size;
}

const grid = decodeRoofs(await bytes('sky/roofs.bin'));
const original = manifest.assets.find(a => a.asset === 'roofs.bin');
const survey = JSON.parse(await read('tests/roof-cases.json'));
assert.equal(grid.length, original.width * original.height);
const raw = Buffer.alloc(grid.byteLength);
for (let i=0; i<grid.length; i++) raw.writeInt16LE(grid[i],2*i);
assert.equal(createHash('sha256').update(raw).digest('hex'),original.source_sha256);
let valid = 0, negative = 0;
for (let i=0;i<grid.length;i++) {
  const cm = grid[i];
  if (cm!==-32768) { valid++; if (cm<0) negative++; }
}
assert.equal(valid,survey.cells);
assert.equal(negative,survey.negative_terrain_cells);
for (const {xy_m:[x,y],height_m} of survey.probes) {
  const h=coverHeight(grid,x,-y);
  if (height_m===null) assert.equal(h,null);
  else near(h,height_m,.006);
}
for (const [x,z] of [[-280.01,0],[232,0],[0,200.01],[0,-312]]) {
  assert.equal(coverHeight(grid,x,z),null);
}
const corners=new Int16Array(grid.length);
corners[0]=-321; corners[corners.length-1]=1427;
near(coverHeight(corners,-280,200),-3.21);
near(coverHeight(corners,231.999,-311.999),14.27);

near(solarAt(585).elevation,47.428575,.000001);
near(solarAt(768.93812).elevation,79.70123,.00001);
near(solarAt(0).sun.distanceTo(solarAt(1440).sun),0);
assert.ok(solarAt(490).sun.x>0 && solarAt(1050).sun.x<0);
assert.equal(solarAt(0).night,1);
assert.equal(solarAt(769).day,1);
let prev=solarAt(0);
for (let minute=1;minute<=1440;++minute) {
  const s=solarAt(minute);
  near(s.sun.length(),1);
  assert.ok(s.sun.angleTo(prev.sun)<Math.PI/720);
  for (const phase of ['day','night','dusk']) {
    assert.ok(s[phase]>=0 && s[phase]<=1);
    assert.ok(Math.abs(s[phase]-prev[phase])<.045);
  }
  prev=s;
}
console.log('Sky data and ephemeris', {packed,valid,negative,probes:survey.probes.length,minutes:1440});

for(const quality of ['high','low']) {
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(61,16/9,.1,27500);
  camera.position.set(-20.,1.72,11.);
  camera.lookAt(5.,2.3,7.);
  const initialFog=new THREE.Fog(0x073f52,.45,16);
  const environment=new THREE.Texture();
  const background=new THREE.Color(0x162433);
  scene.environment=environment;
  scene.background=background;
  scene.fog=initialFog;
  const renderer=Object.freeze({
    toneMapping:THREE.ACESFilmicToneMapping,toneMappingExposure:1,
    domElement:{height:900}
  });
  const disposed=[];
  const texture=async path=>{
    const t=new THREE.Texture();
    t.addEventListener('dispose',()=>disposed.push(path));
    return t;
  };
  const sky=await createSky({scene,camera,renderer,texture,bytes,quality});
  const {shadow,target}=sky.light;
  const drops=scene.getObjectByName('Linshui / Drops');
  const splashes=scene.getObjectByName('Linshui / Ripples');
  assert.equal(shadow.mapSize.x,quality==='high'?2048:1024);
  assert.ok(sky.light.castShadow && !shadow.autoUpdate && shadow.needsUpdate);
  assert.ok(Math.abs(shadow.camera.right)<70);
  near(sky.roofAt(-76.92,-156.18),27.41);
  const clear=sky.update({minutes:585,weather:'Sun'});
  assert.equal(clear.light,sky.light);
  assert.equal(clear.fill,sky.fill);
  assert.equal(clear.fog,scene.fog);
  assert.equal(scene.environment,environment);
  assert.ok(!drops.visible && !splashes.visible);
  const direction=()=>sky.light.position.clone().sub(target.position).normalize();
  assert.ok(direction().distanceTo(clear.sun)<1e-9);
  const solarFog=clear.fog.density;
  const intensity=clear.light.intensity;
  shadow.needsUpdate=false;
  sky.update({minutes:585,weather:'Sun'},.005);
  assert.equal(shadow.needsUpdate,false);
  let previous=0;
  for(const weather of ['Cloud','Drizzle','Rain','Storm']) {
    const fresh=sky.update({weather,minutes:585},.10);
    assert.ok(fresh.fog.density>solarFog);
    assert.ok(fresh.light.intensity<intensity);
    if(weather==='Cloud') assert.equal(drops.visible,false);
    else {
      assert.ok(drops.visible && splashes.visible);
      assert.ok(drops.geometry.instanceCount>previous);
      previous=drops.geometry.instanceCount;
    }
  }
  assert.equal(previous,quality==='high'?23040:7200);
  const last=clear.drift.clone();
  const calm=sky.update({weather:'AfterRain',minutes:585,time:1e7},0);
  assert.ok(!drops.visible && !splashes.visible);
  assert.equal(calm.weather.z,1);
  near(calm.weather.y,0);
  near(calm.drift.distanceTo(last),0);
  const moving=sky.update({weather:'AfterRain',rain:.5,cloud:.6,wet:.7,wind:.25},.5);
  near(moving.weather.distanceTo(new THREE.Vector3(.6,.5,.7)),0);
  near(moving.drift.x-last.x,.5*(.00043+.00113*.5+.00018*.25));
  near(moving.drift.y-last.y,-.5*.91*(.91+1.84*.5+.28*.25));

  for(const altitude of [200,400]) {
    camera.position.set(152,altitude,272);
    camera.lookAt(-10,6,-22);
    const frame=sky.update({minutes:0,weather:'Sun'},.125);
    assert.equal(frame.night,1);
    assert.ok(direction().distanceTo(frame.sun.clone().negate())<1e-9);
    assert.ok(target.position.distanceTo(new THREE.Vector3(-10,6,-22))<.5);
    assert.ok(shadow.camera.right>=260 && shadow.camera.left<=-260);
    assert.ok(frame.light.intensity<intensity);
  }
  sky.dispose(); sky.dispose();
  assert.equal(new Set(disposed).size,4);
  assert.equal(disposed.length,4);
  assert.equal(scene.fog,initialFog);
  assert.equal(scene.background,background);
  assert.equal(scene.environment,environment);
  assert.equal(scene.children.length,0);
  console.log(quality,'weather, motion, shadows and cleanup passed');
}
