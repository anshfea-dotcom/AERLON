require('../production-runtime').install();
const { randomUUID } = require('node:crypto');
const { sendSafeError, safeStatus } = require('../store/safe-errors');
const express = require('express');
const { createPool } = require('../database');
const { defaults, readImage } = require('./images');

const pool = createPool(1);
const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  req.requestId = randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
});
app.get('/storefront-images/:slot', async (req, res) => {
  const slot = req.params.slot;
  if (!defaults.has(slot)) return sendSafeError(req, res, { status: 404 });
  res.set('Cache-Control', 'no-cache');
  try {
    const image = await readImage(pool, slot);
    if (image) return res.type('image/webp').send(image);
    res.status(204).end();
  } catch (error) {
    console.error('Media read failed:');
    return sendSafeError(req, res, { status: 503 });
  }
});

app.use((req, res) => sendSafeError(req, res, { status: 404 }));
app.use((error, req, res, next) => {
  console.error('Media request failed', { requestId: req.requestId, status: safeStatus(error) });
  if (res.headersSent) return res.destroy();
  return sendSafeError(req, res, error);
});

const managed = Boolean(process.send);
const server = app.listen(managed ? 0 : Number(process.env.PORT || 3002), managed ? '127.0.0.1' : '0.0.0.0', () => {
  if (managed) process.send({ port: server.address().port });
});
function stop() {
  server.close(() => pool.end().finally(() => process.exit(0)));
}
process.once('SIGTERM', stop);
if (managed) process.once('disconnect', stop);
