const express = require("express");
const { Pool } = require("pg");
const { authenticate, allowRoles, registerService, discoverService, internalHeaders } = require("../../shared/node/platform");
const { validateMaster } = require("../../shared/node/masterClient");
const { insertOutbox } = require("../../shared/node/outbox");

const app = express();
app.use(express.json({ limit: "32kb" }));
const port = Number(process.env.PORT || 3000);
const instanceId = process.env.HOSTNAME || "sales-unknown";
const db = new Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT || 5432),
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB
});

app.get("/health", (_req, res) => res.json({ status: "ok", service: "sales", instanceId }));
app.use(authenticate);

app.get("/whoami", (_req, res) => res.json({ instanceId, service: "sales" }));

app.get("/benchmark/load", allowRoles("super_admin"), async (req, res) => {
  const durationMs = Number(req.query.durationMs);
  if (!Number.isSafeInteger(durationMs) || durationMs < 20 || durationMs > 250) {
    return res.status(400).json({ error: "durationMs harus berupa bilangan bulat antara 20 dan 250" });
  }
  await new Promise(resolve => setTimeout(resolve, durationMs));
  res.json({ instanceId, durationMs });
});

app.get("/service-status", allowRoles("super_admin"), async (_req, res) => {
  const serviceDefinitions = [
    { name: "auth-service", label: "Auth" },
    { name: "master-data-service", label: "Master Data" },
    { name: "inventory-service", label: "Inventory" },
    { name: "allocation-service", label: "Allocation" },
    { name: "sales-service", label: "Sales" },
    { name: "report-service", label: "Report" }
  ];
  try {
    const services = await Promise.all(serviceDefinitions.map(async service => {
      const response = await fetch(
        `${process.env.CONSUL_URL}/v1/health/service/${encodeURIComponent(service.name)}`,
        { signal: AbortSignal.timeout(5000) }
      );
      if (!response.ok) throw new Error(`Consul health lookup failed for ${service.name}: ${response.status}`);
      const instances = await response.json();
      if (!Array.isArray(instances)) throw new Error(`Consul returned invalid health data for ${service.name}`);
      const healthyInstances = instances.filter(instance =>
        Array.isArray(instance.Checks)
        && instance.Checks.length > 0
        && instance.Checks.every(check => check.Status === "passing")
      ).length;
      return {
        ...service,
        instances: instances.length,
        healthyInstances,
        status: healthyInstances === instances.length && instances.length > 0
          ? "healthy"
          : healthyInstances > 0
            ? "degraded"
            : "unavailable"
      };
    }));
    res.json({ checkedAt: new Date().toISOString(), services });
  } catch (error) {
    console.error("Service status lookup failed:", error.message);
    res.status(503).json({ error: "Status layanan belum dapat dibaca dari Consul" });
  }
});

app.get("/discovery", async (_req, res) => {
  try {
    const [allocationService, inventoryService] = await Promise.all([
      discoverService("allocation-service"),
      discoverService("inventory-service")
    ]);
    const [allocationResponse, inventoryResponse] = await Promise.all([
      fetch(`${allocationService}/health`),
      fetch(`${inventoryService}/health`)
    ]);
    if (!allocationResponse.ok || !inventoryResponse.ok) throw new Error("Discovered service health check failed");
    const [allocationHealth, inventoryHealth] = await Promise.all([
      allocationResponse.json(),
      inventoryResponse.json()
    ]);
    res.json({
      salesInstance: instanceId,
      allocationService,
      allocationInstance: allocationHealth.instanceId,
      inventoryService,
      inventoryInstance: inventoryHealth.instanceId
    });
  } catch (error) {
    console.error("Service discovery failed:", error.message);
    res.status(503).json({ error: "Layanan tujuan belum ditemukan melalui registry" });
  }
});

app.get("/transactions", allowRoles("super_admin", "warehouse", "kiosk"), async (req, res) => {
  try {
    const result = req.user.role === "kiosk"
      ? await db.query(
          `SELECT transaction_id,kiosk_id,farmer_id,item,quantity,unit_price,total_amount,sales_instance,allocation_instance,
           inventory_instance,created_at FROM sales_transactions WHERE kiosk_id=$1 ORDER BY created_at DESC LIMIT 200`,
          [req.user.kioskCode]
        )
      : await db.query(
          `SELECT transaction_id,kiosk_id,farmer_id,item,quantity,unit_price,total_amount,sales_instance,allocation_instance,
           inventory_instance,created_at FROM sales_transactions ORDER BY created_at DESC LIMIT 200`
        );
    res.json(result.rows);
  } catch (error) {
    console.error("Transaction query failed:", error.message);
    res.status(500).json({ error: "Riwayat transaksi tidak dapat dibaca" });
  }
});

app.get("/summary", allowRoles("super_admin"), async (_req, res) => {
  try {
    const result = await db.query(
      `SELECT COUNT(*) AS total_transactions, COALESCE(SUM(total_amount), 0) AS total_sales
       FROM sales_transactions`
    );
    res.json({
      totalTransactions: Number(result.rows[0].total_transactions),
      totalSales: Number(result.rows[0].total_sales)
    });
  } catch (error) {
    console.error("Sales summary query failed:", error.message);
    res.status(500).json({ error: "Ringkasan penjualan tidak dapat dibaca" });
  }
});

app.post("/transactions", allowRoles("super_admin", "kiosk"), async (req, res) => {
  const { kioskId, farmerId, item } = req.body || {};
  const quantity = positiveInteger(req.body?.quantity);
  const transactionId = req.get("Idempotency-Key");
  if (!transactionId || transactionId.length > 128)
    return res.status(400).json({ error: "ID transaksi unik (Idempotency-Key) wajib disertakan" });
  if (!kioskId || !farmerId || !item || !quantity)
    return res.status(400).json({ error: "Kios, petani, jenis pupuk, dan jumlah positif wajib diisi" });
  if (req.user.role === "kiosk" && kioskId !== req.user.kioskCode)
    return res.status(403).json({ error: "Petugas kios hanya dapat mencatat penjualan untuk kios sendiri" });

  try {
    const existing = await findTransaction(transactionId);
    if (existing) {
      if (existing.kiosk_id !== kioskId || existing.farmer_id !== farmerId || existing.item !== item || Number(existing.quantity) !== quantity)
        return res.status(409).json({ error: "ID transaksi sudah digunakan untuk data yang berbeda" });
      return res.json({ transactionId, status: "completed", transaction: existing });
    }
    await validateMaster("kiosks", kioskId);
    await validateMaster("farmers", farmerId);
    const fertilizer = await validateMaster("fertilizers", fertilizerCode(item));
    const unitPrice = Number(fertilizer.price_per_kg);
    const totalAmount = unitPrice * quantity;
    if (!Number.isSafeInteger(unitPrice) || unitPrice <= 0 || !Number.isSafeInteger(totalAmount))
      return res.status(422).json({ error: "Harga pupuk belum diatur dengan benar" });

    const [allocationBase, inventoryBase] = await Promise.all([
      discoverService("allocation-service"),
      discoverService("inventory-service")
    ]);
    const servicePayload = { operationId: transactionId, kioskId, item, quantity };
    let allocationResponse;
    let inventoryResponse;
    try {
      allocationResponse = await callInternal(`${allocationBase}/internal/consume`, servicePayload);
      if (!allocationResponse.ok) {
        if (allocationResponse.status >= 500) {
          await compensate(`${allocationBase}/internal/compensate/${encodeURIComponent(transactionId)}`, "allocation", servicePayload);
        }
        return respondWithDownstreamError(res, allocationResponse, instanceId);
      }
      inventoryResponse = await callInternal(`${inventoryBase}/internal/reserve`, servicePayload);
      if (!inventoryResponse.ok) {
        await Promise.all([
          compensate(`${allocationBase}/internal/compensate/${encodeURIComponent(transactionId)}`, "allocation", servicePayload),
          compensate(`${inventoryBase}/internal/compensate/${encodeURIComponent(transactionId)}`, "inventory", servicePayload)
        ]);
        return respondWithDownstreamError(res, inventoryResponse, instanceId);
      }
    } catch (error) {
      await Promise.all([
        compensate(`${allocationBase}/internal/compensate/${encodeURIComponent(transactionId)}`, "allocation", servicePayload),
        compensate(`${inventoryBase}/internal/compensate/${encodeURIComponent(transactionId)}`, "inventory", servicePayload)
      ]);
      throw error;
    }

    let client;
    try {
      client = await db.connect();
      await client.query("BEGIN");
      const result = await client.query(
        `INSERT INTO sales_transactions
          (transaction_id,kiosk_id,farmer_id,item,quantity,sales_instance,allocation_instance,inventory_instance,unit_price,total_amount)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
         ON CONFLICT(transaction_id) DO NOTHING RETURNING *`,
        [transactionId, kioskId, farmerId, item, quantity, instanceId, allocationResponse.data.allocatedBy, inventoryResponse.data.reservedBy, unitPrice, totalAmount]
      );
      if (!result.rows.length) {
        await client.query("ROLLBACK");
        const duplicate = await findTransaction(transactionId);
        if (duplicate && duplicate.kiosk_id === kioskId && duplicate.farmer_id === farmerId
          && duplicate.item === item && Number(duplicate.quantity) === quantity)
          return res.json({ transactionId, status: "completed", transaction: duplicate });
        if (duplicate) return res.status(409).json({ error: "ID transaksi sudah digunakan untuk data yang berbeda" });
        throw new Error("Transaction was not inserted and could not be retrieved");
      }
      await insertOutbox(client, `sale-${transactionId}`, "sales.completed", {
        transactionId, kioskId, farmerId, item, quantity, unitPrice, totalAmount, salesInstance: instanceId
      });
      await client.query("COMMIT");
      return res.status(201).json({
        transactionId,
        status: "completed",
        handledBySalesInstance: instanceId,
        unitPrice,
        totalAmount,
        allocation: allocationResponse.data,
        inventory: inventoryResponse.data
      });
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(rollbackError => console.error("Sales rollback failed:", rollbackError.message));
      await Promise.all([
        compensate(`${inventoryBase}/internal/compensate/${encodeURIComponent(transactionId)}`, "inventory", servicePayload),
        compensate(`${allocationBase}/internal/compensate/${encodeURIComponent(transactionId)}`, "allocation", servicePayload)
      ]);
      throw error;
    } finally {
      if (client) client.release();
    }
  } catch (error) {
    if (error.message.includes("not found") || error.message.includes("not active"))
      return res.status(422).json({ error: error.message, handledBySalesInstance: instanceId });
    console.error("Sale orchestration failed:", error.message);
    res.status(503).json({ error: "Transaksi tidak dapat diproses saat ini", handledBySalesInstance: instanceId });
  }
});

async function findTransaction(id) {
  const result = await db.query("SELECT * FROM sales_transactions WHERE transaction_id=$1", [id]);
  return result.rows[0] || null;
}

async function callInternal(url, payload) {
  const response = await fetch(url, {
    method: "POST",
    headers: internalHeaders(),
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000)
  });
  const data = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, data };
}

async function compensate(url, service, payload) {
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: internalHeaders(),
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000)
    });
    if (!response.ok) console.error(`${service} compensation returned ${response.status}`);
  } catch (error) {
    console.error(`${service} compensation request failed:`, error.message);
  }
}

function respondWithDownstreamError(res, response, salesInstance) {
  const status = response.status >= 400 && response.status < 500 ? response.status : 503;
  return res.status(status).json({
    error: response.data.error || "Validasi stok atau alokasi gagal",
    handledBySalesInstance: salesInstance
  });
}

async function start() {
  await db.query("SELECT 1");
  const deregister = await registerService("sales-service", port);
  const server = app.listen(port, "0.0.0.0", () => console.log(`Sales Service ${instanceId} listening on ${port}`));
  const shutdown = async () => { server.close(); await deregister(); await db.end(); process.exit(0); };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

start().catch(error => {
  console.error("Sales Service startup failed:", error);
  process.exit(1);
});

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function fertilizerCode(fertilizer) {
  return { "Pupuk Urea": "UREA", "Pupuk NPK": "NPK", "Pupuk Organik": "ORGANIK" }[fertilizer] || fertilizer;
}
