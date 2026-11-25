const express = require('express');
const { Pool } = require('pg');
const amqp = require('amqplib');
const cors = require('cors');
const jwt = require('jsonwebtoken');

const app = express();
app.use(cors());
app.use(express.json());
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

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
let channel, connection;

async function connectRabbitMQ() {
  try {
    connection = await amqp.connect(process.env.RABBITMQ_URL);
    channel = await connection.createChannel();
    await channel.assertExchange('sales_exchange', 'topic', { durable: true });
    console.log('Terhubung ke RabbitMQ');
  } catch (error) {
    console.error('Gagal konek RabbitMQ:', error.message);
    setTimeout(connectRabbitMQ, 5000);
  }
}
connectRabbitMQ();

app.post('/sales', async (req, res) => {
  const kiosId = Number(req.body.kios_id);
  const farmerId = Number(req.body.farmer_id);
  const fertilizerTypeId = Number(req.body.fertilizer_type_id);
  const quantity = Number(req.body.quantity);
  if (!Number.isInteger(kiosId) || kiosId <= 0 ||
      !Number.isInteger(farmerId) || farmerId <= 0 ||
      !Number.isInteger(fertilizerTypeId) || fertilizerTypeId <= 0 ||
      !Number.isFinite(quantity) || quantity <= 0) {
    return res.status(400).json({ success: false, error: 'Kios, petani, jenis pupuk, dan jumlah harus valid.' });
  }

  let client;
  let transactionStarted = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transactionStarted = true;

    const allocationRes = await client.query(`
      SELECT id, quota, used_quota FROM allocations
      WHERE kios_id = $1 AND fertilizer_type_id = $2
        AND period_start <= CURRENT_DATE AND period_end >= CURRENT_DATE
      ORDER BY period_start DESC
      LIMIT 1
      FOR UPDATE
    `, [kiosId, fertilizerTypeId]);
    if (allocationRes.rowCount === 0) throw Object.assign(new Error('Alokasi tidak ditemukan untuk kios ini.'), { statusCode: 400 });
    const allocation = allocationRes.rows[0];
    if (Number(allocation.used_quota) + quantity > Number(allocation.quota)) {
      throw Object.assign(new Error('Kuota tidak mencukupi.'), { statusCode: 400 });
    }

    const farmerRes = await client.query('SELECT id FROM farmers WHERE id = $1 AND kios_id = $2', [farmerId, kiosId]);
    if (farmerRes.rowCount === 0) throw Object.assign(new Error('Petani tidak terdaftar pada kios yang dipilih.'), { statusCode: 400 });

    const stockRes = await client.query(
      `SELECT id, quantity FROM stocks WHERE location_type = 'kios' AND location_id = $1 AND fertilizer_type_id = $2 FOR UPDATE`,
      [kiosId, fertilizerTypeId]
    );
    if (stockRes.rowCount === 0) throw Object.assign(new Error('Stok tidak ditemukan.'), { statusCode: 400 });
    const stock = stockRes.rows[0];
    if (parseFloat(stock.quantity) < quantity) throw Object.assign(new Error('Stok fisik tidak mencukupi.'), { statusCode: 400 });

    await client.query('UPDATE allocations SET used_quota = used_quota + $1 WHERE id = $2', [quantity, allocation.id]);
    await client.query(
      `UPDATE stocks SET quantity = quantity - $1, version = version + 1, updated_at = NOW() WHERE id = $2`,
      [quantity, stock.id]
    );

    const priceRes = await client.query('SELECT base_price FROM fertilizer_types WHERE id = $1', [fertilizerTypeId]);
    const totalPrice = parseFloat(priceRes.rows[0].base_price) * quantity;

    const saleRes = await client.query(
      `INSERT INTO sales (kios_id, farmer_id, fertilizer_type_id, quantity, total_price, status)
       VALUES ($1, $2, $3, $4, $5, 'completed') RETURNING id`,
      [kiosId, farmerId, fertilizerTypeId, quantity, totalPrice]
    );

    await client.query('COMMIT');
    transactionStarted = false;

    // 4. Kirim Event (PASTIKAN total_price ANGKA)
    const eventPayload = {
      sale_id: saleRes.rows[0].id,
      kios_id: kiosId,
      fertilizer_type_id: fertilizerTypeId,
      quantity: parseFloat(quantity),
      total_price: parseFloat(totalPrice), // <--- INI KUNCINYA
      timestamp: new Date().toISOString()
    };

    if (channel) {
      channel.publish('sales_exchange', 'sale.created', Buffer.from(JSON.stringify(eventPayload)), { persistent: true });
      console.log('Event dikirim:', eventPayload);
    }

    res.json({ success: true, message: 'Penjualan berhasil', data: eventPayload });

  } catch (error) {
    if (client && transactionStarted) await client.query('ROLLBACK');
    res.status(error.statusCode || 500).json({ success: false, error: error.message });
  } finally {
    if (client) client.release();
  }
});

app.listen(process.env.PORT || 3002, () => console.log(`Sales Service UP`));
