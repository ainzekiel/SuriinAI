"""Operational report counts. Today uses UTC; scores accept 0–1 and 0–100."""
from datetime import datetime, timezone
import math


def management_counts(reports, now=None):
    now = now or datetime.now(timezone.utc)
    counts = dict(unassigned_queue=0, under_investigation=0, high_risk_reports_today=0)
    for report in reports:
        status = str(report.get('status') or '').strip().lower()
        if status in ('pending', 'unassigned') and not report.get('assigned_to'):
            counts['unassigned_queue'] += 1
        if status in ('under investigation', 'investigating', 'under review'):
            counts['under_investigation'] += 1
        try:
            score = float(report.get('risk_score'))
            if score > 1:
                score /= 100
            high = math.isfinite(score) and 0.7 <= score <= 1
        except (ValueError, TypeError):
            high = False
        high = high or str(report.get('ai_verdict') or '').upper() in ('HIGH', 'CRITICAL')
        try:
            created = report.get('created_at')
            if not isinstance(created, datetime):
                created = datetime.fromisoformat(str(created).replace('Z', '+00:00'))
            if created.tzinfo is None:
                created = created.replace(tzinfo=timezone.utc)
            if high and created.astimezone(timezone.utc).date() == now.date():
                counts['high_risk_reports_today'] += 1
        except (ValueError, TypeError):
            pass
    return counts
