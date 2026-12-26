// Render the optional low-bandwidth tour from the local Three.js campus.
// Each scene is photographed in six directions, then projected onto a sphere.
// This tool runs only when regenerating the published preview imagery.
import {chromium} from 'playwright-core'
import {existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const output=join(root,'web','views')
mkdirSync(output,{recursive:true})
const stops=JSON.parse(readFileSync(join(root,'data/entry.json')))
const names=['orbit',...Object.keys(stops)]
const browser=await chromium.launch({
  headless:true,
  executablePath:[process.env.LS_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',chromium.executablePath(),'/usr/bin/chromium','/usr/bin/google-chrome']
    .find(p=>p&&existsSync(p)),
  args:['--disable-background-networking','--ignore-gpu-blocklist','--enable-webgl','--enable-unsafe-swiftshader',
    ...(process.platform==='win32'?['--use-angle=d3d11']:[])]
})
try {
  const page=await browser.newPage({viewport:{width:1152,height:1152}})
  await page.route(/^https?:/,route=>route.abort())
  page.on('pageerror',err=>console.error(err))
  const href=pathToFileURL(join(root,'dist/index.html')).href
  await page.goto(href+'?check=1&paused=1&time=10:24&q=high')
  await page.waitForFunction(()=>!!window.__world,null,{timeout:60000})
  await page.evaluate(()=>{
    // During capture, advance the simulation only on explicit draw calls.
    const raf=window.requestAnimationFrame.bind(window)
    const w=__world,original=w.draw
    w.draw=(dt,...args)=>original(0,...args)
    // Supersample the cube so the initial view can resolve balcony rails
    // and classroom lettering. Keep the CSS size fixed during these renders.
    const size=2496
    w.renderer.setPixelRatio(1)
    w.renderer.setSize(size,size,false)
    const atlas=document.createElement('canvas')
    atlas.width=size*3;atlas.height=size*2
    const paint=atlas.getContext('2d',{alpha:false})
    const output=document.createElement('canvas')
    output.width=3840;output.height=1920
    const gl=output.getContext('webgl2',{alpha:false,preserveDrawingBuffer:true})
    const program=gl.createProgram()
    for (const [type,source] of [
      [gl.VERTEX_SHADER,'#version 300 es\nout vec2 uv;void main(){uv=vec2(gl_VertexID==1?2.:0.,gl_VertexID==2?2.:0.);gl_Position=vec4(uv*2.-1.,0.,1.);}'],
      [gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;in vec2 uv;uniform sampler2D atlas;uniform float bias;out vec4 color;\n'+
      'void main(){'+
        // Spend more texels in the forward direction without cropping the sphere.
        'vec2 a=atan(tan(3.14159265*(uv-.5))*bias);float phi=2.*a.x,theta=a.y;'+
        'vec3 r=vec3(sin(phi)*cos(theta),sin(theta),cos(phi)*cos(theta));'+
        'vec3 v=abs(r);float f=0.;vec2 st;'+
        'if(v.z>=v.y&&v.z>=v.x){if(r.z>0.){st=r.xy/v.z;}else{f=2.;st=vec2(-r.x,r.y)/v.z;}}'+
        'else if(v.x>=v.y){if(r.x>0.){f=1.;st=vec2(-r.z,r.y)/v.x;}else{f=3.;st=vec2(r.z,r.y)/v.x;}}'+
        'else if(r.y>0.){f=4.;st=vec2(r.x,-r.z)/v.y;}else{f=5.;st=vec2(r.x,r.z)/v.y;}'+
        'vec2 tile=vec2(mod(f,3.),floor(f/3.));'+
        'color=texture(atlas,(tile+.5+vec2(st.x,-st.y)*.5/tan(radians(46.)))/vec2(3.,2.));}']
    ]){
      const shader=gl.createShader(type)
      gl.shaderSource(shader,source);gl.compileShader(shader)
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
      gl.attachShader(program,shader)
    }
    gl.linkProgram(program)
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
    gl.useProgram(program)
    gl.bindTexture(gl.TEXTURE_2D,gl.createTexture())
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
    const frame=()=>new Promise(r=>raf(r))
    window.capture=async id=>{
      if(id==='orbit')w.mode('orbit')
      else w.visit(id)
      const cam=w.camera, yaw=cam.rotation.y
      cam.aspect=1;cam.fov=92;cam.updateProjectionMatrix()
      const turn=i=>{
        const pitch=[0,0,0,0,1,-1][i]
        cam.rotation.set(pitch*Math.PI*.5,yaw-(i<4?i:0)*Math.PI*.5,0,'YXZ')
        w.draw(0)
      }
      for(let i=0;i<6;++i)turn(i)
      const start=performance.now()
      while(w.campus.stats.pending){
        if(performance.now()-start>60000)throw Error('Mesh timeout: '+id)
        await frame()
      }
      for(let i=0;i<6;++i){
        turn(i)
        paint.drawImage(w.renderer.domElement,i%3*size,Math.floor(i/3)*size)
      }
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,atlas)
      gl.uniform1f(gl.getUniformLocation(program,'bias'),id==='orbit'?.31:.595)
      gl.drawArrays(gl.TRIANGLES,0,3)
      if(gl.getError())throw Error('Panorama projection failed')
      return output.toDataURL('image/webp',id==='orbit'?.905:.84).split(',')[1]
    }
  })
  for(const id of process.argv.length>2?process.argv.slice(2):names){
    if(!names.includes(id))throw Error('Unknown stop: '+id)
    const image=Buffer.from(await page.evaluate(stop=>window.capture(stop),id),'base64')
    if(image.length<8000||image.toString('ascii',8,12)!=='WEBP')throw Error('Invalid render: '+id)
    writeFileSync(join(output,id+'.webp'),image)
    console.log(id,Math.ceil(image.length/1024)+' KiB')
  }
}finally{await browser.close()}
