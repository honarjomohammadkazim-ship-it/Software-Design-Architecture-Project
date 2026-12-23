-- Buy Easy / Global Trade  -  core schema (SQLite dialect, portable to PostgreSQL)
PRAGMA foreign_keys = ON;

-- ───────────────────────── Geography ─────────────────────────
CREATE TABLE provinces (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,          -- e.g. GD
  name          TEXT NOT NULL,                 -- Guangdong
  name_zh       TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('province','autonomous_region','municipality')),
  capital       TEXT NOT NULL,                 -- Guangzhou
  capital_zh    TEXT NOT NULL,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  hub_phone     TEXT,
  active        INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE destinations (
  id            INTEGER PRIMARY KEY,
  country_code  TEXT NOT NULL,                 -- ISO-3166 alpha-2
  country       TEXT NOT NULL,
  region        TEXT NOT NULL CHECK (region IN ('central_asia','south_asia','middle_east','europe')),
  city          TEXT NOT NULL,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  modes         TEXT NOT NULL,                 -- comma list: truck,rail,air,sea
  UNIQUE (country_code, city)
);

-- ───────────────────────── Users & auth ─────────────────────────
CREATE TABLE users (
  id            INTEGER PRIMARY KEY,
  public_id     TEXT NOT NULL UNIQUE,          -- BE-U-xxxxxx shown to people
  name          TEXT NOT NULL,
  email         TEXT UNIQUE,
  phone         TEXT UNIQUE,
  password_hash TEXT,
  role          TEXT NOT NULL CHECK (role IN ('admin','boss','support','warehouse','driver','seller','buyer')),
  province_id   INTEGER REFERENCES provinces(id),   -- support teams belong to a province hub
  company_id    INTEGER,                            -- sellers belong to a company (FK added below via trigger-free convention)
  country       TEXT,
  avatar_url    TEXT,
  language      TEXT NOT NULL DEFAULT 'en',
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended','pending')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  last_login_at TEXT
);
CREATE INDEX idx_users_role ON users(role);
CREATE INDEX idx_users_province ON users(province_id);

CREATE TABLE auth_identities (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL CHECK (provider IN ('password','google','facebook','phone','email_otp')),
  provider_uid  TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (provider, provider_uid)
);

CREATE TABLE otp_codes (
  id            INTEGER PRIMARY KEY,
  target        TEXT NOT NULL,                 -- phone (E.164) or email
  channel       TEXT NOT NULL CHECK (channel IN ('sms','email')),
  code_hash     TEXT NOT NULL,
  attempts      INTEGER NOT NULL DEFAULT 0,
  expires_at    TEXT NOT NULL,
  consumed_at   TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_otp_target ON otp_codes(target, created_at);

CREATE TABLE refresh_tokens (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    TEXT NOT NULL UNIQUE,
  expires_at    TEXT NOT NULL,
  revoked_at    TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────────────────── Suppliers & catalogue ─────────────────────────
CREATE TABLE companies (
  id            INTEGER PRIMARY KEY,
  name          TEXT NOT NULL,
  name_zh       TEXT,
  kind          TEXT NOT NULL CHECK (kind IN ('manufacturer','wholesaler','trading')),
  province_id   INTEGER NOT NULL REFERENCES provinces(id),
  city          TEXT NOT NULL,
  address       TEXT,
  lat           REAL,
  lng           REAL,
  license_no    TEXT,                          -- business licence (统一社会信用代码)
  verified      INTEGER NOT NULL DEFAULT 0,
  verified_at   TEXT,
  rating        REAL NOT NULL DEFAULT 0,
  years_active  INTEGER NOT NULL DEFAULT 1,
  description   TEXT,
  logo_url      TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_companies_province ON companies(province_id);

CREATE TABLE categories (
  id            INTEGER PRIMARY KEY,
  slug          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  icon          TEXT,
  storage_zone  TEXT NOT NULL DEFAULT 'A'      -- default warehouse zone for this category
);

CREATE TABLE products (
  id            INTEGER PRIMARY KEY,
  company_id    INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  category_id   INTEGER NOT NULL REFERENCES categories(id),
  sku           TEXT NOT NULL UNIQUE,
  title         TEXT NOT NULL,
  description   TEXT,
  image_url     TEXT,
  unit          TEXT NOT NULL DEFAULT 'pcs',
  moq           INTEGER NOT NULL DEFAULT 1,    -- minimum order quantity
  units_per_carton INTEGER NOT NULL DEFAULT 10,
  carton_kg     REAL NOT NULL DEFAULT 10,
  carton_cbm    REAL NOT NULL DEFAULT 0.05,
  lead_days     INTEGER NOT NULL DEFAULT 7,
  hs_code       TEXT,                          -- customs tariff code
  stock         INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_products_company ON products(company_id);
CREATE INDEX idx_products_category ON products(category_id);

CREATE TABLE price_tiers (
  id            INTEGER PRIMARY KEY,
  product_id    INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  min_qty       INTEGER NOT NULL,
  unit_price_cents INTEGER NOT NULL,           -- USD cents
  UNIQUE (product_id, min_qty)
);

-- ───────────────────────── Orders ─────────────────────────
CREATE TABLE orders (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,          -- BE-2027-000123
  buyer_id      INTEGER NOT NULL REFERENCES users(id),
  company_id    INTEGER NOT NULL REFERENCES companies(id),
  destination_id INTEGER NOT NULL REFERENCES destinations(id),
  shipping_mode TEXT NOT NULL CHECK (shipping_mode IN ('truck','rail','air','sea')),
  status        TEXT NOT NULL,                 -- see src/flow.js for the state machine
  goods_cents   INTEGER NOT NULL DEFAULT 0,
  inspection_fee_cents INTEGER NOT NULL DEFAULT 0,
  freight_cents INTEGER NOT NULL DEFAULT 0,
  service_fee_cents INTEGER NOT NULL DEFAULT 0,
  total_cents   INTEGER NOT NULL DEFAULT 0,
  total_kg      REAL NOT NULL DEFAULT 0,
  total_cbm     REAL NOT NULL DEFAULT 0,
  notes         TEXT,
  eta           TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_orders_buyer ON orders(buyer_id);
CREATE INDEX idx_orders_company ON orders(company_id);
CREATE INDEX idx_orders_status ON orders(status);

CREATE TABLE order_items (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id    INTEGER NOT NULL REFERENCES products(id),
  quantity      INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL,
  cartons       INTEGER NOT NULL
);

-- Every status change of an order is recorded: this is the trust timeline the buyer sees.
CREATE TABLE order_events (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status        TEXT NOT NULL,
  title         TEXT NOT NULL,
  detail        TEXT,
  actor_id      INTEGER REFERENCES users(id),
  lat           REAL,
  lng           REAL,
  place         TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_order_events_order ON order_events(order_id, created_at);

-- ───────────────────────── Inspection (province support teams) ─────────────────────────
CREATE TABLE inspections (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL UNIQUE REFERENCES orders(id) ON DELETE CASCADE,
  province_id   INTEGER NOT NULL REFERENCES provinces(id),
  inspector_id  INTEGER REFERENCES users(id),
  method        TEXT CHECK (method IN ('onsite','video')),
  status        TEXT NOT NULL DEFAULT 'assigned' CHECK (status IN ('assigned','scheduled','in_progress','passed','failed')),
  scheduled_at  TEXT,
  checklist     TEXT,                          -- JSON: [{key,label,ok,note}]
  quantity_checked INTEGER,
  defects_found INTEGER,
  notes         TEXT,
  completed_at  TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE inspection_media (
  id            INTEGER PRIMARY KEY,
  inspection_id INTEGER NOT NULL REFERENCES inspections(id) ON DELETE CASCADE,
  kind          TEXT NOT NULL CHECK (kind IN ('photo','video','document')),
  url           TEXT NOT NULL,
  caption       TEXT,
  lat           REAL,
  lng           REAL,
  uploaded_by   INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────────────────── Payments (escrow) ─────────────────────────
CREATE TABLE payments (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  provider      TEXT NOT NULL,                 -- sandbox | stripe | alipay | wechat | bank_transfer
  provider_ref  TEXT,
  amount_cents  INTEGER NOT NULL,
  currency      TEXT NOT NULL DEFAULT 'USD',
  status        TEXT NOT NULL CHECK (status IN ('pending','held_in_escrow','released','refunded','failed')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  released_at   TEXT
);

-- ───────────────────────── Goods units, QR and scanning ─────────────────────────
CREATE TABLE goods_units (
  id            INTEGER PRIMARY KEY,
  qr_code       TEXT NOT NULL UNIQUE,          -- printed on the carton label: BEU-<order>-<n>-<check>
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  order_item_id INTEGER NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  carton_no     INTEGER NOT NULL,
  kg            REAL NOT NULL,
  cbm           REAL NOT NULL,
  status        TEXT NOT NULL DEFAULT 'labelled' CHECK (status IN ('labelled','collected','in_transit_domestic','in_storage','picked','in_transit_international','delivered','damaged')),
  bin_id        INTEGER,
  shipment_id   INTEGER,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_units_order ON goods_units(order_id);
CREATE INDEX idx_units_status ON goods_units(status);

CREATE TABLE scan_events (
  id            INTEGER PRIMARY KEY,
  unit_id       INTEGER NOT NULL REFERENCES goods_units(id) ON DELETE CASCADE,
  action        TEXT NOT NULL CHECK (action IN ('collect','inbound','pick','load','deliver','damage')),
  actor_id      INTEGER REFERENCES users(id),
  place         TEXT,
  lat           REAL,
  lng           REAL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_scans_unit ON scan_events(unit_id);

-- ───────────────────────── Warehouse & inventory ─────────────────────────
CREATE TABLE warehouses (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  city          TEXT NOT NULL,
  address       TEXT,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL
);

CREATE TABLE bins (
  id            INTEGER PRIMARY KEY,
  warehouse_id  INTEGER NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
  zone          TEXT NOT NULL,                 -- A..F
  aisle         INTEGER NOT NULL,
  level         INTEGER NOT NULL,
  code          TEXT NOT NULL,                 -- A-03-2
  capacity      INTEGER NOT NULL DEFAULT 12,   -- cartons
  UNIQUE (warehouse_id, code)
);

-- ───────────────────────── Shipments & live tracking ─────────────────────────
CREATE TABLE vehicles (
  id            INTEGER PRIMARY KEY,
  kind          TEXT NOT NULL CHECK (kind IN ('truck','rail','air','sea')),
  ref           TEXT NOT NULL UNIQUE,          -- plate / train no. / flight no. / vessel
  carrier       TEXT NOT NULL,
  capacity_kg   REAL NOT NULL,
  device_token  TEXT UNIQUE                    -- GPS tracker / driver phone authenticates with this
);

CREATE TABLE shipments (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,          -- SH-xxxx
  leg           TEXT NOT NULL CHECK (leg IN ('domestic','international')),
  mode          TEXT NOT NULL CHECK (mode IN ('truck','rail','air','sea')),
  vehicle_id    INTEGER REFERENCES vehicles(id),
  driver_id     INTEGER REFERENCES users(id),
  origin_name   TEXT NOT NULL,
  dest_name     TEXT NOT NULL,
  destination_id INTEGER REFERENCES destinations(id),
  route         TEXT NOT NULL,                 -- JSON [[lat,lng,label?],...]
  route_km      REAL NOT NULL,
  progress_km   REAL NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned','in_transit','arrived','cancelled')),
  tracking_source TEXT NOT NULL DEFAULT 'simulated' CHECK (tracking_source IN ('simulated','device')),
  departed_at   TEXT,
  arrived_at    TEXT,
  eta           TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE shipment_orders (
  shipment_id   INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  order_id      INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  PRIMARY KEY (shipment_id, order_id)
);

CREATE TABLE tracking_points (
  id            INTEGER PRIMARY KEY,
  shipment_id   INTEGER NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
  lat           REAL NOT NULL,
  lng           REAL NOT NULL,
  speed_kmh     REAL,
  heading       REAL,
  source        TEXT NOT NULL CHECK (source IN ('simulated','device')),
  recorded_at   TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tracking_shipment ON tracking_points(shipment_id, recorded_at);

-- ───────────────────────── Messaging & notifications ─────────────────────────
CREATE TABLE threads (
  id            INTEGER PRIMARY KEY,
  buyer_id      INTEGER NOT NULL REFERENCES users(id),
  company_id    INTEGER NOT NULL REFERENCES companies(id),
  order_id      INTEGER REFERENCES orders(id),
  subject       TEXT,
  updated_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (buyer_id, company_id, order_id)
);

CREATE TABLE messages (
  id            INTEGER PRIMARY KEY,
  thread_id     INTEGER NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
  sender_id     INTEGER NOT NULL REFERENCES users(id),
  body          TEXT NOT NULL,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  read_at       TEXT
);
CREATE INDEX idx_messages_thread ON messages(thread_id, created_at);

CREATE TABLE notifications (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  body          TEXT,
  link          TEXT,
  read_at       TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_notifications_user ON notifications(user_id, read_at);

-- ───────────────────────── Audit (maintenance module) ─────────────────────────
CREATE TABLE audit_logs (
  id            INTEGER PRIMARY KEY,
  actor_id      INTEGER REFERENCES users(id),
  action        TEXT NOT NULL,
  entity        TEXT NOT NULL,
  entity_id     TEXT,
  detail        TEXT,
  ip            TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_audit_created ON audit_logs(created_at);

-- Reporting view: one row per order with its latest position in the pipeline
CREATE VIEW v_order_pipeline AS
SELECT o.id, o.code, o.status, o.total_cents, o.created_at,
       u.name AS buyer, c.name AS supplier, p.name AS province,
       d.country, d.city, o.shipping_mode
FROM orders o
JOIN users u ON u.id = o.buyer_id
JOIN companies c ON c.id = o.company_id
JOIN provinces p ON p.id = c.province_id
JOIN destinations d ON d.id = o.destination_id;
