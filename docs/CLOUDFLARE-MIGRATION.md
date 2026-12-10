# Cloudflare Workers migration — staging only

This branch is an experimental deployment candidate. The Render deployment and `main` remain the production source of truth. Do not merge this branch or change the `aerlon.in` DNS until the full end-to-end acceptance checklist passes.

## Build

- Node 24 (Node >=20 required by the existing application).
- `npm ci`, `npm run check`, `npm run check:cloudflare` (Node-platform bundling is necessary for Express dependencies).
- Use `npm run deploy:cloudflare` as the Deploy command. Deploy only from `migration/cloudflare-workers` into the separate Worker `aerlon`; never point this Worker at the production database or the preserved backup branch.
- Keep **Cloudflare Access → All traffic → Cloudflare account** enabled. Verify an unauthenticated request is denied before adding any database credentials. Disable public version preview URLs.
- Create a fresh Neon test database/branch, preferably schema-only with synthetic records. Verify it has the schema needed by AERLON. The application will not run the startup schema initializer or automated production jobs in Workers.
- In Worker runtime Settings → Variables and Secrets, set `DATABASE_URL`, `SESSION_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD` as **secrets** with test-only values. Set `AERLON_TEST_DB_HOST` to the exact host in the test connection string. Keep `AERLON_STAGE=staging`. Never commit these values or enter them as build-time plaintext variables. Keep live Razorpay/Resend/SMTP keys and production catalogue/media endpoints out of staging. The staging guard rejects real email/provider endpoints and non-test Razorpay key IDs. The separate backup branch is not a staging database.
- Do not set custom domains or routes. Staging responses have `X-Robots-Tag: noindex, nofollow` and `Cache-Control: no-store`.

## Architecture changes

The Worker build uses the Node bundler platform and depd’s existing browser deprecation shim (avoids runtime string compilation). The shared Express app is constructed without Render's process-lifecycle startup, and the Worker invokes it via Cloudflare's Node HTTP adapter. Static files use Workers Assets; HTML templates used by server-side routes are bundled. A PostgreSQL pool is scoped to each request rather than shared between requests. Worker session cleanup intervals are disabled. The original Node entry point still starts the original background jobs when run as `node server.js`.

## Acceptance gates (not yet complete)

- Local smoke test (dummy configuration; no database): `/robots.txt`, `/admin.html`, `/account`, `/assets/css/storefront.css` returned 200; unknown API and source map returned 404. Concurrent requests, cookie propagation, homepage and sitemap still need integration validation.
- Isolated Neon connection (TLS, session reads/writes, transaction and pool cleanup), storefront product pages/images, search, cart and wishlist.
- Customer/admin login, password hashing/verification, authorization, upload limits, order flow and staff/warehouse functions. Verify PDFKit font handling and downloads; existing Node filesystem and cryptography compatibility cannot be assumed.
- Move background automation/payment reservation/newsletter reconciliations and expired session cleanup to scheduled jobs with idempotency; verify retries and timing. Existing child process services use local fallback; verify those paths for catalogue and media.
- Distributed rate limiting and login throttling must replace process-local rate limiting before public access. Verify free/paid Worker CPU and request size limits against actual usage.
- Test transactional emails only with sandbox recipients and payment flows only in Razorpay test mode. Verify webhooks, callbacks, and outbound email transport before cutover.
- On phone and desktop: customer and admin flows, SEO metadata/canonical URLs, no indexing of staging, production indexing enabled after cutover, and performance. Compare against current Render service.
- Keep Render live during migration; take an independent database export and confirm rollback plan before any production traffic switch. Neon backup branch is useful but is not an independent database export.

## First connected build

Trigger deployment from the migration branch after repository permissions are granted. A 503 response is expected until the isolated staging configuration is provided; do not add production credentials. Verify the deployed commit and protect all staging traffic with Access before creating any runtime secrets.
