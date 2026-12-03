const express = require("express");
const { Pool } = require("pg");
const { authenticate, allowRoles, benchmarkLoad, registerService } = require("../shared/node/platform");

const app = express();
app.use(express.json({ limit: "32kb" }));
app.get("/health", (_req, res) => res.json({ status: "ok", service: "master-data" }));
app.use(authenticate);

const port = Number(process.env.PORT || 3101);
const instanceId = process.env.HOSTNAME || "master-data-unknown";
const db = new Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT || 5432),
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB
});

const entities = {
  distributors: { table: "app_distributors", fields: ["code", "name", "contact", "address"] },
  warehouses: { table: "app_warehouses", fields: ["code", "name", "address"] },
  kiosks: { table: "app_kiosks", fields: ["code", "name", "address"] },
  farmers: { table: "app_farmers", fields: ["code", "name", "phone", "address"] },
  fertilizers: { table: "app_fertilizers", fields: ["code", "name", "price_per_kg"] }
};

app.get("/benchmark/load", allowRoles("super_admin"), benchmarkLoad("master-data", instanceId));

function getEntity(name) {
  return entities[name];
}

app.get("/internal/validate/:entity/:code", async (req, res) => {
  if (!process.env.INTERNAL_SERVICE_TOKEN || req.get("x-internal-service-token") !== process.env.INTERNAL_SERVICE_TOKEN)
    return res.status(401).json({ error: "Service token tidak valid" });
  const entity = getEntity(req.params.entity);
  if (!entity) return res.status(404).json({ error: "Jenis data tidak ditemukan" });
  try {
    const result = await db.query(`SELECT * FROM ${entity.table} WHERE code=$1 AND active=TRUE`, [req.params.code]);
    if (!result.rows.length) return res.status(404).json({ error: `${req.params.entity} tidak ditemukan atau tidak aktif` });
    res.json({ record: result.rows[0] });
  } catch (error) {
    console.error("Master validation failed:", error.message);
    res.status(500).json({ error: "Validasi data master gagal" });
  }
});

app.get("/:entity", async (req, res) => {
  const entity = getEntity(req.params.entity);
  if (!entity) return res.status(404).json({ error: "Jenis data tidak ditemukan" });
  try {
    const result = await db.query(`SELECT * FROM ${entity.table} WHERE active=TRUE ORDER BY id DESC`);
    res.json(result.rows);
  } catch (error) {
    console.error("Master data query failed:", error.message);
    res.status(500).json({ error: "Data master tidak dapat dibaca" });
  }
});

app.post("/:entity", allowRoles("super_admin", "admin"), async (req, res) => {
  const entity = getEntity(req.params.entity);
  if (!entity) return res.status(404).json({ error: "Jenis data tidak ditemukan" });
  const values = entity.fields.map(field => req.body?.[field] ?? null);
  if (!values[0] || !values[1]) return res.status(400).json({ error: "Kode dan nama wajib diisi" });
  if (req.params.entity === "fertilizers") {
    const pricePerKg = Number(values[2]);
    if (!Number.isSafeInteger(pricePerKg) || pricePerKg <= 0)
      return res.status(400).json({ error: "Harga per kg harus berupa angka rupiah positif" });
    values[2] = pricePerKg;
  }
  const columns = entity.fields.join(",");
  const parameters = entity.fields.map((_, index) => `$${index + 1}`).join(",");
  try {
    const result = await db.query(
      `INSERT INTO ${entity.table}(${columns}) VALUES(${parameters}) RETURNING *`,
      values
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    if (error.code === "23505") return res.status(409).json({ error: "Kode atau nama sudah digunakan" });
    console.error("Master data insert failed:", error.message);
    res.status(500).json({ error: "Data master tidak dapat disimpan" });
  }
});

app.patch("/:entity/:code/active", allowRoles("super_admin", "admin"), async (req, res) => {
  const entity = getEntity(req.params.entity);
  const active = req.body?.active;
  if (!entity) return res.status(404).json({ error: "Jenis data tidak ditemukan" });
  if (typeof active !== "boolean") return res.status(400).json({ error: "Status aktif harus boolean" });
  try {
    const result = await db.query(
      `UPDATE ${entity.table} SET active=$1 WHERE code=$2 RETURNING *`,
      [active, req.params.code]
    );
    if (!result.rows.length) return res.status(404).json({ error: "Data master tidak ditemukan" });
    res.json(result.rows[0]);
  } catch (error) {
    console.error("Master data update failed:", error.message);
    res.status(500).json({ error: "Status data master tidak dapat diperbarui" });
  }
});

async function start() {
  const deregister = await registerService("master-data-service", port);
  const server = app.listen(port, "0.0.0.0", () => console.log(`Master Data Service listening on ${port}`));
  const shutdown = async () => { server.close(); await deregister(); await db.end(); process.exit(0); };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

start().catch(error => {
  console.error("Master Data Service startup failed:", error);
  process.exit(1);
});
