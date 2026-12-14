"""Shared, reporter-safe case PDF. Stored evidence is never truncated or interpreted as markup."""
import io
import math
from datetime import datetime, timezone
from html import escape
from urllib.parse import urlsplit
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.platypus import SimpleDocTemplate, Paragraph, PageBreak, CondPageBreak, LongTable, TableStyle, Spacer


def format_timestamp(value):
    try:
        if isinstance(value, (int, float)) or (isinstance(value, str) and value.isdigit()):
            number = float(value)
            date = datetime.fromtimestamp(number / 1000 if number > 100000000000 else number, timezone.utc)
        else:
            date = datetime.fromisoformat(str(value).replace('Z', '+00:00'))
        return date.astimezone(timezone.utc).strftime('%d %b %Y, %H:%M UTC') if date.tzinfo else date.strftime('%d %b %Y, %H:%M (timezone not recorded)')
    except (ValueError, TypeError, OverflowError, OSError):
        return 'Not recorded'


def report_platform(report):
    if report.get('platform'):
        return str(report['platform'])
    try:
        host = urlsplit(str(report.get('url') or '')).hostname or ''
        return 'Facebook' if host == 'facebook.com' or host.endswith('.facebook.com') or host == 'messenger.com' or host.endswith('.messenger.com') else host or 'Not recorded'
    except ValueError:
        return 'Not recorded'


def data_table(rows, widths=None):
    style = ParagraphStyle('TableCell', fontName='Helvetica', fontSize=8, leading=11, splitLongWords=True)
    cells = [[Paragraph(escape(str(value if value is not None else 'Not recorded')).replace('\n','<br/>'), style) for value in row] for row in rows]
    table = LongTable(cells, colWidths=widths, repeatRows=1, hAlign='LEFT', splitInRow=1)
    table.setStyle(TableStyle([('BACKGROUND',(0,0),(-1,0),colors.HexColor('#e4eaf2')),('VALIGN',(0,0),(-1,-1),'TOP'),('GRID',(0,0),(-1,-1),.4,colors.HexColor('#c1cad6')),('LEFTPADDING',(0,0),(-1,-1),8),('RIGHTPADDING',(0,0),(-1,-1),8),('TOPPADDING',(0,0),(-1,-1),5),('BOTTOMPADDING',(0,0),(-1,-1),5)]))
    return table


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
    appendix_rows = None
    def para(value, style='BodyCase'):
        # XML escape all record content, including URLs, evidence and expert advice.
        text = str(value if value is not None else 'Not recorded').replace('₱', 'PHP ')
        if appendix_rows is not None:
            label, separator, detail = text.partition(': ')
            appendix_rows.append([label if separator else 'Note', detail if separator else text])
        else:
            story.append(Paragraph(escape(text).replace('\n','<br/>'), styles[style]))
    def heading(value): para(value, 'Heading2')
    timestamp = format_timestamp
    para('Incident Case Report', 'TitleCase')
    para('Report Reference: ' + str(report.get('id') or 'Not recorded'))
    para('Status: ' + ('Closed' if str(report.get('status')).lower() in ('resolved','reviewed','confirmed','dismissed') else str(report.get('status') or 'Not recorded')) + ' | Submitted: ' + timestamp(report.get('created_at')) + ' | Source Platform: ' + report_platform(report))
    para('Purpose: Summary of submitted messages, recorded automated checks and expert review for the reporter and authorized staff.')
    if report.get('is_demo'): para('DEMO — Fictional evidence and simulated findings. Not a real incident or model evaluation.')
    sender = str(report.get('source_identifier') or '').strip()
    para('Message sender: ' + (sender if sender and sender.lower() not in ('unknown suspect','anonymous participant') else 'Anonymous'))
    heading('1. Review outcome')
    closed = str(report.get('status','')).lower() in ('resolved','reviewed','dismissed','confirmed')
    verdict = 'Dismissed' if str(report.get('status')).lower()=='dismissed' else report.get('expert_verdict') or report.get('expertVerdict')
    if not closed:
        para('Review pending. No final expert verdict has been issued.')
        para('Expert explanation: No expert explanation recorded. A completed review has not yet been saved.')
    else:
        if verdict:
            verdict_style = ParagraphStyle('ExpertVerdict', parent=styles['Heading3'], textColor=colors.white, backColor=colors.HexColor('#43358a'), borderPadding=6, spaceAfter=12)
            story.append(Paragraph('Review outcome: ' + escape(str(verdict)), verdict_style))
        else:
            para('Case closed without a recorded verdict.')
        para('Reviewed: ' + timestamp(report.get('resolvedAt') or report.get('reviewedAt')))
        safe = str(verdict).lower() in ('safe','verified safe','benign','false positive')
        dismissed = str(report.get('status')).lower() == 'dismissed'
        para('Closure explanation' if dismissed else 'Safety justification' if safe else 'Expert explanation', 'Heading3')
        if dismissed and report.get('closure_category'): para(report['closure_category'])
        explanation = report.get('verdict_reason')
        if safe:
            explanation = report.get('safety_justification') or report.get('safetyJustification') or explanation
        para(str(explanation or '').strip() or 'No expert explanation recorded.')
        advice = None if safe else report.get('remediation_plan') or report.get('remediationPlan')
        if not dismissed:
            para('Recommended actions', 'Heading3')
            para(str(advice or '').strip() or 'No additional actions were recorded.')
        if report.get('expert_category'): para('Expert category: '+str(report['expert_category']))
    for previous in report.get('decision_history') or []:
        para('Previous decision: ' + str(previous.get('expert_verdict') or previous.get('expertVerdict') or previous.get('status')), 'Heading3')
        para('Reopened: ' + timestamp(previous.get('reopened_at')))
        para(previous.get('verdict_reason') or previous.get('safety_justification') or 'No explanation recorded.')
    heading('2. Original automated assessment')
    snapshot = report.get('scan_snapshot') or {}
    snapshot = snapshot if isinstance(snapshot,dict) and snapshot.get('version') == 1 else {}
    score = snapshot.get('final_risk_score') if snapshot else report.get('risk_score')
    if isinstance(score,(int,float)) and not isinstance(score,bool) and math.isfinite(score) and 0 <= score <= 100:
        if not snapshot and score <= 1: score *= 100
        band = snapshot.get('risk_level') or report.get('risk_level') or 'Recorded risk'
        band = str(band).upper()
        badge_color = {'SAFE':'#17643a','LOW':'#175b91','MEDIUM':'#865500','HIGH':'#9c3b00','CRITICAL':'#a71925'}.get(band, '#334155')
        badge_style = ParagraphStyle('RiskBadge', fontName='Helvetica-Bold', fontSize=11, leading=15, textColor=colors.white, backColor=colors.HexColor(badge_color), borderPadding=8, spaceBefore=6, spaceAfter=12)
        story.append(Spacer(1, 10))
        story.append(Paragraph(escape(band), badge_style))
        para(f'Risk score: {round(score)}/100')
    else: para('Risk level: Not recorded. Risk score: Not recorded.')
    para('Automated risk is not a probability or an expert verdict.')
    para('Suspected category: ' + str(snapshot.get('scam_category') or snapshot.get('scam_type') or report.get('suspected_category') or 'Not recorded'))
    heading('AI reasoning')
    reasons = []
    for assessment in [snapshot, *(snapshot.get('assessments') or []), report]:
        if isinstance(assessment, dict):
            nlp = assessment.get('nlp_analysis') or {}
            reason = assessment.get('explanation') or (nlp.get('explanation') if isinstance(nlp, dict) else None)
            if isinstance(reason, str) and reason.strip() and reason not in reasons:
                reasons.append(reason)
    for reason in reasons or [report.get('summary') or 'No automated explanation recorded.']:
        para(reason)
    heading('3. Submitted messages')
    items = sorted(report.get('evidence_items') or [], key=lambda item:item.get('order') or 0)
    for i,item in enumerate(items):
        para(f"Message {item.get('message_number') or i+1} | {str(item.get('direction') or 'Direction not recorded').capitalize()}", 'Heading3')
        para('Message timestamp: ' + timestamp(item.get('sent_at') or item.get('timestamp')))
        para('Delivery channel: ' + str(item.get('delivery_channel') or report.get('delivery_channel') or 'Not recorded') + ' | Platform: ' + report_platform(report))
        para(item.get('text') or 'No message text recorded.')
    if not items:
        para('Message timestamp: Not recorded | Delivery channel: ' + str(report.get('delivery_channel') or 'Not recorded'))
        para(report.get('evidence') or report.get('text') or 'No message text recorded.')
    if report.get('user_context') or report.get('userContext'):
        para('Reporter context', 'Heading3');para(report.get('user_context') or report.get('userContext'))
    story.append(CondPageBreak(120))
    heading('4. Scope and limitations')
    para('This export summarizes records held by Suriin AI at export time. Submitted text may be incomplete and sender identity is not independently authenticated. Automated findings are advisory; unavailable checks are not evidence of safety.')
    para('Original devices and source files are not acquired by this export. It does not establish a chain of custody, evidence authenticity, or a signed forensic examination. Preserve original messages and attachments separately when reporting an incident.')
    story.append(CondPageBreak(145))
    if snapshot:
        heading('Appendix A. Recorded checks')
        appendix_rows = [['Check / record', 'Recorded result']]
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
        appendix_rows = [['Check / record', 'Recorded result']]
        para('Detailed scan checks were not recorded for this older report.')
    story.append(data_table(appendix_rows, [145, 366]))
    appendix_rows = None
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
    warning=ParagraphStyle('Confidential', parent=styles['BodyText'], fontName='Helvetica-Bold', textColor=colors.HexColor('#652211'), backColor=colors.HexColor('#fff0d9'), borderColor=colors.HexColor('#b86b1d'), borderWidth=1, borderPadding=12, spaceBefore=12, spaceAfter=18)
    closed=lambda r: str(r.get('status','')).lower() in ('resolved','reviewed','dismissed','confirmed')
    story=[p('Account Data Export Summary','Title'), p('SURIIN AI | PRIVATE ACCOUNT RECORDS'),
        Paragraph('CONFIDENTIALITY NOTICE<br/>This file contains account identifiers and submitted incident records. Keep it private. Do not publish or share it with unauthorized people.',warning),
        p('Part 1. Account information','Heading2'),
        data_table([['Field','Recorded value'],['Account reference',profile.get('id') or 'Not recorded'],['Registered email',profile.get('email') or 'Not recorded'],['Export generated',format_timestamp(datetime.now(timezone.utc).isoformat())],['Data scope','Account identifiers and the submitted reports included below. Private staff notes are excluded.']], [145,366]),
        p('Part 2. Activity metrics','Heading2'),
        data_table([['Metric','Count'],['Reports included',len(reports)],['Closed reports',sum(closed(r) for r in reports)],['Active reports',sum(not closed(r) for r in reports)]],[350,161]),
        p('Part 3. Included report index','Heading2')]
    inventory=[['#','Case reference','Submitted (UTC)','Platform','Status / expert verdict']]
    for i,r in enumerate(reports,1):
        verdict='Dismissed' if str(r.get('status')).lower()=='dismissed' else (r.get('expert_verdict') or r.get('expertVerdict') or 'No verdict recorded') if closed(r) else 'Review pending'
        inventory.append([i,r.get('id') or 'Not recorded',format_timestamp(r.get('created_at')),report_platform(r),str(r.get('status') or 'Not recorded')+' / '+str(verdict)])
    if reports: story.append(data_table(inventory,[24,137,110,85,155]))
    else: story.append(p('No saved reports are included in this export.'))
    for report in reports:
        story.append(PageBreak());story.extend(case_flowables(report))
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
