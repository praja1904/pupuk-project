const express = require('express');
const { Pool } = require('pg');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const app = express();
app.use(cors());
app.use(express.json());
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET wajib dikonfigurasi.');

app.use((req, res, next) => {
  const authorization = req.headers.authorization || '';
  const [scheme, token] = authorization.split(' ');
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ error: 'Autentikasi diperlukan.' });
  }
  try {
    req.user = jwt.verify(token, JWT_SECRET);
    next();
  } catch (err) {
    res.status(401).json({ error: 'Sesi tidak valid atau telah berakhir.' });
  }
});

// A3: Ambil daftar gudang dan kios
app.get('/master-data', async (req, res) => {
  try {
    const warehouses = await pool.query('SELECT id, name FROM warehouses');
    const kiosks = await pool.query('SELECT id, name FROM kiosks');
    const fertilizers = await pool.query('SELECT id, name, unit, base_price FROM fertilizer_types ORDER BY id');
    res.json({ warehouses: warehouses.rows, kiosks: kiosks.rows, fertilizers: fertilizers.rows });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// A1: Penerimaan Barang (Distributor ke Gudang)
app.post('/receive', async (req, res) => {
  const warehouseId = Number(req.body.warehouse_id);
  const fertilizerTypeId = Number(req.body.fertilizer_type_id);
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(warehouseId) || warehouseId <= 0 ||
      !Number.isInteger(fertilizerTypeId) || fertilizerTypeId <= 0 ||
      !Number.isFinite(quantity) || quantity <= 0) {
    return res.status(400).json({ error: 'Gudang, jenis pupuk, dan jumlah harus valid.' });
  }

  try {
    const warehouse = await pool.query('SELECT id FROM warehouses WHERE id = $1', [warehouseId]);
    const fertilizer = await pool.query('SELECT id FROM fertilizer_types WHERE id = $1', [fertilizerTypeId]);
    if (warehouse.rowCount === 0 || fertilizer.rowCount === 0) {
      return res.status(404).json({ error: 'Gudang atau jenis pupuk tidak ditemukan.' });
    }

    await pool.query(`
      INSERT INTO stocks (location_type, location_id, fertilizer_type_id, quantity)
      VALUES ('warehouse', $1, $2, $3)
      ON CONFLICT (location_type, location_id, fertilizer_type_id)
      DO UPDATE SET quantity = stocks.quantity + EXCLUDED.quantity, updated_at = NOW()
    `, [warehouseId, fertilizerTypeId, quantity]);
    res.json({ success: true, message: 'Penerimaan barang berhasil' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

// A2: Lihat dan Update Alokasi
app.get('/allocations', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT a.id, a.kios_id, k.name AS kios_name, a.fertilizer_type_id, f.name AS fertilizer_name, a.quota, a.used_quota
      FROM allocations a
      JOIN kiosks k ON a.kios_id = k.id
      JOIN fertilizer_types f ON a.fertilizer_type_id = f.id
    `);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.put('/allocations/:id', async (req, res) => {
  const allocationId = Number(req.params.id);
  const quota = Number(req.body.quota);
  if (!Number.isInteger(allocationId) || allocationId <= 0 || !Number.isFinite(quota) || quota < 0) {
    return res.status(400).json({ error: 'ID alokasi dan kuota harus valid.' });
  }

  try {
    const result = await pool.query(
      'UPDATE allocations SET quota = $1 WHERE id = $2 AND used_quota <= $1',
      [quota, allocationId]
    );
    if (result.rowCount === 0) {
      const allocation = await pool.query('SELECT id FROM allocations WHERE id = $1', [allocationId]);
      return res.status(allocation.rowCount === 0 ? 404 : 400).json({
        error: allocation.rowCount === 0
          ? 'Alokasi tidak ditemukan.'
          : 'Kuota tidak boleh lebih kecil dari kuota yang sudah terpakai.'
      });
    }
    res.json({ success: true, message: 'Kuota diupdate' });
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/stocks', async (req, res) => {
  try {
    const result = await pool.query(`
      SELECT s.id, s.location_type, s.location_id, s.fertilizer_type_id,
        CASE WHEN s.location_type = 'kios' THEN k.name ELSE w.name END AS location_name,
        f.name AS fertilizer_name, f.unit, s.quantity, s.updated_at
      FROM stocks s 
      JOIN fertilizer_types f ON s.fertilizer_type_id = f.id
      LEFT JOIN kiosks k ON s.location_type = 'kios' AND s.location_id = k.id
      LEFT JOIN warehouses w ON s.location_type = 'warehouse' AND s.location_id = w.id
      ORDER BY s.location_type, s.location_id
    `);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.get('/farmers', async (req, res) => {
  try {
    const result = await pool.query(`SELECT * FROM farmers ORDER BY id`);
    res.json(result.rows);
  } catch (err) { res.status(500).json({ error: err.message }); }
});

app.post('/farmers', async (req, res) => {
  const name = typeof req.body.name === 'string' ? req.body.name.trim() : '';
  const nik = typeof req.body.nik === 'string' ? req.body.nik.trim() : '';
  const address = typeof req.body.address === 'string' ? req.body.address.trim() : '';
  const kiosId = Number(req.body.kios_id);
  if (!name || !/^\d{16}$/.test(nik) || !address || !Number.isInteger(kiosId) || kiosId <= 0) {
    return res.status(400).json({ error: 'Nama, NIK 16 digit, alamat, dan kios wajib diisi dengan benar.' });
  }

  try {
    const result = await pool.query(
      `INSERT INTO farmers (name, nik, address, kios_id) VALUES ($1, $2, $3, $4) RETURNING *`,
      [name, nik, address, kiosId]
    );
    res.json(result.rows[0]);
  } catch (err) {
    if (err.code === '23505') return res.status(409).json({ error: 'NIK sudah terdaftar.' });
    if (err.code === '23503') return res.status(400).json({ error: 'Kios tidak ditemukan.' });
    res.status(500).json({ error: err.message });
  }
});

app.post('/restock', async (req, res) => {
  const warehouseId = Number(req.body.warehouse_id);
  const kiosId = Number(req.body.kios_id);
  const fertilizerTypeId = Number(req.body.fertilizer_type_id);
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(warehouseId) || warehouseId <= 0 ||
      !Number.isInteger(kiosId) || kiosId <= 0 ||
      !Number.isInteger(fertilizerTypeId) || fertilizerTypeId <= 0 ||
      !Number.isFinite(quantity) || quantity <= 0) {
    return res.status(400).json({ error: 'Gudang, kios, jenis pupuk, dan jumlah harus valid.' });
  }

  let client;
  let transactionStarted = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;
    const warehouseStock = await client.query(`
      SELECT id, quantity FROM stocks
      WHERE location_type = 'warehouse' AND location_id = $1 AND fertilizer_type_id = $2
      FOR UPDATE
    `, [warehouseId, fertilizerTypeId]);
    if (warehouseStock.rowCount === 0) {
      throw Object.assign(new Error('Stok pupuk tidak ditemukan di gudang.'), { statusCode: 400 });
    }
    if (Number(warehouseStock.rows[0].quantity) < quantity) {
      throw Object.assign(new Error('Stok gudang tidak mencukupi.'), { statusCode: 400 });
    }

    const kios = await client.query('SELECT id FROM kiosks WHERE id = $1', [kiosId]);
    if (kios.rowCount === 0) throw Object.assign(new Error('Kios tidak ditemukan.'), { statusCode: 400 });

    await client.query(
      'UPDATE stocks SET quantity = quantity - $1, updated_at = NOW() WHERE id = $2',
      [quantity, warehouseStock.rows[0].id]
    );
    await client.query(`
      INSERT INTO stocks (location_type, location_id, fertilizer_type_id, quantity)
      VALUES ('kios', $1, $2, $3)
      ON CONFLICT (location_type, location_id, fertilizer_type_id)
      DO UPDATE SET quantity = stocks.quantity + EXCLUDED.quantity, updated_at = NOW()
    `, [kiosId, fertilizerTypeId, quantity]);
    await client.query('COMMIT');
    transactionStarted = false;
    res.json({ success: true, message: 'Restock berhasil' });
  } catch (err) {
    if (client && transactionStarted) await client.query('ROLLBACK');
    res.status(err.statusCode || 500).json({ error: err.message });
  } finally {
    if (client) client.release();
  }
});

app.listen(process.env.PORT || 3001, () => console.log('Inventory Service UP'));
