"""Recognize a direct request to disclose an authentication code for a reward."""
import re


_CODE = r"(?:verification code|security code|authentication code|login code|OTP|one[- ]time (?:password|passcode|code))"
_REQUEST = (
    r"(?:please\s+|kindly\s+)?(?:send|share|forward|provide|text|reply with|ipadala|ibigay)"
    r"\s+(?:(?:mo|po|us|me|to us|to me|ang|iyong|inyong|yung|your|the|that|my|six[- ]digit|6[- ]digit)\s+)*"
    + _CODE + r"\b"
)
_REWARD = r"(?:prize|winnings|reward|premyo|panalo)\b"
_PURPOSE = (
    r"(?:to|in order to|para)\s+(?:claim|collect|receive|redeem|unlock|get|makuha|ma-claim)"
    r"\s+(?:(?:your|the|a|cash|free|ang|iyong|inyong)\s+)*" + _REWARD
)
# Anchor to a direct instruction. A quoted example, negated instruction or
# warning such as "beware of anyone asking you to send ..." is not a request.
_START = r"(?:^|(?<=[.!?\n]))\s*"
_DISCLOSURE = re.compile(
    _START + "(?:" +
    _REQUEST + r"(?:\s+(?:immediately|now|here|back|to us|to me|with me|with us))*\s+" + _PURPOSE +
    "|" + _PURPOSE + r"(?:\s*[,:—-]\s*|\s+)" + _REQUEST +
    "|" + r"(?:congratulations[!,]?\s*)?you(?:'ve| have)?\s+won\s+(?:(?:a|the|cash|free)\s+)*" +
    _REWARD + r"[!.,:]\s*" + _REQUEST + ")", re.IGNORECASE,
)


def prize_code_request(text):
    match = _DISCLOSURE.search(text)
    return match.group().strip() if match else None
