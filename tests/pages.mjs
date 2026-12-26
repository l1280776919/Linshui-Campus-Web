// Run a local Pages deployment in a subfolder. Exercise the preview without
// downloading a single model, then test the handoff and a dropped request.
import {createServer} from 'node:http'
import {readFileSync,existsSync,createReadStream,mkdirSync,statSync} from 'node:fs'
import {chromium} from 'playwright-core'
import {fileURLToPath} from 'node:url'
import {extname,join,resolve,sep} from 'node:path'
import {once} from 'node:events'
import assert from 'node:assert/strict'

const repo=fileURLToPath(new URL('../',import.meta.url))
const root=resolve(repo,'docs')
const target=resolve(repo,'artifacts/pages')
mkdirSync(target,{recursive:true})
const prefix='/Linshui-Campus-Web/'
const mime={'.js':'application/javascript','.woff2':'font/woff2','.html':'text/html; charset=utf-8','.css':'text/css','.webp':'image/webp','.svg':'image/svg+xml'}
let failure=false,recovered=false
const server=createServer((req,res)=>{
  const u=new URL(req.url,'http://localhost')
  const name=u.pathname.slice(prefix.length)||'index.html'
  const file=resolve(root,name)
  if(!u.pathname.startsWith(prefix)||!file.startsWith(root+sep)||!existsSync(file)||!statSync(file).isFile()){
    res.writeHead(404);res.end();return
  }
  if(name==='packs/site/index.json.js'){
    if(!failure){
      failure=true
      res.writeHead(503);res.end();return
    }
    if(u.searchParams.get('retry'))recovered=true
  }
  res.writeHead(200,{'Content-Type':mime[extname(name)]||'application/octet-stream','Content-Length':statSync(file).size})
  createReadStream(file).pipe(res)
})
server.listen(0,'127.0.0.1')
await once(server,'listening')
const url='http://127.0.0.1:'+server.address().port+prefix
const browser=await chromium.launch({headless:true,
  executablePath:[process.env.LS_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',chromium.executablePath(),'/usr/bin/chromium','/usr/bin/google-chrome']
    .find(p=>p&&existsSync(p)),
  args:['--no-first-run','--disable-background-networking','--enable-webgl','--enable-unsafe-swiftshader','--ignore-gpu-blocklist',
    ...(process.platform==='win32'?['--use-angle=d3d11']:[])]
})
const stops=JSON.parse(readFileSync(join(repo,'data/entry.json')))
const problems=[]
async function open(search,options={}){
  const p=await browser.newPage({viewport:{width:1440,height:810},...options})
  const paths=[]
  p.on('pageerror',e=>{problems.push(e.message);console.error(e.message)})
  p.on('console',m=>{
    if(m.type()==='error'&&!m.text().includes('503')){
      problems.push(m.text().slice(0,160))
      console.error(m.text().slice(0,160))
    }
  })
  p.on('request',r=>{
    if(r.url().startsWith(url))paths.push(r.url().slice(url.length))
    else if(/^https?:/.test(r.url()))problems.push('external URL: '+r.url().slice(0,120))
  })
  p.setDefaultTimeout(35000)
  await p.goto(url+'?check=1&'+search,{waitUntil:'domcontentloaded'})
  return {p,paths}
}
async function photo(p,name){
  await p.waitForFunction(()=>document.fonts.status==='loaded')
  await p.waitForTimeout(430)
  await p.screenshot({path:join(target,name+'.png')})
}
async function view(p,title){
  await p.waitForFunction(t=>document.querySelector('#tourTitle')?.textContent===t&&
    document.querySelector('#tourPhoto.ready:not(.switching)'),title)
  assert.equal(await p.evaluate(()=>document.querySelector('#tourPhoto').getContext('webgl2').getError()),0)
}
async function world(p,id,quality){
  await p.waitForFunction(id=>window.__world?.s.stop===id&&__world.campus.stats.pending===0,id,{timeout:60000})
  const s=await p.evaluate(()=>({gl:__world.renderer.getContext().getError(),
    trees:__world.grove.stats.trees,quality:__world.s.quality,mode:__world.s.mode,
    triangles:__world.renderer.info.render.triangles}))
  assert.equal(s.gl,0)
  assert.equal(s.trees,649)
  assert.equal(s.quality,quality)
  assert.equal(s.mode,id?'walk':'orbit')
  assert(s.triangles>10000)
  assert.deepEqual(problems,[])
}
try{
  const {p,paths}=await open('tour=1')
  await view(p,'云海 · 校园全景')
  await photo(p,'orbit')
  await p.click('#tourNext')
  await view(p,stops.Classroom.label)
  await photo(p,'classroom')
  await p.click('#tourPicker')
  assert.equal(await p.locator('[data-panorama]').count(),21)
  await photo(p,'menu')
  await p.keyboard.press('Escape')
  for(const [id,stop] of Object.entries(stops)){
    await p.click('#tourPicker')
    await p.click('[data-panorama="'+id+'"]')
    await view(p,stop.label)
    assert.equal(new URL(p.url()).searchParams.get('place'),id)
  }
  assert(!paths.some(path=>path.startsWith('campus.js')||path.includes('packs/')||path.includes('mips/')))
  console.log('All 21 panoramas loaded, no 3D downloads')
  await p.click('#tourPicker')
  await p.click('[data-panorama="Classroom"]')
  await view(p,stops.Classroom.label)
  await p.mouse.move(612,372);await p.mouse.down();await p.mouse.move(812,421,{steps:10});await p.mouse.up()
  await photo(p,'dragged')
  await p.click('#begin3d')
  await world(p,'Classroom','high')
  assert(failure && recovered)
  assert(!new URL(p.url()).searchParams.has('tour'))
  await p.waitForFunction(()=>!window.__campusTour)
  await p.waitForTimeout(1100)
  assert(paths.includes('packs/finish/mask.webp.js'))
  assert(paths.includes('mips/mask.webp'))
  const yaw=await p.evaluate(()=>__world.camera.rotation.y)
  assert(yaw>Math.PI*.45,'Panning before handoff should change the starting direction')
  await photo(p,'handoff')
  console.log('HTTP 503 recovered, high-resolution textures requested, view direction retained')
  await p.close()
  const {p:mobile,paths:touch}=await open('tour=1&place=North',{hasTouch:true,isMobile:true,deviceScaleFactor:2,viewport:{width:390,height:844}})
  await view(mobile,stops.North.label)
  await photo(mobile,'phone')
  await mobile.tap('#tourPicker')
  await photo(mobile,'phone-menu')
  await mobile.tap('[data-panorama="Island"]')
  await view(mobile,stops.Island.label)
  await mobile.setViewportSize({width:844,height:390})
  await photo(mobile,'landscape')
  await mobile.tap('#begin3d')
  await world(mobile,'Island','low')
  await mobile.waitForTimeout(820)
  assert(!touch.includes('packs/finish/mask.webp.js'))
  await mobile.close()
  console.log('Mobile panorama, touch selection, orientation and low profile passed')
  const {p:normal}=await open('time=14:37&weather=Storm&paused=1')
  await world(normal,'','high')
  assert.equal(await normal.locator('#clock').innerText(),'14:37')
  assert.equal(await normal.locator('#typeName').innerText(),'暴雨')
  await normal.close()
  assert.deepEqual(problems,[])
  console.log('Default 3D entry and weather link passed')
}finally{
  await browser.close()
  server.close()
}
