// World metres in Three axes (east, up, south). Every XY footprint on the
// survey becomes an XZ cell with a sorted list of standing intervals. A
// classroom, a flight of stairs and the path below it can share one cell.
const EYE = 1.62, BODY = 1.75, RADIUS = 0.28;
const STEP = 0.265, DROP = 0.60, GRAVITY = 11.2, LAUNCH = 3.45;

function readColumns(view) {
  if (!(view instanceof Uint8Array) || view.length < 40) throw Error('Missing walk data');
  if (view.byteOffset % 4) view = Uint8Array.from(view);
  const [magic, ox, oz, scale, quant, width, height, profiles, heights, runs] =
    new Int32Array(view.buffer, view.byteOffset, 10);
  const large = profiles >= 65536;
  const size = 40 + 4 * (profiles + height + 2) + 2 * heights + runs * (large ? 6 : 4);
  if (magic !== 0x3157534c || size !== view.byteLength || Math.min(scale, quant,
      width, height, profiles, heights, runs) <= 0 || heights % 2) throw Error('Invalid walk data');
  let at = view.byteOffset + 40;
  function take(Type, length) {
    const data = new Type(view.buffer, at, length);
    at += data.byteLength;
    return data;
  }
  const offsets = take(Uint32Array, profiles + 1);
  const values = take(Int16Array, heights);
  const rows = take(Uint32Array, height + 1);
  const ids = take(large ? Uint32Array : Uint16Array, runs);
  const ends = take(Uint16Array, runs);
  if (offsets[0] || offsets[1] || rows[0] || offsets[profiles] !== heights ||
      rows[height] !== runs) throw Error('Corrupt walk index');
  for (let i=1; i<profiles; i++) {
    if (offsets[i+1] <= offsets[i] || offsets[i+1] % 2) throw Error('Invalid walk interval');
  }
  for (let z=0; z<height; z++) {
    // Every disc query must reach a right edge before leaving its row.
    if (rows[z+1] <= rows[z] || ends[rows[z+1]-1] !== width) throw Error('Invalid walk row');
  }
  return { ox, oz, scale, quant, width, height, offsets, values, rows, ids, ends };
}

export async function createWalker(bytes) {
  const { ox, oz, scale, quant, width, height, offsets, values, rows, ids, ends } =
    readColumns(await bytes('walk/columns.bin'));
  const radius = RADIUS * scale, radius2 = radius * radius;
  // At a tread nose the toe box can overlap two risers. The centre must
  // still obey STEP, preventing low walls from becoming walkable ramps.
  const head = Math.round(BODY * quant), stepHeight = .38 * quant;
  let px = 0, pz = 0, ground = 0, feet = 0, display = 0, roof = 0, speed = 0;
  let placed = false, down = false, jumpHeld = false;

  // Runs store exclusive end columns. Only one binary search per row of
  // the footprint, irrespective of the number of triangles or floors above.
  function runAt(x, z) {
    let a = rows[z], b = rows[z+1] - 1;
    while (a < b) {
      const k = (a+b) >>> 1;
      if (x < ends[k]) b = k;
      else a = k+1;
    }
    return a;
  }

  // Compute overhead clearance on a swept character disc. The margin at
  // the feet follows the next tread even where its edge touches the disc.
  function overhead(gx, gz, floor, foot, initial) {
    const near = Math.floor(gz-radius), far = Math.floor(gz+radius);
    const threshold = Math.max(floor + stepHeight, foot + 0.015*quant);
    const top = foot + head - 0.001;
    let ceiling = initial;
    for (let z = near; z <= far; ++z) {
      const dz = Math.max(0, z-gz, gz-z-1);
      const extent = Math.sqrt(Math.max(0, radius2 - dz*dz));
      const end = gx + extent;
      let k = runAt(gx-extent, z);
      for (;;) {
        const id = ids[k];
        let i = offsets[id], until = offsets[id+1];
        while (i < until && values[i+1] < top) i += 2;
        if (i >= until || values[i] > threshold) return -Infinity;
        ceiling = Math.min(ceiling, values[i+1]);
        if (ends[k] >= end) break;
        k++;
      }
    }
    return ceiling;
  }

  function moveTo(x, z, low, high, spawn) {
    const gx = (x-ox)*scale, gz = (z-oz)*scale;
    if (!(gx >= radius && gx < width-radius && gz >= radius && gz < height-radius)) return false;
    const id = ids[runAt(gx, Math.floor(gz))];
    for (let i = offsets[id+1]-2; i >= offsets[id]; i -= 2) {
      const bottom = values[i];
      if (bottom > high*quant + 0.001) continue;
      if (bottom < low*quant - 0.001) break;
      const contact = spawn || down ? bottom : Math.max(bottom, feet*quant);
      if (values[i+1] < contact + head - 0.001) continue;
      const ceiling = overhead(gx, gz, bottom, contact, values[i+1]);
      if (!Number.isFinite(ceiling)) continue;
      px = x; pz = z; ground = bottom/quant; feet = contact/quant;
      roof = ceiling/quant - BODY;
      return true;
    }
    return false;
  }

  function writeEye(eye) {
    eye.x = px; eye.y = display + EYE; eye.z = pz;
  }

  function teleport(eye) {
    const target = eye.y - EYE;
    // Preserve XZ at all named starts. A free camera switching to walking
    // may be inside an obstacle; search nearby before using the last safe spot.
    let ok = moveTo(eye.x, eye.z, target-1.65, target+0.42, true);
    for (let r=1; !ok && r<=12; r++) {
      const count = 6*r;
      for (let j=0; j<count; j++) {
        const a = 2*Math.PI*j/count;
        if (moveTo(eye.x + .105*r*Math.cos(a), eye.z + .105*r*Math.sin(a),
                   target-1.65, target+0.42, true)) { ok=true; break; }
      }
    }
    if (!ok) ok = moveTo(eye.x, eye.z, -0.75, target+0.42, true);
    if (!ok && !placed && !moveTo(164, -24.66, 0, 1, true)) throw Error('Missing campus entrance');
    placed = down = true;
    jumpHeld = false;
    speed = 0;
    display = feet = ground;
    writeEye(eye);
    return ok;
  }

  // Estimate a local wall normal from the surrounding blocked footprint.
  // Integrating over a small disc prevents diagonal walls from acting like
  // miniature stairs, including the slanted dining and office counters.
  function slide(dx, dz, low, high) {
    const gx = (px-ox)*scale, gz = (pz-oz)*scale;
    const reach = radius + .11*scale;
    const top = feet*quant + head - .001;
    const threshold = Math.max(ground*quant+stepHeight,feet*quant+.015*quant);
    let nx = 0, nz = 0;
    for (let z=Math.max(0,Math.floor(gz-reach)); z<=Math.min(height-1,gz+reach); z++) {
      const vz = z+.5-gz;
      const rr = reach*reach-vz*vz;
      if (rr <= 0) continue;
      const extent = Math.sqrt(rr);
      const start = Math.max(0, Math.floor(gx-extent));
      const end = Math.min(width-1, gx+extent);
      let k = runAt(start,z);
      for (let x=start; x<=end; ++x) {
        if (x>=ends[k]) k++;
        const id = ids[k];
        let i=offsets[id], until=offsets[id+1];
        while (i<until && values[i+1]<top) i+=2;
        if (i<until && values[i]<=threshold) continue;
        const vx = x+.5-gx;
        const weight = Math.max(0,rr-vx*vx);
        nx += vx*weight; nz += vz*weight;
      }
    }
    const norm = Math.hypot(nx,nz);
    if (norm < .001) return false;
    nx/=norm; nz/=norm;
    const towards = nx*dx+nz*dz;
    if (towards <= 0) return false;
    const along = nz*dx-nx*dz;
    if (Math.abs(along) < .15*towards) {
      // Refine contact to millimetres, independent of frame rate.
      const x=px, z=pz;
      let a=0, b=1;
      for (let i=0; i<3; ++i) {
        const f=(a+b)*.5;
        if (moveTo(x+dx*f,z+dz*f,low,high,false)) a=f;
        else b=f;
      }
      return true;
    }
    const sx=nz*along, sz=-nx*along;
    if (moveTo(px+sx,pz+sz,low,high,false)) return true;
    const margin = Math.min(.013, Math.abs(along)*.5, towards);
    return moveTo(px+sx-nx*margin,pz+sz-nz*margin,low,high,false);
  }

  function advance(dx, dz) {
    const low = ground-DROP;
    const high = down ? ground+STEP : feet+.015;
    if (moveTo(px+dx,pz+dz,low,high,false) || slide(dx,dz,low,high)) return;
    // Fallback at corners and where contact is with a cliff edge.
    if (dx && dz) {
      if (Math.abs(dx) >= Math.abs(dz)) {
        if (!moveTo(px+dx,pz,low,high,false)) moveTo(px,pz+dz,low,high,false);
      } else if (!moveTo(px,pz+dz,low,high,false)) moveTo(px+dx,pz,low,high,false);
    }
  }

  function step(eye, desired, dt, jump=false) {
    if (!placed) teleport(eye);
    if (!Number.isFinite(dt) || dt <= 0) { writeEye(eye); return; }
    dt = Math.min(dt,.125);
    const vx = Number.isFinite(desired.x) ? desired.x : 0;
    const vz = Number.isFinite(desired.z) ? desired.z : 0;
    const scaleDt = dt * Math.min(1, 16 / Math.max(.01, Math.hypot(vx,vz)));
    const dx = vx * scaleDt, dz = vz * scaleDt;
    // No large frame or diagonal sprint can hop over a one-cell railing.
    const count = Math.max(1, Math.ceil(dt*90), Math.ceil(Math.hypot(dx,dz)*scale*2.1));
    const interval = dt/count;
    if (jump && !jumpHeld && down && roof > feet+.03) { speed = LAUNCH; down = false; }
    jumpHeld = !!jump;
    for (let i=0; i<count; i++) {
      if (!down) {
        feet += interval*(speed - .5*GRAVITY*interval);
        speed -= GRAVITY*interval;
        if (feet > roof) { feet=roof; speed=0; }
        if (feet <= ground) { feet=ground; speed=0; down=true; }
      }
      if (dx || dz) advance(dx/count,dz/count);
      // Keep physical contact exact. Only the camera eases across nosings.
      if (down) display += (feet-display)*(1-Math.exp(-24*interval));
      else display = feet;
      display = Math.min(roof, Math.max(feet-.22, Math.min(feet+.22, display)));
    }
    writeEye(eye);
  }

  return {teleport, step, get grounded() { return down; }};
}
