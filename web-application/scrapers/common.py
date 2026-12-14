"""Bounded official-site collection and conservative entity parsing."""
import io
import ipaddress
import os
import re
import time
from urllib.parse import urljoin, urlsplit

import requests
from bs4 import BeautifulSoup
from supabase_store import operation


def extract_domain(url):
    value = str(url or '').strip()
    if not value or any(c.isspace() for c in value):
        return None
    parsed = urlsplit(value if '://' in value else 'https://' + value)
    if parsed.scheme not in ('http', 'https') or parsed.username or parsed.password:
        return None
    host = (parsed.hostname or '').lower().rstrip('.')
    if host.startswith('www.'):
        host = host[4:]
    try:
        ipaddress.ip_address(host)
        return None
    except ValueError:
        pass
    try:
        host = host.encode('idna').decode('ascii')
    except UnicodeError:
        return None
    return host if len(host) <= 255 and re.fullmatch(r'(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}', host) else None


def clean_name(value):
    return re.sub(r'\s+', ' ', str(value or '')).strip(' \t\n')


def sources(variable, defaults):
    return [value.strip() for value in os.getenv(variable, ','.join(defaults)).split(',') if value.strip()]


def official_url(url, source):
    p = urlsplit(url)
    domain = f'{source.lower()}.gov.ph'
    return p.scheme == 'https' and not p.username and not p.password and (
        p.hostname == domain or (p.hostname or '').endswith('.' + domain)) and p.port in (None, 443)


def fetch(session, url, source):
    """Validate each redirect and cap downloaded bytes; never follow third-party links."""
    for _ in range(5):
        if not official_url(url, source):
            raise ValueError('Only official HTTPS SEC/DTI source URLs are supported')
        response = session.get(url, timeout=(10, 30), stream=True, allow_redirects=False)
        if response.is_redirect:
            url = urljoin(url, response.headers.get('Location', ''))
            response.close()
            continue
        response.raise_for_status()
        body = bytearray()
        try:
            for chunk in response.iter_content(65536):
                body.extend(chunk)
                if len(body) > 12 * 1024 * 1024:
                    raise ValueError('Source exceeds 12 MB collection limit')
        finally:
            response.close()
        return bytes(body), response.headers.get('Content-Type', ''), url
    raise ValueError('Too many source redirects')


def parse_tables(html, url, source, table, category=None):
    """Import explicitly identified entities, not arbitrary links or guessed domains."""
    soup = BeautifulSoup(html, 'html.parser')
    records = []
    names = ('company name', 'business name', 'entity name', 'merchant name', 'name of company', 'corporation name')
    for grid in soup.find_all('table'):
        for row in grid.find_all('tr'):
            if row.find('th'):
                headers = [clean_name(c.get_text(' ', strip=True)).lower() for c in row.find_all(['th', 'td'])]
                break
        else:
            headers = []
        index = next((i for i, h in enumerate(headers) if any(n in h for n in names)), None)
        # eRAMP exposes both institutions and personal professionals. Only the
        # institutional Name/License table belongs in this company whitelist.
        if index is None and category == 'Capital Market' and 'license' in headers:
            index = headers.index('name') if 'name' in headers else None
        if index is None:
            continue
        for row in grid.find_all('tr'):
            cells = row.find_all('td')
            if len(cells) != len(headers):
                continue
            values = dict(zip(headers, cells))
            name = clean_name(cells[index].get_text(' ', strip=True))
            if not name:
                continue
            record = {'entity_name': name, 'source': source, 'domain': None, 'data': {'evidence_url': url}}
            for header, cell in values.items():
                text = clean_name(cell.get_text(' ', strip=True))
                if header in ('domain', 'website', 'website url', 'store url', 'online store url', 'official url'):
                    link = cell.find('a', href=True)
                    record['domain'] = extract_domain(link['href'] if link else text)
                if 'registration' in header or 'trustmark' in header and 'number' in header or 'sec number' in header or 'sec reg' in header:
                    record['registration_number'] = text[:100]
                if table == 'blacklist' and any(k in header for k in ('reason', 'violation', 'advisory')):
                    record['reason'] = text
            if table == 'whitelist':
                record['category'] = category
                status = next((clean_name(c.get_text(' ', strip=True)).lower() for h, c in values.items() if h in ('status', 'certificate status')), '')
                if status and any(s in status for s in ('expired', 'revoked', 'suspended', 'pending', 'inactive')):
                    continue
            else:
                record.pop('registration_number', None)
                record.update(advisory_url=url, risk_score=100)
                record.setdefault('reason', f'Entity identified in official {source} advisory')
            records.append(record)
    return records


def parse_advisory(html, url, source):
    """Only explicit subjects become entity entries; generic warnings remain domainless."""
    soup = BeautifulSoup(html, 'html.parser')
    article = soup.select_one('.entry-content') or soup.find('article') or soup.find('main') or soup
    title = article.select_one('h1.main-title') or article.find('h1') or soup.select_one('h1.entry-title')
    if not title:
        return []
    name = clean_name(title.get_text(' ', strip=True))
    if name.casefold() in ('advisories', 'consumer advisories', 'notices', 'warnings'):
        return []  # An index/category is not itself an advisory subject.
    text = clean_name(article.get_text(' ', strip=True))
    warning_title = bool(re.search(r'\b(advisory|warning|alert|enforcement|unauthorized|unregistered|scam|fraud|illegal|suspends|suspended)\b', name, re.I))
    sec_entity_notice = source == 'SEC' and bool(re.search(
        r'not\s+registered|not\s+authorized|unauthorized\s+to\s+(?:solicit|offer)|illegal\s+investment', text, re.I))
    if not warning_title and not sec_entity_notice:
        return []
    # Do not classify domains from navigation, government links, or innocent businesses
    # mentioned in impersonation warnings. Structured tables supply domain evidence.
    records = parse_tables(html, url, source, 'blacklist')
    if records:
        return records
    impersonation = bool(re.search(r'impersonat|unauthorized use|identity theft|using the (?:name|identity)', text, re.I))
    against = re.match(r'^(?:SEC\s+)?(?:PUBLIC\s+)?ADVISORY\s+AGAINST\s+(.+)$', name, re.I)
    # SEC notices often use only the target company as their page heading.
    # A clear AGAINST heading or a company-heading SEC enforcement notice can
    # supply the subject, while the unverified domain remains NULL.
    subject = clean_name(against.group(1)) if against else name if sec_entity_notice and not warning_title else None
    if subject and not impersonation:
        return [{'entity_name': subject, 'domain': None, 'source': source, 'reason': text[:6000],
                 'advisory_url': url, 'risk_score': 100,
                 'data': {'record_type': 'entity', 'evidence_url': url}}]
    return [{'entity_name': name, 'domain': None, 'source': source, 'reason': text[:6000],
             'advisory_url': url, 'risk_score': 100,
             'data': {'record_type': 'consumer_warning', 'evidence_url': url}}]


def parse_sec_advisory_index(html, url):
    """SEC's official archive embeds entity titles, notices and publication dates.

    Preserve its historical dates; this is advisory evidence, not a current-status
    assertion. Only the official advisory links and their structured titles qualify.
    """
    soup = BeautifulSoup(html, 'html.parser')
    area = soup.select_one('.entry-content') or soup
    records = []
    for link in area.find_all('a', href=True):
        target = urljoin(url, link['href'])
        if not official_url(target, 'SEC') or not re.search(r'/advisories-\d{4}/', urlsplit(target).path):
            continue
        heading = link.find(['b', 'strong'])
        if not heading:
            continue
        name = clean_name(heading.get_text(' ', strip=True))
        reason = clean_name(link.get_text(' ', strip=True))
        if not name or not re.search(r'not\s+(?:registered|authorized|to invest)|stop\s+invest|without.*(?:license|authority)|revoked|warn|caution|unauthorized', reason, re.I):
            continue
        date = link.parent.select_one('.myDate')
        consumer = bool(re.search(r'impersonat|unauthorized use|identity theft|using the (?:name|identity)', reason, re.I))
        records.append({'entity_name': name, 'domain': None, 'source': 'SEC', 'reason': reason,
                        'advisory_url': target, 'risk_score': 100,
                        'data': {'record_type': 'consumer_warning' if consumer else 'entity',
                                 'evidence_url': target, 'index_url': url,
                                 'published_date': clean_name(date.get_text()) if date else None,
                                 'historical_advisory': True}})
    return records


def parse_pdf(content, url, source, table, category=None):
    import pdfplumber
    records = []
    with pdfplumber.open(io.BytesIO(content)) as pdf:
        for page in pdf.pages[:100]:
            for grid in page.extract_tables():
                html = '<table>' + ''.join('<tr>' + ''.join(
                    f'<{"th" if i == 0 else "td"}>{__import__("html").escape(cell or "")}</{"th" if i == 0 else "td"}>'
                    for cell in row) + '</tr>' for i, row in enumerate(grid)) + '</table>'
                records.extend(parse_tables(html, url, source, table, category))
    return records


def collect(source, whitelist_urls, blacklist_urls, max_pages=20, writer=None):
    writer = writer or (lambda table, record: operation({'operation': 'upsert_intelligence', 'table': table, 'data': record}))
    session = requests.Session()
    session.headers['User-Agent'] = 'SuriinAI-Official-Intelligence/1.0'
    queue = [(url, 'whitelist', category) for url, category in whitelist_urls]
    queue += [(url, 'blacklist', None) for url in blacklist_urls]
    result = {'source': source, 'whitelist': 0, 'blacklist': 0, 'pages': 0, 'errors': [], 'warnings': []}
    seen, identities = set(), set()
    parents = {}
    last_table = 'whitelist'
    try:
        while queue and result['pages'] < max_pages:
            # Alternate list types while both have pending pages. A large registry
            # must not consume the entire shared budget before advisories run.
            index = next((i for i, item in enumerate(queue) if item[1] != last_table), 0)
            url, table, category = queue.pop(index)
            last_table = table
            if (url, table) in seen:
                continue
            seen.add((url, table)); result['pages'] += 1
            try:
                requested_url = url
                body, content_type, url = fetch(session, url, source)
                if 'pdf' in content_type or body.startswith(b'%PDF'):
                    records = parse_pdf(body, url, source, table, category)
                else:
                    html = body.decode('utf-8', errors='replace')
                    records = parse_tables(html, url, source, table, category)
                    if source == 'SEC' and table == 'blacklist' and not records:
                        records = parse_sec_advisory_index(html, url)
                    if table == 'blacklist' and not records:
                        records = parse_advisory(html, url, source)
                    soup = BeautifulSoup(html, 'html.parser')
                    area = soup.select_one('.entry-content') or soup.find('main') or soup.find('article') or soup
                    for link in area.find_all('a', href=True):
                        target = urljoin(url, link['href']).split('#')[0]
                        label = link.get_text(' ', strip=True)
                        is_document = urlsplit(target).path.lower().endswith('.pdf') and bool(re.search(
                            r'list|register|lending|financing|capital|merchant|companies|advisor|warning|scam', target + ' ' + label, re.I))
                        is_advisory = table == 'blacklist' and re.search(r'advisor|warning|scam|fraud|unauthorized', target + ' ' + label, re.I)
                        is_registry = table == 'whitelist' and '/application/business/qr/' in target
                        is_next = 'next' in (link.get('rel') or []) or label.strip().lower() in ('next', 'next page', '»')
                        if official_url(target, source) and (is_document or is_advisory or is_registry or is_next):
                            if len(queue) < max_pages * 5:
                                parents.setdefault(target, url)
                                queue.append((target, table, category))
                if not records:
                    result['warnings'].append({'url': url, 'message': 'No structured entity records found; page may require JavaScript, verification, or a newer parser.'})
                for record in records:
                    record.setdefault('data', {})['scraped_from_url'] = url
                    record['data'].setdefault('index_url', parents.get(requested_url, url))
                    key = (table, record.get('domain') or record['entity_name'].casefold())
                    if key not in identities:
                        writer(table, record); identities.add(key); result[table] += 1
            except Exception as error:
                result['errors'].append({'url': url, 'message': str(error)})
                # The public official SEC archive remains available when the main
                # advisories page denies requests. This also covers .env overrides
                # that list only the main site; no proxy or firewall bypass is used.
                if source == 'SEC' and table == 'blacklist' and isinstance(error, requests.HTTPError) and error.response is not None and error.response.status_code == 403 and urlsplit(url).hostname == 'www.sec.gov.ph' and 'investors-education-and-information/advisories' in url:
                    archive = 'https://appointment.sec.gov.ph/investors-education-and-information/advisories/'
                    if (archive, table) not in seen and not any(item[0] == archive for item in queue):
                        queue.insert(0, (archive, table, None))
            time.sleep(0.25)
    finally:
        session.close()
    result['truncated'] = any((url, table) not in seen for url, table, _category in queue)
    result['status'] = 'failed' if result['errors'] and not (result['whitelist'] or result['blacklist']) else 'partial' if result['errors'] or result['warnings'] or result['truncated'] else 'completed'
    return result
