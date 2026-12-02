"use strict";

// Never serialize an Error object, its message, stack, SQL details, or request data.
const responses = Object.freeze({
  400: ["Invalid request", "BAD_REQUEST"],
  401: ["Authentication required", "UNAUTHORIZED"],
  403: ["Access denied", "FORBIDDEN"],
  404: ["Resource not found", "NOT_FOUND"],
  409: ["Request conflict", "CONFLICT"],
  413: ["Request too large", "PAYLOAD_TOO_LARGE"],
  422: ["Unable to process request", "UNPROCESSABLE"],
  429: ["Too many requests", "RATE_LIMITED"],
  500: ["Internal server error", "INTERNAL_ERROR"],
  502: ["Service unavailable", "BAD_GATEWAY"],
  503: ["Service unavailable", "UNAVAILABLE"]
});
function safeStatus(error, fallback = 500) {
  const status = Number(error && (error.status || error.statusCode));
  return Object.hasOwn(responses, status) ? status
    : Object.hasOwn(responses, fallback) ? fallback : 500;
}
const PUBLIC_ERROR = Symbol("aerlon-public-validation-error");
function publicError(message, status = 400) {
  const error = new Error(String(message));
  error.status = status;
  error[PUBLIC_ERROR] = true;
  return error;
}
function sendSafeError(req, res, error, fallback = 500) {
  if (res.headersSent) return;
  const status = safeStatus(error, fallback);
  const [genericMessage, code] = responses[status];
  const message = error?.[PUBLIC_ERROR] === true && status >= 400 && status < 500
    ? error.message : genericMessage;
  res.status(status).json({
    error: message,
    code,
    requestId: req.requestId || res.getHeader?.("X-Request-Id") || "unavailable"
  });
}
function errorCode(status) { return responses[status]?.[1] || "REQUEST_FAILED"; }
function safeErrorBody(status, requestId) {
  const [error, code] = responses[status] || (status >= 500 ? responses[500] : ["Invalid request", "REQUEST_FAILED"]);
  return { error, code, requestId };
}
function isSourceMapPath(pathname) {
  try {
    return /\.map(?:[\/\\]|$)/i.test(decodeURIComponent(pathname));
  } catch {
    return true;
  }
}
module.exports = { sendSafeError, safeStatus, errorCode, publicError, safeErrorBody, isSourceMapPath };
