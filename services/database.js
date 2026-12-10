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
    console.error("PostgreSQL pool error:");
  });
  return pool;
}

module.exports = { createPool };
