"""Create the site ZIP with index.html at its root and test every entry."""
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED
import hashlib, sys, json, re, os

base=Path(__file__).resolve().parents[1]
source=base/'dist'
output=base/'artifacts'
output.mkdir(exist_ok=True)
target=output/'Linshui-Campus-Web.zip'
entries=sorted(p for p in source.rglob('*') if p.is_file())
assert (source/'index.html').is_file()
assert (source/'campus.js').is_file()
assert (source/'credits/index.html').is_file()
for path in entries:
    assert path.resolve().is_relative_to(source.resolve()) and not path.is_symlink()
    assert path.suffix in {'.js','.html','.webp','.woff2','.css','.txt','.pdf','.json','.svg'}
    if path.suffix in ['.html','.css','.js','.json']:
        raw=path.read_bytes()
        assert not re.search(rb'(?:[A-Za-z]:[/\\]Users[/\\]|file:///|BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY)',raw),path
for html in [source/'index.html',source/'credits/index.html']:
    for link in re.findall(r'(?:src|href)="([^"]+)"',html.read_text('utf8')):
        if not link.startswith(('https://','http://','#')):
            asset=(html.parent/link.split('#')[0]).resolve()
            assert asset.is_relative_to(source.resolve()) and asset.is_file(),asset
temporary=target.with_suffix('.partial')
with ZipFile(temporary,'w',compression=ZIP_DEFLATED,compresslevel=5) as z:
    for path in entries:z.write(path,path.relative_to(source).as_posix())
with ZipFile(temporary,'r') as z:
    assert len(z.namelist())==len(entries)
    for path in entries:
        assert z.read(path.relative_to(source).as_posix())==path.read_bytes(),path
os.replace(temporary,target)
print('ZIP verified',len(entries),'entries')
manifest=[]
for name in ['Linshui-Campus-Web.html','Linshui-Campus-Web.zip']:
    path=output/name
    with path.open('rb') as f:sha=hashlib.file_digest(f,'sha256').hexdigest()
    manifest.append(sha+'  '+name)
    print(name,round(path.stat().st_size/1048576,2),'MiB',sha)
(output/'SHA256SUMS.txt').write_text('\n'.join(manifest)+'\n','utf8')
