// Generate the first texture mip used by the online viewer. Adopt the same
// dimensions as the original low quality profile before shipping to the GPU.
import {spawnSync} from 'node:child_process'
import {mkdirSync,statSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
const root=fileURLToPath(new URL('../',import.meta.url))
const sizes={base:1536,normals:1024,mask:1536,type:2048,books:1024,props:1280}
const out=join(root,'web','mips')
mkdirSync(out,{recursive:true})
for(const [name,width] of Object.entries(sizes)){
  const src=join(root,'data','finish',name+'.webp')
  const dest=join(out,name+'.webp')
  const args=['-nostdin','-v','error','-y','-i',src,'-filter_threads','2',
    '-vf','scale='+width+':-1:flags=lanczos+accurate_rnd','-frames:v','1','-c:v','libwebp',
    '-compression_level','5','-quality','90','-lossless',name==='mask'?'1':'0',dest]
  const task=spawnSync('ffmpeg',args,{stdio:'inherit'})
  if(task.status!==0)throw Error('FFmpeg failed on '+name)
  console.log(name,statSync(src).size,'->',statSync(dest).size)
}
