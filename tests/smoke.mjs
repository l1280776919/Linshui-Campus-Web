// End-to-end WebGL smoke suite. No development server. Deny network access
// so a missing file or CDN dependency cannot be hidden by the local machine.
import assert from 'node:assert/strict'
import {readFile,access,stat,mkdir} from 'node:fs/promises'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {resolve} from 'node:path'
import {chromium} from 'playwright-core'
import {climate,stamp} from '../src/world.js'

const root=fileURLToPath(new URL('../',import.meta.url))
const target=resolve(root,process.env.CAMPUS_TEST_DIR||'artifacts/tests')
const portable=resolve(root,process.env.CAMPUS_HTML||'artifacts/Linshui-Campus-Web.html')
const folder=resolve(root,process.env.CAMPUS_DIST||'dist')
const stops=JSON.parse(await readFile(resolve(root,'data/entry.json')))
await mkdir(target,{recursive:true})
const launchOptions={headless:true,args:['--disable-background-networking','--enable-webgl','--ignore-gpu-blocklist','--no-first-run','--enable-unsafe-swiftshader']}
if(process.platform==='win32')launchOptions.args.push('--use-angle=d3d11')
for(const path of [process.env.LS_BROWSER,'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',chromium.executablePath(),'/usr/bin/chromium','/usr/bin/google-chrome'].filter(Boolean)){
  try{await access(path);launchOptions.executablePath=path;break}catch{}
}
const browser=await chromium.launch(launchOptions)
const problems=[]
const state={time:0,minutes:0,auto:true,paused:true,weather:'Sun',cloud:0,wind:0,wet:0,rain:0,rate:30}
for(const [t,type] of [[0,'Sun'],[659,'Sun'],[660,'Cloud'],[780,'Drizzle'],[825,'Rain'],[870,'Storm'],
    [930,'Rain'],[990,'AfterRain'],[1095,'Sun'],[1441,'Sun'],[-1,'Sun']]){
  state.minutes=t
  climate(state,.2,true)
  assert.equal(state.weather,type)
  assert(state.minutes>=0&&state.minutes<1440)
}
state.minutes=1439.5;state.paused=false
climate(state,1)
assert.equal(stamp(state.minutes),'00:00')
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms))
const settled=async page=>page.waitForFunction(()=>!!window.__world&&__world.campus.stats.pending===0)
async function capture(page,key){
  await page.screenshot({path:resolve(target,key+'.png')})
}
async function load(path,search,options={}){
  const page=await browser.newPage({viewport:{width:1440,height:810},...options})
  const requests=new Set()
  page.setDefaultTimeout(24000)
  page.on('pageerror',err=>problems.push('page: '+err.message))
  page.on('console',m=>{
    if(m.type()==='error'||m.text().includes('WebGL: INVALID'))problems.push(m.type()+': '+m.text().slice(0,370))
  })
  page.on('request',request=>{
    if(!/^(file|data|blob|about):/.test(request.url()))problems.push('external URL '+request.url().slice(0,200))
    if(request.url().startsWith('file:'))requests.add(request.url())
  })
  page.on('requestfailed',request=>problems.push('failed '+request.url().slice(0,170)))
  await page.route(/^https?:/,route=>route.abort())
  const start=Date.now()
  const url=pathToFileURL(path)
  url.search='?check=1&'+search
  await page.goto(url.href,{waitUntil:'domcontentloaded',timeout:60000})
  await page.waitForFunction(()=>!!window.__world||!document.getElementById('failure').hidden,null,{timeout:60000})
  assert(await page.evaluate(()=>!!window.__world),problems.join(', '))
  console.log('Ready',search,Date.now()-start,'ms')
  await settled(page)
  await page.evaluate(()=>document.fonts.ready)
  await sleep(550)
  return {page,requests}
}
const body=page=>page.evaluate(()=>({
  pos:__world.camera.position.toArray(),rot:__world.camera.quaternion.toArray(),
  mode:__world.s.mode,stop:__world.s.stop,clock:__world.s.minutes,rain:__world.s.rain,wet:__world.s.wet,
  weather:__world.s.weather,paused:__world.s.paused,quality:__world.s.quality,rate:__world.s.rate,
  gl:__world.renderer.getContext().getError(),tris:__world.renderer.info.render.triangles,
  pending:__world.campus.stats.pending,treeCount:__world.grove.stats.trees
}))
async function verify(page){
  const now=await body(page)
  assert.equal(now.gl,0)
  assert(now.tris>10000&&now.treeCount===649)
  assert(now.pos.every(Number.isFinite)&&now.rot.every(Number.isFinite))
  assert.deepEqual(problems,[])
  return now
}
async function timing(page,label){
  const perf=await page.evaluate(()=>new Promise(resolve=>{
    const deltas=[]
    let start
    function next(t){
      if(start)deltas.push(t-start)
      start=t
      if(deltas.length<60)return requestAnimationFrame(next)
      const sort=deltas.sort((a,b)=>a-b)
      const frame=sort[Math.floor(deltas.length/2)]
      resolve({medianMs:+frame.toFixed(2),p95Ms:+sort[56].toFixed(2),fps:Math.round(60000/deltas.reduce((a,b)=>a+b,0))})
    }
    requestAnimationFrame(next)
  }))
  console.log('Frame interval',label,perf)
}
async function desktop(){
  const {page:p}=await load(resolve(folder,'index.html'),'q=high&paused=1')
  const press=key=>p.keyboard.press(key)
  const click=selector=>p.locator(selector).click()
  const initial=await verify(p)
  assert.equal(initial.mode,'orbit')
  assert.equal(initial.quality,'high')
  await capture(p,'Campus')
  await timing(p,'Campus')
  await p.mouse.move(775,422);await p.mouse.down();await p.mouse.move(939,465,{steps:8});await p.mouse.up()
  await p.mouse.wheel(0,-350);await sleep(95)
  assert.notDeepEqual((await body(p)).pos,initial.pos)
  await press('r')
  await p.waitForFunction(()=>Math.abs(__world.camera.position.x-236.12)<.04)
  await click('#places')
  for(const [group,num] of [['study',8],['path',8],['life',4],['all',20]]){
    await click('[data-area="'+group+'"]')
    assert.equal(await p.locator('[data-place]:visible').count(),num)
    const boxes=await p.locator('[data-place]:visible').evaluateAll(bs=>bs.map(b=>b.getBoundingClientRect().toJSON()))
    assert(boxes[0].bottom<boxes[2].top,'Destination images overlap')
  }
  await capture(p,'Guide')
  await click('[data-place=Classroom]')
  await p.waitForFunction(()=>__world.s.stop==='Classroom')
  await settled(p);await sleep(490)
  await verify(p)
  await timing(p,'Classroom')
  await press('t')
  await click('[data-rate="120"]')
  assert.equal((await body(p)).rate,120)
  await press('p')
  assert.equal((await body(p)).paused,true)
  for(const key of ['Sun','Cloud','Drizzle','Rain','Storm','AfterRain']){
    await click('[data-weather="'+key+'"]')
    assert.equal((await body(p)).weather,key)
  }
  await p.locator('#timeSlider').fill('883')
  await click('#auto')
  await p.waitForFunction(()=>__world.s.weather==='Storm'&&__world.s.rain>.52)
  await capture(p,'Storm-settings')
  await press('Escape')
  await press('[')
  assert.equal((await body(p)).clock,853)
  await press(']')
  assert.equal((await body(p)).clock,883)
  await press('u')
  await press('y')
  await p.waitForFunction(()=>__world.s.weather==='AfterRain')
  await press('y')
  await press('h')
  assert(await p.locator('body').evaluate(b=>b.classList.contains('clean')))
  await press('h')
  await press('b')
  await p.waitForSelector('#audio[aria-pressed=true]')
  await press('b')
  await p.waitForSelector('#audio[aria-pressed=false]')
  await press('m')
  await click('[data-place="Island"]')
  await p.waitForFunction(()=>__world.s.stop==='Island')
  await settled(p)
  const entry=await body(p)
  await p.keyboard.down('w')
  await sleep(525)
  await p.keyboard.up('w')
  const stepped=await verify(p)
  assert(stepped.pos[0]<entry.pos[0]-.45,'Keyboard walk')
  await p.keyboard.down('Space');await sleep(168)
  assert((await body(p)).pos[1]>stepped.pos[1]+.12,'Jump')
  await p.keyboard.up('Space')
  await press('3')
  await p.waitForFunction(()=>__world.s.mode==='fly')
  const fly=await body(p)
  await p.keyboard.down('e');await sleep(350);await p.keyboard.up('e')
  assert((await body(p)).pos[1]>fly.pos[1]+1)
  await press('2')
  await p.waitForFunction(()=>__world.s.mode==='walk')
  await settled(p)
  console.log('Mouse, keys, walk, fly, jump, sound, date and weather passed')
  for(const [id,entry] of Object.entries(stops)){
    await click('#places')
    await click('[data-place="'+id+'"]')
    await p.waitForFunction(id=>__world.s.stop===id,id)
    await settled(p)
    const s=await verify(p)
    assert.equal(s.mode,'walk')
    assert.equal(s.pending,0)
    assert(Math.hypot(s.pos[0]-entry.pose[0]/100,s.pos[2]-entry.pose[1]/100)<.025,id)
    assert(Math.abs(s.pos[1]-entry.pose[2]/100-.63)<.20,id)
  }
  console.log('All 20 stops via guide passed')
  const old=await verify(p)
  await click('#settings')
  await click('#settingsPanel [data-quality=low]')
  await p.waitForFunction(()=>window.__world?.s.quality==='low')
  await settled(p)
  const after=await verify(p)
  assert.equal(after.stop,old.stop)
  assert(Math.hypot(...old.pos.map((v,i)=>v-after.pos[i]))<.04)
  console.log('Quality reload preserved pose')
  await p.close()
}
async function touch(){
  const {page:p}=await load(resolve(folder,'index.html'),'paused=1',{hasTouch:true,isMobile:true,deviceScaleFactor:2,viewport:{width:390,height:844}})
  assert.equal((await verify(p)).quality,'low')
  const tap=selector=>p.locator(selector).tap()
  await capture(p,'Phone')
  await tap('#places')
  await tap('[data-place=Island]')
  await p.waitForFunction(()=>__world.s.stop==='Island')
  await settled(p)
  const session=await p.context().newCDPSession(p)
  const send=(type,points)=>session.send('Input.dispatchTouchEvent',{type,touchPoints:points})
  const box=await p.locator('#joystick').boundingBox()
  assert(box)
  const centre={id:1,x:box.x+box.width/2,y:box.y+box.height/2}
  const initial=await body(p)
  await send('touchStart',[centre])
  const north={...centre,y:centre.y-27}
  await send('touchMove',[north])
  await sleep(387)
  await send('touchEnd',[])
  assert((await body(p)).pos[0]<initial.pos[0]-.3,'Touch walk')
  await send('touchStart',[{id:8,x:248,y:386}])
  await send('touchMove',[{id:8,x:185,y:325}])
  await send('touchEnd',[])
  assert.notDeepEqual((await body(p)).rot,initial.rot)
  await tap('#climate')
  await tap('[data-weather=Storm]')
  await p.waitForFunction(()=>__world.s.rain>.3)
  await capture(p,'Phone-weather')
  await tap('#climatePanel [data-do=close]')
  await tap('#places')
  await tap('[data-place=Classroom]')
  await p.waitForFunction(()=>__world.s.stop==='Classroom')
  await settled(p)
  await verify(p)
  await p.setViewportSize({width:844,height:390})
  await sleep(500)
  await capture(p,'Phone-classroom')
  await tap('.modes button[data-mode=orbit]')
  await p.waitForFunction(()=>__world.s.mode==='orbit')
  const original=await body(p)
  await send('touchStart',[{id:1,x:340,y:175},{id:2,x:490,y:175}])
  await send('touchMove',[{id:1,x:300,y:174},{id:2,x:546,y:175}])
  await send('touchEnd',[])
  assert.notDeepEqual((await body(p)).pos,original.pos)
  await verify(p)
  console.log('Touch emulation: joystick, look, pinch, rotation, weather and guide passed')
  await p.close()
}
async function single(){
  const {page:p,requests}=await load(portable,'place=Classroom&time=10:24&paused=1')
  const check=await verify(p)
  assert.equal(check.stop,'Classroom')
  assert.equal(check.clock,624)
  assert.equal(check.pending,0)
  const dl=p.waitForEvent('download')
  await p.keyboard.press('c')
  const photo=await dl
  await photo.saveAs(resolve(target,'Photo.png'))
  assert((await stat(resolve(target,'Photo.png'))).size>160000)
  await p.locator('#settings').click()
  await p.locator('#showCredits').click()
  const credits=p.frameLocator('#creditSheet')
  await credits.getByText('制作与署名',{exact:true}).first().waitFor()
  await credits.locator('a[href="#close"]').first().click()
  await p.keyboard.press('Escape')
  await p.locator('#places').click()
  await p.locator('[data-place="Dining"]').click()
  await p.waitForFunction(()=>__world.s.stop==='Dining')
  await settled(p)
  await verify(p)
  assert.equal(requests.size,1)
  await p.close()
  console.log('Portable viewer loaded without adjacent files. Photo and credits passed')
}
try{
  const arg=process.argv[2]
  if(!arg||arg==='desktop')await desktop()
  if(!arg||arg==='touch')await touch()
  if(!arg||arg==='portable')await single()
  assert.deepEqual(problems,[])
  console.log('All browser checks passed')
}finally{
  if(problems.length)console.error(problems.slice(0,5))
  await browser.close()
}
