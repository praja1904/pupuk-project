CREATE TABLE IF NOT EXISTS _bootstrap (
  id SERIAL PRIMARY KEY,
  note TEXT
);
INSERT INTO _bootstrap (note) VALUES ('init.sql loaded');

CREATE TABLE IF NOT EXISTS sales_transactions (
  id SERIAL PRIMARY KEY,
  transaction_id VARCHAR(64) NOT NULL UNIQUE,
  kiosk_id VARCHAR(64) NOT NULL,
  item VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price INTEGER,
  total_amount BIGINT,
  sales_instance VARCHAR(128) NOT NULL,
  allocation_instance VARCHAR(128),
  inventory_instance VARCHAR(128),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS farmer_id VARCHAR(32);

CREATE TABLE IF NOT EXISTS inventory_reservations (
  id SERIAL PRIMARY KEY,
  kiosk_id VARCHAR(64) NOT NULL,
  item VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  inventory_instance VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS allocation_records (
  id SERIAL PRIMARY KEY,
  kiosk_id VARCHAR(64) NOT NULL,
  item VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  allocation_instance VARCHAR(128) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  username VARCHAR(50) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  role VARCHAR(20) NOT NULL DEFAULT 'admin',
  kiosk_code VARCHAR(32)
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS kiosk_code VARCHAR(32);

INSERT INTO users (username, password, role, kiosk_code)
VALUES
  ('admin', 'admin123', 'admin', NULL),
  ('gudang', 'gudang123', 'warehouse', NULL),
  ('kios', 'kios123', 'kiosk', 'KIOSK-01'),
  ('superadmin', 'superadmin123', 'super_admin', NULL)
ON CONFLICT (username) DO UPDATE
SET role = EXCLUDED.role,
    kiosk_code = EXCLUDED.kiosk_code;

CREATE TABLE IF NOT EXISTS app_distributors (
  id SERIAL PRIMARY KEY,
  code VARCHAR(32) UNIQUE NOT NULL,
  name VARCHAR(128) NOT NULL,
  contact VARCHAR(64),
  address TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS app_warehouses (
  id SERIAL PRIMARY KEY,
  code VARCHAR(32) UNIQUE NOT NULL,
  name VARCHAR(128) NOT NULL,
  address TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS app_kiosks (
  id SERIAL PRIMARY KEY,
  code VARCHAR(32) UNIQUE NOT NULL,
  name VARCHAR(128) NOT NULL,
  address TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS app_farmers (
  id SERIAL PRIMARY KEY,
  code VARCHAR(32) UNIQUE NOT NULL,
  name VARCHAR(128) NOT NULL,
  phone VARCHAR(32),
  address TEXT,
  active BOOLEAN NOT NULL DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS app_fertilizers (
  id SERIAL PRIMARY KEY,
  code VARCHAR(32) UNIQUE NOT NULL,
  name VARCHAR(128) UNIQUE NOT NULL,
  price_per_kg INTEGER NOT NULL DEFAULT 0 CHECK (price_per_kg >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE
);
ALTER TABLE app_fertilizers ADD COLUMN IF NOT EXISTS price_per_kg INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS unit_price INTEGER;
ALTER TABLE sales_transactions ADD COLUMN IF NOT EXISTS total_amount BIGINT;

CREATE TABLE IF NOT EXISTS app_stock (
  id SERIAL PRIMARY KEY,
  location_type VARCHAR(16) NOT NULL,
  location_code VARCHAR(32) NOT NULL,
  fertilizer VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(location_type, location_code, fertilizer)
);

CREATE TABLE IF NOT EXISTS app_receipts (
  id SERIAL PRIMARY KEY,
  receipt_code VARCHAR(64) UNIQUE NOT NULL,
  distributor_code VARCHAR(32) NOT NULL,
  warehouse_code VARCHAR(32) NOT NULL,
  fertilizer VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  received_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS app_allocations (
  id SERIAL PRIMARY KEY,
  allocation_code VARCHAR(64) UNIQUE NOT NULL,
  kiosk_code VARCHAR(32) NOT NULL,
  fertilizer VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  sales_quota INTEGER NOT NULL CHECK (sales_quota > 0),
  received_quantity INTEGER NOT NULL DEFAULT 0 CHECK (received_quantity >= 0),
  used_quantity INTEGER NOT NULL DEFAULT 0 CHECK (used_quantity >= 0),
  valid_from DATE NOT NULL DEFAULT CURRENT_DATE,
  valid_to DATE NOT NULL DEFAULT (CURRENT_DATE + 30),
  status VARCHAR(16) NOT NULL DEFAULT 'active'
);
ALTER TABLE app_allocations
  ADD COLUMN IF NOT EXISTS received_quantity INTEGER NOT NULL DEFAULT 0
  CHECK (received_quantity >= 0);
ALTER TABLE app_allocations
  ADD COLUMN IF NOT EXISTS sales_quota INTEGER CHECK (sales_quota > 0);
UPDATE app_allocations SET sales_quota=quantity WHERE sales_quota IS NULL;
ALTER TABLE app_allocations ALTER COLUMN sales_quota SET NOT NULL;

CREATE TABLE IF NOT EXISTS app_movements (
  id SERIAL PRIMARY KEY,
  movement_code VARCHAR(64) UNIQUE NOT NULL,
  from_location_type VARCHAR(16) NOT NULL,
  from_location_code VARCHAR(32) NOT NULL,
  to_location_type VARCHAR(16) NOT NULL,
  to_location_code VARCHAR(32) NOT NULL,
  fertilizer VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  moved_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS app_inventory_operations (
  operation_id VARCHAR(128) PRIMARY KEY,
  location_type VARCHAR(16) NOT NULL,
  location_code VARCHAR(32) NOT NULL,
  fertilizer VARCHAR(128) NOT NULL,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status VARCHAR(16) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS app_allocation_operations (
  operation_id VARCHAR(128) PRIMARY KEY,
  allocation_id INTEGER REFERENCES app_allocations(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  status VARCHAR(16) NOT NULL,
  operation_type VARCHAR(16) NOT NULL DEFAULT 'sale',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
ALTER TABLE app_allocation_operations ALTER COLUMN allocation_id DROP NOT NULL;
ALTER TABLE app_allocation_operations
  ADD COLUMN IF NOT EXISTS operation_type VARCHAR(16) NOT NULL DEFAULT 'sale';

CREATE TABLE IF NOT EXISTS report_events (
  event_id VARCHAR(128) PRIMARY KEY,
  event_type VARCHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  occurred_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS app_domain_outbox (
  event_id VARCHAR(128) PRIMARY KEY,
  event_type VARCHAR(64) NOT NULL,
  payload JSONB NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  published_at TIMESTAMP
);

INSERT INTO app_fertilizers(code, name, price_per_kg) VALUES
  ('UREA', 'Pupuk Urea', 2500),
  ('NPK', 'Pupuk NPK', 3500),
  ('ORGANIK', 'Pupuk Organik', 2000)
ON CONFLICT (code) DO UPDATE
SET price_per_kg = CASE
  WHEN app_fertilizers.price_per_kg = 0 THEN EXCLUDED.price_per_kg
  ELSE app_fertilizers.price_per_kg
END;

INSERT INTO app_distributors(code,name,contact,address) VALUES
  ('DIST-01','PT Pupuk Nusantara','021-5551000','Jakarta')
ON CONFLICT(code) DO NOTHING;
INSERT INTO app_distributors(code,name,contact,address) VALUES
  ('DIST-02','CV Tani Sejahtera','022-5551002','Bandung, Jawa Barat'),
  ('DIST-03','PT Agro Pangan Mandiri','031-5551003','Surabaya, Jawa Timur'),
  ('DIST-04','Koperasi Pupuk Bersama','0274-5551004','Yogyakarta')
ON CONFLICT(code) DO NOTHING;
INSERT INTO app_warehouses(code,name,address) VALUES
  ('GDG-01','Gudang Pusat Utama','Jawa Barat')
ON CONFLICT(code) DO NOTHING;
INSERT INTO app_warehouses(code,name,address) VALUES
  ('GDG-02','Gudang Regional Bandung','Bandung, Jawa Barat'),
  ('GDG-03','Gudang Regional Surabaya','Surabaya, Jawa Timur'),
  ('GDG-04','Gudang Regional Yogyakarta','Yogyakarta')
ON CONFLICT(code) DO NOTHING;
INSERT INTO app_kiosks(code,name,address) VALUES
  ('KIOSK-01','Kios Tani Makmur','Kabupaten A')
ON CONFLICT(code) DO NOTHING;
INSERT INTO app_kiosks(code,name,address) VALUES
  ('KIOSK-02','Kios Subur Jaya','Bandung, Jawa Barat'),
  ('KIOSK-03','Kios Sumber Rejeki','Surabaya, Jawa Timur'),
  ('KIOSK-04','Kios Tunas Tani','Yogyakarta')
ON CONFLICT(code) DO NOTHING;
INSERT INTO app_farmers(code,name,phone,address) VALUES
  ('PETANI-01','Budi Santoso','081200000001','Desa Maju')
ON CONFLICT(code) DO NOTHING;
INSERT INTO app_farmers(code,name,phone,address) VALUES
  ('PETANI-02','Siti Rahayu','081200000002','Bandung, Jawa Barat'),
  ('PETANI-03','Agus Setiawan','081200000003','Surabaya, Jawa Timur'),
  ('PETANI-04','Dewi Lestari','081200000004','Yogyakarta')
ON CONFLICT(code) DO NOTHING;
INSERT INTO app_receipts(receipt_code,distributor_code,warehouse_code,fertilizer,quantity)
VALUES ('RCV-DEMO-01','DIST-01','GDG-01','Pupuk Urea',248),
       ('RCV-DEMO-02','DIST-01','GDG-01','Pupuk NPK',186),
       ('RCV-DEMO-03','DIST-01','GDG-01','Pupuk Organik',320)
ON CONFLICT(receipt_code) DO NOTHING;
INSERT INTO app_stock(location_type,location_code,fertilizer,quantity) VALUES
  ('warehouse','GDG-01','Pupuk Urea',248),
  ('warehouse','GDG-01','Pupuk NPK',186),
  ('warehouse','GDG-01','Pupuk Organik',320)
ON CONFLICT(location_type,location_code,fertilizer) DO NOTHING;
INSERT INTO app_allocations(allocation_code,kiosk_code,fertilizer,quantity,sales_quota) VALUES
  ('ALLOC-DEMO-01','KIOSK-01','Pupuk Urea',500,500),
  ('ALLOC-DEMO-02','KIOSK-01','Pupuk NPK',300,300),
  ('ALLOC-DEMO-03','KIOSK-01','Pupuk Organik',400,400)
ON CONFLICT(allocation_code) DO NOTHING;

INSERT INTO app_domain_outbox(event_id,event_type,payload,created_at)
SELECT 'sale-' || transaction_id, 'sales.completed',
       jsonb_build_object(
         'transactionId', transaction_id,
         'kioskId', kiosk_id,
         'farmerId', farmer_id,
         'item', item,
         'quantity', quantity,
         'unitPrice', unit_price,
         'totalAmount', total_amount,
         'salesInstance', sales_instance
       ),
       created_at
FROM sales_transactions
ON CONFLICT(event_id) DO NOTHING;

INSERT INTO app_domain_outbox(event_id,event_type,payload,created_at)
SELECT receipt_code, 'inventory.received',
       jsonb_build_object(
         'receiptCode', receipt_code,
         'distributorCode', distributor_code,
         'warehouseCode', warehouse_code,
         'fertilizer', fertilizer,
         'quantity', quantity
       ),
       received_at
FROM app_receipts
ON CONFLICT(event_id) DO NOTHING;

INSERT INTO app_domain_outbox(event_id,event_type,payload,created_at)
SELECT movement_code, 'inventory.moved',
       jsonb_build_object(
         'movementCode', movement_code,
         'fromType', from_location_type,
         'fromCode', from_location_code,
         'toType', to_location_type,
         'toCode', to_location_code,
         'fertilizer', fertilizer,
         'quantity', quantity
       ),
       moved_at
FROM app_movements
ON CONFLICT(event_id) DO NOTHING;

INSERT INTO app_domain_outbox(event_id,event_type,payload,created_at)
SELECT allocation_code, 'allocation.created',
       jsonb_build_object(
         'allocationCode', allocation_code,
         'kioskCode', kiosk_code,
         'fertilizer', fertilizer,
         'quantity', quantity,
         'salesQuota', sales_quota
       ),
       valid_from::timestamp
FROM app_allocations
ON CONFLICT(event_id) DO NOTHING;

INSERT INTO app_domain_outbox(event_id,event_type,payload,created_at)
SELECT 'allocation-consumed-' || operation.operation_id, 'allocation.consumed',
       jsonb_build_object(
         'operationId', operation.operation_id,
         'kioskCode', allocation.kiosk_code,
         'fertilizer', allocation.fertilizer,
         'quantity', operation.quantity
       ),
       operation.created_at
FROM app_allocation_operations AS operation
JOIN app_allocations AS allocation ON allocation.id = operation.allocation_id
ON CONFLICT(event_id) DO NOTHING;
