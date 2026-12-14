"""Start the private Node service alongside directly launched Flask apps."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import time
from urllib.request import urlopen


def bridge_ready():
    try:
        with urlopen('http://127.0.0.1:' + os.getenv('SUPABASE_BRIDGE_PORT', '8787') + '/health', timeout=1) as response:
            data = json.load(response)
            return data.get('service') == 'suriin-supabase-bridge' and data.get('ready') is True
    except Exception:
        return False


def ensure_bridge_running():
    if bridge_ready():
        return
    node = shutil.which('node')
    if not node:
        raise RuntimeError('Node.js 22+ is required to start the Supabase service')
    root = Path(__file__).resolve().parents[1]
    flags = subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0
    command = [node]
    if (root / '.env').is_file():
        command.append('--env-file=' + str(root / '.env'))
    command.append(str(root / 'scripts/supabase-bridge.js'))
    process = subprocess.Popen(command,
                               cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                               stderr=subprocess.DEVNULL, creationflags=flags)
    for _ in range(80):
        if bridge_ready():
            print('[SuriinAI] Supabase service ready')
            return
        if process.poll() is not None:
            raise RuntimeError('Supabase service could not start. Check .env configuration and npm dependencies.')
        time.sleep(0.1)
    # Leave a slow service available to finish starting; never terminate another process.
    raise RuntimeError('Supabase service did not become ready. Check npm run supabase:bridge.')
