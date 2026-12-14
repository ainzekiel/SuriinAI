"""Admin-only intelligence pages and bounded background collection jobs.

Registered after app's verified identity/role middleware; never exposed independently.
"""
import threading
import uuid
from datetime import datetime, timezone
from flask import Blueprint, g, jsonify, request
from supabase_store import get_db
from scrapers.runner import run_sources

intelligence_api = Blueprint('intelligence_api', __name__)
_lock = threading.Lock()
_job = None


@intelligence_api.before_request
def require_verified_admin():
    if not getattr(g, 'user_uid', None):
        return jsonify(error='Authentication required'), 401
    if getattr(g, 'user_role', None) != 'admin':
        return jsonify(error='Admin access required'), 403


@intelligence_api.get('/api/v1/admin/<table>')
def list_intelligence(table):
    if table not in ('whitelist', 'blacklist'):
        return jsonify(error='Unknown intelligence list'), 404
    source = request.args.get('source', 'ALL').upper()
    allowed = {'SEC', 'DTI', 'BSP', 'GOV'} if table == 'whitelist' else {'SEC', 'DTI', 'COMMUNITY', 'REPORTS'}
    # BSP is offered by the UI for both lists; blacklist has no BSP source by schema.
    if source == 'BSP' and table == 'blacklist':
        return jsonify(success=True, records=[], pagination={'has_more': False, 'next_cursor': None})
    if source != 'ALL' and source not in allowed:
        return jsonify(error='Unsupported source filter'), 400
    query = get_db().table(table).sort('id').limit(20)
    if source != 'ALL':
        query = query.filter('source', '==', source)
    cursor = request.args.get('cursor')
    if cursor:
        try:
            uuid.UUID(cursor)
        except ValueError:
            return jsonify(error='Invalid cursor'), 400
        # UUID keyset values remain usable even if the prior row was deleted.
        query = query.filter('id', '>', cursor)
    try:
        rows = query.rows()
        return jsonify(success=True, records=[r.to_dict() for r in rows],
                       pagination={'has_more': len(rows) == 20,
                                   'next_cursor': rows[-1].id if len(rows) == 20 else None})
    except Exception:
        return jsonify(error='Unable to load intelligence. Apply the intelligence SQL upgrade and start the bridge.'), 503


def _work(job_id, selected, pages, actor):
    global _job
    try:
        results = run_sources(selected, pages)
        status = ('failed' if results and all(r['status'] == 'failed' for r in results) else
                  'partial' if any(r['status'] in ('partial', 'failed') or r['warnings'] for r in results) else 'completed')
        update = {'status': status, 'results': results}
    except Exception as error:
        update = {'status': 'failed', 'error': str(error)}
    update['finished_at'] = datetime.now(timezone.utc).isoformat()
    with _lock:
        if _job and _job['id'] == job_id:
            _job = {**_job, **update}
    try:
        get_db().table('system_logs').insert({'type': 'intelligence_scrape', 'actor_id': actor, 'job_id': job_id, **update})
    except Exception:
        # A logging outage cannot erase the collection result shown to the admin.
        pass


@intelligence_api.post('/api/v1/admin/scrapers/run')
def start_scrapers():
    global _job
    body = request.get_json(silent=True)
    if body is None:
        body = {}
    if not isinstance(body, dict):
        return jsonify(error='Provide a JSON object with sources and max_pages.'), 400
    selected = body.get('sources', ['SEC', 'DTI'])
    if not isinstance(selected, list) or not selected or any(s not in ('SEC', 'DTI') for s in selected):
        return jsonify(error='sources must contain SEC and/or DTI'), 400
    pages = body.get('max_pages', 20)
    if type(pages) is not int or not 1 <= pages <= 100:
        return jsonify(error='max_pages must be between 1 and 100'), 400
    with _lock:
        if _job and _job['status'] == 'running':
            return jsonify(success=False, error='Collection already running', job=_job), 409
        _job = {'id': str(uuid.uuid4()), 'status': 'running', 'sources': list(dict.fromkeys(selected)),
                'started_at': datetime.now(timezone.utc).isoformat()}
        job = dict(_job)
        threading.Thread(target=_work, args=(job['id'], job['sources'], pages, g.user_uid), daemon=True).start()
    return jsonify(success=True, job=job), 202


@intelligence_api.get('/api/v1/admin/scrapers/status')
def scraper_status():
    with _lock:
        return jsonify(success=True, job=_job)
