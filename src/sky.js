// Local solar geometry, survey-grounded precipitation and island cloud field.
// The renderer owns tone mapping and the global shadow switch. No updates
// change scene.environment, the camera, postprocessing or campus materials.
import * as THREE from 'three';
import { createAtmosphere } from './skyAtmosphere.js';
import { createRain } from './skyRain.js';

const presets = {
  Sun:       [ .022, 0,    0,    0    ],
  Cloud:     [ .958, 0,    0,    .39  ],
  Drizzle:   [ .821, .247, .568, .54  ],
  Rain:      [ .938, .609, .911, .71  ],
  Storm:     [ 1,    1,    1,    1    ],
  AfterRain: [ .462, 0,    1,    .254 ]
};
const rad = Math.PI / 180;
const lat = 30.32877 * rad, rot = 17.2 * rad, decl = 20.03 * rad;
const sl = Math.sin(lat), cl = Math.cos(lat), sr = Math.sin(rot), cr = Math.cos(rot);
const sd = Math.sin(decl), cd = Math.cos(decl);
const smooth = (lo, hi, x) => THREE.MathUtils.smoothstep(x,lo,hi);
const unit = x => Math.max(0,Math.min(1,x));
const mix = (a,b,w) => a+(b-a)*w;

// Late May, UTC+8. One civil minute advances the hour angle by 0.25 degrees.
// Same solar declination, equation of time and survey yaw as Daylight.cpp.
export function solarAt(minutes, out = {sun:new THREE.Vector3()}) {
  const angle = (.25*minutes - 180 + (106.92797-120) + 3.35/4)*rad;
  const h = Math.cos(angle);
  const east = -cd*Math.sin(angle);
  const north = cl*sd-sl*cd*h;
  const up = sl*sd+cl*cd*h;
  out.sun.set(cr*east+sr*north,up,sr*east-cr*north).normalize();
  const elevation = Math.asin(Math.max(-1,Math.min(1,up)))/rad;
  out.elevation = elevation;
  out.day = smooth(-6,15,elevation);
  out.night = 1-smooth(-10.4,-2.2,elevation);
  out.dusk = 1-smooth(1.48,17.6,elevation);
  out.power = smooth(-1.8,3.9,elevation)*(.326+.742*smooth(1,46,elevation));
  return out;
}

// Built-in Three materials mix fog *after* tone mapping, but atmospheric
// scatter is computed in scene-linear space. Match Three r180's ACES fit so
// the far fog colour and the lower sky meet at the same display brightness.
function fit(x) {
  return (x*(x+.0245786)-.000090537)/(x*(.983729*x+.432951)+.238081);
}
function fogColor(linear,out,renderer) {
  if(renderer.toneMapping!==THREE.ACESFilmicToneMapping) return out.copy(linear);
  const scale = (renderer.toneMappingExposure??1)/.6;
  const {r,g,b} = linear;
  const x=fit((.59719*r+.35458*g+.04823*b)*scale);
  const y=fit((.076*r+.90834*g+.01566*b)*scale);
  const z=fit((.0284*r+.13383*g+.83777*b)*scale);
  return out.setRGB(unit(1.60475*x-.53108*y-.07367*z),
                    unit(-.10208*x+1.10813*y-.00605*z),
                    unit(-.00327*x-.07276*y+1.07602*z));
}

function solarShadow(scene,camera,light,high) {
  const map = light.shadow;
  const dimension=high ? 2048 : 1024;
  map.mapSize.set(dimension, dimension);
  map.autoUpdate=false;
  map.needsUpdate=true;
  light.castShadow=true;
  // The sun and moon share a single orthographic map. Bind the target to the
  // actual scene so Three always updates its world matrix before the light.
  light.target.name='Linshui / Solar focus';
  scene.add(light.target);
  const axis=new THREE.Vector3(), focus=new THREE.Vector3(), view=new THREE.Vector3();
  const right=new THREE.Vector3(), back=new THREE.Vector3(), up=new THREE.Vector3(0,1,0);
  const previous=new THREE.Vector3(), oldTarget=new THREE.Vector3();
  const campus=new THREE.Vector3(-10,6,-22);
  let previousHalf=0, elapsed=0;

  return function updateShadow(frame,dt,eye,cloud) {
    const active = frame.sun.y > -.034;
    axis.copy(frame.sun).multiplyScalar(active ? 1 : -1);
    axis.y=Math.max(.025,axis.y);
    axis.normalize();
    camera.getWorldDirection(view);
    const horizontal = Math.hypot(eye.x-campus.x,eye.z-campus.z);
    const aerial = Math.max(smooth(25,145,eye.y),smooth(227,457,horizontal));
    const distance = Math.min(42,Math.max(12,(eye.y-4)/Math.max(.16,-view.y)));
    focus.copy(eye).addScaledVector(view,distance);
    focus.y=Math.min(23,Math.max(3,eye.y*.65));
    focus.lerp(campus,aerial);
    // Size to cover the campus at 200-400 m, tighten around the observer
    // at eye level. Lock the projection to the light's texel grid.
    const half=Math.round(mix(high?65:54,266,aerial)*2)/2;
    const texel=half*2/dimension;
    right.crossVectors(up,axis).normalize();
    back.crossVectors(axis,right).normalize();
    const u=focus.dot(right),v=focus.dot(back);
    focus.addScaledVector(right,Math.round(u/texel)*texel-u);
    focus.addScaledVector(back,Math.round(v/texel)*texel-v);
    const cameraChanged=Math.abs(half-previousHalf)>.01;
    const depth=mix(192,665,aerial);
    map.intensity=1.-.61*cloud;
    elapsed+=dt;
    // Reuse the map while paused. Periodic refresh includes streamed
    // geometry and the moving vegetation without a second full render.
    const dirty=cameraChanged || axis.distanceToSquared(previous)>5e-9 ||
                (elapsed>(high ? .052 : .113) && focus.distanceToSquared(oldTarget)>.0625) ||
                elapsed>(high ? .46 : .89);
    if(!dirty) return;
    map.normalBias=Math.min(.238,.013+texel*.59);
    map.bias=-(.004+.091*texel)/depth;
    map.radius=1.16;
    map.camera.left=map.camera.bottom=-half;
    map.camera.right=map.camera.top=half;
    map.camera.near=.25;
    map.camera.far=depth*2;
    map.camera.updateProjectionMatrix();
    light.target.position.copy(focus);
    light.position.copy(focus).addScaledVector(axis,depth);
    previous.copy(axis);
    oldTarget.copy(focus);
    previousHalf=half;
    map.needsUpdate=true;
    elapsed=0;
  };
}

export async function createSky({scene, renderer, camera, bytes, texture, quality}) {
  const high=quality!=='low';
  const [fair, grey, dusk, front, sea, roofs] = await Promise.all([
    texture('sky/fair.webp'), texture('sky/grey.webp'),
    texture('sky/dusk.webp'), texture('sky/front.webp'),
    bytes('sky/sea.bin'), bytes('sky/roofs.bin')
  ]);
  const previousFog=scene.fog, previousBackground=scene.background;
  const background=new THREE.Color();
  const fog=new THREE.FogExp2(0xffffff,.00083);
  const light=new THREE.DirectionalLight(0xffffff,2.7);
  const fill=new THREE.HemisphereLight(0xffffff,0xffffff,1.31);
  light.name='Linshui / Sun and moon';
  fill.name='Linshui / Sky and earth';
  const frame={
    sun:new THREE.Vector3(), phases:new THREE.Vector3(), weather:new THREE.Vector3(),
    drift:new THREE.Vector3(), air:new THREE.Color(), light, fill, fog,
    day:1, night:0, dusk:0, elevation:0, power:1
  };
  frame.horizon=frame.air;
  const sky=createAtmosphere(camera,[fair,grey,dusk,front],sea,high,frame);
  const rainSheet=createRain(scene,renderer,camera,roofs,high,frame);
  const follow=solarShadow(scene,camera,light,high);
  const eye=new THREE.Vector3();
  const temp=new THREE.Color();
  scene.add(sky.mesh,light,fill);
  scene.background=background;
  scene.fog=fog;
  let bearing=.394, travel=0, disposed=false;

  function update(state={},dt=0) {
    if(disposed) return frame;
    const preset=presets[state.weather]??presets.Sun;
    const cloud=unit(state.cloud??preset[0]), rain=unit(state.rain??preset[1]);
    const wet=unit(state.wet??preset[2]), wind=unit(state.wind??preset[3]);
    const minutes=Number.isFinite(state.minutes)?state.minutes:585;
    dt=Number.isFinite(dt)?Math.max(0,dt):0;
    solarAt(minutes,frame);
    const {day,night,dusk,power}=frame;
    const warm=dusk*(1.-cloud*.84);
    const daylight=day*(1.-.501*rain);
    frame.phases.set(day,dusk,night);
    frame.weather.set(cloud,rain,wet);
    // Integrate displacement instead of scaling absolute time by wind.
    // A weather transition never restarts or jumps the cloud layer.
    bearing+=dt*(.00043+.00113*rain+.00018*wind);
    travel+=dt*(.91+1.84*rain+.28*wind);
    frame.drift.set(bearing%(2*Math.PI),(-.91*travel)%1490,(.312*travel)%1490);

    // The cloud scan shapes the sky, while these two physical lights also
    // work on ordinary glTF materials without patching their shader sources.
    light.color.setRGB(1,.958,.874)
      .lerp(temp.setRGB(.904,.943,1),cloud)
      .lerp(temp.setRGB(1,.563,.292),warm)
      .lerp(temp.setRGB(.424,.633,1),night);
    const beam=2.91*power*mix(1,.123,cloud)+.315*night;
    light.intensity=Math.hypot(beam*(1.-.809*rain),.0045);
    fill.color.setRGB(.729,.841,1)
      .lerp(temp.setRGB(.898,.924,.994),cloud)
      .lerp(temp.setRGB(1,.684,.556),warm*.76)
      .lerp(temp.setRGB(.388,.556,.953),night);
    fill.groundColor.setRGB(.739,.656,.546)
      .lerp(temp.setRGB(.662,.687,.708),cloud)
      .lerp(temp.setRGB(.793,.486,.386),warm)
      .lerp(temp.setRGB(.242,.309,.516),night);
    fill.intensity=mix(.565,1.384+.339*cloud,day)*(.995-(.31+.23*day)*rain);
    frame.air.setRGB(.643,.883,1.149)
      .lerp(temp.setRGB(.576,.687,.811),cloud)
      .multiplyScalar(.44+.56*daylight-.279*rain)
      .lerp(temp.setRGB(.321,.184,.162),warm)
      .lerp(temp.setRGB(.035,.045,.081),night);
    fogColor(frame.air,fog.color,renderer);
    background.copy(fog.color);
    camera.getWorldPosition(eye);
    const altitude=smooth(22,216,eye.y);
    fog.density=(.00078+.00069*cloud+.00028*wind+.0034*rain*rain)
                *(1.-.51*altitude)*(1.-.22*night);
    follow(frame,dt,eye,cloud);
    rainSheet.update(dt,wind);
    return frame;
  }

  update();
  return {
    update, light, fill, roofAt:rainSheet.roofAt,
    dispose() {
      if(disposed) return;
      disposed=true;
      rainSheet.dispose();
      sky.dispose();
      if(scene.fog===fog) scene.fog=previousFog;
      if(scene.background===background) scene.background=previousBackground;
      light.removeFromParent();
      light.target.removeFromParent();
      fill.removeFromParent();
      light.dispose();
      fill.dispose();
    }
  };
}
