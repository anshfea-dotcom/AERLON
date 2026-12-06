# Upload security release gate

Only static WebP is accepted by the server. Browser conversion still accepts JPEG, PNG and WebP. The 1 MiB transport and database bytea limits, dimensions, strict RIFF chunk allowlist, non-inflating raw parser, authorization and per-route rate limits apply to new uploads. Product identifiers are UUIDs; existing 64-hex paths remain supported. Editorial slots are fixed logical pointers, not filenames. New editorial blobs have UUIDs and a database size constraint.

The worker fully decodes and re-encodes each new upload with pinned sharp, limited to 3.2 million pixels, single native concurrency, 12-second process timeout, bounded input and output, and two concurrent jobs per application instance. The subprocess receives no database or application credentials via its environment. The subprocess is not an OS-level sandbox; native allocations are not fully bounded by the JavaScript heap limit.

## Deployment
- Provision the separate HTTPS media service, start command `node services/media/server.js`, with `MEDIA_READ_ONLY=true`, using a Neon reader limited to the three views under `media_public` (catalogue media, editorial media, bounded legacy editorial media only).
- Set `MEDIA_PUBLIC_ORIGIN` on the storefront to the trusted public HTTPS origin. Production rejects new uploads without this setting and does not serve uploaded raw bytes on the storefront origin. Existing bundled editorial assets remain available.
- Confirm media health, CORS, browser image rendering, attachment/nosniff, authenticated upload and reset, DB limits and rollback before production release. No old uploaded rows were present at initial rollout. Preserve the isolated media service during rollback; pre-UUID releases cannot read new UUID catalogue paths.
