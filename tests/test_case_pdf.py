"""Export contract checks: public outcomes, complete evidence, and missing checks."""
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from lib.case_pdf import case_flowables, case_pdf, personal_data_pdf


def text(report):
    def content(flow):
        if hasattr(flow, '_cellvalues'):
            return '\n'.join(content(cell) for row in flow._cellvalues for cell in row)
        if isinstance(flow, (list, tuple)): return '\n'.join(content(x) for x in flow)
        return getattr(flow, 'text', '')
    return '\n'.join(content(p) for p in case_flowables(report))


class CasePdfTests(unittest.TestCase):
    def test_manual_sender_and_previous_decision_are_labeled(self):
        self.assertIn('Message sender: Anonymous', text({}))
        case = {'source_identifier': 'Example Support', 'status': 'Dismissed',
                'closure_category': 'Duplicate report', 'verdict_reason': 'See the first case.',
                'decision_history': [{'expert_verdict': 'Verified Safe', 'verdict_reason': 'Initial review.'}]}
        body = text(case)
        for label in ('Message sender: Example Support', 'Duplicate report',
                      'See the first case.', 'Previous decision: Verified Safe', 'Initial review.'):
            self.assertIn(label, body)

    def test_message_metadata_and_missing_values_are_explicit(self):
        result=text({'evidence_items':[{'text':'Sample','sent_at':'2026-10-27T05:20:00Z','delivery_channel':'Chat message'},{'text':'Older message'}]})
        self.assertIn('27 Oct 2026, 05:20 UTC',result)
        self.assertIn('Delivery channel: Chat message',result)
        self.assertIn('Message timestamp: Not recorded',result)

    def test_active_does_not_publish_draft_or_private_notes(self):
        result = text(dict(status='Under Investigation', expert_notes='PRIVATE',
                           expert_verdict='Confirmed Threat', remediation_plan='DRAFT'))
        self.assertNotIn('PRIVATE', result)
        self.assertNotIn('DRAFT', result)
        self.assertNotIn('Confirmed Threat', result)
        self.assertIn('Review pending', result)

    def test_full_ordered_evidence_and_literal_markup(self):
        report = dict(evidence_items=[{'order':2,'text':'END ' * 10000},
                                     {'order':1,'text':'<literal> & START','direction':'outgoing'}])
        result = text(report)
        self.assertLess(result.index('START'), result.index('END'))
        self.assertEqual(result.count('END'), 10000)
        self.assertIn('&lt;literal&gt; &amp;', result)
        self.assertTrue(case_pdf(report).startswith(b'%PDF'))

    def test_snapshot_score_wins_and_missing_checks_are_not_passed(self):
        result = text(dict(risk_score=.99,scan_snapshot={'version':1,'final_risk_score':8,
            'risk_level':'SAFE','checks':{'business':{'status':'failed'},'links':{'status':'no_links'}}}))
        self.assertIn('Risk score: 8/100', result)
        self.assertIn('Check unavailable', result)
        self.assertIn('No eligible links to check', result)
        self.assertIn('Outcome not recorded', result)
        self.assertNotIn('99/100', result)

    def test_outcomes_are_distinct(self):
        for report, label in [
            ({'status':'Dismissed','verdict_reason':'Duplicate'},'Closure explanation'),
            ({'status':'Resolved','expert_verdict':'Verified Safe','safety_justification':'Verified'},'Safety justification'),
            ({'status':'Resolved','expert_verdict':'Confirmed Threat','remediation_plan':'Secure account'},'Recommended actions')]:
            self.assertIn(label,text(report))

    def test_export_retains_real_context_coverage(self):
        result=text({'scan_coverage':{'analyzed':1,'history_used':True,'context_count':3,'text_omitted':True},
                     'evidence_items':[{'order':1,'direction':'outgoing','text':'My question'},
                                       {'order':2,'direction':'incoming','text':'Fee request'}]})
        self.assertIn('3 earlier messages for context',result)
        self.assertIn('Some text could not be checked',result)
        self.assertIn('Outgoing',result)
        self.assertNotIn('Your replies were used for context',result)

    def test_safe_review_hides_stale_threat_actions_like_dashboard(self):
        result = text({'status':'Resolved','expert_verdict':'Verified Safe',
                       'safety_justification':'Verified source','remediation_plan':'OLD THREAT ACTIONS'})
        self.assertIn('Verified source', result)
        self.assertIn('No additional actions were recorded.', result)
        self.assertNotIn('OLD THREAT ACTIONS', result)

    def test_personal_export_accepts_long_modern_and_legacy_records(self):
        result=personal_data_pdf({'id':'test','email':'example@test.invalid'},[
            {'id':'new','evidence_items':[{'text':'Evidence '*10000}]},
            {'id':'legacy','evidence':'Original legacy evidence'}])
        self.assertTrue(result.startswith(b'%PDF'))

if __name__ == '__main__': unittest.main()
