# Sender-aware automatic scanning

Automatic Messenger/Facebook scans now use `conversation-collector.js` ->
`conversation-buffer.js` -> `conversation-auto.js` -> background HTTP relay ->
`/api/scan-conversation`. Manual text/URL scans still use the existing endpoint
and risk formula. The old flattened context helpers are not invoked by this
automatic path. Results live per message in content-script memory and expandable
details beside that message; no automatic history/report/training writes occur.

## Configuration and model capability

`SuriinConversation.defaults` in `chrome-extension/conversation-buffer.js` contains
the starter limits: 50 messages, five conversations, 30-minute inactivity expiry,
eight preceding candidate messages, 600-ms debounce, 2000-ms maximum wait.
These are implementation defaults, not research-established values.

The local buffer offers preceding incoming messages from the same sender. Before
HTTP requests, names and platform IDs are replaced locally with anonymous labels;
DOM references and original IDs remain only in the content script.

The backend assesses the target alone unless the model declares
`metadata.supports_target_context = true` and implements
`predict_target(target=..., context=...)`. The adapter must return the assessed
`target_message_id` and source-attributed evidence/indicators with exact excerpts.
Only supported `supporting_message_ids` enter the report. Registry and URL checks
always receive target text, never the user's replies or historical URLs.
The deployed XLM-R classifier does not declare this capability, so it currently
uses target-only inference. Concatenating history is no longer a production fallback.

Flagged targets get a red icon. Its inline popup includes the result, three compact
checks, anonymous supporting messages, and an in-place report form with evidence,
optional context, privacy consent, Back and Submit. Confirmation follows the backend
response and includes the report reference. A report never gathers all other flagged
bubbles. The removed Scan details section is not part of the popup.

The backend tokenizer measures the actual formatted input. The entire target is
reserved before fitting nearest complete preceding turns. Oversized targets use
a deterministic token-prefix fallback and report partial coverage. Existing
window aggregation in `NLPModel.predict` has no supplied validation evidence for
this new task, so it is not presented as validated conversational inference.
URL and registry analysis still receive the complete authored target only; quoted
text and historical URLs/entities never enter those layers. No historical-link
reference resolution is implemented.

## Identity, ordering and conservative DOM behavior

The existing root discovery is reused; the automatic collector replaces broad
class/text extraction with semantic message rows and message-text zones. Composer,
navigation, status, reactions, receipts, controls, timestamps and injected result
details are excluded. Identifiable quote/reply previews are separated.

Direction uses explicit `data-direction`, `data-is-sent-by-me`, or recognized
English ARIA “You sent” / “Name sent:” wording. Individual sender IDs/names come
from semantic metadata. A sender ID alone cannot prove incoming direction.
Unrecognized/localized markup stays unknown and never triggers automatic scans.
There is no color or horizontal-position fallback.

Conversation identity prefers explicit thread/conversation IDs, then a thread
link, then the main Messenger route; floating windows without identifiers get
separate root-local IDs. No state is shared between tabs or content-script sessions.

Message identity prefers platform IDs. Fallback uses conversation, sender,
timestamp/order anchor and occurrence; without anchors it uses content plus
occurrence, with a WeakMap preserving identity across edits of the same DOM node.
Two identical texts in separate rows remain separate. Stable anchors preserve
identity across rerenders. Fully replaced, unanchored identical rows, unanchored
edits, participant display-name collisions, and root replacement without a stable
conversation identifier remain best-effort limitations. We do not claim reliable
platform identity when the DOM does not expose it.

Ordering uses stored order, explicit row order/timestamp, then interpolation
between known neighbors. Prepended records are context, not new-message targets.
With no anchors at all, initial DOM order is the documented last resort.
Initial discovery and re-enablement seed silently. A burst queues each new
incoming target separately with a frozen snapshot excluding future messages.
Edits invalidate old results. Explicit unsend/deletion metadata removes records;
DOM disappearance marks them unavailable and invalidates pending snapshots
(conservatively including virtualization, since removal alone cannot prove deletion).
Rerendering reconciles existing identity instead of appending by text.

Request/response keys include conversation, message, revision, relevant context
version and pipeline/model version. Late responses are checked against current
records, visible conversation roots and enable-generation before display.
Stopping disconnects the observer, cancels timers/queued work, removes results
and clears buffers. Already dispatched HTTP may finish, but cannot apply results.
The service worker is only a relay and does not own conversation state.

## Verification and browser checklist

Synthetic tests: `node tests/conversation-buffer.test.js`,
`node tests/conversation-auto.test.js`, `node tests/popup-risk.test.js`;
`python -m unittest discover -s tests -p 'test_conversation.py'` and existing
risk-pipeline, NLP metadata, explanation and URL-scanner suites.
Node test files can run directly when the sandbox blocks test-runner subprocesses.

No live Messenger DOM or signed-in Chrome-extension session was inspected.
Real tokenizer execution could not be verified here because `tokenizers` is not
installed; budgeting tests use a deterministic tokenizer fixture. The existing
Flask route suite cannot initialize because `bs4.BeautifulSoup` is unavailable.
An isolated Flask test executes the actual scan route definitions without scraper
startup and verifies structured requests, validation and manual URL compatibility.
The full-checkout `git diff --check` reports existing whitespace issues outside
the new implementation; unrelated working changes were preserved.

Manual verification before release:

1. Load the unpacked extension, start the backend, open a one-to-one Messenger
   chat and inspect which semantic sender/message/thread attributes actually exist.
   Confirm unknown attribution produces no automatic request. Check localized UI.
2. Enable automatic mode: visible history must seed silently. Type a draft and
   send your own URL: neither should trigger a request. Receive a harmless reply:
   its request must contain only that target, empty context, and zero URL points.
3. Receive two identical messages and a suspicious URL. Check distinct IDs and
   per-message results; reactions/read receipts/rerenders must not scan again.
4. Scroll older history into view, then edit/unsend an incoming message. Check
   historical silence, changed revisions and removal of obsolete results.
5. Open group chats and multiple floating windows. Verify participant IDs and
   separate conversation state. Delay HTTP responses, switch chats, edit targets,
   then disable mode: no stale result should attach or reappear.
6. With both experimental flags enabled, inspect speaker labels, target retention,
   context count, token-budget diagnostics and explicit experimental wording.
7. Manually scan a selected URL and explicitly submit a report using the existing
   controls. Verify automatic collection itself creates no stored report/history.

No model retraining, publication or deployment is part of this change.
