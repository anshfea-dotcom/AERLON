"use strict";

// Keep same-origin previews, visual search, location and checkout working.
const headers = Object.freeze({
  "X-Content-Type-Options": "nosniff",
  "X-Frame-Options": "SAMEORIGIN",
  "Content-Security-Policy": "frame-ancestors 'self'; base-uri 'self'; object-src 'none'",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "Permissions-Policy": "geolocation=(self), camera=(self), microphone=()"
});

function applyPolicy(res, path) {
  for (const [name,value] of Object.entries(headers)) res.setHeader(name,value);
  if (/^\/api(?:\/|$)/i.test(path)) res.setHeader("Cache-Control","private, no-store");
}

// Only public scripts and styles have legacy root aliases. Preserve query versions.
function assetPath(path) {
  const legacy = /^\/([A-Za-z0-9_-][A-Za-z0-9_.-]*)\.(css|js)$/.exec(path);
  if (legacy) return "/assets/" + legacy[2] + path;
  if (/^\/assets\/(?:css|js|images)\/[a-zA-Z0-9_./-]+\.(?:css|js|webp|png|jpe?g|svg|woff2|ico)$/i.test(path)
    && !path.split("/").includes("..")) return path;
  return null;
}

// Apply at the Worker boundary, before assets, sessions, rate limits or database
// access. Never rely on a client-provided X-Forwarded-Proto header.
async function enforceProductionHttps(request, production, handle) {
  const url = new URL(request.url);
  if (!production || !["aerlon.in", "www.aerlon.in"].includes(url.hostname)) {
    return handle();
  }
  if (url.protocol !== "https:") {
    if (["GET", "HEAD"].includes(request.method)) {
      url.protocol = "https:";
      url.port = "";
      return new Response(null, {
        status: 308,
        headers: { "Location": url.href, "Cache-Control": "no-store" }
      });
    }
    // A submitted password or order body must never reach application code
    // over plaintext HTTP or be silently replayed by a redirect.
    return Response.json({error: "HTTPS is required. Open the secure site and try again."}, {
      status: 403, headers: {"Cache-Control": "no-store"}
    });
  }
  const response = await handle();
  const secureHeaders = new Headers(response.headers);
  // Scope to each verified production hostname; no preload or subdomain lockout.
  secureHeaders.set("Strict-Transport-Security", "max-age=31536000");
  return new Response(response.body, {
    status: response.status, statusText: response.statusText, headers: secureHeaders
  });
}

module.exports = {applyPolicy,assetPath,enforceProductionHttps};
