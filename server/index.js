require('dotenv').config();
const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const cors = require('cors');
const crypto = require('crypto');
const { pool, initDb } = require('./db');
const { initFcm, sendPushToPartners } = require('./services/fcm');

const app = express();
app.use(cors());
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*', methods: ['GET', 'POST', 'PUT'] },
});

const VALID_STATUSES = [
  'PENDING_PICKUP',
  'ACCEPTED',
  'PICKED_UP',
  'WASHING',
  'OUT_FOR_DELIVERY',
  'DELIVERED',
];

function getDistanceKm(lat1, lng1, lat2, lng2) {
  const toRad = (v) => (v * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

app.get('/health', (_req, res) => {
  res.json({ ok: true });
});

// Public config: cities, city-wise service prices, and platform settings
app.get('/api/config', async (_req, res) => {
  try {
    const [citiesRes, pricesRes, settingsRes] = await Promise.all([
      pool.query('SELECT * FROM cities WHERE is_active = TRUE ORDER BY id'),
      pool.query('SELECT * FROM city_service_prices ORDER BY city_id, service_type'),
      pool.query('SELECT * FROM platform_settings WHERE id = 1'),
    ]);
    res.json({
      cities: citiesRes.rows,
      prices: pricesRes.rows,
      settings: settingsRes.rows[0],
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: update platform fee & fixed service radius (1, 2, 4, 5 km)
app.put('/api/admin/settings', async (req, res) => {
  const { platform_fee_type, platform_fee_value, service_radius_km } = req.body;
  if (![1, 2, 4, 5].includes(Number(service_radius_km))) {
    return res.status(400).json({ error: 'Radius must be 1, 2, 4, or 5 km.' });
  }
  try {
    const { rows } = await pool.query(
      `UPDATE platform_settings
       SET platform_fee_type = $1,
           platform_fee_value = $2,
           service_radius_km = $3,
           updated_at = NOW()
       WHERE id = 1
       RETURNING *`,
      [platform_fee_type || 'FIXED', Number(platform_fee_value) || 0, Number(service_radius_km)]
    );
    io.emit('config:updated', rows[0]);
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: update city-wise service price (also adds new service types)
app.put('/api/admin/city-price', async (req, res) => {
  const { city_id, service_type, price_per_kg } = req.body;
  try {
    const { rows } = await pool.query(
      `INSERT INTO city_service_prices (city_id, service_type, price_per_kg)
       VALUES ($1, $2, $3)
       ON CONFLICT (city_id, service_type)
       DO UPDATE SET price_per_kg = EXCLUDED.price_per_kg
       RETURNING *`,
      [Number(city_id), service_type, Number(price_per_kg)]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: add a new city
app.post('/api/admin/cities', async (req, res) => {
  const { name } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'City name required.' });
  try {
    const { rows } = await pool.query(
      'INSERT INTO cities (name) VALUES ($1) ON CONFLICT (name) DO NOTHING RETURNING *',
      [name.trim()]
    );
    res.json(rows[0] || { message: 'City already exists' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: list all laundry partners
app.get('/api/admin/partners', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM partners ORDER BY updated_at DESC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: add a new laundry partner
app.post('/api/admin/partners', async (req, res) => {
  const { name, city_id, lat, lng } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: 'Partner name required.' });
  const id = `PART-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
  try {
    const { rows } = await pool.query(
      `INSERT INTO partners (id, name, city_id, lat, lng, is_online, updated_at)
       VALUES ($1, $2, $3, $4, $5, TRUE, NOW())
       RETURNING *`,
      [id, name.trim(), Number(city_id) || 1, Number(lat) || 19.076, Number(lng) || 72.8777]
    );
    res.json(rows[0]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Admin: get all orders with full details + platform revenue stats
app.get('/api/admin/orders', async (_req, res) => {
  try {
    const { rows } = await pool.query('SELECT * FROM orders ORDER BY created_at DESC');
    const stats = {
      totalOrders: rows.length,
      pendingOrders: rows.filter((o) => o.status === 'PENDING_PICKUP').length,
      completedOrders: rows.filter((o) => o.status === 'DELIVERED').length,
      platformRevenue: rows
        .reduce((sum, o) => sum + Number(o.platform_fee || 0), 0)
        .toFixed(2),
    };
    res.json({ orders: rows, stats });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

io.on('connection', (socket) => {
  // Customer registers: only receives their own orders
  socket.on('register:customer', async ({ customerId }) => {
    if (!customerId) return;
    socket.join(`customer:${customerId}`);
    try {
      const { rows } = await pool.query(
        'SELECT * FROM orders WHERE customer_id = $1 ORDER BY created_at DESC',
        [customerId]
      );
      socket.emit('customer:orders', rows);
    } catch (err) {
      console.error('register:customer error:', err.message);
    }
  });

  // Partner registers with city, lat/lng, working days, and optional FCM token
  socket.on('register:partner', async ({ partnerId, partnerName, cityId, lat, lng, workingDays, fcmToken }) => {
    if (!partnerId) return;
    socket.join('partners');
    socket.join(`partner:${partnerId}`);

    try {
      await pool.query(
        `INSERT INTO partners (id, name, city_id, lat, lng, working_days, fcm_token, is_online, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, NOW())
         ON CONFLICT (id) DO UPDATE SET
           name = EXCLUDED.name,
           city_id = EXCLUDED.city_id,
           lat = EXCLUDED.lat,
           lng = EXCLUDED.lng,
           working_days = COALESCE(EXCLUDED.working_days, partners.working_days),
           fcm_token = COALESCE(EXCLUDED.fcm_token, partners.fcm_token),
           is_online = TRUE,
           updated_at = NOW()`,
        [
          partnerId,
          partnerName || 'Laundry Partner',
          Number(cityId) || 1,
          Number(lat) || 19.076,
          Number(lng) || 72.8777,
          workingDays || 'Mon,Tue,Wed,Thu,Fri,Sat,Sun',
          fcmToken || null,
        ]
      );

      const { rows: settingsRows } = await pool.query('SELECT service_radius_km FROM platform_settings WHERE id = 1');
      const radiusKm = settingsRows[0]?.service_radius_km || 2;

      const { rows: pending } = await pool.query(
        `SELECT * FROM orders WHERE status = 'PENDING_PICKUP' AND city_id = $1 ORDER BY created_at DESC`,
        [Number(cityId) || 1]
      );

      const nearbyAvailable = pending.filter(
        (o) => getDistanceKm(Number(lat) || 19.076, Number(lng) || 72.8777, o.pickup_lat, o.pickup_lng) <= radiusKm
      );

      const { rows: claimed } = await pool.query(
        'SELECT * FROM orders WHERE partner_id = $1 ORDER BY created_at DESC',
        [partnerId]
      );

      socket.emit('partner:orders', { available: nearbyAvailable, claimed });
    } catch (err) {
      console.error('register:partner error:', err.message);
    }
  });

  // Customer places order -> calculate city price + platform fee -> broadcast to partners within radius + FCM
  socket.on('order:create', async (payload) => {
    const {
      customerId,
      customerName,
      cityId,
      pickupAddress,
      pickupLat,
      pickupLng,
      dropAddress,
      serviceType,
      weightKg,
      pickupSlot,
      dropSlot,
      notes,
    } = payload || {};

    if (!customerId || !pickupAddress || !dropAddress) {
      socket.emit('order:error', { message: 'Missing required order fields.' });
      return;
    }

    try {
      const cId = Number(cityId) || 1;
      const weight = Number(weightKg) || 3;
      const pLat = Number(pickupLat) || 19.076;
      const pLng = Number(pickupLng) || 72.8777;

      const [priceRes, settingsRes] = await Promise.all([
        pool.query(
          'SELECT price_per_kg FROM city_service_prices WHERE city_id = $1 AND service_type = $2',
          [cId, serviceType || 'Wash & Fold']
        ),
        pool.query('SELECT * FROM platform_settings WHERE id = 1'),
      ]);

      const pricePerKg = Number(priceRes.rows[0]?.price_per_kg || 60);
      const settings = settingsRes.rows[0];
      const basePrice = Number((pricePerKg * weight).toFixed(2));
      const platformFee =
        settings.platform_fee_type === 'PERCENT'
          ? Number(((basePrice * Number(settings.platform_fee_value)) / 100).toFixed(2))
          : Number(settings.platform_fee_value);
      const totalPrice = Number((basePrice + platformFee).toFixed(2));
      const radiusKm = settings.service_radius_km;

      const orderId = `ORD-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
      const now = Date.now();

      const { rows } = await pool.query(
        `INSERT INTO orders (
          id, customer_id, customer_name, city_id, pickup_address, pickup_lat, pickup_lng,
          drop_address, service_type, weight_kg, base_price, platform_fee, total_price,
          radius_km, pickup_slot, drop_slot, notes, status, created_at, updated_at
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'PENDING_PICKUP',$18,$18)
        RETURNING *`,
        [
          orderId, customerId, customerName || 'Customer', cId, pickupAddress, pLat, pLng,
          dropAddress, serviceType || 'Wash & Fold', weight, basePrice, platformFee, totalPrice,
          radiusKm, pickupSlot || '9:00 AM - 12:00 PM', dropSlot || 'Next Day (24h+)', notes || '', now,
        ]
      );

      const order = rows[0];
      io.to(`customer:${customerId}`).emit('order:created', order);

      // Find online partners in the same city within the configured radius (1, 2, 4, or 5 km)
      const { rows: cityPartners } = await pool.query(
        'SELECT id, lat, lng, fcm_token FROM partners WHERE city_id = $1 AND is_online = TRUE',
        [cId]
      );

      const nearbyPartners = cityPartners.filter(
        (p) => getDistanceKm(pLat, pLng, p.lat, p.lng) <= radiusKm
      );

      for (const p of nearbyPartners) {
        io.to(`partner:${p.id}`).emit('order:new', order);
      }

      // Send FCM push notifications to nearby partners
      await sendPushToPartners(
        nearbyPartners.map((p) => p.fcm_token),
        order
      );
    } catch (err) {
      console.error('order:create error:', err.message);
      socket.emit('order:error', { message: 'Failed to create order.' });
    }
  });

  // Atomic first-come, first-served order accept
  socket.on('order:accept', async ({ orderId, partnerId, partnerName }) => {
    try {
      const { rows } = await pool.query(
        `UPDATE orders
         SET status = 'ACCEPTED', partner_id = $1, partner_name = $2, updated_at = $3
         WHERE id = $4 AND status = 'PENDING_PICKUP'
         RETURNING *`,
        [partnerId, partnerName || 'Laundry Partner', Date.now(), orderId]
      );

      if (rows.length === 0) {
        socket.emit('order:accept_failed', {
          orderId,
          reason: 'Order was already picked by another laundry partner.',
        });
        return;
      }

      const order = rows[0];
      io.to('partners').emit('order:claimed', { orderId, partnerId });
      io.to(`partner:${partnerId}`).emit('order:updated', order);
      io.to(`customer:${order.customer_id}`).emit('order:updated', order);
    } catch (err) {
      console.error('order:accept error:', err.message);
    }
  });

  socket.on('order:update_status', async ({ orderId, partnerId, status }) => {
    if (!VALID_STATUSES.includes(status)) return;
    try {
      const { rows } = await pool.query(
        `UPDATE orders SET status = $1, updated_at = $2
         WHERE id = $3 AND partner_id = $4
         RETURNING *`,
        [status, Date.now(), orderId, partnerId]
      );
      if (rows.length === 0) return;
      const order = rows[0];
      io.to(`partner:${partnerId}`).emit('order:updated', order);
      io.to(`customer:${order.customer_id}`).emit('order:updated', order);
    } catch (err) {
      console.error('order:update_status error:', err.message);
    }
  });
});

const PORT = process.env.PORT || 4000;
initDb()
  .then(() => {
    initFcm();
    server.listen(PORT, () => {
      console.log(`QuickWash Phase 2 server running on http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Failed to initialize database:', err.message);
    process.exit(1);
  });
