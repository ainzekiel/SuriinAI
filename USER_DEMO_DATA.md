# User dashboard demo data

Generate SQL for a specific existing regular user:

```powershell
.venv/Scripts/python.exe scripts/seed-user-reports.py --user-id USER_UUID
```

Execute the generated `sql/seed-user-reports.sql` using a trusted database administrator connection. The script does not connect to the database itself. It validates the target role, requires an existing expert, and inserts seven fictional reports: waiting, investigating, confirmed threat, verified safe, dismissed duplicate, missing scan data, and a long conversation with both directions.

Records carry `is_demo=true`, `seed_batch=user-dashboard-v1-demo`, and `seed_scenario`. IDs are deterministic for the target user. Rerunning inserts missing records only; it does not delete reports, reset assignments, or overwrite investigation work. The private-notes migration must be installed before seeding. No accounts, emails, or notifications are created.

The checked-in SQL targets the same user that owns the existing expert demo cases. New demo reports appear under Active Reports (4) and Resolved Reports (3), in addition to that user's existing reports. Each modal identifies demo data. Automated findings are fixtures, not actual model inference or model-quality measurements.

Validation: `node --test --experimental-test-isolation=none tests/user-seed.test.js tests/user-report-view.test.js tests/supabase.test.js`.

## Arnel manual review account

`sql/seed-user-arnel.sql` targets the existing regular-user account `arneldalogdog3@gmail.com` (user ID `f32f22ec-a90d-425f-a32f-8ccc050a1943`). Its seven reports have been added to the live project. The script is repeatable and preserves later review changes. These records are marked as anonymized demo evidence for the admin case viewer.

Expected initial filters: Active 4 (Pending 3, Investigating 1); Resolved 3 (Confirmed threat 1, Verified safe 1, Dismissed 1). Later expert actions naturally change those counts.

All user demo assessments now carry critical risk (92–96%). The verified-safe example is a simulated automated false positive subsequently cleared by an expert. The legacy example retains its critical score but has no detailed scan snapshot. `sql/update-user-arnel-demo-risk.sql` refreshes only Arnel's marked demo evidence and automated assessments, preserving assignments, notes and final reviews; this correction has been applied live.
