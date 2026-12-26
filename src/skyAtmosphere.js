// Coordinates are glTF metres: Y is up, Z points south. Sky is drawn last in
// the opaque pass, behind the terrain. Hidden fragments do no volume work.
import * as THREE from 'three';
import { unzlibSync } from 'three/addons/libs/fflate.module.js';

function billows(bytes) {
  const header = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (header.getUint32(0) !== 0x4c535631) throw new Error('Invalid LSV1 cloud field');
  const w = header.getUint16(4, true), h = header.getUint16(6, true), d = header.getUint16(8, true);
  const data = unzlibSync(bytes.subarray(10));
  if (data.length !== w * h * d * 4 || !w || !h || !d) throw new Error('Truncated cloud field');
  const tex = new THREE.Data3DTexture(data, w, h, d);
  tex.name = 'Linshui / Cloud bank';
  tex.format = THREE.RGBAFormat;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.wrapR = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

const skyVertex = /* glsl */ `
  uniform mat4 cameraInverse;
  varying vec3 skyRay;
  void main() {
    vec4 clip = vec4(position.xy, 1.0, 1.0);
    vec3 localRay = (cameraInverse * clip).xyz;
    skyRay = (vec4(localRay, 0.0) * viewMatrix).xyz;
    gl_Position = clip;
  }
`;

const skyFragment = /* glsl */ `
  precision highp sampler3D;
  uniform sampler3D bank;
  uniform sampler2D fair;
  uniform sampler2D grey;
  uniform sampler2D duskScan;
  uniform sampler2D front;
  uniform vec3 sun;
  uniform vec3 phases; // daylight, dusk, night
  uniform vec3 weather; // cloud, rain, retained water
  uniform vec3 drift; // upper layer yaw, planar motion in metres
  uniform vec3 air;
  varying vec3 skyRay;
  const float TWO_PI_SKY = 6.283185307179586;
  const vec3 whitePoint = vec3(.2126, .7152, .0722);

  float limit(float x) { return clamp(x, 0., 1.); }
  float sq(float x) { return x * x; }
  vec3 unpackHDR(vec3 value) { return .125 * (exp2(value * 6.) - 1.); }

  vec3 starsAndMoon(vec3 r, vec3 moon) {
    vec2 pos = r.xz / (1.018 + max(0., r.y)) * 278.;
    vec2 id = floor(pos);
    vec3 h = fract(id.xyx * vec3(.1031,.1030,.0973));
    h += dot(h, h.yzx + 33.33);
    vec3 seed = fract((h.xxy + h.yzz) * h.zyx);
    vec2 shift = fract(pos) - .15 - .70 * seed.xy;
    float stars = exp(-dot(shift,shift) * 83.) * smoothstep(.988, 1., seed.z);
    vec3 light = mix(vec3(.192,.281,.416),vec3(.72,.59,.407),seed.y)
               * stars * smoothstep(.09,.41,r.y);
    float disc = length(r - moon);
    float disk = 1. - smoothstep(.0073, .0087, disc);
    // A silver-blue halo and faint variations across the lunar surface.
    vec3 tangent = normalize(vec3(moon.z, .00001, -moon.x));
    vec2 uv = vec2(dot(r,tangent),dot(r,cross(moon,tangent))) * 123.;
    float craters = .95 + .072 * sin(dot(uv,vec2(11.,6.))) * cos(uv.y*13.);
    light += vec3(.594,.767,1.) * (disk * craters * 1.61 + .08*exp(-29.*disc) + .009*exp(-6.*disc));
    return light;
  }

  // Volume derived from the UE LS_CloudBank atlas. The fields encode density,
  // two side-normal components and sky transmittance. Trilinear volume fetches
  // avoid both atlas gutters and multiple texture reads per step.
  vec3 sea(vec3 r, vec3 horizon, float facing) {
    float cloud = weather.x, rain = weather.y, twilight = phases.y, night = phases.z;
    float below = max(.035,-r.y);
    float entry = max(0.,cameraPosition.y + 34.);
    float inside = max(0.,-cameraPosition.y - 34.);
    float depth = max(.1,288. - inside);
    vec2 pos = cameraPosition.xz + r.xz * (entry / below) + vec2(343.,-187.) + drift.yz;
    vec3 dir = normalize((sun.y > -.034 ? sun : -sun) + vec3(0.,.274,0.));
    vec3 light = mix(vec3(1.055,1.14,1.26),vec3(.552,.633,.712),cloud);
    vec3 shade = mix(vec3(.103,.169,.291),vec3(.078,.111,.165),cloud);
    float warm = twilight * (1. - cloud * .84);
    light = mix(light,vec3(1.414,.678,.326) * (.714+.324*facing),warm);
    shade = mix(shade,vec3(.266,.156,.221) * (.62+.38*facing),warm);
    float energy = (.52+.48*smoothstep(-.11,.184,sun.y))*(1. - .601*rain);
    light = mix(light*energy,vec3(.045,.069,.118),night);
    shade = mix(shade*energy,vec3(.008,.015,.038),night);
    vec3 gap = mix(vec3(.061,.139,.242)*(1.-.55*rain),vec3(.004,.008,.022),night);
    float dz = depth / float(SEA_STEPS);
    float ds = dz / below;
    // A bounded, fixed per-pixel offset avoids repeating diagonal interference
    // between adjacent layers, especially parallel to the distant horizon.
    vec3 h = fract(floor(gl_FragCoord.xyx)*vec3(.1031,.1030,.0973));
    h += dot(h,h.yzx+33.33);
    float jitter = .5 + (fract((h.x+h.y)*h.z)-.5)*(.206+.49*smoothstep(12.,46.,ds));
    vec3 start = vec3(pos / 1088., inside / 288.);
    vec3 delta = vec3(r.xz * (ds / 1088.), dz / 288.);
    // Filter the distance travelled by each ray step. At grazing angles a
    // step covers several 11.8 m voxels, even in a high-resolution viewport.
    float footprint = clamp(log2(ds/23.5),0.,3.28);
    float opacity = (.0215 + .017 * cloud) * ds;
    float trans = 1.;
    vec3 sum = vec3(0.);
    for(int i=0;i<SEA_STEPS;++i) {
      vec3 q = start + delta * (float(i) + jitter);
      vec4 f = textureLod(bank,q,footprint);
      #if SEA_STEPS > 20
      vec4 fine=textureLod(bank,vec3(q.xy*3.31+vec2(.214,.177),q.z),footprint);
      f.x=mix(f.x,f.x*(.55+fine.x*1.16),.61);
      f.yz=mix(f.yz,fine.yz,.296);
      f.w=mix(f.w,fine.w,.176);
      #endif
      float mass = limit((f.x-.145*(1.-cloud))*1.12);
      float a = 1. - exp2(-mass*opacity);
      vec2 slope = (f.yz - .5)*2.;
      vec3 normal = normalize(vec3(slope.x, sqrt(limit(1.-dot(slope,slope)))+.193, slope.y));
      float diffuse = limit(.638*dot(normal,dir)+.362);
      float lit = (.109+.891*diffuse)*(.21+.79*f.w);
      float ambient = (.157+.843*f.w)*(.41+.59*normal.y);
      float gain = mix(lit,ambient,.15+.585*cloud) * (.673+.33*smoothstep(.146,.69,f.w));
      sum += (trans*a) * mix(shade,light,gain);
      trans *= 1.-a;
      if(trans < .018) break;
    }
    float distanceToCloud = (entry + 111.) / below;
    float extinction = 1. - exp2(-.00027*distanceToCloud*(1.+.54*cloud+rain));
    vec3 mist = mix(horizon*.63,vec3(.012,.022,.042),night);
    return mix(sum+trans*gap,mist,extinction);
  }

  vec3 upperSky(vec3 r, vec3 horizon, vec2 solarAxis, float facing) {
    float cloud = weather.x, rain = weather.y, daylight = phases.x, dusk = phases.y, night = phases.z;
    float up = limit(r.y);
    float width = max(.0001,length(r.xz));
    float yaw = atan(r.z,r.x+.0000001) / TWO_PI_SKY;
    float phase = drift.x / TWO_PI_SKY;
    float pol = atan(width,max(.059,up*1.47 + .059)) * .6366197724;
    vec2 uv = vec2(yaw-phase+.416,pol);
    // Measured fair-weather cloud structure over a clean air gradient.
    vec3 dayScan = min(unpackHDR(texture2D(fair,uv).rgb),vec3(3.4));
    float cotton = smoothstep(.465,.883,dayScan.r/max(.015,dayScan.b));
    float airDepth = 1.-pow(1.-up,1.88);
    vec3 clear = mix(vec3(.364,.624,1.067),vec3(.037,.153,.462),airDepth);
    vec3 skyBlue = mix(clear,dayScan * vec3(.513,.886,1.226),.39);
    vec3 sunlitCloud = dayScan * vec3(.933,.951,.987) + vec3(.072,.091,.14);
    vec3 fairSky = mix(skyBlue,sunlitCloud,cotton);
    vec3 cloudy = min(unpackHDR(texture2D(grey,uv+vec2(.119,0.)).rgb),vec3(3.24));
    float luminance = dot(cloudy,whitePoint);
    float spread = clamp((luminance-.29)*.716,.032,1.38);
    vec3 overcast = mix(vec3(.748,.848,.981)*spread,cloudy*.52,.419);
    float storm = smoothstep(.18,1.,rain);
    if(storm > .001) {
      float elevation = atan(width,.45+1.15*up) * .86811787;
      float squall = dot(min(unpackHDR(texture2D(front,vec2(yaw-2.*phase+.314,
                         clamp(elevation,0.,.999))).rgb),vec3(2.14)),whitePoint);
      float mass = pow(limit((squall-.169)/1.09),.91);
      vec3 heavy = vec3(.566,.687,.885)*(.049+.236*mass+.125*spread)*(1.-.21*up);
      overcast=mix(overcast*(.975-.46*rain),heavy*.782,storm);
    }
    vec3 day=mix(fairSky,overcast,cloud);
    // Orient the warm region of the dusk capture towards the ephemeris.
    vec3 evening=vec3(0.);
    if(dusk > .001) {
      vec2 alignment=vec2(dot(r.xz,solarAxis),solarAxis.x*r.z-solarAxis.y*r.x);
      float longitude=atan(alignment.y,alignment.x+.000001)/TWO_PI_SKY+.61011;
      float latitude=atan(width,.088+1.27*up)*.6366197724;
      vec3 scan=unpackHDR(texture2D(duskScan,vec2(longitude,latitude)).rgb);
      float rim=smoothstep(.79,3.48,dot(scan,whitePoint));
      vec3 sunrise=mix(vec3(.311,.189,.282),vec3(1.56,.572,.132),facing);
      evening=mix(sunrise,vec3(.042,.101,.218),smoothstep(-.016,.60,up));
      evening*=.517+.455*rim;
      evening+=.102*min(scan,vec3(4.5))*(.47+.53*facing);
      evening+=vec3(.253,.086,.022)*facing*rim;
      // Retain the shape and motion of the afternoon clouds into twilight.
      // Highlight the lit shoulders while leaving a cooler, denser underside.
      float shoulder=smoothstep(.35,1.31,dot(dayScan,whitePoint));
      vec3 base=vec3(.106,.088,.151)+evening*vec3(.214,.222,.353);
      vec3 edge=vec3(1.624,.613,.206)*(.436+.564*facing)+evening*.192;
      evening=mix(evening,mix(base,edge,shoulder),cotton*.623);
      evening=mix(evening,overcast*.271,cloud*.87);
    }
    vec3 midnight=mix(vec3(.027,.042,.079),vec3(.0028,.0063,.0204),smoothstep(-.031,.67,up));
    midnight*=.753+min(luminance,2.)*(.128+.289*cloud);
    midnight+=vec3(.026,.012,.005)*pow(1.-up,12.)*(.55+.45*cloud);
    vec3 environment=mix(mix(day,evening,dusk),midnight,night);
    environment=mix(horizon,environment,smoothstep(-.003,.136,up));
    float sunDistance=length(r-sun);
    float sunStrength=(1.-smoothstep(.00492,.00616,sunDistance))*11.5
                      +1.786*exp(-39.*sunDistance)+.324*exp(-5.7*sunDistance);
    vec3 hue=mix(vec3(1.,.38,.112),vec3(1.,.933,.806),smoothstep(.014,.51,sun.y));
    vec3 radiance=hue*sunStrength*(.15+.85*daylight);
    if(night>.001) radiance+=night*starsAndMoon(r,-sun);
    return environment + radiance * sq(1.-cloud) * smoothstep(0.,.007,r.y);
  }

  void main() {
    vec3 r=normalize(skyRay);
    vec2 axis=normalize(sun.xz+vec2(.000001,.000002));
    float facing=pow(limit(.45+.55*dot(normalize(r.xz+.00001),axis)),3.);
    vec3 horizon=air + vec3(.517,.142,.019)*facing*phases.y*(1.-phases.z)*(1.-weather.x);
    vec3 color=horizon;
    if(r.y>0.) color=upperSky(r,horizon,axis,facing);
    if(r.y<-.01) {
      float blend=smoothstep(.008,.117,-r.y)*smoothstep(-294.,-36.,cameraPosition.y);
      if(blend>.001) color=mix(horizon,sea(r,horizon,facing),blend);
    }
    gl_FragColor=vec4(max(color,vec3(.0001)),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
    // Dither a fraction of a display code value in long smooth gradients.
    gl_FragColor.rgb += (fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))))-.5)/302.;
  }
`;

export function createAtmosphere(camera, maps, payload, high, frame) {
  const volume = billows(payload);
  for (const t of maps) {
    t.colorSpace = THREE.NoColorSpace;
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.flipY = false;
    t.minFilter = t.magFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.needsUpdate = true;
  }
  const material = new THREE.ShaderMaterial({
    name:'Linshui / Daylight and parallax clouds',
    vertexShader:skyVertex, fragmentShader:skyFragment,
    fog:false, depthWrite:false, depthTest:true, depthFunc:THREE.LessEqualDepth,
    defines:{SEA_STEPS:high ? 30 : 16},
    uniforms:{
      cameraInverse:{value:camera.projectionMatrixInverse}, sun:{value:frame.sun},
      phases:{value:frame.phases}, weather:{value:frame.weather}, air:{value:frame.air},
      drift:{value:frame.drift}, bank:{value:volume}, fair:{value:maps[0]},
      grey:{value:maps[1]}, duskScan:{value:maps[2]}, front:{value:maps[3]}
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute([-1,-1,0, 3,-1,0, -1,3,0],3));
  const mesh = new THREE.Mesh(geo,material);
  mesh.name='Linshui / Atmosphere';
  mesh.frustumCulled=false;
  mesh.renderOrder=1000000;
  mesh.onBeforeRender = (_,__,view) => {
    material.uniforms.cameraInverse.value = view.projectionMatrixInverse;
  };
  mesh.raycast = () => {};
  return {
    mesh,
    dispose() {
      mesh.removeFromParent();
      material.dispose();
      geo.dispose();
      volume.dispose();
      for(const tex of maps) tex.dispose();
    }
  };
}
