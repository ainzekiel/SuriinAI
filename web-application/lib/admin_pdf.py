"""Admin export of submitted reports; missing model outcomes are not negative results."""
from collections import Counter
from datetime import datetime, timezone, timedelta
from html import escape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import Paragraph, Table, TableStyle
from lib.case_pdf import build_pdf


def executive_pdf(reports, period, now=None):
    now = now or datetime.now(timezone.utc)
    cutoff = now-timedelta(days={'daily':1,'weekly':7,'monthly':30}[period])
    def in_period(report):
        try:
            date = datetime.fromisoformat(str(report.get('created_at')).replace('Z','+00:00'))
            if not date.tzinfo: date=date.replace(tzinfo=timezone.utc)
            return cutoff <= date <= now
        except (ValueError, TypeError): return False
    rows = [r for r in reports if in_period(r)]
    closed = lambda r: str(r.get('status','')).lower() in ('resolved','reviewed','dismissed','confirmed')
    def expert(r):
        verdict=str(r.get('expert_verdict') or r.get('expertVerdict') or '').lower()
        if verdict in ('confirmed threat','confirmed scam','scam'): return True
        if verdict in ('verified safe','safe','legitimate'): return False
        return None
    comparable=[]
    for r in rows:
        snapshot=r.get('scan_snapshot') or {}
        model=(snapshot.get('nlp_analysis') or {}).get('is_scam')
        if closed(r) and expert(r) is not None and isinstance(model,bool): comparable.append((model,expert(r)))
    styles=getSampleStyleSheet()
    def p(value,style='Normal'): return Paragraph(escape(str(value)),styles[style])
    story=[p('Suriin AI | Admin report','Title'),
           p(f'Submitted {cutoff:%d %b %Y, %H:%M} to {now:%d %b %Y, %H:%M} UTC.'),
           p('Counts describe submitted reports in this period, not all scanned messages. Demo records are included and identified below.'),
           p('Report summary','Heading2')]
    agreed=sum(a==b for a,b in comparable)
    for label,value in [('Submitted reports',len(rows)),('Unresolved cases',sum(not closed(r) for r in rows)),
                        ('Expert-confirmed scam cases',sum(closed(r) and expert(r) is True for r in rows)),
                        ('AI–Expert agreement',f'{agreed/len(comparable):.1%} · {len(comparable)} comparable reviews' if comparable else 'Not available — no comparable reviewed cases'),
                        ('Verdict changes',sum(a!=b for a,b in comparable) if comparable else 'Not available')]:
        story.append(p(f'{label}: {value}'))
    story.append(p('Agreement compares recorded model decisions with final expert verdicts; it is not overall model accuracy.'))
    story.append(p('Suspected categories','Heading2'))
    categories=Counter((r.get('scan_snapshot') or {}).get('scam_category') or r.get('suspected_category') or 'Not recorded' for r in rows)
    for label,count in categories.most_common(): story.append(p(f'{label}: {count} reports'))
    if not rows: story.append(p('No reports in this period.'))
    else:
        story.append(p('Included reports','Heading2'))
        data=[[p(v) for v in ['Full reference','Status / verdict','Recorded risk']]]
        for r in rows:
            snapshot=r.get('scan_snapshot') or {}
            score=snapshot.get('final_risk_score')
            risk=f'{score:g}/100' if isinstance(score,(int,float)) and not isinstance(score,bool) and 0<=score<=100 else 'Not recorded'
            data.append([p(str(r.get('id',''))+(' (demo)' if r.get('is_demo') else '')),
                         p(str(r.get('status','Not recorded'))+' / '+str(r.get('expert_verdict') or 'No final verdict')),p(risk)])
        table=Table(data,colWidths=[204,185,100],repeatRows=1,hAlign='LEFT')
        table.setStyle(TableStyle([('VALIGN',(0,0),(-1,-1),'TOP'),('BOTTOMPADDING',(0,0),(-1,-1),9),('TOPPADDING',(0,0),(-1,-1),9),('LINEBELOW',(0,0),(-1,0),1,'#4338ca')]))
        story.append(table)
    return build_pdf(story, title='Administrative activity report')
