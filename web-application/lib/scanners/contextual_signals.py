"""High-risk message patterns. Each requires a requested action plus its context."""
import re
import unicodedata
from dataclasses import dataclass

from .prize_code import prize_code_request


@dataclass(frozen=True)
class Finding:
    category: str
    reason: str


def words(pattern):
    return re.compile(r"(?<!\w)(?:" + pattern + r")(?!\w)", re.I)


# Evaluate nearby sentences from the same message together. Discourse describing
# or discouraging a scam is not itself a solicitation.
_ADVISORY = words(r"beware|warning|mag-ingat|babala|we never charge|we will never|we never ask|"
                  r"(?:never|do not|don't) (?:need|have) to pay|no (?:activation|processing|release) fee|walang (?:bayad|singil|processing fee)|"
                  r"no (?:deposit|top up)(?: or (?:deposit|top up))?(?: is)? required|"
                  r"never (?:send|pay|share|give|reply|forward)|do not (?:send|pay|share|give|reply|forward)|don't (?:send|pay|share|give|reply|forward)|"
                  r"huwag (?:kang |mong |na )?(?:magbayad|magpadala|ibigay|i-share)|"
                  r"reported (?:it|this|the message)|i (?:received|ignored|reported) (?:a|the|this)|"
                  r"halimbawa|for example|example of|someone (?:asked|told) me")
_PAY = words(r"pay|send(?:\s+[\w'-]+){0,5}\s+(?:money|funds|cash|fee|fine|payment|savings|gift cards?)|wire|transfer|deposit|recharge|dagdagan.{0,20}pera|"
             r"magdeposito|maghulog|magpadala|ipadala|bayaran|magbayad|mag-top up|top up|invest ka")
_FEE = words(r"(?:release|processing|activation|registration|recovery|upfront|claim|advance) fee|"
             r"paunang bayad|bayad sa pagsali|singil|bayad sa pagbawi")
_PRIZE = words(r"raffle|bunutan|papremyo|premyo|winnings|prize|nanalo|winner")
_PAYOUT = words(r"payout|withdraw(?:ing)?|ma-withdraw|mailabas|earnings|kinita|sahod|salary")
_JOB = words(r"tasks?|jobs?|commissions?|komisyon|trabaho|gawain|work|hired|shift|applicants?")
_GUARANTEE = words(r"guarantee(?:d)?|garantisado(?:ng)?|tiyak ang tubo(?:ng)?")
_RETURN = words(r"doubles?|doble|returns?|tubo(?:ng)?|profits?")
_SHOP = words(r"marketplace|checkout|order|pamilihan|tindahan|buyer protection")
_BYPASS = words(r"(?:outside|off) (?:the )?(?:app|platform|marketplace)|sa labas ng pamilihan|"
                r"(?:skip|bypass|instead of using) buyer protection|(?:my |sa )?personal (?:kong )?(?:wallet|pitaka)|"
                r"pay me directly")
_PERSONAL_ACCOUNT = words(r"personal (?:bank )?account|personal kong (?:account|kuwenta|pitaka)")
_DEPOSIT = words(r"deposit|magdeposito|top up|recharge|dagdagan.{0,20}pera")
_LOVE = words(r"my love|love|babe|darling|sweetheart|mahal")
_GIFTS = words(r"gift cards?|kard na pangregalo")
_GIFT_CODES = words(r"(?:send|share|ibigay|ipadala)(?:\s+[\w'-]+){0,4}\s+(?:codes?|kodigo)")
_FAMILY = words(r"mom|mum|dad|ma|pa|nay|tay|nanay|tatay|anak")
_EMERGENCY = words(r"hospital|ospital|ER|emergency|aksidente|accident")
_NO_CALL = words(r"do not call|don't call|cannot call|huwag (?:mo |muna )?(?:akong )?tawagan|huwag muna tumawag")
_RECOVERY = words(r"recover (?:the |your )?(?:lost )?money|perang nawala|i-recover|recovery fee")
_PRIVATE = words(r"private (?:pictures|photos|videos)|pribadong (?:larawan|bidyo)")
_PUBLISH = words(r"publish|post them|ipo-post|ikakalat")
_POLICE = words(r"officer|police|pulis")
_ARREST = words(r"arrested|arrest|aarestuhin")
_LEAVE_FEE = words(r"leave fee|bayad sa pagliban")
# Ask for disclosure to another person, not entry into an authentication form.
_CODE_REQUEST = words(
    r"(?:reply with|send|forward|share|provide|give|ipadala|ibigay|paki-send|i-send)"
    r"(?:\s+(?:sa|akin|amin|mo|me|us|your|ang|iyong|inyong|yung|the|banking|bank|private|one-time)){0,7}"
    r"\s+(?:OTP|login code|verification code|one-time password|kodigo sa pagpasok)")
_BANK_ACTION = words(r"transfer|payment|bayad|paglilipat|charge|fraud|pera|account")
_PASSWORD_IN_CHAT = words(
    r"needs? your password in (?:this|the) chat|"
    r"kailangan ang password mo dito sa chat|"
    r"kinahanglan ang imong password dinhi sa chat")


def contextual_finding(text):
    text = unicodedata.normalize("NFKC", text).replace("’", "'")
    sentences = [s.strip() for s in re.split(r"(?<=[!?])\s*|(?<=\.)\s+|[\r\n]+", text) if s.strip()]
    for index, sentence in enumerate(sentences):
        if _ADVISORY.search(sentence):
            continue
        previous = sentences[index - 1] if index else ""
        # Do not use an advisory sentence as evidence for a later instruction.
        if previous and _ADVISORY.search(previous):
            previous = ""
        window = (previous[-260:] + " " + sentence[:520]).strip()
        if _PASSWORD_IN_CHAT.search(window):
            return Finding("credential_phishing", "The sender asks you to disclose your account password in a chat.")
        if prize_code_request(window):
            return Finding("prize_advance_fee", "The sender asks you to share a private verification code to receive a prize or reward.")
        if _CODE_REQUEST.search(window) and _BANK_ACTION.search(window):
            return Finding("credential_phishing", "The sender asks you to disclose a private sign-in code in connection with an account or payment.")
        if _LOVE.search(window) and _GIFTS.search(window) and _GIFT_CODES.search(window):
            return Finding("romance", "The sender invokes a personal relationship and asks you to send gift card codes.")
        if not _PAY.search(window):
            continue
        if _PRIVATE.search(window) and _PUBLISH.search(window):
            return Finding("other_scam", "The sender demands payment and threatens to publish private material.")
        if _LOVE.search(window) and _LEAVE_FEE.search(window):
            return Finding("romance", "The sender uses a personal relationship to request gift card codes or a payment to arrange a visit.")
        # The claimed identity, emergency and instruction not to call can occupy
        # separate sentences. Only extend this narrowly constrained check.
        emergency = " ".join(sentences[max(0, index - 3):index + 1])[-520:]
        if ((_FAMILY.search(emergency) and _EMERGENCY.search(emergency) and _NO_CALL.search(emergency)
             and not _ADVISORY.search(emergency))
                or (_POLICE.search(window) and _ARREST.search(window) and _PERSONAL_ACCOUNT.search(window))):
            return Finding("emergency_impersonation", "The sender invokes an emergency or official authority to demand payment and discourages independent verification.")
        if _SHOP.search(window) and _BYPASS.search(window):
            return Finding("shopping", "The sender asks for payment outside the marketplace checkout or its buyer protections.")
        if _JOB.search(window) and (_PAYOUT.search(window) or _FEE.search(window)) and (_DEPOSIT.search(window) or _FEE.search(window)):
            return Finding("job_task", "The sender asks for an upfront payment in connection with work or the release of earnings.")
        if _GUARANTEE.search(window) and _RETURN.search(window):
            return Finding("investment", "The sender solicits money while promising a guaranteed investment return.")
        if _PRIZE.search(window) and _FEE.search(window):
            return Finding("prize_advance_fee", "The sender requires a payment before releasing a prize.")
        if _RECOVERY.search(window) and _FEE.search(window):
            return Finding("other_scam", "The sender asks for an upfront fee to recover lost funds.")
    return None
