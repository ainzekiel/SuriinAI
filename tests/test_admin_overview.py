import unittest
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'web-application'))
from datetime import datetime, timezone
from lib.admin_overview import management_counts

class OverviewCounts(unittest.TestCase):
    def test_normalizes_scores_and_utc_day(self):
        reports=[{'status':'Pending','risk_score':70,'created_at':'2026-10-23T01:00:00Z'},
                 {'status':'Pending','assigned_to':'expert','risk_score':.4,'created_at':'2026-10-23T01:00:00Z'},
                 {'status':'Under Investigation','risk_score':.9,'created_at':'2026-10-23T01:00:00+08:00'},
                 {'status':'Resolved','risk_score':'bad','created_at':'bad'}]
        result=management_counts(reports,datetime(2026,10,23,tzinfo=timezone.utc))
        self.assertEqual(result,dict(unassigned_queue=1,under_investigation=1,high_risk_reports_today=1))
    def test_empty_is_zero(self):
        self.assertEqual(set(management_counts([]).values()),{0})
