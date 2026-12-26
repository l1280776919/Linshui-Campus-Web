// Publish the current build to the GitHub Pages directory. Only files that
// are part of this site may be copied. Leave unrelated files untouched.
import {readFileSync,writeFileSync,cpSync,readdirSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {build} from 'esbuild'
import {join,relative} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const dist=join(root,'dist'), docs=join(root,'docs')
const files=(dir)=>readdirSync(dir,{recursive:true,withFileTypes:true})
  .filter(d=>d.isFile()).map(d=>relative(dir,join(d.parentPath,d.name)).replaceAll('\\','/')).sort()
const packs=files(join(dist,'packs'))
const manifest={}
let small=0,large=0
for(const file of packs){
  if(!file.endsWith('.js'))throw Error('Unexpected pack: '+file)
  const key=file.slice(0,-3)
  const size=statSync(join(dist,'packs',file)).size*.75
  if(file.startsWith('grove/') && file.endsWith('.webp.js')){
    if(file.endsWith('-s.webp.js'))small+=size
    else large+=size
  }else if(!/^(?:sound\/|site\/(?:details-|near-)|finish\/(?:base|books|mask|normals|props|type)\.webp)/.test(file)){
    small+=size;large+=size
  }
  const data=readFileSync(join(root,'data',key))
  manifest[key]={bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}
}
const entries=['campus.js',...files(join(root,'public')),
  ...files(join(root,'credits')).map(x=>'credits/'+x),...packs.map(x=>'packs/'+x)]
for(const file of entries){
  if(!statSync(join(dist,file)).isFile())throw Error('Missing build output: '+file)
}
for(const file of entries){
  if(!['index.html','campus.js'].includes(file))cpSync(join(dist,file),join(docs,file))
}
// Leave dist/ and the portable version self-contained. Only the Pages build
// carries the optional panoramic tour and progressive HTTP texture loading.
for(const folder of ['mips','views']){
  for(const file of files(join(root,'web',folder))){
    if(!file.endsWith('.webp'))throw Error('Unexpected image: '+file)
    cpSync(join(root,'web',folder,file),join(docs,folder,file))
  }
}
const stops=JSON.parse(readFileSync(join(root,'data','entry.json')))
for(const id of ['orbit',...Object.keys(stops)])statSync(join(docs,'views',id+'.webp'))
const common={bundle:true,format:'iife',platform:'browser',minify:true,legalComments:'eof',
   target:['chrome113','firefox115','safari17'],charset:'utf8'}
await build({...common,entryPoints:[join(root,'src/main.js')],outfile:join(docs,'campus.js'),
    define:{__PAGES__:'true',__LOW_BYTES__:String(Math.round(small)),__HIGH_BYTES__:String(Math.round(large))}})
const stamp=createHash('sha256').update(readFileSync(join(docs,'campus.js'))).digest('hex').slice(0,12)
const shell=await build({...common,entryPoints:[join(root,'web/entry.js')],write:false,
  define:{__BUILD__:JSON.stringify(stamp)},loader:{'.css':'text','.html':'text'}})
const script=shell.outputFiles[0].text.replace(/<\/script/gi,'<\\/script')
const html=readFileSync(join(dist,'index.html'),'utf8').replace('<script defer src="campus.js"></script>','')
  .replace('</body>',()=>'<script>'+script+'</script>\n</body>')
writeFileSync(join(docs,'index.html'),html)
console.log('Web streaming budgets:',Math.round(small),Math.round(large))
writeFileSync(join(docs,'.nojekyll'),'')
writeFileSync(join(root,'assets.json'),JSON.stringify(manifest,null,2)+'\n')
console.log('Updated',entries.length,'site files in docs/')
