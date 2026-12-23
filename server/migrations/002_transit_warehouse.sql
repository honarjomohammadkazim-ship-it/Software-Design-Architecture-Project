-- Logistics transit warehouse: goods register, inbound, lot-level inventory, outbound, shipments, people, equipment.
-- All tables of this module start with tw_ so the module can be read (or moved) on its own.

CREATE TABLE tw_settings (
  key           TEXT PRIMARY KEY,
  value         TEXT NOT NULL
);

-- ───────────────────────── People ─────────────────────────
CREATE TABLE tw_employees (
  id            INTEGER PRIMARY KEY,
  user_id       INTEGER UNIQUE REFERENCES users(id) ON DELETE SET NULL,   -- login account, if any
  employee_no   TEXT NOT NULL UNIQUE,                                     -- EMP-0001
  name          TEXT NOT NULL,
  job           TEXT NOT NULL CHECK (job IN ('manager','inbound','inventory','outbound','technician')),
  shift         TEXT NOT NULL DEFAULT 'day' CHECK (shift IN ('day','evening','night')),
  phone         TEXT,
  hired_on      TEXT NOT NULL DEFAULT (date('now')),
  forklift_licence INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','on_leave','left')),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Suppliers, shippers, consignees and carriers
CREATE TABLE tw_partners (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('supplier','customer','carrier')),
  contact       TEXT,
  phone         TEXT,
  email         TEXT,
  city          TEXT NOT NULL,
  address       TEXT,
  webhook_secret TEXT,                          -- carriers only: signs tracking webhooks
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────────────────── Goods register ─────────────────────────
CREATE TABLE tw_goods (
  id            INTEGER PRIMARY KEY,
  sku           TEXT NOT NULL UNIQUE,
  barcode       TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  category      TEXT NOT NULL,
  unit          TEXT NOT NULL DEFAULT 'package',
  storage_class TEXT NOT NULL DEFAULT 'ambient' CHECK (storage_class IN ('ambient','cold','hazard')),
  kg            REAL NOT NULL CHECK (kg > 0),
  cbm           REAL NOT NULL CHECK (cbm > 0),
  tracks_expiry INTEGER NOT NULL DEFAULT 0,
  reorder_point INTEGER NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  reorder_qty   INTEGER NOT NULL DEFAULT 0 CHECK (reorder_qty >= 0),
  active        INTEGER NOT NULL DEFAULT 1,
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────────────────── Storage locations ─────────────────────────
CREATE TABLE tw_locations (
  id            INTEGER PRIMARY KEY,
  warehouse_id  INTEGER NOT NULL REFERENCES warehouses(id),
  code          TEXT NOT NULL UNIQUE,           -- A-03-2 (zone, bay, level), RCV-01, QTN-01, PCK-01
  kind          TEXT NOT NULL CHECK (kind IN ('receiving','storage','quarantine','packing')),
  zone          TEXT NOT NULL,
  bay           INTEGER NOT NULL DEFAULT 1,
  level         INTEGER NOT NULL DEFAULT 1,
  storage_class TEXT NOT NULL DEFAULT 'ambient' CHECK (storage_class IN ('ambient','cold','hazard')),
  capacity      INTEGER NOT NULL CHECK (capacity > 0),     -- units
  active        INTEGER NOT NULL DEFAULT 1
);
CREATE INDEX idx_tw_locations_kind ON tw_locations(kind, storage_class);

-- ───────────────────────── Purchasing ─────────────────────────
CREATE TABLE tw_purchase_orders (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- PO-000001
  supplier_id   INTEGER NOT NULL REFERENCES tw_partners(id),
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','approved','partially_received','received','cancelled')),
  expected_on   TEXT,
  created_by    INTEGER REFERENCES users(id),
  approved_by   INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE tw_purchase_order_lines (
  id            INTEGER PRIMARY KEY,
  po_id         INTEGER NOT NULL REFERENCES tw_purchase_orders(id) ON DELETE CASCADE,
  goods_id      INTEGER NOT NULL REFERENCES tw_goods(id),
  ordered_qty   INTEGER NOT NULL CHECK (ordered_qty > 0),
  received_qty  INTEGER NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  UNIQUE (po_id, goods_id)
);

CREATE TABLE tw_replenishment_requests (
  id            INTEGER PRIMARY KEY,
  goods_id      INTEGER NOT NULL REFERENCES tw_goods(id),
  qty           INTEGER NOT NULL CHECK (qty > 0),
  reason        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','ordered','rejected')),
  po_id         INTEGER REFERENCES tw_purchase_orders(id),
  requested_by  INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ───────────────────────── Inbound ─────────────────────────
CREATE TABLE tw_receipts (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- GRN-000001
  partner_id    INTEGER NOT NULL REFERENCES tw_partners(id),   -- who sends the goods
  po_id         INTEGER REFERENCES tw_purchase_orders(id),
  origin_city   TEXT NOT NULL,
  final_city    TEXT,                           -- set for goods that only pass through
  vehicle_ref   TEXT,
  driver_name   TEXT,
  status        TEXT NOT NULL DEFAULT 'expected' CHECK (status IN ('expected','arrived','inspecting','putaway','completed','cancelled')),
  expected_at   TEXT NOT NULL,
  arrived_at    TEXT,
  completed_at  TEXT,
  notes         TEXT,
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tw_receipts_status ON tw_receipts(status);

CREATE TABLE tw_lots (
  id            INTEGER PRIMARY KEY,
  goods_id      INTEGER NOT NULL REFERENCES tw_goods(id),
  lot_no        TEXT NOT NULL,
  expires_on    TEXT,
  received_at   TEXT NOT NULL,
  transit_receipt_id INTEGER REFERENCES tw_receipts(id),   -- set for goods that only pass through: never sold from stock
  UNIQUE (goods_id, lot_no)
);

CREATE TABLE tw_receipt_lines (
  id            INTEGER PRIMARY KEY,
  receipt_id    INTEGER NOT NULL REFERENCES tw_receipts(id) ON DELETE CASCADE,
  goods_id      INTEGER NOT NULL REFERENCES tw_goods(id),
  expected_qty  INTEGER NOT NULL CHECK (expected_qty > 0),
  received_qty  INTEGER NOT NULL DEFAULT 0 CHECK (received_qty >= 0),
  rejected_qty  INTEGER NOT NULL DEFAULT 0 CHECK (rejected_qty >= 0 AND rejected_qty <= received_qty),
  lot_id        INTEGER REFERENCES tw_lots(id),
  qc_status     TEXT NOT NULL DEFAULT 'pending' CHECK (qc_status IN ('pending','passed','partial','failed')),
  qc_note       TEXT,
  qc_by         INTEGER REFERENCES users(id)
);
CREATE INDEX idx_tw_receipt_lines ON tw_receipt_lines(receipt_id);

CREATE TABLE tw_putaway_tasks (
  id            INTEGER PRIMARY KEY,
  receipt_line_id INTEGER NOT NULL REFERENCES tw_receipt_lines(id) ON DELETE CASCADE,
  lot_id        INTEGER NOT NULL REFERENCES tw_lots(id),
  from_location_id INTEGER NOT NULL REFERENCES tw_locations(id),
  to_location_id INTEGER NOT NULL REFERENCES tw_locations(id),
  qty           INTEGER NOT NULL CHECK (qty > 0),
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','done')),
  done_by       INTEGER REFERENCES users(id),
  done_at       TEXT
);
CREATE INDEX idx_tw_putaway_open ON tw_putaway_tasks(status, to_location_id);

-- ───────────────────────── Inventory ─────────────────────────
-- Current balance per lot and location. Only services/inventory.js writes it, together with a ledger row.
CREATE TABLE tw_stock (
  lot_id        INTEGER NOT NULL REFERENCES tw_lots(id),
  location_id   INTEGER NOT NULL REFERENCES tw_locations(id),
  qty           INTEGER NOT NULL CHECK (qty >= 0),
  reserved      INTEGER NOT NULL DEFAULT 0 CHECK (reserved >= 0 AND reserved <= qty),
  PRIMARY KEY (lot_id, location_id)
) WITHOUT ROWID;
CREATE INDEX idx_tw_stock_location ON tw_stock(location_id);

-- Append-only history. The balance of any lot and location is the sum of its ledger rows.
CREATE TABLE tw_stock_ledger (
  id            INTEGER PRIMARY KEY,
  lot_id        INTEGER NOT NULL REFERENCES tw_lots(id),
  location_id   INTEGER NOT NULL REFERENCES tw_locations(id),
  delta         INTEGER NOT NULL CHECK (delta <> 0),
  reason        TEXT NOT NULL CHECK (reason IN ('receive','quarantine','release','putaway','transfer','pick','dispatch','adjust','stocktake','scrap')),
  ref           TEXT,                           -- document that caused the movement: GRN-…, DO-…, ST-…
  note          TEXT,
  actor_id      INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tw_ledger_lot ON tw_stock_ledger(lot_id, location_id);
CREATE INDEX idx_tw_ledger_day ON tw_stock_ledger(created_at, reason);

CREATE TRIGGER tw_ledger_no_update BEFORE UPDATE ON tw_stock_ledger
BEGIN SELECT RAISE(ABORT, 'The stock ledger is append-only.'); END;
-- Only the demo-data reset may clear the ledger; it raises this flag first.
CREATE TRIGGER tw_ledger_no_delete BEFORE DELETE ON tw_stock_ledger
WHEN NOT EXISTS (SELECT 1 FROM tw_settings WHERE key = 'demo_reset' AND value = '1')
BEGIN SELECT RAISE(ABORT, 'The stock ledger is append-only.'); END;

CREATE TABLE tw_stocktakes (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- ST-000001
  zone          TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'counting' CHECK (status IN ('counting','review','posted','cancelled')),
  created_by    INTEGER REFERENCES users(id),
  approved_by   INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  posted_at     TEXT
);

CREATE TABLE tw_stocktake_lines (
  id            INTEGER PRIMARY KEY,
  stocktake_id  INTEGER NOT NULL REFERENCES tw_stocktakes(id) ON DELETE CASCADE,
  lot_id        INTEGER NOT NULL REFERENCES tw_lots(id),
  location_id   INTEGER NOT NULL REFERENCES tw_locations(id),
  system_qty    INTEGER NOT NULL,
  counted_qty   INTEGER CHECK (counted_qty >= 0),
  counted_by    INTEGER REFERENCES users(id),
  UNIQUE (stocktake_id, lot_id, location_id)
);

-- ───────────────────────── Outbound ─────────────────────────
CREATE TABLE tw_waves (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- WV-000001
  status        TEXT NOT NULL DEFAULT 'picking' CHECK (status IN ('picking','done')),
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  finished_at   TEXT
);

CREATE TABLE tw_shipments (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- TS-000001
  tracking_no   TEXT NOT NULL UNIQUE,           -- public tracking number
  carrier_id    INTEGER NOT NULL REFERENCES tw_partners(id),
  vehicle_ref   TEXT,
  driver_id     INTEGER REFERENCES users(id),
  origin_city   TEXT NOT NULL,
  dest_city     TEXT NOT NULL,
  route         TEXT NOT NULL,                  -- JSON [[lat,lng,label],...]
  route_km      REAL NOT NULL,
  status        TEXT NOT NULL DEFAULT 'loading' CHECK (status IN ('loading','in_transit','out_for_delivery','delivered','exception')),
  dispatched_at TEXT,
  eta           TEXT,
  delivered_at  TEXT,
  received_by   TEXT,                           -- proof of delivery
  pod_url       TEXT,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tw_shipments_status ON tw_shipments(status);

CREATE TABLE tw_outbound_orders (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- DO-000001
  customer_id   INTEGER NOT NULL REFERENCES tw_partners(id),
  dest_city     TEXT NOT NULL,
  dest_address  TEXT,
  receipt_id    INTEGER REFERENCES tw_receipts(id),        -- onward delivery of transit goods: only their own lots are picked
  priority      INTEGER NOT NULL DEFAULT 2 CHECK (priority BETWEEN 1 AND 3),   -- 1 urgent
  due_on        TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new','allocated','picking','picked','packed','shipped','delivered','cancelled')),
  wave_id       INTEGER REFERENCES tw_waves(id),
  shipment_id   INTEGER REFERENCES tw_shipments(id),
  created_by    INTEGER REFERENCES users(id),
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_tw_outbound_status ON tw_outbound_orders(status);

CREATE TABLE tw_outbound_lines (
  id            INTEGER PRIMARY KEY,
  order_id      INTEGER NOT NULL REFERENCES tw_outbound_orders(id) ON DELETE CASCADE,
  goods_id      INTEGER NOT NULL REFERENCES tw_goods(id),
  qty           INTEGER NOT NULL CHECK (qty > 0),
  UNIQUE (order_id, goods_id)
);

-- One row per lot and shelf an order takes goods from: the reservation first, then the pick task.
CREATE TABLE tw_pick_tasks (
  id            INTEGER PRIMARY KEY,
  order_line_id INTEGER NOT NULL REFERENCES tw_outbound_lines(id) ON DELETE CASCADE,
  lot_id        INTEGER NOT NULL REFERENCES tw_lots(id),
  location_id   INTEGER NOT NULL REFERENCES tw_locations(id),
  qty           INTEGER NOT NULL CHECK (qty > 0),
  status        TEXT NOT NULL DEFAULT 'reserved' CHECK (status IN ('reserved','picked')),
  picked_by     INTEGER REFERENCES users(id),
  picked_at     TEXT
);
CREATE INDEX idx_tw_pick_line ON tw_pick_tasks(order_line_id);

CREATE TABLE tw_packages (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- PKG-000001-1
  order_id      INTEGER NOT NULL REFERENCES tw_outbound_orders(id) ON DELETE CASCADE,
  units         INTEGER NOT NULL CHECK (units > 0),
  kg            REAL NOT NULL,
  packed_by     INTEGER REFERENCES users(id),
  packed_at     TEXT NOT NULL
);

-- ───────────────────────── Shipment tracking ─────────────────────────
CREATE TABLE tw_tracking_events (
  id            INTEGER PRIMARY KEY,
  shipment_id   INTEGER NOT NULL REFERENCES tw_shipments(id) ON DELETE CASCADE,
  source        TEXT NOT NULL CHECK (source IN ('warehouse','gps','carrier')),
  status        TEXT NOT NULL,
  place         TEXT,
  lat           REAL,
  lng           REAL,
  note          TEXT,
  external_id   TEXT,                           -- carrier's event id: the same event is stored once
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (shipment_id, external_id)
);

-- ───────────────────────── Equipment maintenance ─────────────────────────
CREATE TABLE tw_equipment (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- FL-01
  name          TEXT NOT NULL,
  kind          TEXT NOT NULL CHECK (kind IN ('forklift','conveyor','scanner','dock_door','cold_unit','scale')),
  location      TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'working' CHECK (status IN ('working','needs_service','down')),
  service_every_days INTEGER NOT NULL CHECK (service_every_days > 0),
  last_service_on TEXT NOT NULL
);

CREATE TABLE tw_work_orders (
  id            INTEGER PRIMARY KEY,
  code          TEXT NOT NULL UNIQUE,           -- WO-000001
  equipment_id  INTEGER NOT NULL REFERENCES tw_equipment(id),
  kind          TEXT NOT NULL CHECK (kind IN ('preventive','repair')),
  problem       TEXT NOT NULL,
  status        TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','in_progress','done')),
  opened_by     INTEGER REFERENCES users(id),
  assigned_to   INTEGER REFERENCES tw_employees(id),
  opened_at     TEXT NOT NULL DEFAULT (datetime('now')),
  closed_at     TEXT,
  resolution    TEXT
);

-- Stock summary per product, used by the inventory screen, replenishment and reports
CREATE VIEW tw_v_stock AS
SELECT g.id goods_id, g.sku, g.name, g.category, g.unit, g.storage_class, g.reorder_point, g.reorder_qty,
       COALESCE(SUM(s.qty), 0) on_hand,
       COALESCE(SUM(s.reserved), 0) reserved,
       COALESCE(SUM(CASE WHEN l.kind = 'quarantine' THEN s.qty ELSE 0 END), 0) quarantined,
       COALESCE(SUM(CASE WHEN t.transit_receipt_id IS NOT NULL THEN s.qty ELSE 0 END), 0) in_transit,
       COALESCE(SUM(CASE WHEN l.kind = 'storage' AND t.transit_receipt_id IS NULL THEN s.qty - s.reserved ELSE 0 END), 0) available
FROM tw_goods g
LEFT JOIN tw_lots t ON t.goods_id = g.id
LEFT JOIN tw_stock s ON s.lot_id = t.id
LEFT JOIN tw_locations l ON l.id = s.location_id
GROUP BY g.id;
