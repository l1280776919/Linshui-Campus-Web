// Decode the checked-in web payloads as JSON data, never as executable code.
// Local edits in data/ survive rebuilds. --verify also tests the packed copy.
import {readFileSync,writeFileSync,existsSync,mkdirSync,lstatSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {gunzipSync} from 'node:zlib'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'

const root=fileURLToPath(new URL('../',import.meta.url))
const manifest=JSON.parse(readFileSync(join(root,'assets.json')))
const hash=data=>createHash('sha256').update(data).digest('hex')
const verify=process.argv.includes('--verify')
const prefix='globalThis.__campusAsset('
let restored=0,edited=0

for(const [key,entry] of Object.entries(manifest)){
  if(!/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(bin|webp|mp3|json)$/.test(key)
      ||!Number.isSafeInteger(entry.bytes)||entry.bytes<1||entry.bytes>128*1024**2){
    throw Error('Invalid asset entry: '+key)
  }
  let dir=root
  for(const name of ['data',...key.split('/').slice(0,-1)]){
    dir=join(dir,name)
    if(!existsSync(dir))mkdirSync(dir)
    if(!lstatSync(dir).isDirectory())throw Error('Unexpected data path: '+dir)
  }
  const dest=join(root,'data',key)
  const exists=existsSync(dest)
  if(exists){
    if(!lstatSync(dest).isFile())throw Error('Expected a regular file: '+dest)
    if(hash(readFileSync(dest))!==entry.sha256){
      if(verify)throw Error('Local asset differs from the published version: '+key)
      console.warn('Keeping local changes:',key)
      edited++
    }
    if(!verify)continue
  }
  const text=readFileSync(join(root,'docs/packs',key+'.js'),'utf8').trimEnd()
  if(!text.startsWith(prefix)||!text.endsWith(');'))throw Error('Bad pack: '+key)
  const args=JSON.parse('['+text.slice(prefix.length,-2)+']')
  const [name,base64,gzip,size]=args
  if(args.length!==4||name!==key||typeof base64!=='string'||typeof gzip!=='boolean'||size!==entry.bytes)
    throw Error('Pack metadata mismatch: '+key)
  const raw=Buffer.from(base64,'base64')
  const data=gzip?gunzipSync(raw,{maxOutputLength:size}):raw
  if(data.length!==size||hash(data)!==entry.sha256)throw Error('Corrupt pack: '+key)
  if(!exists){
    writeFileSync(dest,data,{flag:'wx'})
    restored++
  }
}
console.log(Object.keys(manifest).length+' assets, '+restored+' restored, '+edited+' modified')
