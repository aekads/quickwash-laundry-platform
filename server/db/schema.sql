-- QuickWash Platform PostgreSQL Schema

CREATE TABLE IF NOT EXISTS cities (
  id SERIAL PRIMARY KEY,
  name VARCHAR(100) UNIQUE NOT NULL,
  is_active BOOLEAN DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS city_service_prices (
  id SERIAL PRIMARY KEY,
  city_id INTEGER REFERENCES cities(id) ON DELETE CASCADE,
  service_type VARCHAR(100) NOT NULL,
  price_per_kg NUMERIC(10, 2) NOT NULL,
  UNIQUE(city_id, service_type)
);

CREATE TABLE IF NOT EXISTS platform_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  platform_fee_type VARCHAR(20) NOT NULL DEFAULT 'FIXED', -- 'FIXED' or 'PERCENT'
  platform_fee_value NUMERIC(10, 2) NOT NULL DEFAULT 20.00,
  service_radius_km INTEGER NOT NULL DEFAULT 2 CHECK (service_radius_km IN (1, 2, 4, 5)),
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS partners (
  id VARCHAR(64) PRIMARY KEY,
  name VARCHAR(120) NOT NULL,
  city_id INTEGER REFERENCES cities(id),
  lat DOUBLE PRECISION NOT NULL,
  lng DOUBLE PRECISION NOT NULL,
  fcm_token TEXT,
  working_days TEXT DEFAULT 'Mon,Tue,Wed,Thu,Fri,Sat,Sun',
  is_online BOOLEAN DEFAULT TRUE,
  updated_at TIMESTAMP DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS orders (
  id VARCHAR(32) PRIMARY KEY,
  customer_id VARCHAR(64) NOT NULL,
  customer_name VARCHAR(120) NOT NULL,
  city_id INTEGER REFERENCES cities(id),
  pickup_address TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION NOT NULL,
  pickup_lng DOUBLE PRECISION NOT NULL,
  drop_address TEXT NOT NULL,
  service_type VARCHAR(100) NOT NULL,
  weight_kg NUMERIC(6, 2) NOT NULL,
  base_price NUMERIC(10, 2) NOT NULL,
  platform_fee NUMERIC(10, 2) NOT NULL,
  total_price NUMERIC(10, 2) NOT NULL,
  radius_km INTEGER NOT NULL,
  pickup_slot VARCHAR(100) DEFAULT '',
  drop_slot VARCHAR(100) DEFAULT '',
  notes TEXT DEFAULT '',
  status VARCHAR(32) NOT NULL DEFAULT 'PENDING_PICKUP',
  partner_id VARCHAR(64) REFERENCES partners(id),
  partner_name VARCHAR(120),
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL
);

-- Seed default platform settings
INSERT INTO platform_settings (id, platform_fee_type, platform_fee_value, service_radius_km)
VALUES (1, 'FIXED', 25.00, 2)
ON CONFLICT (id) DO NOTHING;

-- Seed default cities
INSERT INTO cities (name) VALUES ('Mumbai'), ('Delhi'), ('Bangalore'), ('Gandhinagar')
ON CONFLICT (name) DO NOTHING;
