"""Create an isolated web-only upload; never copy secrets or model weights."""
from pathlib import Path
import shutil
import json
import sys

root = Path(__file__).resolve().parents[1]
out = root / 'tmp' / 'vercel-web'
if out.exists():
    sys.exit('tmp/vercel-web already exists. Rename it before preparing a fresh copy.')
out.mkdir(parents=True)
web = out / 'web-application'
web.mkdir()
for source in (root / 'web-application').glob('*.py'):
    shutil.copy2(source, web / source.name)
for name in ('templates', 'static', 'lib', 'scrapers'):
    shutil.copytree(root / 'web-application' / name, web / name,
                    ignore=shutil.ignore_patterns('__pycache__', '*.onnx', '*.pt', '.env*'))
shutil.copytree(root / 'lib', out / 'lib')
(out / 'api').mkdir()
bridge = (root / 'scripts/supabase-bridge.js').read_text(encoding='utf-8')
bridge = bridge.replace("const server = http.createServer(async (req, res) => {", "export default async function handler(req, res) {")
bridge = bridge[:bridge.index('\nserver.requestTimeout')].removesuffix('});') + '}\n'
bridge = bridge.replace("req.url !== '/operation'", "req.url.split('?')[0] !== '/api/bridge'")
bridge = bridge.replace("const p = JSON.parse(body);", "const p = req.body && typeof req.body === 'object' ? req.body : JSON.parse(body);")
(out / 'api/bridge.js').write_text(bridge, encoding='utf-8')
store = web / 'supabase_store.py'
text = store.read_text(encoding='utf-8')
text = text.replace("'http://127.0.0.1:' + os.environ.get('SUPABASE_BRIDGE_PORT', '8787') + '/operation'", "os.environ['SUPABASE_BRIDGE_URL']")
store.write_text(text, encoding='utf-8')
app = web / 'app.py'
text = app.read_text(encoding='utf-8').replace('from lib.scanners.v7_testing_model import TargetTooLongError', 'class TargetTooLongError(ValueError):\n    pass')
start = text.index('try:\n    from lib.scanners.v7_testing_model import V7TestingModel')
end = text.index('\n\n\n', start)
text = text[:start] + '# Web-only submission: model runs in the separate local package.\n' + text[end:]
text += '''
@app.before_request
def web_only_capabilities():
    if request.path in {'/scan', '/api/scan', '/api/scan-text', '/api/v1/scan', '/api/scan-conversation', '/api/admin/sync-sec-watchlist'}:
        return jsonify(success=False, code='WEB_ONLY_DEPLOYMENT', error='This academic web deployment does not run AI scans or background collection. Use the submitted local system for these features.'), 503

# Run capability checks before database/auth hooks.
app.before_request_funcs[None].insert(0, app.before_request_funcs[None].pop())
'''
app.write_text(text, encoding='utf-8')
sec = web / 'sec_utils.py'
text = sec.read_text(encoding='utf-8').replace('import spacy', '# spaCy is only needed by the local scanning package')
text = text.replace('nlp = spacy.load("en_core_web_sm")', 'nlp = None')
sec.write_text(text, encoding='utf-8')
(out / 'api/index.py').write_text("import sys\nfrom pathlib import Path\nsys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))\nfrom app import app\n", encoding='utf-8')
(out / 'requirements.txt').write_text('flask==3.1.1\nflask-cors==5.0.1\npython-dotenv==1.1.0\nFlask-Mail==0.10.0\nbeautifulsoup4==4.12.3\nrequests>=2.32,<3\nthefuzz>=0.22,<1\nreportlab>=4,<5\npdfplumber>=0.11,<1\n', encoding='utf-8')
(out / 'package.json').write_text(json.dumps({'private': True, 'type': 'module', 'dependencies': {'@supabase/supabase-js': '^2.117.2'}}), encoding='utf-8')
(out / 'vercel.json').write_text(json.dumps({'rewrites': [{'source': '/api/bridge', 'destination': '/api/bridge'}, {'source': '/(.*)', 'destination': '/api/index'}]}, indent=2), encoding='utf-8')
print(f'Prepared {out}')
