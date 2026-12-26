// Publish the current build to the GitHub Pages directory. Only files that
// are part of this site may be copied. Leave unrelated files untouched.
import {readFileSync,writeFileSync,cpSync,readdirSync,statSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {join,relative} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const dist=join(root,'dist'), docs=join(root,'docs')
const files=(dir)=>readdirSync(dir,{recursive:true,withFileTypes:true})
  .filter(d=>d.isFile()).map(d=>relative(dir,join(d.parentPath,d.name)).replaceAll('\\','/')).sort()
const packs=files(join(dist,'packs'))
const manifest={}
for(const file of packs){
  if(!file.endsWith('.js'))throw Error('Unexpected pack: '+file)
  const key=file.slice(0,-3)
  const data=readFileSync(join(root,'data',key))
  manifest[key]={bytes:data.length,sha256:createHash('sha256').update(data).digest('hex')}
}
const entries=['campus.js',...files(join(root,'public')),
  ...files(join(root,'credits')).map(x=>'credits/'+x),...packs.map(x=>'packs/'+x)]
for(const file of entries){
  if(!statSync(join(dist,file)).isFile())throw Error('Missing build output: '+file)
}
for(const file of entries)cpSync(join(dist,file),join(docs,file))
writeFileSync(join(docs,'.nojekyll'),'')
writeFileSync(join(root,'assets.json'),JSON.stringify(manifest,null,2)+'\n')
console.log('Updated',entries.length,'site files in docs/')
