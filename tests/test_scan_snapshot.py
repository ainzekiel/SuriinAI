import sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'web-application'))
from lib.scan_snapshot import validate_snapshot,attach_snapshot
class SnapshotTests(unittest.TestCase):
 def sample(self):return dict(version=1,final_risk_score=92,risk_level='CRITICAL',checks={'business':{'status':'completed'},'links':{'status':'no_links'},'message':{'status':'completed'}},nlp_analysis={'scam_probability':.92,'scam_threshold':.75,'is_calibrated':False,'model_version':'v2'},registry_matches=[{'source':'DTI','type':'WHITELIST','entity_name':'Example business'}],techniques=[{'name':'urgency','label':'Urgency'}],evidence=[{'text':'today','source_message_id':'m1'}])
 def test_snapshot_preserves_layers_model_and_anonymous_references(self):
  data=self.sample();data.update(sender_name='Private Name',local_ref='dom-reference');data['evidence'][0]['source_sender_id']='participant_1'
  s=validate_snapshot(data)
  self.assertNotIn('sender_name',s);self.assertNotIn('local_ref',s)
  self.assertEqual(s['registry_matches'][0]['source'],'DTI');self.assertEqual(s['evidence'][0]['source_message_id'],'m1');self.assertEqual(s['nlp_analysis']['scam_threshold'],.75)
 def test_overall_score_is_stored_without_probability_conversion(self):
  report={};attach_snapshot(report,{'scan_snapshot':self.sample()});self.assertEqual(report['risk_score'],.92);self.assertEqual(report['risk_level'],'CRITICAL')
 def test_legacy_report_remains_legacy(self):
  r={'risk_score':.8};attach_snapshot(r,{});self.assertNotIn('scan_snapshot',r)
 def test_invalid_values_are_rejected(self):
  for value in [-1,101,float('nan'),True]:
   s=self.sample();s['final_risk_score']=value
   with self.assertRaises(ValueError):validate_snapshot(s)
if __name__=='__main__':unittest.main()
