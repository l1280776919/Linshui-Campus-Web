// Build a movable static directory that also works when opened by double-click.
import { readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, existsSync, statSync } from 'node:fs'
import { join,dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import {build} from 'esbuild'
const root=fileURLToPath(new URL('../',import.meta.url))
const dist=join(root,'dist'), src=join(root,'data')
mkdirSync(dist,{recursive:true})
let n=0,b=0,m=0
const site=JSON.parse(readFileSync(join(src,'site/index.json')))
const chunks=new Set(site.scene.flatMap(p=>[p.lo,p.hi].filter(Boolean).map(ref=>'site/'+ref[0]+'.bin')))
function assemble(name){
 const path=join(src,name)
 const dest=join(dist,'packs',name+'.js')
 if(name.startsWith('site/')&&name.endsWith('.bin') && !chunks.has(name)) return
 if(name.endsWith('sources.json'))return
 n++
 const size=statSync(path).size
 if(existsSync(dest) && statSync(dest).mtimeMs>statSync(path).mtimeMs && !process.argv.includes('--all')){
   b+=statSync(dest).size
   return
 }
 const data=readFileSync(path)
 const compressed=/\.(mp3|webp)$/.test(name)?data:gzipSync(data,{level:6})
 const use=compressed.byteLength<data.byteLength*.984
 const raw=(use?compressed:data).toString('base64')
 const js='globalThis.__campusAsset('+JSON.stringify(name)+',"'+raw+'",'+use+','+size+');\n'
 mkdirSync(dirname(dest),{recursive:true})
 writeFileSync(dest,js)
 b+=js.length
 m++
}
for(const x of readdirSync(src,{recursive:true,withFileTypes:true})){
 if(x.isFile())assemble(join(x.parentPath,x.name).slice(src.length+1).replaceAll('\\','/'))
}
console.log(n+' assets, '+m+' rebuilt, '+(b/1048576).toFixed(2)+' MiB')
for(const dir of ['public','credits']) {
 if(existsSync(join(root,dir)))cpSync(join(root,dir),dir==='public'?dist:join(dist,dir),{recursive:true})
}
if(!process.argv.includes('--packs')){
 await build({
   entryPoints:[join(root,'src/main.js')],outfile:join(dist,'campus.js'),
   define:{__PAGES__:'false'},
   bundle:true,format:'iife',platform:'browser',minify:true,legalComments:'eof',
   target:['chrome113','firefox115','safari17'],charset:'utf8'
 })
}
