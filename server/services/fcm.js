const admin = require('firebase-admin');
const path = require('path');
const fs = require('fs');

let fcmReady = false;

function initFcm() {
  const credPath =
    process.env.FIREBASE_SERVICE_ACCOUNT_PATH ||
    path.join(__dirname, '..', 'firebase-service-account.json');

  if (fs.existsSync(credPath)) {
    const serviceAccount = require(credPath);
    admin.initializeApp({
      credential: admin.credential.cert(serviceAccount),
    });
    fcmReady = true;
    console.log('FCM initialized with service account.');
  } else {
    console.log(
      'FCM not configured (missing firebase-service-account.json). Push notifications will be logged only.'
    );
  }
}

async function sendPushToPartners(tokens, order) {
  const validTokens = (tokens || []).filter(Boolean);
  if (validTokens.length === 0) return;

  const payload = {
    notification: {
      title: `New Laundry Pickup (${order.service_type})`,
      body: `${order.pickup_address} • ₹${order.total_price} (${order.weight_kg} kg)`,
    },
    data: {
      orderId: order.id,
      cityId: String(order.city_id),
      radiusKm: String(order.radius_km),
    },
    tokens: validTokens,
  };

  if (!fcmReady) {
    console.log(`[FCM SIMULATED] Would push to ${validTokens.length} partner(s):`, payload.notification);
    return;
  }

  try {
    const res = await admin.messaging().sendEachForMulticast(payload);
    console.log(`FCM sent: ${res.successCount} success, ${res.failureCount} failed`);
  } catch (err) {
    console.error('FCM send error:', err.message);
  }
}

module.exports = { initFcm, sendPushToPartners };
