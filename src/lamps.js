import * as THREE from 'three'
import {bytes,json} from './files.js'

// The original 99 glass diffusers are baked separately in UE because these
// lights exist only during play. Keep them attached to the exact same poles.
export async function streetLights(root){
  const [meshBytes,centers]=await Promise.all([bytes('finish/lenses.bin'),json('finish/lenses.json')])
  const count=meshBytes.length/16
  const floats=new Float32Array(meshBytes.buffer,meshBytes.byteOffset,count*4)
  const positions=new Float32Array(count*3),color=new Uint8Array(count*3)
  for(let i=0;i<count;i++){
    positions[i*3]=floats[4*i]*.01
    positions[i*3+1]=floats[4*i+2]*.01
    positions[i*3+2]=floats[4*i+1]*.01
    color.set(meshBytes.subarray(i*16+12,i*16+15),i*3)
  }
  const panels=new THREE.BufferGeometry()
  panels.setAttribute('position',new THREE.BufferAttribute(positions,3))
  panels.setAttribute('color',new THREE.BufferAttribute(color,3,true))
  const lit=new THREE.MeshBasicMaterial({side:THREE.DoubleSide,vertexColors:true})
  const fixtures=new THREE.Mesh(panels,lit)
  fixtures.name='Lamp glass / 99 fixtures'
  root.add(fixtures)
  const halos=new THREE.BufferGeometry()
  halos.setAttribute('position',new THREE.Float32BufferAttribute(centers.flatMap(x=>x.slice(0,3)),3))
  halos.setAttribute('cool',new THREE.Float32BufferAttribute(centers.map(x=>x[3]),1))
  const uniforms={brightness:{value:0},height:{value:900}}
  const bloom=new THREE.ShaderMaterial({
    uniforms,transparent:true,depthWrite:false,blending:THREE.AdditiveBlending,
    vertexShader:`
      attribute float cool;
      uniform float height;
      varying vec3 tone;
      varying float alpha;
      void main(){
        vec4 aim=modelViewMatrix*vec4(position,1.);
        float d=length(aim.xyz);
        float radius=mix(1.47,1.11,cool);
        // Offset the sprite toward the viewer just beyond its own cover.
        aim.xyz*=max(.01,1.-.24/max(.01,d));
        gl_Position=projectionMatrix*aim;
        gl_PointSize=clamp(radius*height*projectionMatrix[1][1]/max(d,1.),4.,218.);
        tone=mix(vec3(1.,.564,.211),vec3(.573,.788,1.),cool);
        alpha=mix(1.,.23,cool)*(1.-smoothstep(240.,610.,d))*smoothstep(.3,2.2,d);
      }
    `,
    fragmentShader:`
      varying vec3 tone;
      varying float alpha;
      uniform float brightness;
      void main(){
        float r=length(gl_PointCoord-.5)*2.;
        float a=exp(-r*5.7)*.51+.13*(1.-smoothstep(.0,1.,r));
        gl_FragColor=vec4(tone,brightness*alpha*a);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  })
  const points=new THREE.Points(halos,bloom)
  points.name='Lamp scatter'
  points.renderOrder=23
  root.add(points)
  return function update(evening,height,wet){
    points.visible=fixtures.visible=evening>.012
    lit.color.setScalar(1.+6.*evening)
    uniforms.height.value=height
    uniforms.brightness.value=evening*(.53+.34*wet)
  }
}
