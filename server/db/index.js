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
    Mumbai: { 'Wash & Fold': 60, 'Wash & Iron': 90, 'Dry Clean': 180, 'Express 24h': 130 },
    Delhi: { 'Wash & Fold': 55, 'Wash & Iron': 85, 'Dry Clean': 160, 'Express 24h': 120 },
    Bangalore: { 'Wash & Fold': 65, 'Wash & Iron': 95, 'Dry Clean': 190, 'Express 24h': 140 },
  };

  for (const city of cities) {
    const prices = defaultPrices[city.name] || defaultPrices.Mumbai;
    for (const [serviceType, price] of Object.entries(prices)) {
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
