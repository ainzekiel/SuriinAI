# Notification and email audit — 31 October 2026

| Account | In-app notifications | Email eligibility |
| --- | --- | --- |
| User | Own report reviews only | Own completed review, email_expert_reviews explicitly true |
| Expert | Expert queue broadcasts, personal read receipts | New reports, email_new_assignments explicitly true |
| Admin | Admin and expert broadcasts, personal read receipts | Neither of the above role-specific emails |

Missing preferences default to opt-out. The legacy user notifExpertReview=true
is honored only when the canonical preference is absent. Canonical false wins.
Suspended accounts, demo reports, invalid recipient addresses, unfinished reviews,
and mismatched report owners are excluded from the relevant email flow.
Email opt-out does not disable the in-app inbox. Preference loading failures keep
controls disabled; saving failures restore the previously saved state.

MAIL_SUPPRESS_SEND defaults to true and is explicitly true in local .env.
Notification wrappers return suppressed status without fetching recipients or
opening SMTP. Existing in-app event IDs prevent duplicate notifications and
duplicate email attempts for the same report event/review revision.

## Verification

- 12 email tests, including user/expert/admin preference matrix and suppression.
- 7 SMTP configuration/transport tests with mocked transport.
- 5 inbox/route tests covering ownership, role boundaries, read receipts and retries.
- 29 Flask integration tests with isolated dependencies.
- 4 preference controller tests and 6 Supabase adapter/schema tests.
- Isolated browser tests: settings controls at 320px, keyboard operation and save
  rollback; awareness at 320/768/1440px in light/dark, no horizontal overflow or
  script errors. Category and tactic sets match the active model metadata exactly.

No live email, account creation, report submission, or review update was performed.
Browser fixtures do not prove live authentication or production delivery.

## Remaining deployment conditions

Set a real PUBLIC_APP_URL and authentication redirect configuration using
production-domain-setup.md. Keep MAIL_SUPPRESS_SEND=true until delivery is wanted.
The application is not deployed by setting these variables.

Delivery is currently best-effort: SMTP failures are logged, and each expert is
attempted independently, but there is no durable outbox or retry worker. An
already-created notification event does not replay its email on retry. Suppressed
development events are not sent retroactively after delivery is enabled. If
guaranteed retryable email is a release requirement, a durable per-recipient
outbox with idempotency and preference rechecks is still needed. Do not treat
passing tests or SMTP authentication as proof of inbox placement.
