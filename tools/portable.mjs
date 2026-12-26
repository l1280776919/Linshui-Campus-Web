// Consolidate an already built site into one movable HTML file. Keep the
// compressed payloads in inert elements, decoding an asset only on demand.
import {readFileSync as read,writeFileSync as write,appendFileSync,readdirSync,statSync,mkdirSync,renameSync} from 'node:fs'
import {join,dirname,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../dist',import.meta.url))
const finalPath=process.argv[2]?resolve(process.argv[2]):join(root,'../artifacts/Linshui-Campus-Web.html')
const out=finalPath+'.partial'
mkdirSync(dirname(out),{recursive:true})
const toText=name=>read(join(root,name),'utf8')
const uri=(name,type)=>'data:'+type+';base64,'+read(join(root,name)).toString('base64')
const badge=uri('seal.svg','image/svg+xml')
const sty=toText('type.css').replace(/url\("(.+?\.woff2)"\)/g,(_,f)=>'url("'+uri(f,'font/woff2')+'")')
const screen=toText('screen.css').replace('arrival.webp',uri('arrival.webp','image/webp'))
let html=toText('index.html')
  .replaceAll('seal.svg',badge)
  .replace('<link rel="stylesheet" href="type.css">','<style>'+sty+'</style>')
  .replace('<link rel="stylesheet" href="screen.css">','<style>'+screen+'</style>')
  .replace('<script defer src="campus.js"></script>','')
  .replace('</body>\n</html>','').replace('</body></html>','')
if(html.includes('</html>'))throw Error('Unexpected closing tags')
html=html.replace('href="credits/index.html" target="_blank"','id="showCredits" href="#credits"')
const destinations=JSON.parse(toText('../data/entry.json'))
const thumbs=Object.fromEntries(Object.keys(destinations).map(k=>[k,uri('places/'+k+'.webp','image/webp')]))
let info=toText('credits/index.html').replace(/href="(.*?)"/g,(s,path)=>{
 if(path.startsWith('https:')||path.startsWith('http:'))return s+' target="_blank" rel="noopener noreferrer"'
 if(path==='../index.html')return 'href="#close"'
 const name=path.split('#')[0]
 const type=name.endsWith('pdf')?'application/pdf':name.endsWith('json')?'application/json':'text/plain;charset=utf-8'
 return 'href="'+uri('credits/'+name,type)+'" download="'+name+'"'
})
const encoded=JSON.stringify(info).replaceAll('<','\\u003c')
write(out,html+`
<dialog id="colophon" style="padding:0;border:0;border-radius:15px;max-width:95vw;background:#faf8f2;overflow:hidden">
 <iframe title="制作说明与素材署名" id="creditSheet" style="display:block;border:0;width:min(92vw,940px);height:86dvh"></iframe>
</dialog>
<style>#colophon::backdrop{background:#1121227f}</style>
<script>
globalThis.__campusThumbs=${JSON.stringify(thumbs)};
(()=>{
  const box=document.getElementById('colophon'),frame=document.getElementById('creditSheet');
  frame.onload=()=>frame.contentDocument.querySelectorAll('a[href="#close"]').forEach(el=>el.onclick=e=>{e.preventDefault();box.close()});
  document.getElementById('showCredits').onclick=e=>{
    e.preventDefault();
    if(!frame.srcdoc)frame.srcdoc=${encoded};
    box.showModal();
  };
  box.addEventListener('click',e=>{if(e.target===box)box.close()});
})();
</script>
`)
const packs=join(root,'packs')
let count=0
for(const p of readdirSync(packs,{recursive:true,withFileTypes:true})){
  if(!p.isFile()||!p.name.endsWith('.js'))continue
  const file=join(p.parentPath,p.name)
  const path=relative(packs,file).replaceAll('\\','/').slice(0,-3)
  const text=read(file,'utf8')
  const prefix='globalThis.__campusAsset('+JSON.stringify(path)+',"'
  const suffix=text.lastIndexOf('"')
  if(!text.startsWith(prefix)||!text.endsWith(');\n'))throw Error('Broken site asset '+path)
  const [gzip,size]=text.slice(suffix+2,-3).split(',')
  if(!['true','false'].includes(gzip)||!Number(size)||!/^[\w.\/-]+$/.test(path))throw Error('Broken data '+path)
  appendFileSync(out,'<script type="application/octet-stream" id="asset/'+path+'" data-length="'+size+'" data-gzip="'+gzip+'">'+text.slice(prefix.length,suffix)+'</script>\n')
  count++
}
const js=toText('campus.js').replace(/<\/script/gi,'<\\/script')
appendFileSync(out,'<script>'+js+'</script>\n</body>\n</html>\n')
renameSync(out,finalPath)
console.log('Portable site:',count,'packs,',(statSync(finalPath).size/1048576).toFixed(2),'MiB',finalPath)
