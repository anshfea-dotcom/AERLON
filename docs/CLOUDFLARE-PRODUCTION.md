# AERLON production cutover
This branch, `migration/cloudflare-production`, targets a separate worker named `aerlon-production`.
The existing `aerlon` staging Worker and Render `main` stay untouched.
Deploy this branch from Workers Builds with root directory `/`, build `npm run check`, deploy `npm run deploy:cloudflare`, preview builds off.

Runtime secrets, not GitHub or build-time variables:
- DATABASE_URL: Neon project's existing production branch (neondb), exact verified production compute; pooled URL preferred. Do not use the staging or backup endpoint.
- ADMIN_USERNAME, ADMIN_PASSWORD, SESSION_SECRET: existing Render values (session secret reuse preserves existing sessions).
- RESEND_API_KEY: sending-only key for aerlon.in. Password reset sender and canonical URL are in Wrangler config. All other email flows are disabled.
- AERLON_AUTOMATIONS_ENABLED: set to true only after Render automation is stopped. Cron runs every 15 minutes for internal alerts and expired sessions/login counters, without sending emails.
No Razorpay, SMTP, staging-host or test-email settings should be copied. Do not paste secrets into Git or chat.

Deployment without runtime secrets is intentionally fail-closed. Add them then verify /health reports database connected on the production workers.dev endpoint. All other requests to workers.dev return 404; public storefront and admin are accepted only on aerlon.in and www.aerlon.in. Preserve SEO canonical URLs/robots and existing DNS for mail. No hostname routes are declared until the production Worker is healthy. Attach custom domains after the site zone is active and a DNS rollback plan is in place. Record existing Render DNS records, verify TLS and /health, then verify public homepage and robots/sitemap. Add custom domains to Wrangler configuration after successful cutover to preserve on redeploy. Suspend (not delete) Render only once Cloudflare is serving confirmed production traffic. Enable cron only once Render automation is stopped. If rollback is needed, restore existing DNS and resume Render; production uses the same Neon database, so no data merge is required.

Initial deployment is triggered after connecting the Worker to its production branch.
