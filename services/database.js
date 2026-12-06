const { Pool } = require("pg");

function createPool(max, schema) {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.DATABASE_URL.includes("localhost")
      ? false
      : { rejectUnauthorized: false },
    max,
    ...(schema==='media_public'?{options:'-c search_path=media_public'}:{}),
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000
  });

  pool.on("error", error => {
    console.error("PostgreSQL pool error:");
  });
  return pool;
}

module.exports = { createPool };
