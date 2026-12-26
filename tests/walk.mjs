// Run from a checkout with dependencies installed: node tests/walk.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { Vector3 } from 'three';
import { createWalker } from '../src/walk.js';

const file = path => readFile(new URL(path, import.meta.url));
const bytes = await file('../data/walk/columns.bin');
const fixtures = JSON.parse(await file('./walk-cases.json'));
const player = await createWalker(async name => { assert.equal(name,'walk/columns.bin'); return bytes; });
const eye = new Vector3(), motion = new Vector3(), zero = new Vector3();
const trouble = [], count = {}, worst = {};
const horizontal = ([x,y]) => Math.hypot(eye.x-x,-eye.z-y);
const vertical = ([,,z]) => Math.abs(eye.y - 1.62 - z);
const report = () => [eye.x,-eye.z,eye.y-1.62].map(n => +n.toFixed(3));
const frames = Number(process.argv[2] || 30);
assert(Number.isFinite(frames) && frames>=8 && frames<=1000,'Use a frame rate of 8 to 1000 Hz');
const dt = 1/frames;
const advance = (x,y) => {
  const length = Math.hypot(x,y);
  if (length < 1e-7) return;
  const n = Math.ceil(length/(5.5*dt));
  motion.set(x/(n*dt),0,-y/(n*dt));
  for (let k=0;k<n;k++) player.step(eye,motion,dt,false);
};
const goTo = ([x,y]) => advance(x-eye.x,y+eye.z);
const stand = () => { for(let i=0;i<10;i++) player.step(eye,zero,1/30,false); };
const place = ([x,y,z]) => player.teleport(eye.set(x,z+1.62,-y));

for (const [type,key,a,b,reference,limit,height,...rest] of fixtures) {
  // A negative case can start beside the lectern and require an initial
  // depenetration of up to one character radius. Its *stop* is tested below.
  const adjust = type==='blocked' ? .345 : .08;
  let pass = place(a) && horizontal(a)<adjust && vertical(a)<.205 && player.grounded;
  const initial = report();
  let end = b;
  if (type==='start') {
    const theta=b*Math.PI/180;
    const err = vertical(a);
    pass &&= err < .04 && horizontal(a) < .02;
    advance(Math.cos(theta)*.65,-Math.sin(theta)*.65);
    pass &&= horizontal(a) > .4;
    worst.start = Math.max(worst.start||0,err);
  } else if (type==='outdoor') {
    const path = [b,reference,limit,height,...rest].filter(Boolean);
    end = path.at(-1);
    // Mouse steering through the two curves is absent from the UE log.
    // Replay the measured centreline through that bend.
    if (key==='gate_turn') {
      for (const pt of [[117,20.75],[113,21.57],[110,24.05],[106.4,29.98],
                        [103.45,35.4],[99.84,39.87],[94,44.38],[89,46.6],[83,48]])
        goTo(pt);
    }
    for(const point of path) goTo(point);
    stand();
    pass &&= horizontal(end) < .30 && vertical(end) < .23;
    if (key==='gate_reverse' || key==='stone_stop') {
      advance(key==='stone_stop' ? -6:6,0);
      pass &&= horizontal(end)<.45;
    }
  } else {
    goTo(b);
    stand();
    if (type==='blocked') {
      if (process.env.WALK_DIAG) console.log(key, horizontal(reference).toFixed(3),report());
      pass &&= horizontal(b)>.22 && horizontal(reference)<.12 && vertical(reference)<.20;
      worst.blocked = Math.max(worst.blocked||0,horizontal(reference));
    } else {
      pass &&= horizontal(b)<(limit||.12) && vertical(b)<(height||.11);
    }
  }
  if (!pass) trouble.push({type,key,a,initial,end,result:report(),reference});
  else count[type]=(count[type]||0)+1;
}
console.log('walk',frames,'Hz',count,'errors',trouble.length,'worst (m)',worst);
for (const row of trouble.slice(0,28)) console.log(JSON.stringify(row));

// Chain the two flights, the landing and the next storey without teleporting.
// Retrace on descent at the same camera speed. This catches discontinuities
// that isolated segments alone cannot detect.
const stairs = new Map();
let levels = 0;
for (const [type,key,a,b,reference,limit] of fixtures) {
  if (type!=='walk' || limit!==.34) continue;
  const match=key.match(/^(.+?)(\d*)_([012])$/);
  if (!match) continue;
  const tower=match[1];
  if (!stairs.has(tower)) stairs.set(tower,[]);
  const path=stairs.get(tower);
  if (match[3]==='0') { path.push(a); levels++; }
  path.push(b);
}
assert.equal(levels,34);
for (const [tower,path] of stairs) {
  assert(place(path[0]));
  for(const point of [...path.slice(1),...path.slice(0,-1).reverse()]){
    goTo(point);
    assert(horizontal(point)<.12 && vertical(point)<.16 && player.grounded,
      JSON.stringify({tower,point,result:report()}));
  }
}
for (const [type,key,a,b] of fixtures) {
  if (type!=='door') continue;
  assert(place(b));
  goTo(a);
  assert(horizontal(a)<.12 && vertical(a)<.11,key+' reverse');
}
console.log(stairs.size,'connected staircases across',levels,'storeys both ways; 214 reverse doors');

for (const p of [[-76.92,156.18,15.86],[0,0,.14]]) {
  assert(place(p));
  const h0=eye.y;
  let high=h0;
  for(let i=0;i<120;i++){
    player.step(eye,zero,1/60,true);
    high=Math.max(high,eye.y);
    if(i===2)assert(!player.grounded);
  }
  assert(high>h0+.38 && high<h0+.60);
  assert(player.grounded && Math.abs(eye.y-h0)<.01);
}
assert(place([164,24.66,.35]));
for(let i=0;i<90;i++)player.step(eye,motion.set(9,0,.75),.08,i%17===0);
assert(eye.x>173 && eye.x<174 && eye.y>1.45);
stand(); stand(); stand();
const safe = eye.clone();
assert(!place([500,500,0]));
assert(eye.distanceTo(safe)<.03);
// A subarray from a packed archive may not be four-byte aligned.
const archive = new Uint8Array(bytes.byteLength+5);
archive.set(bytes,3);
const packed = await createWalker(async () => archive.subarray(3,3+bytes.byteLength));
assert(packed.teleport(eye.set(164,2.0,-24.66)));
assert(Math.abs(eye.y-1.97)<.02);
await assert.rejects(createWalker(async () => bytes.subarray(0,100)), /Invalid walk data/);
archive[bytes.length+2]=0;
await assert.rejects(createWalker(async () => archive.subarray(3,3+bytes.byteLength)), /Invalid walk row/);
assert.equal(trouble.length,0);
assert.equal(count.start,20); assert.equal(count.door,214);
assert.equal(count.walk+count.blocked,277); assert.equal(count.outdoor,27);
console.log('All reference traces, jump, safe fallback and edge retention passed.');
