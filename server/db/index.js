const { Pool } = require('pg');
const fs = require('fs');
const path = require('path');

const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL || 'postgresql://postgres:postgres@localhost:5432/quickwash',
});

async function initDb() {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');
  await pool.query(sql);

  // Seed default city-wise prices if empty
  const { rows: cities } = await pool.query('SELECT id, name FROM cities');
  const defaultPrices = {
    'Wash & Fold': 60,
    'Wash & Iron': 90,
    'Dry Clean': 180,
    'Express 24h': 130,
  };

  for (const city of cities) {
    for (const [serviceType, price] of Object.entries(defaultPrices)) {
      await pool.query(
        `INSERT INTO city_service_prices (city_id, service_type, price_per_kg)
         VALUES ($1, $2, $3)
         ON CONFLICT (city_id, service_type) DO NOTHING`,
        [city.id, serviceType, price]
      );
    }
  }
}

module.exports = { pool, initDb };
