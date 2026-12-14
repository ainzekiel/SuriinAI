"""
sec_api.py — SEC Watchlist extraction and matching logic for Flask integration
"""
from flask import Blueprint, request, jsonify
from supabase_store import get_db
from sec_utils import extract_org_entities, check_watchlist

sec_api = Blueprint('sec_api', __name__)


@sec_api.route('/api/scan', methods=['POST'])
def scan_sec_watchlist():
    """
    POST /api/scan
    JSON: { "text": "..." }
    Returns: { "extracted_entities": [...], "sec_watchlist_hits": [...] }
    """
    data = request.get_json(silent=True)
    text = data.get('text') if isinstance(data, dict) else None
    if not isinstance(text, str) or not text.strip() or len(text) > 50000:
        return jsonify(error='Provide message text of up to 50,000 characters.'), 400
    try:
        orgs = extract_org_entities(text)
        db = get_db()
        hits = []
        for org in orgs:
            result = check_watchlist(org, db=db)
            if result.get('match'):
                result['original_entity'] = org
                hits.append(result)
        return jsonify({
            "extracted_entities": orgs,
            "sec_watchlist_hits": hits
        })
    except Exception as e:
        return jsonify({"error": str(e)}), 500
