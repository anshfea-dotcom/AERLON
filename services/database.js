const { Pool } = require("pg");

function createPool(max, options = {}) {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes("localhost")
      ? false
      : { rejectUnauthorized: options.worker ? true : false },
    max,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000
  });

  pool.on("error", error => {
    // pg-cloudflare's pending read can finish after request-scoped pool.end().
    // Keep the event visible and distinguish it from failures on a live pool.
    if (options.worker && pool.ended && pool.totalCount === 0 &&
        error instanceof TypeError && error.code == null &&
        error.message === "This socket has been closed.") {
      console.info("PostgreSQL Worker socket closed after pool shutdown");
      return;
    }
    console.error("PostgreSQL pool error:");
  });
  return pool;
}

module.exports = { createPool };
