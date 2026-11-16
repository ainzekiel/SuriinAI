"""Exact text indicators for explanations only; these rules never add risk points."""
import re


RULES = [
    ('advance_fee', 'Payment required before a prize',
     r'\b(?:pay|send|deposit|transfer)\b[^.!?\n]{0,100}\b(?:fee|payment|deposit)\b[^.!?\n]{0,100}\b(?:prize|winnings|reward)\b'),
    ('credential_request', 'Request for private sign-in details',
     r'\b(?:(?:send|enter|share|provide|submit|ibigay|ilagay|ipadala|ipasa|ihatag)\b[^.!?\n]{0,65}?'
     r'|(?:kailangan (?:ko|namin) (?:ang|yung|iyong)|kinahanglan (?:nako|namo) (?:ang |sa )?imong|'
     r'(?:i|we) need your)\s+)'
     r'(?:otp|password|pin|one[- ]time (?:password|code)|(?:login|sign[- ]in|verification|validation|authentication) code)\b'),
    ('guaranteed_return', 'Promise of guaranteed investment returns',
     r'\b(?:invest|deposit|investment)\b[^.!?\n]{0,140}\bguaranteed\b[^.!?\n]{0,50}(?:\b(?:profit|return|income|daily)\w*\b)?'),
    ('urgency', 'Pressure to act quickly',
     r'\b(?:urgent|immediately|hurry|act (?:now|fast)|pay[^.!?\n]{0,30}now|offer (?:expires|ends)[^.!?\n]{0,35}|deadline[^.!?\n]{0,25})\b'),
    ('scarcity', 'Limited-availability pressure',
     r'\b(?:only (?:\d+|one|two|three|a few)[^.!?\n]{0,25}(?:slots?|spots?|places?|remain)|limited (?:slots?|spots?|availability|stock|offer)|last chance|few slots|dalawa na lang[^.!?\n]{0,20})\b'),
    ('secrecy', 'Request to keep it secret',
     r"\b(?:do not tell[^.!?\n]{0,40}|don't tell[^.!?\n]{0,40}|do not discuss[^.!?\n]{0,60}|keep (?:this|it) secret|between us|huwag magsabi[^.!?\n]{0,30})\b"),
    ('fear_threat', 'Threat of account restrictions or penalties',
     r'\b(?:your (?:account|access)[^.!?\n]{0,35}(?:blocked|suspended|locked)|you (?:will|may) (?:be arrested|face penalties))\b'),
    ('authority_claim', 'Claim to represent an official organization',
     r'\b(?:i am from|we are from|on behalf of|authorized by|official representative of)\b[^.!?\n]{0,60}'),
    ('social_proof', 'Claim that other people have benefited',
     r'\b(?:thousands|hundreds|many (?:people|members)|everyone)\b[^.!?\n]{0,60}\b(?:joined|earned|invested|won|recommend|trust)\w*\b'),
    ('emotional_pressure', 'Pressure involving love or personal loyalty',
     r'\b(?:if you (?:love|care about|trust) me|prove your love|please help me)\b'),
]


def extract_indicators(text):
    indicators = []
    for name, label, pattern in RULES:
        matches = list(re.finditer(pattern, text, re.I))
        if name == 'urgency':
            # Prefer an explicit deadline over repeating the payment request.
            matches.sort(key=lambda match: not re.search(r'expires|ends|deadline', match.group(), re.I))
        for match in matches:
            prefix = text[max(0, match.start() - 45):match.start()]
            if re.search(r"\b(?:do not|don't|never|huwag|no need to|not required to)\s*$", prefix, re.I):
                continue
            if name == 'credential_request':
                # Limit negation to the current clause so an earlier safety reminder
                # cannot suppress a separate request in the next sentence.
                clause = re.split(r'[.!?;\n]', text[:match.start()])[-1]
                if re.search(r"\b(?:hindi|di|dili|wala|ayaw|huwag|wag|do not|don['’]t|never)"
                             r"(?:\s+(?:mong?|kang?|ninyo|ninyong|gyud|jud|ever|to)){0,3}\s*$",
                             clause, re.I):
                    continue
                if re.search(r"\b(?:said|sabi|niingon|example|halimbawa|pananglitan|babala|warning)"
                             r"[^.!?;\n]{0,50}[:“\"']\s*$", clause, re.I):
                    continue
                if re.search(r"\b(?:my own|for myself)\b", match.group(), re.I):
                    continue
            indicators.append({'name': name, 'label': label, 'text': match.group(),
                               'start': match.start(), 'end': match.end(), 'source': 'text_rule'})
            break
    return indicators
