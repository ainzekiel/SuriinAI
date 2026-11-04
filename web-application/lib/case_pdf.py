"""Shared, reporter-safe case PDF. Stored evidence is never truncated or interpreted as markup."""
import io
import math
from datetime import datetime, timezone
from html import escape
from urllib.parse import urlsplit
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, PageBreak, CondPageBreak


def case_flowables(report):
    styles = getSampleStyleSheet()
    styles.add(ParagraphStyle('BodyCase', fontName='Helvetica', fontSize=10, leading=14, spaceAfter=6, splitLongWords=True))
    styles.add(ParagraphStyle('TitleCase', parent=styles['Title'], fontSize=23, leading=28, alignment=0, textColor=colors.HexColor('#19283e'), spaceAfter=12))
    styles['Heading2'].textColor = colors.HexColor('#223956')
    styles['Heading2'].fontSize = 15
    styles['Heading2'].spaceBefore = 14
    styles['Heading3'].fontName = 'Helvetica-Bold'
    styles['Heading2'].keepWithNext = True
    styles['Heading3'].keepWithNext = True
    story = []
    def para(value, style='BodyCase'):
        # XML escape all record content, including URLs, evidence and expert advice.
        text = str(value if value is not None else 'Not recorded').replace('₱', 'PHP ')
        story.append(Paragraph(escape(text).replace('\n','<br/>'), styles[style]))
    def heading(value): para(value, 'Heading2')
    def timestamp(value):
        try:
            date=datetime.fromisoformat(str(value).replace('Z','+00:00'))
            return date.astimezone(timezone.utc).strftime('%d %b %Y, %H:%M UTC') if date.tzinfo else date.strftime('%d %b %Y, %H:%M (timezone not recorded)')
        except (ValueError, TypeError): return 'Not recorded'
    para('Incident case report', 'TitleCase')
    para('Report reference: ' + str(report.get('id','')))
    para('Status: ' + str(report.get('status','Not recorded')))
    para('Submitted: ' + timestamp(report.get('created_at')))
    platform = report.get('platform')
    if not platform:
        try:
            platform = urlsplit(str(report.get('url') or '')).hostname
        except ValueError:
            platform = None
    para('Source platform: ' + str(platform or 'Not recorded'))
    para('Purpose: Summary of submitted messages, recorded automated checks and expert review for the reporter and authorized staff.')
    if report.get('is_demo'): para('DEMO — Fictional evidence and simulated findings. Not a real incident or model evaluation.')
    heading('1. Review outcome')
    closed = str(report.get('status','')).lower() in ('resolved','reviewed','dismissed','confirmed')
    verdict = report.get('expert_verdict') or report.get('expertVerdict')
    if not closed:
        para('Review pending. No final expert verdict has been issued.')
    else:
        para(verdict or 'Case closed without a recorded verdict.')
        para('Reviewed: ' + timestamp(report.get('resolvedAt') or report.get('reviewedAt')))
        safe = str(verdict).lower() in ('safe','verified safe','benign','false positive')
        dismissed = str(report.get('status')).lower() == 'dismissed'
        para('Closure explanation' if dismissed else 'Safety justification' if safe else 'Expert explanation', 'Heading3')
        explanation = report.get('verdict_reason')
        if safe:
            explanation = report.get('safety_justification') or report.get('safetyJustification') or explanation
        para(explanation or 'No expert explanation recorded.')
        advice = None if safe else report.get('remediation_plan') or report.get('remediationPlan')
        if not dismissed:
            para('Recommended actions', 'Heading3')
            para(advice or 'No additional actions were recorded.')
        if report.get('expert_category'): para('Expert category: '+str(report['expert_category']))
    heading('2. Original automated assessment')
    snapshot = report.get('scan_snapshot') or {}
    snapshot = snapshot if isinstance(snapshot,dict) and snapshot.get('version') == 1 else {}
    score = snapshot.get('final_risk_score') if snapshot else report.get('risk_score')
    if isinstance(score,(int,float)) and not isinstance(score,bool) and math.isfinite(score) and 0 <= score <= 100:
        if not snapshot and score <= 1: score *= 100
        band = snapshot.get('risk_level') or report.get('risk_level') or 'Recorded risk'
        band = 'Low concern' if str(band).upper() == 'SAFE' else str(band).capitalize()
        para(f"Overall risk: {band} | {round(score)}/100")
    else: para('Overall risk: Not recorded')
    para('Automated risk is not a probability or an expert verdict.')
    para('Suspected category: ' + str(snapshot.get('scam_category') or snapshot.get('scam_type') or report.get('suspected_category') or 'Not recorded'))
    para(snapshot.get('explanation') or report.get('summary') or 'No automated explanation recorded.')
    heading('3. Submitted messages')
    items = sorted(report.get('evidence_items') or [], key=lambda item:item.get('order') or 0)
    for i,item in enumerate(items):
        para(f"Message {item.get('message_number') or i+1} | {str(item.get('direction') or 'Direction not recorded').capitalize()}", 'Heading3')
        para(item.get('text',''))
    if not items: para(report.get('evidence') or report.get('text') or 'No message text recorded.')
    if report.get('user_context') or report.get('userContext'):
        para('Reporter context', 'Heading3');para(report.get('user_context') or report.get('userContext'))
    heading('4. Scope and limitations')
    para('This export summarizes records held by Suriin AI at export time. Submitted text may be incomplete and sender identity is not independently authenticated. Automated findings are advisory; unavailable checks are not evidence of safety.')
    para('Original devices and source files are not acquired by this export. It does not establish a chain of custody, evidence authenticity, or a signed forensic examination. Preserve original messages and attachments separately when reporting an incident.')
    story.append(CondPageBreak(145))
    if snapshot:
        heading('Appendix A. Recorded checks')
        for scan in snapshot.get('assessments') or [snapshot]:
            for key, title in [('business','Business records'),('links','Links'),('message','Message')]:
                state = (scan.get('checks',{}).get(key) or {}).get('status')
                outcome = {'failed':'Check unavailable','error':'Check unavailable','unavailable':'Check unavailable','not_checked':'Not checked','no_links':'No eligible links to check'}.get(state)
                if not outcome:
                    if state != 'completed': outcome = 'Outcome not recorded'
                    elif key == 'business': outcome = 'Matches recorded' if scan.get('registry_matches') else 'No matching record'
                    elif key == 'links': outcome = 'Suspicious patterns found' if any(x.get('score',0)>0 for x in scan.get('url_assessments',[])) else 'No suspicious patterns found'
                    else: outcome = 'Warning signs found' if scan.get('model_warning') else 'No strong warning signs found'
                para(f'{title}: {outcome}')
            for match in scan.get('registry_matches',[]): para(f"Registry: {match.get('source','Unknown')} | {match.get('type','Not recorded')} | {' | '.join(filter(None, (match.get('entity_name'),match.get('matched_domain'),match.get('context')))) or 'Record'}")
            for link in scan.get('url_assessments',[]):
                para('Checked link: '+str(link.get('url') or link.get('domain') or 'Not recorded'))
                for flag in link.get('flags',[]): para(flag)
            checked_urls = {link.get('url') for link in scan.get('url_assessments', [])}
            for link in scan.get('url_findings', []):
                if link.get('url') not in checked_urls:
                    para('Detected link (pattern check not recorded): ' + str(link.get('url') or link.get('domain') or 'Unknown'))
            for tactic in scan.get('techniques',[]):
                label = tactic.get('label') or tactic.get('name')
                if label: para('Recorded psychological indicator: '+str(label).replace('_',' '))
            for indicator in scan.get('indicators',[]): para(str(indicator.get('name') or 'Indicator').replace('_',' ')+': '+str(indicator.get('text') or ''))
        para('A registration match does not verify the sender; no registry match does not establish fraud.')
    else:
        heading('Appendix A. Recorded checks')
        para('Detailed scan checks were not recorded for this older report.')
    coverage=report.get('scan_coverage') or {}
    if coverage:
        para('Scan coverage', 'Heading3')
        if coverage.get('history_used') and isinstance(coverage.get('context_count'),int):
            count=coverage['context_count']
            para(f"Checked this message with {count} earlier message{'s' if count != 1 else ''} for context.")
        elif isinstance(coverage.get('analyzed'),int):
            para(f"Checked {coverage['analyzed']} received messages.")
        if coverage.get('failed'): para('Some messages could not be checked.')
        if coverage.get('text_omitted'): para('Some text could not be checked.')
        if coverage.get('omitted'): para('Some loaded messages were not included.')
        if coverage.get('context_used'): para('Your replies were used for context.')
    return story


def case_pdf(report):
    return build_pdf(case_flowables(report))


def personal_data_pdf(profile, reports):
    styles=getSampleStyleSheet()
    def p(text, style='Normal'):
        return Paragraph(escape(str(text)), styles[style])
    story=[p('Suriin AI | Your data export','Title'), p('Generated account information and submitted reports. Keep this document private.'),
           p('Account information','Heading2'), p('Account reference: '+str(profile.get('id','Not recorded'))),
           p('Email: '+str(profile.get('email','Not recorded'))), p('Reports included: '+str(len(reports)))]
    for report in reports:
        story.append(PageBreak())
        story.extend(case_flowables(report))
    return build_pdf(story, title='Personal data export')


def build_pdf(story, title='Incident case report'):
    buffer = io.BytesIO()
    generated = datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')
    def footer(canvas, doc):
        canvas.saveState()
        width, height = doc.pagesize
        canvas.setFillColor(colors.HexColor('#223956'))
        canvas.setFont('Helvetica-Bold', 9)
        canvas.drawString(42, height - 33, 'SURIIN AI')
        canvas.setFont('Helvetica', 9)
        canvas.drawRightString(width - 42, height - 33, title)
        canvas.setStrokeColor(colors.HexColor('#bcc8d4'))
        canvas.line(42, height - 42, width - 42, height - 42)
        canvas.line(42, 40, width - 42, 40)
        canvas.setFont('Helvetica', 8)
        canvas.drawString(42, 26, 'Generated ' + generated)
        canvas.drawRightString(width - 42, 26, f'Page {doc.page}')
        canvas.restoreState()
    doc = SimpleDocTemplate(buffer, pagesize=A4, leftMargin=42, rightMargin=42,
                            topMargin=54, bottomMargin=50, title=title, author='Suriin AI')
    doc.build(story,onFirstPage=footer,onLaterPages=footer)
    return buffer.getvalue()
