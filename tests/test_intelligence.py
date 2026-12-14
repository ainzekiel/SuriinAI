"""Offline official-source parsing and admin API regression tests."""
import sys
from pathlib import Path
import unittest
from unittest.mock import patch, MagicMock
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from flask import Flask, g
from scrapers.common import extract_domain, parse_tables, parse_advisory, official_url, collect
import intelligence_api as api
from supabase_store import Query, Row


class ParserTests(unittest.TestCase):
    def test_dti_article_heading_overrides_category_heading(self):
        html = '<article><h1 class="entry-title">OSMV Media</h1><div class="entry-content"><h1 class="entry-title main-title">DTI monitoring and enforcement alert</h1><p>Consumers should report violations.</p></div><h1>Related Posts</h1></article>'
        row = parse_advisory(html, 'https://www.dti.gov.ph/alert', 'DTI')[0]
        self.assertEqual(row['entity_name'], 'DTI monitoring and enforcement alert')
        self.assertEqual(row['data']['record_type'], 'consumer_warning')
        self.assertNotIn('Related Posts', row['reason'])

    def test_official_sec_archive_entries_retain_subject_and_date(self):
        from scrapers.common import parse_sec_advisory_index
        html = '<div class="entry-content"><li><a href="https://appointment.sec.gov.ph/advisories-2020/sample"><b>SAMPLE ENTITY</b><br>Not registered and not authorized to solicit investments.</a><span class="myDate">30 June 2020</span></li><a href="https://attacker.com/advisories-2020/fake"><b>FAKE</b>Not registered</a></div>'
        rows = parse_sec_advisory_index(html, 'https://appointment.sec.gov.ph/investors-education-and-information/advisories/')
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]['entity_name'], 'SAMPLE ENTITY')
        self.assertEqual(rows[0]['data']['published_date'], '30 June 2020')
        self.assertTrue(rows[0]['data']['historical_advisory'])
        self.assertIsNone(rows[0]['domain'])

    def test_blacklist_pages_are_not_starved_by_whitelist_budget(self):
        requests = []
        def remote(session, url, source):
            requests.append(url)
            return b'<h1>Advisory against Fake Entity</h1>', 'text/html', url
        with patch('scrapers.common.fetch', remote), patch('scrapers.common.time.sleep'):
            collect('SEC', [(f'https://www.sec.gov.ph/list{i}', 'Lending') for i in range(5)],
                    ['https://www.sec.gov.ph/advisory'], max_pages=2, writer=lambda *args: None)
        self.assertEqual(requests[0], 'https://www.sec.gov.ph/advisory')

    def test_sec_403_uses_official_archive_even_for_source_override(self):
        import requests as http
        seen = []
        def remote(session, url, source):
            seen.append(url)
            if 'www.sec.gov.ph' in url:
                response = http.Response(); response.status_code = 403
                raise http.HTTPError('Forbidden', response=response)
            return b'<div class="entry-content"><li><a href="https://appointment.sec.gov.ph/advisories-2020/sample"><b>SAMPLE</b><br>Not registered and not authorized.</a></li></div>', 'text/html', url
        with patch('scrapers.common.fetch', remote), patch('scrapers.common.time.sleep'):
            result = collect('SEC', [], ['https://www.sec.gov.ph/investors-education-and-information/advisories'], max_pages=2, writer=lambda *args:None)
        self.assertIn('appointment.sec.gov.ph', seen[1])
        self.assertEqual(result['blacklist'],1)
        self.assertEqual(len(result['errors']),1)

    def test_pdf_registry_table(self):
        import io
        from reportlab.platypus import SimpleDocTemplate, Table
        from scrapers.common import parse_pdf
        output = io.BytesIO()
        table = Table([['Company Name', 'Registration Number', 'Website'], ['Sample Finance', 'SEC123', 'www.finance.ph']])
        table.setStyle([('GRID', (0,0), (-1,-1), 1, __import__('reportlab.lib.colors',fromlist=['black']).black)])
        SimpleDocTemplate(output).build([table])
        records = parse_pdf(output.getvalue(), 'https://www.sec.gov.ph/list.pdf', 'SEC', 'whitelist', 'Financing')
        self.assertEqual(records[0]['entity_name'],'Sample Finance')
        self.assertEqual(records[0]['domain'],'finance.ph')

    def test_domains(self):
        self.assertEqual(extract_domain('https://www.GCash.ph/path?q=1'), 'gcash.ph')
        self.assertEqual(extract_domain('WWW.shop.ph/products'), 'shop.ph')
        for value in ['javascript:alert(1)', 'https://127.0.0.1/x', 'localhost', 'https://user:pass@shop.ph', 'not a domain']:
            self.assertIsNone(extract_domain(value))
        self.assertFalse(official_url('https://www.sec.gov.ph.attacker.com/x', 'SEC'))

    def test_registry_and_blacklist_tables(self):
        html = '<table><tr><th>Company Name</th><th>SEC Registration Number</th><th>Website</th></tr><tr><td> Sample   Lending </td><td>CS123</td><td>https://www.sample.ph/x</td></tr></table>'
        result = parse_tables(html, 'https://www.sec.gov.ph/list', 'SEC', 'whitelist', 'Lending')
        self.assertEqual(result[0]['entity_name'], 'Sample Lending')
        self.assertEqual(result[0]['domain'], 'sample.ph')
        self.assertEqual(result[0]['registration_number'], 'CS123')
        result = parse_tables(html, 'https://www.sec.gov.ph/advisory', 'SEC', 'blacklist')
        self.assertEqual(result[0]['risk_score'], 100)

    def test_general_and_impersonation_warnings_never_guess_domains(self):
        html = '<main><h1>Advisory on unauthorized use of ACME</h1><p>ACME is a victim. Visit https://acme.ph or https://dti.gov.ph</p></main>'
        result = parse_advisory(html, 'https://www.dti.gov.ph/advisory', 'DTI')
        self.assertIsNone(result[0]['domain'])
        self.assertEqual(result[0]['data']['record_type'], 'consumer_warning')
        self.assertEqual(parse_advisory('<h1>Contact us</h1>', 'https://www.dti.gov.ph/contact', 'DTI'), [])
        direct = parse_advisory('<article><h1>SEC ADVISORY AGAINST FAKE INVESTMENTS INC.</h1><p>Not authorized to solicit investments.</p></article>', 'https://www.sec.gov.ph/advisory', 'SEC')[0]
        self.assertEqual(direct['entity_name'], 'FAKE INVESTMENTS INC.')
        self.assertEqual(direct['data']['record_type'], 'entity')
        self.assertIsNone(direct['domain'])

    def test_current_dti_and_eramp_column_names(self):
        dti = '<table><tr><th>BUSINESS NAME</th><th>TRUSTMARK SECURITY NUMBER</th><th>ONLINE STORE URL</th></tr><tr><td>Sample Shop</td><td>DTI123</td><td>https://www.shop.ph/store</td></tr></table>'
        record = parse_tables(dti, 'https://trustmark.dti.gov.ph/obd', 'DTI', 'whitelist', 'E-Commerce')[0]
        self.assertEqual(record['registration_number'], 'DTI123')
        self.assertEqual(record['domain'], 'shop.ph')
        eramp = '<table><tr><th>#</th><th>Name</th><th>License</th></tr><tr><td>1</td><td>Broker Inc.</td><td>Broker/Dealer</td></tr></table><table><tr><th>#</th><th>Name</th><th>CRN</th></tr><tr><td>1</td><td>Private Person</td><td>123</td></tr></table>'
        records = parse_tables(eramp, 'https://eramp.sec.gov.ph/capital-market-participants', 'SEC', 'whitelist', 'Capital Market')
        self.assertEqual([r['entity_name'] for r in records], ['Broker Inc.'])

    def test_scraped_records_keep_exact_source_and_parent_index(self):
        index = 'https://www.sec.gov.ph/list'
        document = 'https://www.sec.gov.ph/files/list.pdf'
        writer = MagicMock()
        with patch('scrapers.common.fetch', side_effect=[(b'<main><a href="/files/list.pdf">List of companies</a></main>', 'text/html', index), (b'%PDF', 'application/pdf', document)]), patch('scrapers.common.parse_pdf', return_value=[{'entity_name':'Sample','source':'SEC','data':{}}]), patch('scrapers.common.time.sleep'):
            collect('SEC', [(index, 'Lending')], [], writer=writer)
        record = writer.call_args.args[1]
        self.assertEqual(record['data']['scraped_from_url'], document)
        self.assertEqual(record['data']['index_url'], index)

    def test_blocked_source_is_reported_and_never_written(self):
        writer = MagicMock()
        with patch('scrapers.common.fetch', side_effect=RuntimeError('403 Forbidden')), patch('scrapers.common.time.sleep'):
            result = collect('SEC', [('https://www.sec.gov.ph/list', 'Lending')], [], writer=writer)
        self.assertEqual(result['status'], 'failed')
        writer.assert_not_called()

    def test_bnrs_uses_explicit_exact_names(self):
        from scrapers import dti_scraper
        with patch('scrapers.dti_scraper.collect', return_value={}) as collector:
            dti_scraper.run(business_names=['KNOWN SHOP', ''])
        urls = [u for u, category in collector.call_args.args[1] if 'bnrs.' in u]
        self.assertEqual(urls, ['https://bnrs.dti.gov.ph/search?criteria=exact&keyword=KNOWN+SHOP'])


class ApiTests(unittest.TestCase):
    def setUp(self):
        self.app = Flask(__name__)
        @self.app.before_request
        def identity():
            if self.role:
                g.user_uid = 'admin-id'; g.user_role = self.role
        self.app.register_blueprint(api.intelligence_api)
        self.client = self.app.test_client(); self.role = 'admin'

    def test_admin_required(self):
        self.role = None
        self.assertEqual(self.client.get('/api/v1/admin/whitelist').status_code, 401)
        self.role = 'user'
        self.assertEqual(self.client.post('/api/v1/admin/scrapers/run').status_code, 403)

    def test_source_cursor_and_twenty_record_limit(self):
        calls = []
        def remote(payload):
            calls.append(payload)
            return [{'id': f'00000000-0000-4000-8000-{i:012d}', 'entity_name': 'Shop', 'source': 'DTI'} for i in range(20)]
        with patch('supabase_store.operation', remote):
            response = self.client.get('/api/v1/admin/whitelist?source=DTI&cursor=00000000-0000-4000-8000-000000000001')
        self.assertEqual(response.status_code, 200)
        self.assertTrue(response.json['pagination']['has_more'])
        self.assertEqual(calls[0]['limit'], 20)
        self.assertIn(['source', '==', 'DTI'], calls[0]['filters'])
        self.assertIn(['id', '>', '00000000-0000-4000-8000-000000000001'], calls[0]['filters'])
        self.assertEqual(self.client.get('/api/v1/admin/blacklist?source=BSP').json['records'], [])
        self.assertEqual(self.client.get('/api/v1/admin/whitelist?source=INVALID').status_code, 400)
        self.assertEqual(self.client.get('/api/v1/admin/whitelist?cursor=bad').status_code, 400)

    def test_scraper_rejects_non_object_request(self):
        for value in [[], ['SEC'], True, 5, 'SEC']:
            self.assertEqual(self.client.post('/api/v1/admin/scrapers/run', json=value).status_code, 400)

    def test_all_failed_sources_mark_job_failed(self):
        with patch.object(api, '_job', {'id':'test','status':'running'}), patch.object(api,'run_sources',return_value=[{'source':'SEC','status':'failed','warnings':[]}]), patch.object(api,'get_db'):
            api._work('test',['SEC'],1,'actor')
            self.assertEqual(api._job['status'],'failed')

    def test_job_trigger_validates_and_prevents_duplicates(self):
        with patch.object(api, '_job', None), patch('intelligence_api.threading.Thread') as thread:
            response = self.client.post('/api/v1/admin/scrapers/run', json={'sources':['SEC','DTI']})
            self.assertEqual(response.status_code, 202)
            thread.return_value.start.assert_called_once()
            self.assertEqual(self.client.post('/api/v1/admin/scrapers/run').status_code, 409)
            self.assertEqual(self.client.get('/api/v1/admin/scrapers/status').json['job']['status'], 'running')
        self.assertEqual(self.client.post('/api/v1/admin/scrapers/run', json={'sources':['BSP']}).status_code, 400)


if __name__ == '__main__':
    unittest.main()
