# Expert review demo cases

Generate the SQL from the project root:

```powershell
.venv/Scripts/python.exe scripts/seed-expert-cases.py
```

Run `sql/seed-expert-cases.sql` through the Supabase SQL editor as the database administrator. The generator itself does not connect to the database.

Creates six unassigned scenarios, plus one active investigation and two resolved cases per existing expert. Each includes a versioned scan snapshot, anonymous evidence, coverage, category, and check outcomes. Scenarios cover prize fees, phishing, SEC advisory matches, DTI registration matches, routine messages, and an unavailable URL check. All findings are synthetic fixtures, not live model results or actual registry claims. Reserved `.example` URLs avoid implicating real websites.

Repeated execution adds missing fixtures without overwriting reviews or creating duplicates. It does not delete existing cases. No accounts, notifications, registry records, or fabricated audit events are created. Demo cases appear in normal dashboard counts and analytics while present.

The initial live cleanup removed only the inspected legacy case after copying it inside `private.case_seed_backups`. Browser roles cannot access that recovery table. Existing audit history was retained. Restoring a backup requires a database administrator; never export private evidence into a public seed file.

Test with:

```powershell
node --test --experimental-test-isolation=none tests/expert-seed.test.js
```
