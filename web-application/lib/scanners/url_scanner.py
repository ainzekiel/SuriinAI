"""Offline, deterministic URL heuristics bounded to forty risk points."""
import ipaddress
import re
from difflib import SequenceMatcher
from urllib.parse import urlsplit

PROTECTED_TARGETS = {
    'gcash': ['gcash.ph', 'gcash.com'],
    'maya': ['maya.ph', 'paymaya.com'],
    'bdo': ['bdo.com.ph', 'bdo.com'],
    'bpi': ['bpiexpressonline.com', 'bpi.com.ph'],
    'landbank': ['landbank.com'],
    'unionbank': ['unionbankph.com'],
    'shopee': ['shopee.ph'],
    'lazada': ['lazada.com.ph'],
    'sec': ['sec.gov.ph'],
    'dti': ['dti.gov.ph'],
}
SUSPICIOUS_TLDS = {
    '.xyz', '.top', '.click', '.site', '.online', '.club', '.work',
    '.cc', '.info', '.zip', '.mov', '.tk', '.ml', '.ga', '.cf', '.gq',
}
LINK_SHORTENERS = {
    'bit.ly', 'tinyurl.com', 't.co', 'cutt.ly', 'is.gd', 'rb.gy', 'shorturl.at',
}


def score_url(url, status_checker=None):
    """Return (score, explanatory flags), without DNS, HTTP, or model access.

    An explicitly supplied status checker is supported for legacy callers only.
    Brand signals concern hostname labels, never path or query mentions.
    """
    if not isinstance(url, str) or not url.strip():
        return 0, []
    url = url.strip()
    try:
        parsed = urlsplit(url if '://' in url else
                          'https:' + url if url.startswith('//') else 'https://' + url)
        host = (parsed.hostname or '').rstrip('.').encode('idna').decode('ascii').lower()
        parsed.port  # Validate malformed ports without performing I/O.
    except (ValueError, UnicodeError):
        return 0, ['Link could not be parsed as a valid URL.']
    if not host or parsed.scheme.lower() not in {'http', 'https'}:
        return 0, ['Link is not a valid HTTP or HTTPS URL.']
    score, flags = 0, []
    if parsed.scheme.lower() == 'http':
        score += 10
        flags.append('Link uses unencrypted HTTP; this alone does not establish a scam.')
    try:
        ipaddress.ip_address(host)
        score += 20
        flags.append('Link uses an IP address instead of a domain.')
    except ValueError:
        pass
    if '.' + host.rsplit('.', 1)[-1] in SUSPICIOUS_TLDS:
        score += 10
        flags.append('Link uses a domain extension on the local caution list; legitimate sites also use it.')
    if any(host == domain or host.endswith('.' + domain) for domain in LINK_SHORTENERS):
        # Shortening is common in legitimate messages. Keep this weak signal
        # below HTTP/TLD weights; linked validation sensitivity is recorded.
        score += 5
        flags.append('Link shortener hides the destination domain; shortening alone does not establish a scam.')

    # Domain-boundary checks prevent gcash.ph.attacker.com from being trusted.
    official = any(host == domain or host.endswith('.' + domain)
                   for domains in PROTECTED_TARGETS.values() for domain in domains)
    if not official:
        labels = host.split('.')[:-1]
        for brand, domains in PROTECTED_TARGETS.items():
            aliases = {brand, *(domain.split('.')[0] for domain in domains)}
            impersonates = any(
                alias in label if len(alias) >= 4 else alias in re.split(r'[-_]', label)
                for alias in aliases for label in labels)
            lookalike = any(len(alias) >= 4 and SequenceMatcher(None, label, alias).ratio() >= .8
                            for alias in aliases for label in labels)
            if impersonates or lookalike:
                score += 20
                flags.append(f'Possible lookalike or impersonation of {brand} outside its official domains.')
                break
    if status_checker is not None:
        try:
            status = status_checker(parsed)
            if status is not None and status >= 400:
                score += 5
                flags.append(f'Link returned HTTP {status}; availability alone does not establish fraud.')
        except (OSError, ValueError):
            pass
    return min(40, score), flags
