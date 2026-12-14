"""Release helper. Runs locally before publishing this site, never on the web server."""
from pathlib import Path
from urllib.parse import urlsplit
import argparse, hashlib, json, re, zipfile
root=Path(__file__).resolve().parent
public=root/'public'
parser=argparse.ArgumentParser()
parser.add_argument('--source',type=Path,default=root.parent/'chrome-extension')
choice=parser.add_mutually_exclusive_group(required=True)
choice.add_argument('--local',action='store_true')
choice.add_argument('--origin',help='HTTPS origin of the Suriin web app, without a path')
args=parser.parse_args()
origin=args.origin.rstrip('/') if args.origin else None
if origin:
    u=urlsplit(origin)
    if not re.fullmatch(r'https://[a-zA-Z0-9.-]+(:[0-9]+)?',origin) or not u.hostname or '.' not in u.hostname or u.port==0:
        parser.error('Use an HTTPS web application origin without credentials, query or path')
elif not args.local:
    parser.error('Missing web application origin')
src=args.source
manifest=json.loads((src/'manifest.json').read_text(encoding='utf-8-sig'))
names={'popup.html','popup.css','theme.css','popup.js','background.js','web-origins.js','theme.js','risk-contract.js','conversation-privacy.js'}
for s in manifest['content_scripts']: names.update(s['js'])
names.update('icons/'+p.name for p in (src/'icons').glob('*.png'))
files={n:(src/n).read_bytes() for n in sorted(names)}
if origin:
    manifest['host_permissions']=[origin+'/*']
    files['web-origins.js']=('globalThis.SuriinWebOrigins = Object.freeze(['+json.dumps(origin)+']);\n').encode()
    for n,data in files.items():
        if not n.endswith('.png'):
            for local in [b'http://localhost:5000',b'http://127.0.0.1:5000']:
                data=data.replace(local,origin.encode())
            files[n]=data
files['manifest.json']=(json.dumps(manifest,indent=2)+'\n').encode()
target=public/'downloads'/'SuriinAI-Scanner.zip'
target.parent.mkdir(parents=True,exist_ok=True)
pending=target.with_suffix('.tmp')
with zipfile.ZipFile(pending,'w',zipfile.ZIP_DEFLATED,compresslevel=9) as z:
    for name,content in files.items():
        z.writestr(zipfile.ZipInfo(name),content,compress_type=zipfile.ZIP_DEFLATED)
with zipfile.ZipFile(pending) as z:
    assert z.testzip() is None
    for name in [manifest['background']['service_worker'],manifest['action']['default_popup'],*manifest['icons'].values()]:
        assert name in z.namelist()
pending.replace(target)
meta=dict(version=manifest['version'],origin=origin,size=target.stat().st_size,unpacked=sum(map(len,files.values())),sha256=hashlib.sha256(target.read_bytes()).hexdigest())
(public/'release.js').write_text('window.releaseInfo = Object.freeze('+json.dumps(meta)+');\n',encoding='utf8')
print(meta)
