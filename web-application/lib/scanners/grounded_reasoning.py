"""Build one user-facing explanation from target-local observations."""
import json
import os
import re
from functools import lru_cache
from urllib import request, error

# Each observation has a directly related consequence. Only these sentences can
# reach the result screen; the provider selects which detail best explains it.
FACTS = {
    'credential_request': ('The sender asks for a private sign-in detail.', 'Sharing it could let someone use it to access an account.'),
    'advance_fee': ('The sender asks for payment before releasing a prize.', 'You could lose the payment even if the prize never arrives.'),
    'guaranteed_return': ('The offer promises guaranteed investment returns.', 'That promise alone does not establish that the investment is genuine.'),
    'fear_threat': ('The wording warns of a restriction or penalty.', 'That pressure can make it harder to pause and verify the request.'),
    'urgency': ('The wording presses for a quick response.', 'A deadline can discourage checking the request independently.'),
    'scarcity': ('The sender claims availability is limited.', 'That claim can pressure someone to act before checking the offer.'),
    'secrecy': ('The sender asks the recipient to keep the matter private.', 'That could discourage checking with someone else.'),
    'authority_claim': ('The sender claims to represent an authority.', 'The claim alone does not verify the sender’s identity.'),
    'social_proof': ('The wording cites other people’s participation or success.', 'Their claimed experience does not verify the offer.'),
    'emotional_pressure': ('The wording appeals to personal feelings.', 'That appeal can make it harder to evaluate the request independently.'),
}
CATEGORY = {'credential_request':'credential_phishing','advance_fee':'prize_advance_fee','guaranteed_return':'investment'}
PROTECT = re.compile(r"\b(?:never|do not|don['’]t|huwag|wag|ayaw)\b[^.!?\n]{0,25}\b(?:share|give|send|ibigay|ipadala|ihatag)\b[^.!?\n]{0,30}\b(?:otp|pin|password|code)\b", re.I)
QUOTED = re.compile(r'["“”]|\b(?:example|halimbawa|pananglitan|someone sent me|is this a scam|scam ba)\b',re.I)

@lru_cache(maxsize=128)
def choose_detail(model, key, names):
    prompt = ('Help explain a scanner warning. Pick one available observation whose consequence is most useful. '
              'Prefer a concrete requested action over a pressure cue. Return only {"focus":"one supplied ID"}. '
              'Available observations: '+', '.join(names))
    body = {'contents':[{'parts':[{'text':prompt}]}],
            'generationConfig':{'temperature':0,'responseMimeType':'application/json'}}
    req = request.Request('https://generativelanguage.googleapis.com/v1beta/models/'+model+':generateContent',
                          data=json.dumps(body).encode(),headers={'Content-Type':'application/json','x-goog-api-key':key})
    with request.urlopen(req,timeout=2.5) as response:
        result=json.loads(response.read(32768))
    candidate=result['candidates'][0]
    if candidate.get('finishReason')!='STOP':
        raise ValueError('Incomplete response')
    parts=candidate['content']['parts']
    value=json.loads(''.join(p.get('text','') for p in parts if not p.get('thought')))
    if not isinstance(value,dict) or set(value)!={'focus'} or value['focus'] not in names:
        raise ValueError('Unsupported reason')
    return value['focus']

FOLLOWUP = re.compile(r"(?:send it(?: (?:now|please))?|ipadala mo na(?: ngayon)?|i[- ]?send mo na(?: ngayon)?|ipadala na(?: karon)?|i[- ]?send na(?: karon)?)\s*[.!]?", re.I)

def credential_followup(text, previous):
    from .explanations import extract_indicators
    if not FOLLOWUP.fullmatch(text.strip()) or PROTECT.search(previous) or QUOTED.search(previous):
        return False
    return any(i['name']=='credential_request' for i in extract_indicators(previous))

def explain(text, analysis, prior_code_request=False):
    names=set()
    for item in analysis.get('indicators',[]):
        start,end=item.get('start'),item.get('end')
        if (item.get('name') in FACTS and item.get('source')=='text_rule' and
                item.get('source_message_id')==analysis.get('target_message_id') and
                type(start) is int and type(end) is int and 0<=start<end<=len(text) and
                text[start:end]==item.get('text')):
            names.add(item['name'])
    names=tuple(n for n in FACTS if n in names)
    flagged=analysis['is_scam']
    source='local'
    category=None
    visible=[]
    if PROTECT.search(text) and not names and not QUOTED.search(text):
        reason='The wording advises keeping a private code or password to yourself.'
        if flagged:reason+=' The model raised a warning, but this reminder does not establish a request to share it.'
    elif prior_code_request:
        reason=('The previous message from this sender asks for a private sign-in detail. '
                'This follow-up asks to send something and may refer to that detail. '
                'Verify the request independently before sharing anything.')
    elif not flagged:
        reason='The assessed message did not reach the model warning threshold. The sender and request are still unverified.'
    elif not names or QUOTED.search(text) or PROTECT.search(text):
        reason='The model flagged this message. The available wording does not confirm a specific scam category or tactic.'
    else:
        focus=names[0]
        model=os.environ.get('SURIIN_GEMINI_MODEL','').removeprefix('models/')
        key=os.environ.get('GEMINI_API_KEY','')
        if key and re.fullmatch(r'[A-Za-z0-9._-]{1,100}',model):
            try:
                focus=choose_detail(model,key,names)
                source='gemini_assisted'
            except (error.URLError,OSError,ValueError,KeyError,IndexError,TypeError,AttributeError):
                source='local_fallback'
        visible=list(names)
        matches={CATEGORY[n] for n in names if n in CATEGORY}
        if matches=={analysis.get('scam_type')}:
            category=analysis['scam_type']
        action=next((n for n in names if n in CATEGORY),None)
        reason=' '.join(FACTS[focus])
        if action and focus != action:
            reason=FACTS[action][0]+' '+reason
        if matches and category is None:
            reason+=' The specific scam category is uncertain.'
    return dict(reason=reason,source=source,supported_category=category,supported_signs=visible)
