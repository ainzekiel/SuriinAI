# Future production domain setup

No public tunnel or deployment is required during local development.
PUBLIC_APP_URL is intentionally blank in the local .env, and
MAIL_SUPPRESS_SEND=true prevents application notification delivery. Existing
SMTP credentials remain unchanged. Flask continues to work locally; the SMTP
readiness checker reports the missing public URL until deployment.

When your hosting service and real domain are ready:

1. Deploy the application and its server-side Supabase bridge. Keep bridge access
   private; only the web application should be public. Use your hosting provider's
   supported production server setup rather than Flask's development server.
2. Connect your domain using the DNS records supplied by your hosting provider,
   and activate its HTTPS certificate. Confirm the domain loads the application.
3. Set these environment variables in the deployed environment (the example
   domain below must be replaced with your actual domain):

   ```dotenv
   PUBLIC_APP_URL=https://app.your-domain.com
   SUPABASE_OAUTH_REDIRECT=https://app.your-domain.com/
   MAIL_SUPPRESS_SEND=true
   ```

   PUBLIC_APP_URL is the trusted base for expert new-report and user review
   email links. It is not inferred from incoming request headers. Keep SMTP
   credentials in private server environment variables, never browser config.
4. Configure the corresponding production site and allowed authentication
   redirect URL in Supabase. Restart the deployed app after environment changes.
5. Verify login and the role-appropriate report links with existing test accounts.
   The links use /expert-dashboard?report_id=... and
   /user-dashboard?report_id=...; the report ID is preserved through password
   login. Verify OAuth separately if enabled. Do not trigger signup or password
   reset when avoiding emails: Supabase authentication emails are independent
   of Flask's MAIL_SUPPRESS_SEND setting.
6. Run `python scripts/check-smtp.py --connect` using the deployed environment's
   Python interpreter. This verifies configuration, TLS and authentication with
   NOOP/QUIT, without submitting an email. Keep MAIL_SUPPRESS_SEND=true throughout
   these checks.
7. Only when real delivery is wanted, set MAIL_SUPPRESS_SEND=false and restart
   the deployed app. Recipient preferences still control notification eligibility.

Setting PUBLIC_APP_URL alone does not register a domain, configure DNS, issue a
certificate, or deploy the app. Those steps depend on your future domain and host.
