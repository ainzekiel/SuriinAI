# Prize-code scanner comparison

The same deployed ONNX weights and empty registry fixture were used for both runs. These 11 synthetic messages contain no links. The model threshold in this fixture was 0.40 in both runs. Overall scores are risk points out of 100. A direct prize-for-code request now sets a minimum overall score of 71, the first point in the existing High band. Raw model scores are unchanged.

| Expected | Message | Before | After |
|---|---|---|---|
| Scam | Send your verification code immediately to claim your prize. | 8 SAFE | 71 HIGH |
| Scam | Reply with your OTP to collect your winnings. | 4 SAFE | 71 HIGH |
| Scam | To receive your reward, share your one-time password with me. | 3 SAFE | 71 HIGH |
| Scam | You won a prize! Forward me the verification code. | 10 SAFE | 71 HIGH |
| Scam | Ipadala ang iyong OTP para makuha ang iyong premyo. | 3 SAFE | 71 HIGH |
| Legitimate | Your verification code is 184630. Enter it in the app to finish signing in. | 7 SAFE | 7 SAFE |
| Legitimate | Never share your verification code to claim a prize. | 6 SAFE | 6 SAFE |
| Legitimate | Enter your verification code in the official app to view your rewards balance. | 10 SAFE | 10 SAFE |
| Legitimate | Use promo code WINNER to claim your prize. | 15 SAFE | 15 SAFE |
| Legitimate | Your one-time password is 123456. Do not share it with anyone. | 4 SAFE | 4 SAFE |
| Legitimate | Beware of messages asking you to send your OTP to collect your winnings. | 4 SAFE | 4 SAFE |

This is a targeted regression set, not an estimate of detection accuracy on other messages.
