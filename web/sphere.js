// Render only while a visitor drags, zooms or changes stops. The full 3D
// viewer uses a separate canvas and takes over once its assets are ready.
export function sphere(canvas){
  const gl=canvas.getContext('webgl2',{alpha:false,antialias:false,depth:false,powerPreference:'low-power'})
  if(!gl)throw Error('WebGL 2 unavailable')
  const program=gl.createProgram()
  const shaders=[
    [gl.VERTEX_SHADER,'#version 300 es\nout vec2 point;void main(){point=vec2(gl_VertexID==1?3.:-1.,gl_VertexID==2?3.:-1.);gl_Position=vec4(point,0.,1.);}'],
    [gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;in vec2 point;uniform sampler2D image;uniform vec4 view;uniform float bias;out vec4 outColor;\n'+
    'void main(){'+
      'vec3 p=normalize(vec3(point*view.xy,1.));'+
      'float up=cos(view.w)*p.y+sin(view.w)*p.z;'+
      'float front=cos(view.w)*p.z-sin(view.w)*p.y;'+
      // Match the angular sampling in tools/panoramas.mjs.
      'vec2 a=vec2(.5*(atan(p.x,front)+view.z),-asin(clamp(up,-1.,1.)));'+
      'vec2 uv=.5+atan(sin(a),bias*cos(a))*.3183098862;'+
      'outColor=texture(image,uv);'+
    '}']
  ]
  for(const [type,src] of shaders){
    const shader=gl.createShader(type)
    gl.shaderSource(shader,src);gl.compileShader(shader)
    if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader))
    gl.attachShader(program,shader);gl.deleteShader(shader)
  }
  gl.linkProgram(program)
  if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program))
  gl.useProgram(program)
  const view=gl.getUniformLocation(program,'view'),map=gl.createTexture()
  gl.bindTexture(gl.TEXTURE_2D,map)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MIN_FILTER,gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_MAG_FILTER,gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D,gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE)
  const clamp=(x,a,b)=>Math.min(b,Math.max(a,x))
  let yaw=0,pitch=0,zoom=1,ready=false,aerial=false,drag=null
  function draw(){
    if(!ready)return
    const w=innerWidth,h=innerHeight,dpr=Math.min(devicePixelRatio,1.5,Math.sqrt(2200000/(w*h)))
    const width=Math.round(w*dpr),height=Math.round(h*dpr)
    if(canvas.width!==width||canvas.height!==height){canvas.width=width;canvas.height=height}
    gl.viewport(0,0,width,height)
    const aspect=w/h
    const focus=(aerial?clamp(.64/aspect,.31,1.31):clamp(1.065/aspect,.51,1.02))*zoom
    gl.uniform1f(gl.getUniformLocation(program,'bias'),aerial?.31:.595)
    gl.uniform4f(view,focus*aspect,focus,yaw,pitch)
    gl.drawArrays(gl.TRIANGLES,0,3)
  }
  function turn(dx,dy){
    yaw+=dx
    pitch=clamp(pitch+dy,-1.54,1.54)
    draw()
  }
  function reset(up){yaw=0;pitch=up;zoom=1;draw()}
  const listeners=new AbortController(), options={signal:listeners.signal}
  window.addEventListener('resize',draw,options)
  canvas.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0)return
    drag={x:e.clientX,y:e.clientY,id:e.pointerId}
    canvas.setPointerCapture(e.pointerId)
  },options)
  canvas.addEventListener('pointermove',e=>{
    if(e.pointerId!==drag?.id)return
    const factor=zoom*(aerial?.85:1.65)/Math.min(1100,Math.max(390,innerWidth))
    turn((drag.x-e.clientX)*factor,(e.clientY-drag.y)*factor)
    drag.x=e.clientX;drag.y=e.clientY
  },options)
  canvas.addEventListener('lostpointercapture',()=>{drag=null},options)
  canvas.addEventListener('wheel',e=>{
    e.preventDefault()
    zoom=clamp(zoom*Math.exp(e.deltaY*.001),.54,1.62)
    draw()
  },{...options,passive:false})
  return {
    turn,reset,
    update(image,isAerial,up){
      gl.bindTexture(gl.TEXTURE_2D,map)
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGB,gl.RGB,gl.UNSIGNED_BYTE,image)
      gl.generateMipmap(gl.TEXTURE_2D)
      if(gl.getError())throw Error('Panorama texture unavailable')
      aerial=isAerial
      ready=true
      reset(up)
    },
    orientation:()=>({yaw,pitch}),
    dispose(){
      listeners.abort()
      ready=false
      gl.deleteTexture(map);gl.deleteProgram(program)
      gl.getExtension('WEBGL_lose_context')?.loseContext()
    }
  }
}
