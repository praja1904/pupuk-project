-- 1. TABEL MASTER
CREATE TABLE distributors (id SERIAL PRIMARY KEY, name VARCHAR(100) NOT NULL, contact VARCHAR(50));
CREATE TABLE warehouses (id SERIAL PRIMARY KEY, distributor_id INT REFERENCES distributors(id), name VARCHAR(100) NOT NULL, location VARCHAR(255));
CREATE TABLE kiosks (id SERIAL PRIMARY KEY, warehouse_id INT REFERENCES warehouses(id), name VARCHAR(100) NOT NULL, owner VARCHAR(100));
CREATE TABLE farmers (id SERIAL PRIMARY KEY, kios_id INT REFERENCES kiosks(id), name VARCHAR(100) NOT NULL, nik VARCHAR(20) UNIQUE NOT NULL, address TEXT);
CREATE TABLE fertilizer_types (id SERIAL PRIMARY KEY, name VARCHAR(50) NOT NULL, unit VARCHAR(10) DEFAULT 'kg', base_price DECIMAL(10,2) NOT NULL);

-- 2. TABEL TRANSAKSI & STOK
CREATE TABLE stocks (id SERIAL PRIMARY KEY, location_type VARCHAR(20) NOT NULL CHECK (location_type IN ('warehouse', 'kios')), location_id INT NOT NULL, fertilizer_type_id INT REFERENCES fertilizer_types(id), quantity DECIMAL(10,2) NOT NULL DEFAULT 0, version INT DEFAULT 1, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE(location_type, location_id, fertilizer_type_id));
CREATE TABLE allocations (id SERIAL PRIMARY KEY, kios_id INT REFERENCES kiosks(id), fertilizer_type_id INT REFERENCES fertilizer_types(id), quota DECIMAL(10,2) NOT NULL, used_quota DECIMAL(10,2) NOT NULL DEFAULT 0, period_start DATE NOT NULL, period_end DATE NOT NULL, UNIQUE(kios_id, fertilizer_type_id, period_start));
CREATE TABLE sales (id SERIAL PRIMARY KEY, kios_id INT REFERENCES kiosks(id), farmer_id INT REFERENCES farmers(id), fertilizer_type_id INT REFERENCES fertilizer_types(id), quantity DECIMAL(10,2) NOT NULL, total_price DECIMAL(12,2) NOT NULL, status VARCHAR(20) DEFAULT 'completed', created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP);
CREATE TABLE sales_reports (id SERIAL PRIMARY KEY, report_date DATE NOT NULL, kios_id INT REFERENCES kiosks(id), fertilizer_type_id INT REFERENCES fertilizer_types(id), total_quantity DECIMAL(10,2) DEFAULT 0, total_transactions INT DEFAULT 0, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP, UNIQUE(report_date, kios_id, fertilizer_type_id));

-- 3. SEED DATA
INSERT INTO distributors (name, contact) VALUES ('PT Pupuk Indonesia', '08123456789'), ('CV Tani Makmur', '08987654321');
INSERT INTO warehouses (distributor_id, name, location) VALUES (1, 'Gudang Pusat Jember', 'Jember'), (2, 'Gudang Cabang Bondowoso', 'Bondowoso');
INSERT INTO kiosks (warehouse_id, name, owner) VALUES (1, 'Kios Tani Subur', 'Pak Budi'), (1, 'Kios Makmur Jaya', 'Bu Siti'), (2, 'Kios Harapan', 'Pak Andi');
INSERT INTO fertilizer_types (name, unit, base_price) VALUES ('Urea', 'kg', 2500), ('NPK Phonska', 'kg', 3000), ('ZA', 'kg', 1800), ('SP-36', 'kg', 2800);
INSERT INTO farmers (kios_id, name, nik, address) VALUES (1, 'Pak Slamet', '3509012345670001', 'Desa Sukamaju'), (1, 'Bu Rina', '3509012345670002', 'Desa Sukamaju'), (2, 'Pak Joko', '3509012345670003', 'Desa Makmur'), (3, 'Pak Anton', '3509012345670004', 'Desa Harapan');

INSERT INTO stocks (location_type, location_id, fertilizer_type_id, quantity) VALUES 
('kios', 1, 1, 100), ('kios', 1, 2, 50), ('kios', 2, 1, 200), 
('warehouse', 1, 1, 1000), ('warehouse', 1, 2, 800), ('warehouse', 1, 3, 500), ('warehouse', 1, 4, 500);

INSERT INTO allocations (kios_id, fertilizer_type_id, quota, used_quota, period_start, period_end) VALUES 
(1, 1, 500, 0, CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days'),
(1, 2, 200, 0, CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days'),
(2, 1, 1000, 0, CURRENT_DATE, CURRENT_DATE + INTERVAL '30 days');

