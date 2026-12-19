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

module.exports = {applyPolicy,assetPath};
