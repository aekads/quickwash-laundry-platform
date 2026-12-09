import { useEffect, useState, useMemo } from 'react';
import { io } from 'socket.io-client';
import {
  Shirt,
  Truck,
  User,
  ShieldCheck,
  MapPin,
  CheckCircle2,
  Clock,
  BellRing,
  PackageCheck,
} from 'lucide-react';

const SERVER_URL = 'http://localhost:4000';

function getSessionId(key, prefix) {
  let id = sessionStorage.getItem(key);
  if (!id) {
    id = `${prefix}-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    sessionStorage.setItem(key, id);
  }
  return id;
}

const HOURLY_SLOTS = [
  '9:00 AM - 11:00 AM',
  '11:00 AM - 1:00 PM',
  '1:00 PM - 3:00 PM',
  '3:00 PM - 5:00 PM',
  '5:00 PM - 7:00 PM',
  '7:00 PM - 9:00 PM',
];

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

const CLOTH_CATEGORIES = {
  "Men's Wear": [
    { item: 'Shirt / T-Shirt', price: 60 },
    { item: 'Trousers / Jeans', price: 70 },
    { item: 'Blazer / Suit (2pc)', price: 250 },
  ],
  "Women's Wear": [
    { item: 'Kurti / Top', price: 70 },
    { item: 'Saree (Regular / Silk)', price: 180 },
    { item: 'Dress / Gown', price: 220 },
  ],
  'Household & Bedding': [
    { item: 'Bedsheet (Single / Double)', price: 120 },
    { item: 'Blanket / Quilt', price: 250 },
    { item: 'Curtain (Per Panel)', price: 150 },
  ],
  'Shoes & Bags': [
    { item: 'Sports Sneakers', price: 200 },
    { item: 'Leather / Formal Shoes', price: 250 },
    { item: 'Backpack / Handbag', price: 180 },
  ],
};

const STATUS_LABELS = {
  PENDING_PICKUP: 'Searching for Laundry Partner...',
  ACCEPTED: 'Partner Assigned',
  PICKED_UP: 'Picked Up',
  WASHING: 'Washing in Progress',
  OUT_FOR_DELIVERY: 'Out for Delivery',
  DELIVERED: 'Delivered',
};

const NEXT_STATUS = {
  ACCEPTED: { status: 'PICKED_UP', label: 'Mark Picked Up' },
  PICKED_UP: { status: 'WASHING', label: 'Start Washing' },
  WASHING: { status: 'OUT_FOR_DELIVERY', label: 'Out for Delivery' },
  OUT_FOR_DELIVERY: { status: 'DELIVERED', label: 'Mark Delivered' },
};

function getBadgeClass(status) {
  if (status === 'PENDING_PICKUP') return 'badge badge-pending';
  if (status === 'ACCEPTED') return 'badge badge-accepted';
  if (status === 'DELIVERED') return 'badge badge-delivered';
  return 'badge badge-progress';
}

function getInitialRole() {
  const path = window.location.pathname.toLowerCase();
  if (path.startsWith('/admin')) return 'admin';
  if (path.startsWith('/partner')) return 'partner';
  return 'customer';
}

export default function App() {
  const [role] = useState(getInitialRole); // '/' -> customer, '/partner' -> partner, '/admin' -> admin
  const [socket, setSocket] = useState(null);
  const [toast, setToast] = useState('');

  const [customerId] = useState(() => getSessionId('laundry_customer_id', 'CUST'));
  const [partnerId] = useState(() => getSessionId('laundry_partner_id', 'PART'));

  // Platform config from PostgreSQL
  const [cities, setCities] = useState([]);
  const [prices, setPrices] = useState([]);
  const [settings, setSettings] = useState({
    platform_fee_type: 'FIXED',
    platform_fee_value: 25,
    service_radius_km: 2,
  });

  // Customer state (guest browsing allowed; login required on booking)
  const [customerUser, setCustomerUser] = useState(() => {
    const saved = sessionStorage.getItem('laundry_customer_user');
    return saved ? JSON.parse(saved) : null;
  });
  const [showLoginModal, setShowLoginModal] = useState(false);
  const [showBookingView, setShowBookingView] = useState(false);
  const [loginName, setLoginName] = useState('');
  const [loginPhone, setLoginPhone] = useState('');
  const [cityId, setCityId] = useState(1);
  const [pickupAddress, setPickupAddress] = useState('');
  const [pickupLat, setPickupLat] = useState(19.076);
  const [pickupLng, setPickupLng] = useState(72.8777);
  const [dropAddress, setDropAddress] = useState('');
  const [serviceType, setServiceType] = useState('Wash & Fold');
  const [weightKg, setWeightKg] = useState(3);
  const [pickupDate, setPickupDate] = useState(() => new Date().toISOString().split('T')[0]);
  const [pickupSlot, setPickupSlot] = useState(HOURLY_SLOTS[0]);
  const [dropDayOffset, setDropDayOffset] = useState(1); // min 1 day (24h), max 4 days
  const [dropSlotTime, setDropSlotTime] = useState(HOURLY_SLOTS[0]);
  const [notes, setNotes] = useState('');
  const [myOrders, setMyOrders] = useState([]);
  const [activeCategory, setActiveCategory] = useState("Men's Wear");
  const [companyForm, setCompanyForm] = useState({
    companyName: '',
    contactName: '',
    phone: '',
    monthlyPieces: '100-500',
  });

  // Partner auth & state
  const [partnerUser, setPartnerUser] = useState(() => {
    const saved = sessionStorage.getItem('laundry_partner_user');
    return saved ? JSON.parse(saved) : null;
  });
  const [partnerLoginId, setPartnerLoginId] = useState('PART-101');
  const [partnerLoginPass, setPartnerLoginPass] = useState('');
  const [partnerName, setPartnerName] = useState('Express Laundry');
  const [partnerCityId, setPartnerCityId] = useState(1);
  const [partnerLat, setPartnerLat] = useState(19.078);
  const [partnerLng, setPartnerLng] = useState(72.879);
  const [workingDays, setWorkingDays] = useState(['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  const [availableOrders, setAvailableOrders] = useState([]);
  const [claimedOrders, setClaimedOrders] = useState([]);

  // Admin auth & dashboard state
  const [isAdminLoggedIn, setIsAdminLoggedIn] = useState(
    () => sessionStorage.getItem('laundry_admin_auth') === 'true'
  );
  const [adminUser, setAdminUser] = useState('');
  const [adminPass, setAdminPass] = useState('');
  const [adminCityId, setAdminCityId] = useState(1);
  const [adminService, setAdminService] = useState('Wash & Fold');
  const [adminPrice, setAdminPrice] = useState(60);
  const [newCityName, setNewCityName] = useState('');
  const [newPartnerName, setNewPartnerName] = useState('');
  const [newPartnerCityId, setNewPartnerCityId] = useState(1);
  const [newPartnerLat, setNewPartnerLat] = useState(19.076);
  const [newPartnerLng, setNewPartnerLng] = useState(72.8777);
  const [adminOrders, setAdminOrders] = useState([]);
  const [adminStats, setAdminStats] = useState({
    totalOrders: 0,
    pendingOrders: 0,
    completedOrders: 0,
    platformRevenue: '0.00',
  });
  const [adminPartners, setAdminPartners] = useState([]);

  const loadConfig = async () => {
    try {
      const res = await fetch(`${SERVER_URL}/api/config`);
      const data = await res.json();
      if (data.cities) setCities(data.cities);
      if (data.prices) setPrices(data.prices);
      if (data.settings) setSettings(data.settings);
    } catch {
      // Server might not be connected to Postgres yet
    }
  };

  useEffect(() => {
    loadConfig();
    const s = io(SERVER_URL);
    setSocket(s);

    s.on('customer:orders', (orders) => setMyOrders(orders));
    s.on('order:created', (order) => {
      setMyOrders((prev) => [order, ...prev]);
      setToast(`Order ${order.id} placed! Broadcasting within ${order.radius_km} km...`);
    });
    s.on('partner:orders', ({ available, claimed }) => {
      setAvailableOrders(available);
      setClaimedOrders(claimed);
    });
    s.on('order:new', (order) => {
      setAvailableOrders((prev) =>
        prev.some((o) => o.id === order.id) ? prev : [order, ...prev]
      );
    });
    s.on('order:claimed', ({ orderId }) => {
      setAvailableOrders((prev) => prev.filter((o) => o.id !== orderId));
    });
    s.on('order:accept_failed', ({ reason }) => setToast(reason));
    s.on('config:updated', (newSettings) => setSettings(newSettings));
    s.on('order:updated', (updatedOrder) => {
      setMyOrders((prev) =>
        prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
      );
      setClaimedOrders((prev) => {
        const exists = prev.some((o) => o.id === updatedOrder.id);
        return exists
          ? prev.map((o) => (o.id === updatedOrder.id ? updatedOrder : o))
          : [updatedOrder, ...prev];
      });
    });

    return () => s.disconnect();
  }, []);

  useEffect(() => {
    if (!socket) return;
    if (role === 'customer' && customerUser) {
      socket.emit('register:customer', { customerId: customerUser.id });
    } else if (role === 'partner' && partnerUser) {
      socket.emit('register:partner', {
        partnerId: partnerUser.id,
        partnerName: partnerUser.name,
        cityId: partnerCityId,
        lat: partnerLat,
        lng: partnerLng,
        workingDays: workingDays.join(','),
      });
    }
  }, [socket, role, customerUser, partnerUser, partnerCityId, partnerLat, partnerLng, workingDays]);

  const loadAdminData = async () => {
    try {
      const [ordersRes, partnersRes] = await Promise.all([
        fetch(`${SERVER_URL}/api/admin/orders`),
        fetch(`${SERVER_URL}/api/admin/partners`),
      ]);
      if (ordersRes.ok) {
        const d = await ordersRes.json();
        setAdminOrders(d.orders || []);
        if (d.stats) setAdminStats(d.stats);
      }
      if (partnersRes.ok) {
        setAdminPartners(await partnersRes.json());
      }
    } catch {
      // ignore when DB offline
    }
  };

  useEffect(() => {
    if (role === 'admin') {
      loadAdminData();
    }
  }, [role]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const handlePartnerLogin = (e) => {
    e.preventDefault();
    if (!partnerLoginId.trim() || partnerLoginPass !== 'partner123') {
      setToast('Invalid Partner credentials. Use password: partner123');
      return;
    }
    const user = {
      id: partnerLoginId.trim().toUpperCase(),
      name: partnerName.trim() || `Laundry (${partnerLoginId.trim().toUpperCase()})`,
    };
    sessionStorage.setItem('laundry_partner_user', JSON.stringify(user));
    setPartnerUser(user);
    setToast(`Logged in as ${user.name} (${user.id})`);
  };

  const handleAdminLogin = (e) => {
    e.preventDefault();
    if (adminUser === 'admin' && adminPass === 'admin123') {
      sessionStorage.setItem('laundry_admin_auth', 'true');
      setIsAdminLoggedIn(true);
      loadAdminData();
      setToast('Logged in as Admin');
    } else {
      setToast('Invalid Admin credentials. Use admin / admin123');
    }
  };

  const handleAddCity = async (e) => {
    e.preventDefault();
    if (!newCityName.trim()) return;
    const res = await fetch(`${SERVER_URL}/api/admin/cities`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: newCityName }),
    });
    if (res.ok) {
      setToast(`City "${newCityName}" added!`);
      setNewCityName('');
      loadConfig();
    }
  };

  const handleAddPartner = async (e) => {
    e.preventDefault();
    if (!newPartnerName.trim()) return;
    const res = await fetch(`${SERVER_URL}/api/admin/partners`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: newPartnerName,
        city_id: newPartnerCityId,
        lat: newPartnerLat,
        lng: newPartnerLng,
      }),
    });
    if (res.ok) {
      setToast(`Laundry Partner "${newPartnerName}" added!`);
      setNewPartnerName('');
      loadAdminData();
    }
  };

  const priceEstimate = useMemo(() => {
    const match = prices.find(
      (p) => Number(p.city_id) === Number(cityId) && p.service_type === serviceType
    );
    const rate = Number(match?.price_per_kg || 60);
    const base = rate * (Number(weightKg) || 1);
    const fee =
      settings.platform_fee_type === 'PERCENT'
        ? (base * Number(settings.platform_fee_value)) / 100
        : Number(settings.platform_fee_value);
    return {
      rate,
      base: base.toFixed(2),
      fee: fee.toFixed(2),
      total: (base + fee).toFixed(2),
    };
  }, [prices, cityId, serviceType, weightKg, settings]);

  const getDropDateStr = (baseDate, offsetDays) => {
    const d = new Date(baseDate);
    d.setDate(d.getDate() + Number(offsetDays));
    return d.toISOString().split('T')[0];
  };

  const submitOrder = (user) => {
    if (!socket || !pickupAddress.trim() || !dropAddress.trim()) return;
    const dropDateStr = getDropDateStr(pickupDate, dropDayOffset);
    socket.emit('order:create', {
      customerId: user.id,
      customerName: user.name,
      cityId,
      pickupAddress,
      pickupLat,
      pickupLng,
      dropAddress,
      serviceType,
      weightKg,
      pickupSlot: `${pickupDate} (${pickupSlot})`,
      dropSlot: `${dropDateStr} (${dropSlotTime})`,
      notes,
    });
    setPickupAddress('');
    setDropAddress('');
    setNotes('');
  };

  const handleCreateOrder = (e) => {
    e.preventDefault();
    if (!pickupAddress.trim() || !dropAddress.trim()) return;
    if (!customerUser) {
      setShowLoginModal(true);
      setToast('Please log in to book your laundry pickup.');
      return;
    }
    submitOrder(customerUser);
  };

  const handleCustomerLogin = (e) => {
    e.preventDefault();
    if (!loginName.trim() || !loginPhone.trim()) return;
    const user = {
      id: `CUST-${loginPhone.trim().slice(-6)}`,
      name: loginName.trim(),
      phone: loginPhone.trim(),
    };
    sessionStorage.setItem('laundry_customer_user', JSON.stringify(user));
    setCustomerUser(user);
    setShowLoginModal(false);
    setShowBookingView(true);
    if (socket) {
      socket.emit('register:customer', { customerId: user.id });
    }
    if (pickupAddress.trim() && dropAddress.trim()) {
      submitOrder(user);
    }
  };

  const handleSaveSettings = async (e) => {
    e.preventDefault();
    const res = await fetch(`${SERVER_URL}/api/admin/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    if (res.ok) {
      setToast('Platform fee & service radius updated!');
      loadConfig();
    }
  };

  const handleSaveCityPrice = async (e) => {
    e.preventDefault();
    const res = await fetch(`${SERVER_URL}/api/admin/city-price`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        city_id: adminCityId,
        service_type: adminService,
        price_per_kg: adminPrice,
      }),
    });
    if (res.ok) {
      setToast('City-wise price updated!');
      loadConfig();
    }
  };

  return (
    <div className="app-container">
      <header className="header">
        <div className="brand">
          <div className="brand-icon">
            <Shirt size={22} />
          </div>
          <div>
            <h1>QuickWash Platform</h1>
            <p>TumbleDry-style services • Rapido-style {settings.service_radius_km} km dispatch</p>
          </div>
        </div>

        <div className="role-switcher">
          {role === 'customer' ? (
            customerUser ? (
              <button
                type="button"
                className="role-btn active"
                onClick={() => {
                  sessionStorage.removeItem('laundry_customer_user');
                  setCustomerUser(null);
                  setMyOrders([]);
                }}
              >
                <User size={16} />
                {customerUser.name} (Logout)
              </button>
            ) : (
              <button
                type="button"
                className="role-btn active"
                onClick={() => setShowLoginModal(true)}
              >
                <User size={16} />
                Customer Login
              </button>
            )
          ) : (
            <span className="role-btn active">
              {role === 'partner' ? <Truck size={16} /> : <ShieldCheck size={16} />}
              {role === 'partner' ? 'Partner Portal' : 'Admin Portal'}
            </span>
          )}
        </div>
      </header>

      {toast && (
        <div className="toast">
          <span>{toast}</span>
        </div>
      )}

      {role === 'customer' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          {/* Promo Bar */}
          <div
            style={{
              background: '#312e81',
              color: '#e0e7ff',
              textAlign: 'center',
              padding: '8px 16px',
              borderRadius: 10,
              fontSize: '0.85rem',
              fontWeight: 600,
            }}
          >
            FLAT 20% OFF ON 1ST ORDER • FREE DOORSTEP PICKUP & DELIVERY • 9 AM – 9 PM SLOTS
          </div>

          {/* TumbleDry-Style Hero */}
          <div
            className="card"
            style={{
              background: 'linear-gradient(135deg, #4f46e5 0%, #7c3aed 100%)',
              color: '#ffffff',
              padding: '36px 28px',
            }}
          >
            <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 20 }}>
              <div style={{ maxWidth: 580 }}>
                <div style={{ fontSize: '0.82rem', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.08em', opacity: 0.9, marginBottom: 8 }}>
                  India&apos;s Smartest Laundry &amp; Dry Clean Platform
                </div>
                <h2 style={{ fontSize: '2rem', fontWeight: 800, lineHeight: 1.15, marginBottom: 12 }}>
                  World Class DRY CLEAN &amp; LAUNDRY Service, NOW IN YOUR CITY
                </h2>
                <p style={{ fontSize: '0.98rem', opacity: 0.92, marginBottom: 18 }}>
                  Free pickup &amp; drop in 2-hour slots (9 AM – 9 PM). Regular &amp; Express delivery in 24 hours to 4 days.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                  <button
                    type="button"
                    onClick={() => {
                      if (!customerUser) {
                        setShowLoginModal(true);
                      } else {
                        setShowBookingView(true);
                      }
                    }}
                    className="btn"
                    style={{ background: '#ffffff', color: '#4f46e5', fontWeight: 700 }}
                  >
                    Schedule Free Pickup
                  </button>
                  <a
                    href="https://wa.me/919876543210"
                    target="_blank"
                    rel="noreferrer"
                    className="btn"
                    style={{ background: '#16a34a', color: '#ffffff', fontWeight: 700 }}
                  >
                    Chat On WhatsApp
                  </a>
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                {[
                  'Hohenstein Certified',
                  'Hygiene in Focus',
                  'Woolmark Certified',
                  'German Eco-Friendly',
                ].map((badge) => (
                  <div
                    key={badge}
                    style={{
                      background: 'rgba(255,255,255,0.16)',
                      padding: '10px 14px',
                      borderRadius: 10,
                      fontSize: '0.82rem',
                      fontWeight: 600,
                      textAlign: 'center',
                    }}
                  >
                    {badge}
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Our Expert Services (6 Cards) */}
          <div className="card">
            <div className="card-title">
              <span>Our Expert Services</span>
              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Click any service to book</span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                gap: 12,
              }}
            >
              {[
                { name: 'Wash & Fold', desc: 'Daily laundry, tumble dried & folded' },
                { name: 'Wash & Iron', desc: 'Crisp steam-ironed garments' },
                { name: 'Dry Clean', desc: 'Eco-friendly Lagoon care' },
                { name: 'Express 24h', desc: 'Next-day priority delivery' },
                { name: 'Shoe Cleaning', desc: 'Sneakers, leather & suede care' },
                { name: 'Curtain & Carpet', desc: 'Deep stain & dust removal' },
              ].map((svc) => (
                <button
                  key={svc.name}
                  type="button"
                  onClick={() => setServiceType(svc.name)}
                  className="order-item"
                  style={{
                    textAlign: 'left',
                    cursor: 'pointer',
                    borderColor: serviceType === svc.name ? '#4f46e5' : '#e2e8f0',
                    background: serviceType === svc.name ? '#eef2ff' : '#f8fafc',
                  }}
                >
                  <div style={{ fontWeight: 700, color: '#312e81', marginBottom: 4 }}>{svc.name}</div>
                  <div style={{ fontSize: '0.78rem', color: '#475569' }}>{svc.desc}</div>
                </button>
              ))}
            </div>
          </div>

          {/* 6-Stage Process */}
          <div className="card">
            <div className="card-title">
              <span>6-Stage Process for Unmatched Garment Care</span>
            </div>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                gap: 10,
              }}
            >
              {[
                '1. Sorting & Inspection',
                '2. Stain Treatment',
                '3. Processing',
                '4. Steam Finishing',
                '5. Quality Check',
                '6. Hygienic Packing',
              ].map((stage) => (
                <div
                  key={stage}
                  style={{
                    background: '#eef2ff',
                    color: '#312e81',
                    padding: '10px 12px',
                    borderRadius: 10,
                    fontSize: '0.82rem',
                    fontWeight: 600,
                    textAlign: 'center',
                  }}
                >
                  {stage}
                </div>
              ))}
            </div>
          </div>

          {showBookingView && (
          <>
          <div id="book-pickup" className="grid-2">
          <div className="card">
            <div className="card-title">
              <span>Book Laundry Pickup</span>
              {customerUser ? (
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                  onClick={() => {
                    sessionStorage.removeItem('laundry_customer_user');
                    setCustomerUser(null);
                    setMyOrders([]);
                  }}
                >
                  {customerUser.name} (Logout)
                </button>
              ) : (
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ padding: '4px 10px', fontSize: '0.78rem' }}
                  onClick={() => setShowLoginModal(true)}
                >
                  Login
                </button>
              )}
            </div>
            <form onSubmit={handleCreateOrder}>
              <div className="form-group">
                <label>City</label>
                <select
                  className="form-control"
                  value={cityId}
                  onChange={(e) => setCityId(Number(e.target.value))}
                >
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="form-group">
                <label>Pickup Address</label>
                <input
                  className="form-control"
                  placeholder="e.g., Flat 302, Green Valley Apts"
                  value={pickupAddress}
                  onChange={(e) => setPickupAddress(e.target.value)}
                  required
                />
              </div>
              <div className="form-row">
                <div className="form-group">
                  <label>Pickup Lat</label>
                  <input
                    type="number"
                    step="0.0001"
                    className="form-control"
                    value={pickupLat}
                    onChange={(e) => setPickupLat(Number(e.target.value))}
                  />
                </div>
                <div className="form-group">
                  <label>Pickup Lng</label>
                  <input
                    type="number"
                    step="0.0001"
                    className="form-control"
                    value={pickupLng}
                    onChange={(e) => setPickupLng(Number(e.target.value))}
                  />
                </div>
              </div>

              <div className="form-group">
                <label>Drop Address</label>
                <input
                  className="form-control"
                  placeholder="e.g., Same as pickup or Office"
                  value={dropAddress}
                  onChange={(e) => setDropAddress(e.target.value)}
                  required
                />
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Service Type</label>
                  <select
                    className="form-control"
                    value={serviceType}
                    onChange={(e) => setServiceType(e.target.value)}
                  >
                    <option>Wash & Fold</option>
                    <option>Wash & Iron</option>
                    <option>Dry Clean</option>
                    <option>Express 24h</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>No. of Clothes / Pairs</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    className="form-control"
                    value={weightKg}
                    onChange={(e) => setWeightKg(e.target.value)}
                  />
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Pickup Date</label>
                  <input
                    type="date"
                    className="form-control"
                    value={pickupDate}
                    min={new Date().toISOString().split('T')[0]}
                    onChange={(e) => setPickupDate(e.target.value)}
                  />
                </div>
                <div className="form-group">
                  <label>Pickup Slot</label>
                  <select
                    className="form-control"
                    value={pickupSlot}
                    onChange={(e) => setPickupSlot(e.target.value)}
                  >
                    {HOURLY_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="form-row">
                <div className="form-group">
                  <label>Drop Timeline (Min 24h – Max 4 Days)</label>
                  <select
                    className="form-control"
                    value={dropDayOffset}
                    onChange={(e) => setDropDayOffset(Number(e.target.value))}
                  >
                    <option value={1}>After 24 Hours (1 Day)</option>
                    <option value={2}>After 2 Days</option>
                    <option value={3}>After 3 Days</option>
                    <option value={4}>After 4 Days (Max)</option>
                  </select>
                </div>
                <div className="form-group">
                  <label>Drop Slot ({getDropDateStr(pickupDate, dropDayOffset)})</label>
                  <select
                    className="form-control"
                    value={dropSlotTime}
                    onChange={(e) => setDropSlotTime(e.target.value)}
                  >
                    {HOURLY_SLOTS.map((slot) => (
                      <option key={slot} value={slot}>
                        {slot}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="order-item" style={{ marginBottom: 14 }}>
                <div style={{ fontSize: '0.85rem', color: '#475569' }}>
                  <div>Rate: ₹{priceEstimate.rate}/piece • Base: ₹{priceEstimate.base}</div>
                  <div>Platform Fee: ₹{priceEstimate.fee}</div>
                  <div style={{ fontWeight: 700, color: '#0f172a', marginTop: 4 }}>
                    Total: ₹{priceEstimate.total}
                  </div>
                </div>
              </div>

              {prices.filter((p) => Number(p.city_id) === Number(cityId)).length > 0 && (
                <div className="order-item" style={{ marginBottom: 14 }}>
                  <div style={{ fontSize: '0.82rem', fontWeight: 700, marginBottom: 6 }}>
                    City Rate Card
                  </div>
                  <table style={{ width: '100%', fontSize: '0.82rem', borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ textAlign: 'left', borderBottom: '1px solid #cbd5e1' }}>
                        <th style={{ padding: '4px 0' }}>Service</th>
                        <th style={{ padding: '4px 0', textAlign: 'right' }}>Rate / piece</th>
                      </tr>
                    </thead>
                    <tbody>
                      {prices
                        .filter((p) => Number(p.city_id) === Number(cityId))
                        .map((p) => (
                          <tr key={p.id} style={{ borderBottom: '1px solid #e2e8f0' }}>
                            <td style={{ padding: '4px 0' }}>{p.service_type}</td>
                            <td style={{ padding: '4px 0', textAlign: 'right', fontWeight: 600 }}>
                              ₹{p.price_per_kg}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  </table>
                </div>
              )}

              <div className="form-group">
                <label>Notes (optional)</label>
                <input
                  className="form-control"
                  placeholder="e.g., Delicate shirts, call on arrival"
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary">
                Request Pickup Now (₹{priceEstimate.total})
              </button>
            </form>
          </div>

          <div className="card">
            <div className="card-title">
              <span>My Orders</span>
              <span style={{ fontSize: '0.8rem', color: '#64748b' }}>Private to you</span>
            </div>
            {myOrders.length === 0 ? (
              <div className="empty-state">No active orders yet.</div>
            ) : (
              <div className="order-list">
                {myOrders.map((order) => (
                  <div key={order.id} className="order-item">
                    <div className="order-header">
                      <span className="order-id">{order.id}</span>
                      <span className={getBadgeClass(order.status)}>
                        {STATUS_LABELS[order.status] || order.status}
                      </span>
                    </div>
                    <div className="order-meta">
                      <div>
                        <MapPin size={14} style={{ verticalAlign: 'middle' }} />{' '}
                        <strong>Pickup:</strong> {order.pickup_address}
                      </div>
                      <div>
                        <MapPin size={14} style={{ verticalAlign: 'middle' }} />{' '}
                        <strong>Drop:</strong> {order.drop_address}
                      </div>
                      <div>
                        <strong>Service:</strong> {order.service_type} ({order.weight_kg} pcs) •{' '}
                        <strong>₹{order.total_price}</strong>
                      </div>
                      {order.partner_name && (
                        <div style={{ color: '#1d4ed8', fontWeight: 600 }}>
                          <Truck size={14} style={{ verticalAlign: 'middle' }} /> Partner:{' '}
                          {order.partner_name}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-title">
                <span>Category-Wise Clothes & Prices</span>
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 14 }}>
                {Object.keys(CLOTH_CATEGORIES).map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`btn ${activeCategory === cat ? 'btn-primary' : 'btn-outline'}`}
                    style={{ padding: '6px 12px', fontSize: '0.8rem', width: 'auto' }}
                    onClick={() => setActiveCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <table style={{ width: '100%', fontSize: '0.88rem', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ textAlign: 'left', borderBottom: '1px solid #cbd5e1' }}>
                    <th style={{ padding: '6px 0' }}>Item</th>
                    <th style={{ padding: '6px 0', textAlign: 'right' }}>Price / piece</th>
                  </tr>
                </thead>
                <tbody>
                  {CLOTH_CATEGORIES[activeCategory].map((row) => (
                    <tr key={row.item} style={{ borderBottom: '1px solid #e2e8f0' }}>
                      <td style={{ padding: '8px 0' }}>{row.item}</td>
                      <td style={{ padding: '8px 0', textAlign: 'right', fontWeight: 700 }}>
                        ₹{row.price}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="card">
              <div className="card-title">
                <span>Company / Corporate Bulk Laundry</span>
              </div>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setToast(`Corporate inquiry submitted for ${companyForm.companyName}!`);
                  setCompanyForm({ companyName: '', contactName: '', phone: '', monthlyPieces: '100-500' });
                }}
              >
                <div className="form-group">
                  <label>Company / Hotel / PG Name</label>
                  <input
                    className="form-control"
                    placeholder="e.g., Grand Stay Hotel"
                    value={companyForm.companyName}
                    onChange={(e) => setCompanyForm({ ...companyForm, companyName: e.target.value })}
                    required
                  />
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Contact Person</label>
                    <input
                      className="form-control"
                      placeholder="e.g., Amit Patel"
                      value={companyForm.contactName}
                      onChange={(e) => setCompanyForm({ ...companyForm, contactName: e.target.value })}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Phone Number</label>
                    <input
                      className="form-control"
                      placeholder="e.g., 9876543210"
                      value={companyForm.phone}
                      onChange={(e) => setCompanyForm({ ...companyForm, phone: e.target.value })}
                      required
                    />
                  </div>
                </div>
                <div className="form-group">
                  <label>Estimated Monthly Pieces</label>
                  <select
                    className="form-control"
                    value={companyForm.monthlyPieces}
                    onChange={(e) => setCompanyForm({ ...companyForm, monthlyPieces: e.target.value })}
                  >
                    <option value="100-500">100 – 500 pieces / month</option>
                    <option value="500-2000">500 – 2,000 pieces / month</option>
                    <option value="2000+">2,000+ pieces / month</option>
                  </select>
                </div>
                <button type="submit" className="btn btn-primary">
                  Request Corporate Quote
                </button>
              </form>
            </div>
          </div>
          </>
          )}

          {/* Customer Reviews */}
          <div className="card">
            <div className="card-title">
              <span>What Our Customers Say</span>
              <span className="badge badge-delivered">4.9 ★ Rated</span>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
              {[
                { name: 'Priya M.', city: 'Mumbai', text: 'Super fast pickup in my 2-hour slot and clothes came back crisply steam-ironed!' },
                { name: 'Arjun K.', city: 'Gandhinagar', text: 'Transparent per-piece pricing and live tracking. Way easier than local laundry.' },
                { name: 'Neha S.', city: 'Bangalore', text: 'Used Express 24h for my silk saree—spotless dry cleaning and on-time drop.' },
              ].map((rev) => (
                <div key={rev.name} className="order-item">
                  <div style={{ color: '#f59e0b', fontSize: '0.85rem', marginBottom: 4 }}>★★★★★</div>
                  <p style={{ fontSize: '0.85rem', color: '#334155', marginBottom: 8 }}>&ldquo;{rev.text}&rdquo;</p>
                  <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#0f172a' }}>
                    {rev.name} • {rev.city}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* FAQ Section */}
          <div className="card">
            <div className="card-title">
              <span>Frequently Asked Questions</span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {[
                { q: 'How fast is the pickup & delivery?', a: 'Pickups happen in your chosen 2-hour slot (9 AM – 9 PM). Delivery is minimum 24 hours and maximum 4 days.' },
                { q: 'Are there any hidden charges?', a: 'No! You see the exact per-piece rate and platform fee before you confirm your booking.' },
                { q: 'Do I need an account to check prices?', a: 'No, you can browse all services and city rates freely. Login is only needed when you place an order.' },
              ].map((faq) => (
                <div key={faq.q} className="order-item">
                  <div style={{ fontWeight: 700, fontSize: '0.9rem', marginBottom: 4 }}>{faq.q}</div>
                  <div style={{ fontSize: '0.84rem', color: '#475569' }}>{faq.a}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Footer */}
          <footer
            style={{
              background: '#1e1b4b',
              color: '#c7d2fe',
              borderRadius: 16,
              padding: '24px',
              display: 'flex',
              flexWrap: 'wrap',
              justifyContent: 'space-between',
              gap: 16,
              fontSize: '0.85rem',
            }}
          >
            <div>
              <div style={{ color: '#ffffff', fontWeight: 700, fontSize: '1rem', marginBottom: 6 }}>
                QuickWash Platform
              </div>
              <div>Serving: {cities.map((c) => c.name).join(' • ') || 'Mumbai • Delhi • Bangalore • Gandhinagar'}</div>
            </div>
            <div style={{ textAlign: 'right' }}>
              <div>Free Doorstep Pickup &amp; Drop</div>
              <div>Support: 9:00 AM – 9:00 PM Daily</div>
            </div>
          </footer>

          {/* Floating WhatsApp Button */}
          <a
            href="https://wa.me/919876543210"
            target="_blank"
            rel="noreferrer"
            style={{
              position: 'fixed',
              bottom: 24,
              right: 24,
              background: '#16a34a',
              color: '#ffffff',
              padding: '12px 18px',
              borderRadius: 999,
              fontWeight: 700,
              fontSize: '0.88rem',
              textDecoration: 'none',
              boxShadow: '0 4px 14px rgba(22, 163, 74, 0.4)',
              zIndex: 40,
            }}
          >
            Chat on WhatsApp
          </a>
        </div>
      )}

      {role === 'partner' && !partnerUser && (
        <div className="card" style={{ maxWidth: 420, margin: '0 auto' }}>
          <div className="card-title">
            <span>Laundry Partner Login</span>
          </div>
          <form onSubmit={handlePartnerLogin}>
            <div className="form-group">
              <label>Partner ID (each laundry has its own ID)</label>
              <input
                className="form-control"
                value={partnerLoginId}
                onChange={(e) => setPartnerLoginId(e.target.value)}
                placeholder="e.g., PART-101"
                required
              />
            </div>
            <div className="form-group">
              <label>Laundry / Partner Name</label>
              <input
                className="form-control"
                value={partnerName}
                onChange={(e) => setPartnerName(e.target.value)}
                placeholder="e.g., Express Laundry"
                required
              />
            </div>
            <div className="form-group">
              <label>Password</label>
              <input
                type="password"
                className="form-control"
                value={partnerLoginPass}
                onChange={(e) => setPartnerLoginPass(e.target.value)}
                placeholder="partner123"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary">
              Login to Partner Dashboard
            </button>
          </form>
        </div>
      )}

      {role === 'partner' && partnerUser && (
        <div className="grid-2">
          <div className="card">
            <div className="card-title">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <BellRing size={18} color="#ea580c" />
                Incoming Requests ({settings.service_radius_km} km)
              </span>
              <span className="badge badge-pending">{availableOrders.length} Available</span>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Partner Name</label>
                <input
                  className="form-control"
                  value={partnerName}
                  onChange={(e) => setPartnerName(e.target.value)}
                />
              </div>
              <div className="form-group">
                <label>City</label>
                <select
                  className="form-control"
                  value={partnerCityId}
                  onChange={(e) => setPartnerCityId(Number(e.target.value))}
                >
                  {cities.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="form-row">
              <div className="form-group">
                <label>Partner Lat</label>
                <input
                  type="number"
                  step="0.0001"
                  className="form-control"
                  value={partnerLat}
                  onChange={(e) => setPartnerLat(Number(e.target.value))}
                />
              </div>
              <div className="form-group">
                <label>Partner Lng</label>
                <input
                  type="number"
                  step="0.0001"
                  className="form-control"
                  value={partnerLng}
                  onChange={(e) => setPartnerLng(Number(e.target.value))}
                />
              </div>
            </div>

            <div className="form-group">
              <label>Monthly Working Days</label>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {WEEK_DAYS.map((day) => {
                  const active = workingDays.includes(day);
                  return (
                    <button
                      key={day}
                      type="button"
                      className={`btn ${active ? 'btn-primary' : 'btn-outline'}`}
                      style={{ padding: '4px 10px', fontSize: '0.78rem', width: 'auto' }}
                      onClick={() =>
                        setWorkingDays((prev) =>
                          prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day]
                        )
                      }
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            {availableOrders.length === 0 ? (
              <div className="empty-state">
                <Clock size={28} style={{ marginBottom: 8, opacity: 0.5 }} />
                <div>Waiting for requests within {settings.service_radius_km} km...</div>
              </div>
            ) : (
              <div className="order-list">
                {availableOrders.map((order) => (
                  <div key={order.id} className="order-item highlight">
                    <div className="order-header">
                      <span className="order-id">{order.id}</span>
                      <span className="badge badge-pending">₹{order.total_price}</span>
                    </div>
                    <div className="order-meta">
                      <div>
                        <strong>Customer:</strong> {order.customer_name}
                      </div>
                      <div>
                        <strong>Pickup:</strong> {order.pickup_address}
                      </div>
                      <div>
                        <strong>Drop:</strong> {order.drop_address}
                      </div>
                      <div>
                        <strong>Service:</strong> {order.service_type} • {order.weight_kg} pcs
                      </div>
                      {order.pickup_slot && (
                        <div>
                          <strong>Pickup Slot:</strong> {order.pickup_slot}
                        </div>
                      )}
                      {order.drop_slot && (
                        <div>
                          <strong>Drop Slot:</strong> {order.drop_slot}
                        </div>
                      )}
                    </div>
                    <button
                      className="btn btn-success"
                      style={{ width: '100%' }}
                      onClick={() =>
                        socket.emit('order:accept', {
                          orderId: order.id,
                          partnerId: partnerUser.id,
                          partnerName: partnerUser.name,
                        })
                      }
                    >
                      <CheckCircle2 size={18} />
                      Accept & Pick Order
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="card">
            <div className="card-title">
              <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <PackageCheck size={18} color="#2563eb" />
                My Claimed Orders
              </span>
              <div style={{ display: 'flex', gap: 6 }}>
                <span className="badge badge-accepted">
                  {claimedOrders.length} Orders
                </span>
                <span className="badge badge-delivered">
                  Earnings: ₹
                  {claimedOrders
                    .reduce((sum, o) => sum + Number(o.base_price || 0), 0)
                    .toFixed(0)}
                </span>
              </div>
            </div>
            {claimedOrders.length === 0 ? (
              <div className="empty-state">Accept an incoming request to start.</div>
            ) : (
              <div className="order-list">
                {claimedOrders.map((order) => {
                  const next = NEXT_STATUS[order.status];
                  return (
                    <div key={order.id} className="order-item">
                      <div className="order-header">
                        <span className="order-id">{order.id}</span>
                        <span className={getBadgeClass(order.status)}>
                          {STATUS_LABELS[order.status] || order.status}
                        </span>
                      </div>
                      <div className="order-meta">
                        <div>
                          <strong>Customer:</strong> {order.customer_name}
                        </div>
                        <div>
                          <strong>Pickup:</strong> {order.pickup_address}
                        </div>
                        <div>
                          <strong>Drop:</strong> {order.drop_address}
                        </div>
                      </div>
                      {next && (
                        <button
                          className="btn btn-outline"
                          style={{ width: '100%' }}
                          onClick={() =>
                            socket.emit('order:update_status', {
                              orderId: order.id,
                              partnerId: partnerUser.id,
                              status: next.status,
                            })
                          }
                        >
                          {next.label}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {role === 'admin' && !isAdminLoggedIn && (
        <div className="card" style={{ maxWidth: 420, margin: '0 auto' }}>
          <div className="card-title">
            <span>Admin Login</span>
          </div>
          <form onSubmit={handleAdminLogin}>
            <div className="form-group">
              <label>Username</label>
              <input
                className="form-control"
                value={adminUser}
                onChange={(e) => setAdminUser(e.target.value)}
                placeholder="admin"
                required
              />
            </div>
            <div className="form-group">
              <label>Password</label>
              <input
                type="password"
                className="form-control"
                value={adminPass}
                onChange={(e) => setAdminPass(e.target.value)}
                placeholder="admin123"
                required
              />
            </div>
            <button type="submit" className="btn btn-primary">
              Login to Admin Dashboard
            </button>
          </form>
        </div>
      )}

      {role === 'admin' && isAdminLoggedIn && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <div className="card">
            <div className="card-title">
              <span>Admin Dashboard Overview</span>
              <button
                type="button"
                className="btn btn-outline"
                style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                onClick={loadAdminData}
              >
                Refresh
              </button>
            </div>
            <div className="form-row" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
              <div className="order-item">
                <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Total Orders</div>
                <div style={{ fontSize: '1.4rem', fontWeight: 700 }}>{adminStats.totalOrders}</div>
              </div>
              <div className="order-item">
                <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Pending Pickup</div>
                <div style={{ fontSize: '1.4rem', fontWeight: 700, color: '#b45309' }}>
                  {adminStats.pendingOrders}
                </div>
              </div>
              <div className="order-item">
                <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Delivered</div>
                <div style={{ fontSize: '1.4rem', fontWeight: 700, color: '#15803d' }}>
                  {adminStats.completedOrders}
                </div>
              </div>
              <div className="order-item">
                <div style={{ fontSize: '0.8rem', color: '#64748b' }}>Platform Revenue</div>
                <div style={{ fontSize: '1.4rem', fontWeight: 700, color: '#2563eb' }}>
                  ₹{adminStats.platformRevenue}
                </div>
              </div>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-title">
                <span>Platform Fee & Service Radius</span>
              </div>
              <form onSubmit={handleSaveSettings}>
                <div className="form-group">
                  <label>Service Area Radius (km)</label>
                  <select
                    className="form-control"
                    value={settings.service_radius_km}
                    onChange={(e) =>
                      setSettings({ ...settings, service_radius_km: Number(e.target.value) })
                    }
                  >
                    <option value={1}>1 km</option>
                    <option value={2}>2 km</option>
                    <option value={4}>4 km</option>
                    <option value={5}>5 km</option>
                  </select>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Platform Fee Type</label>
                    <select
                      className="form-control"
                      value={settings.platform_fee_type}
                      onChange={(e) =>
                        setSettings({ ...settings, platform_fee_type: e.target.value })
                      }
                    >
                      <option value="FIXED">Fixed (₹)</option>
                      <option value="PERCENT">Percentage (%)</option>
                    </select>
                  </div>
                  <div className="form-group">
                    <label>Fee Value</label>
                    <input
                      type="number"
                      className="form-control"
                      value={settings.platform_fee_value}
                      onChange={(e) =>
                        setSettings({ ...settings, platform_fee_value: Number(e.target.value) })
                      }
                    />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary">
                  Save Platform Settings
                </button>
              </form>
            </div>

            <div className="card">
              <div className="card-title">
                <span>City-Wise Service Pricing & Cities</span>
              </div>
              <form onSubmit={handleSaveCityPrice} style={{ marginBottom: 16 }}>
                <div className="form-group">
                  <label>City</label>
                  <select
                    className="form-control"
                    value={adminCityId}
                    onChange={(e) => setAdminCityId(Number(e.target.value))}
                  >
                    {cities.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Service Name (or add new)</label>
                    <input
                      className="form-control"
                      value={adminService}
                      onChange={(e) => setAdminService(e.target.value)}
                      placeholder="e.g., Shoe Cleaning"
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>Price per piece (₹)</label>
                    <input
                      type="number"
                      className="form-control"
                      value={adminPrice}
                      onChange={(e) => setAdminPrice(Number(e.target.value))}
                    />
                  </div>
                </div>
                <button type="submit" className="btn btn-primary">
                  Save City Service Price
                </button>
              </form>

              <form onSubmit={handleAddCity} style={{ display: 'flex', gap: 8 }}>
                <input
                  className="form-control"
                  placeholder="Add new city (e.g., Pune)"
                  value={newCityName}
                  onChange={(e) => setNewCityName(e.target.value)}
                />
                <button type="submit" className="btn btn-outline">
                  Add City
                </button>
              </form>
            </div>
          </div>

          <div className="grid-2">
            <div className="card">
              <div className="card-title">
                <span>Add New Laundry Partner</span>
                <span className="badge badge-accepted">{adminPartners.length} Total</span>
              </div>
              <form onSubmit={handleAddPartner}>
                <div className="form-row">
                  <div className="form-group">
                    <label>Laundry / Partner Name</label>
                    <input
                      className="form-control"
                      placeholder="e.g., Sparkle Wash Hub"
                      value={newPartnerName}
                      onChange={(e) => setNewPartnerName(e.target.value)}
                      required
                    />
                  </div>
                  <div className="form-group">
                    <label>City</label>
                    <select
                      className="form-control"
                      value={newPartnerCityId}
                      onChange={(e) => setNewPartnerCityId(Number(e.target.value))}
                    >
                      {cities.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div className="form-row">
                  <div className="form-group">
                    <label>Lat</label>
                    <input
                      type="number"
                      step="0.0001"
                      className="form-control"
                      value={newPartnerLat}
                      onChange={(e) => setNewPartnerLat(Number(e.target.value))}
                    />
                  </div>
                  <div className="form-group">
                    <label>Lng</label>
                    <input
                      type="number"
                      step="0.0001"
                      className="form-control"
                      value={newPartnerLng}
                      onChange={(e) => setNewPartnerLng(Number(e.target.value))}
                    />
                  </div>
                </div>
                <button type="submit" className="btn btn-success" style={{ width: '100%' }}>
                  Add Laundry Partner
                </button>
              </form>
            </div>

            <div className="card">
              <div className="card-title">
                <span>All Orders (Full Details)</span>
              </div>
              {adminOrders.length === 0 ? (
                <div className="empty-state">No orders in database yet.</div>
              ) : (
                <div className="order-list" style={{ maxHeight: 320, overflowY: 'auto' }}>
                  {adminOrders.map((o) => (
                    <div key={o.id} className="order-item">
                      <div className="order-header">
                        <span className="order-id">{o.id}</span>
                        <span className={getBadgeClass(o.status)}>{o.status}</span>
                      </div>
                      <div className="order-meta">
                        <div>
                          <strong>Customer:</strong> {o.customer_name} •{' '}
                          <strong>Partner:</strong> {o.partner_name || 'Unassigned'}
                        </div>
                        <div>
                          <strong>Service:</strong> {o.service_type} ({o.weight_kg} pcs) •{' '}
                          <strong>Radius:</strong> {o.radius_km} km
                        </div>
                        <div>
                          <strong>Base:</strong> ₹{o.base_price} + <strong>Fee:</strong> ₹
                          {o.platform_fee} = <strong>Total: ₹{o.total_price}</strong>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showLoginModal && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 50,
            padding: 16,
          }}
        >
          <div className="card" style={{ maxWidth: 420, width: '100%', padding: '28px 24px', position: 'relative' }}>
            <button
              type="button"
              onClick={() => setShowLoginModal(false)}
              style={{
                position: 'absolute',
                top: 14,
                right: 14,
                border: 'none',
                background: 'transparent',
                fontSize: '1.1rem',
                cursor: 'pointer',
                color: '#64748b',
              }}
              aria-label="Close"
            >
              ✕
            </button>
            <div style={{ textAlign: 'center', marginBottom: 20 }}>
              <div style={{ fontWeight: 800, fontSize: '1.15rem', color: '#4f46e5', marginBottom: 6 }}>
                QuickWash
              </div>
              <div style={{ fontWeight: 700, fontSize: '1.1rem', color: '#0f172a' }}>
                Schedule Pickup
              </div>
            </div>
            <form onSubmit={handleCustomerLogin}>
              <div className="form-group">
                <label>Full Name</label>
                <input
                  className="form-control"
                  placeholder="Enter your name"
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                  required
                />
              </div>
              <div className="form-group">
                <label>Mobile</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <span
                    className="form-control"
                    style={{ width: 64, textAlign: 'center', background: '#f8fafc', color: '#475569' }}
                  >
                    +91
                  </span>
                  <input
                    className="form-control"
                    placeholder="Enter your mobile number"
                    value={loginPhone}
                    onChange={(e) => setLoginPhone(e.target.value)}
                    required
                  />
                </div>
                <div style={{ fontSize: '0.75rem', color: '#64748b', marginTop: 6 }}>
                  We&apos;ll verify your mobile number to schedule your pickup
                </div>
              </div>
              <button
                type="submit"
                className="btn btn-primary"
                style={{ background: '#4f46e5', marginTop: 6 }}
              >
                Continue →
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
