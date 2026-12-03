const express = require("express");
const { randomUUID } = require("crypto");
const { Pool } = require("pg");
const { authenticate, allowRoles, benchmarkLoad, registerService, discoverService, internalHeaders } = require("../../shared/node/platform");
const { insertOutbox, startOutboxPublisher } = require("../../shared/node/outbox");
const { validateMaster } = require("../../shared/node/masterClient");

const app = express();
app.use(express.json({ limit: "32kb" }));
const port = Number(process.env.PORT || 3001);
const instanceId = process.env.HOSTNAME || "inventory-unknown";
const db = new Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT || 5432),
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB
});

app.get("/health", (_req, res) => res.json({ status: "ok", service: "inventory", instanceId }));
app.use(authenticate);
app.get("/benchmark/load", allowRoles("super_admin"), benchmarkLoad("inventory", instanceId));

app.get("/stock", allowRoles("super_admin", "warehouse", "kiosk"), async (req, res) => {
  try {
    const result = req.user.role === "kiosk"
      ? await db.query(
          "SELECT * FROM app_stock WHERE location_type='kiosk' AND location_code=$1 ORDER BY location_code,fertilizer",
          [req.user.kioskCode]
        )
      : await db.query("SELECT * FROM app_stock ORDER BY location_type,location_code,fertilizer");
    res.json(result.rows);
  } catch (error) {
    console.error("Stock query failed:", error.message);
    res.status(500).json({ error: "Data stok tidak dapat dibaca" });
  }
});

app.get("/receipts", allowRoles("super_admin", "warehouse"), async (_req, res) => {
  try {
    const result = await db.query("SELECT * FROM app_receipts ORDER BY received_at DESC LIMIT 200");
    res.json(result.rows);
  } catch (error) {
    console.error("Receipt query failed:", error.message);
    res.status(500).json({ error: "Riwayat penerimaan tidak dapat dibaca" });
  }
});

app.post("/receipts", allowRoles("super_admin", "warehouse"), async (req, res) => {
  const { distributorCode, warehouseCode, fertilizer } = req.body || {};
  const quantity = positiveInteger(req.body?.quantity);
  if (!distributorCode || !warehouseCode || !fertilizer || !quantity)
    return res.status(400).json({ error: "Distributor, gudang, pupuk, dan jumlah positif wajib diisi" });
  let client;
  try {
    await Promise.all([
      validateMaster("distributors", distributorCode),
      validateMaster("warehouses", warehouseCode),
      validateMaster("fertilizers", fertilizerCode(fertilizer))
    ]);
    client = await db.connect();
    await client.query("BEGIN");
    const receiptCode = `RCV-${randomUUID()}`;
    await client.query(
      `INSERT INTO app_receipts(receipt_code,distributor_code,warehouse_code,fertilizer,quantity)
       VALUES($1,$2,$3,$4,$5)`,
      [receiptCode, distributorCode, warehouseCode, fertilizer, quantity]
    );
    await client.query(
      `INSERT INTO app_stock(location_type,location_code,fertilizer,quantity) VALUES('warehouse',$1,$2,$3)
       ON CONFLICT(location_type,location_code,fertilizer)
       DO UPDATE SET quantity=app_stock.quantity+EXCLUDED.quantity,updated_at=CURRENT_TIMESTAMP`,
      [warehouseCode, fertilizer, quantity]
    );
    await insertOutbox(client, receiptCode, "inventory.received", { receiptCode, distributorCode, warehouseCode, fertilizer, quantity });
    await client.query("COMMIT");
    res.status(201).json({ receiptCode, distributorCode, warehouseCode, fertilizer, quantity });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(rollbackError => console.error("Receipt rollback failed:", rollbackError.message));
    if (error.message.includes("not found") || error.message.includes("not active"))
      return res.status(422).json({ error: error.message });
    console.error("Receipt creation failed:", error.message);
    res.status(500).json({ error: "Penerimaan pupuk gagal diproses" });
  } finally {
    if (client) client.release();
  }
});

app.get("/movements", allowRoles("super_admin", "warehouse"), async (_req, res) => {
  try {
    const result = await db.query("SELECT * FROM app_movements ORDER BY moved_at DESC LIMIT 200");
    res.json(result.rows);
  } catch (error) {
    console.error("Movement query failed:", error.message);
    res.status(500).json({ error: "Riwayat distribusi tidak dapat dibaca" });
  }
});

app.post("/movements", allowRoles("super_admin", "warehouse"), async (req, res) => {
  const { fromType, fromCode, toType, toCode, fertilizer } = req.body || {};
  const quantity = positiveInteger(req.body?.quantity);
  if (!["warehouse", "kiosk"].includes(fromType) || !["warehouse", "kiosk"].includes(toType)
    || !fromCode || !toCode || fromCode === toCode || !fertilizer || !quantity)
    return res.status(400).json({ error: "Lokasi, pupuk, dan jumlah perpindahan harus valid" });
  const movementCode = `MOV-${randomUUID()}`;
  let client;
  let allocationBase;
  let allocationConsumed = false;
  try {
    await Promise.all([
      validateMaster(fromType === "warehouse" ? "warehouses" : "kiosks", fromCode),
      validateMaster(toType === "warehouse" ? "warehouses" : "kiosks", toCode),
      validateMaster("fertilizers", fertilizerCode(fertilizer))
    ]);
    client = await db.connect();
    await client.query("BEGIN");
    const stock = await client.query(
      "SELECT quantity FROM app_stock WHERE location_type=$1 AND location_code=$2 AND fertilizer=$3 FOR UPDATE",
      [fromType, fromCode, fertilizer]
    );
    if (!stock.rows.length || Number(stock.rows[0].quantity) < quantity) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Stok pada lokasi asal tidak mencukupi" });
    }
    if (toType === "kiosk") {
      allocationBase = await discoverService("allocation-service");
      const response = await fetch(`${allocationBase}/internal/consume-transfer`, {
        method: "POST",
        headers: internalHeaders(),
        body: JSON.stringify({ operationId: movementCode, kioskCode: toCode, fertilizer, quantity }),
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) {
        const result = await response.json().catch(() => ({}));
        await client.query("ROLLBACK");
        const status = response.status >= 400 && response.status < 500 ? 422 : 503;
        return res.status(status).json({ error: result.error || "Hak penerimaan kios tidak mencukupi" });
      }
      allocationConsumed = true;
    }
    await client.query(
      `INSERT INTO app_movements(movement_code,from_location_type,from_location_code,to_location_type,to_location_code,fertilizer,quantity)
       VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [movementCode, fromType, fromCode, toType, toCode, fertilizer, quantity]
    );
    await client.query(
      "UPDATE app_stock SET quantity=quantity-$1,updated_at=CURRENT_TIMESTAMP WHERE location_type=$2 AND location_code=$3 AND fertilizer=$4",
      [quantity, fromType, fromCode, fertilizer]
    );
    await client.query(
      `INSERT INTO app_stock(location_type,location_code,fertilizer,quantity) VALUES($1,$2,$3,$4)
       ON CONFLICT(location_type,location_code,fertilizer)
       DO UPDATE SET quantity=app_stock.quantity+EXCLUDED.quantity,updated_at=CURRENT_TIMESTAMP`,
      [toType, toCode, fertilizer, quantity]
    );
    await insertOutbox(client, movementCode, "inventory.moved", { movementCode, fromType, fromCode, toType, toCode, fertilizer, quantity });
    await client.query("COMMIT");
    allocationConsumed = false;
    res.status(201).json({ movementCode, fromCode, toCode, fertilizer, quantity });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(rollbackError => console.error("Movement rollback failed:", rollbackError.message));
    if (allocationConsumed && allocationBase) {
      try {
        const response = await fetch(`${allocationBase}/internal/compensate/${encodeURIComponent(movementCode)}`, {
          method: "POST",
          headers: internalHeaders(),
          body: JSON.stringify({ operationType: "transfer", kioskId: toCode, item: fertilizer, quantity }),
          signal: AbortSignal.timeout(8000)
        });
        if (!response.ok) console.error(`Transfer allocation compensation returned ${response.status}`);
      } catch (compensationError) {
        console.error("Transfer allocation compensation failed:", compensationError.message);
      }
    }
    if (error.message.includes("not found") || error.message.includes("not active"))
      return res.status(422).json({ error: error.message });
    console.error("Movement creation failed:", error.message);
    res.status(allocationBase && !allocationConsumed ? 503 : 500).json({ error: "Pemindahan stok gagal diproses" });
  } finally {
    if (client) client.release();
  }
});

app.post("/internal/reserve", allowRoles("service"), async (req, res) => {
  const { operationId, kioskId, item } = req.body || {};
  const quantity = positiveInteger(req.body?.quantity);
  if (!operationId || !kioskId || !item || !quantity)
    return res.status(400).json({ error: "Data reservasi tidak lengkap" });
  let client;
  try {
    client = await db.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [operationId]);
    const previous = await client.query("SELECT * FROM app_inventory_operations WHERE operation_id=$1 FOR UPDATE", [operationId]);
    if (previous.rows.length) {
      const op = previous.rows[0];
      await client.query("COMMIT");
      if (op.status !== "reserved") return res.status(409).json({ error: "Reservasi telah dikompensasi" });
      return res.json({ reservedBy: instanceId, kioskId: op.location_code, item: op.fertilizer, quantity: op.quantity, status: op.status });
    }
    const stock = await client.query(
      "SELECT quantity FROM app_stock WHERE location_type='kiosk' AND location_code=$1 AND fertilizer=$2 FOR UPDATE",
      [kioskId, item]
    );
    const duplicate = await client.query("SELECT * FROM app_inventory_operations WHERE operation_id=$1 FOR UPDATE", [operationId]);
    if (duplicate.rows.length) {
      const op = duplicate.rows[0];
      await client.query("COMMIT");
      if (op.status !== "reserved") return res.status(409).json({ error: "Reservasi telah dikompensasi" });
      return res.json({ reservedBy: instanceId, kioskId: op.location_code, item: op.fertilizer, quantity: op.quantity, status: op.status });
    }
    if (!stock.rows.length || Number(stock.rows[0].quantity) < quantity) {
      await client.query("ROLLBACK");
      return res.status(409).json({ error: "Stok pupuk pada kios tidak mencukupi" });
    }
    await client.query(
      "UPDATE app_stock SET quantity=quantity-$1,updated_at=CURRENT_TIMESTAMP WHERE location_type='kiosk' AND location_code=$2 AND fertilizer=$3",
      [quantity, kioskId, item]
    );
    await client.query(
      "INSERT INTO app_inventory_operations(operation_id,location_type,location_code,fertilizer,quantity,status) VALUES($1,'kiosk',$2,$3,$4,'reserved')",
      [operationId, kioskId, item, quantity]
    );
    await client.query(
      "INSERT INTO inventory_reservations(kiosk_id,item,quantity,inventory_instance) VALUES($1,$2,$3,$4)",
      [kioskId, item, quantity, instanceId]
    );
    await client.query("COMMIT");
    res.status(201).json({ reservedBy: instanceId, kioskId, item, quantity, status: "reserved" });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(rollbackError => console.error("Reservation rollback failed:", rollbackError.message));
    console.error("Inventory reservation failed:", error.message);
    res.status(500).json({ error: "Reservasi stok gagal diproses" });
  } finally {
    if (client) client.release();
  }
});

app.post("/internal/compensate/:operationId", allowRoles("service"), async (req, res) => {
  let client;
  try {
    client = await db.connect();
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [req.params.operationId]);
    const result = await client.query("SELECT * FROM app_inventory_operations WHERE operation_id=$1 FOR UPDATE", [req.params.operationId]);
    if (!result.rows.length) {
      const { kioskId, item } = req.body || {};
      const quantity = positiveInteger(req.body?.quantity);
      if (kioskId && item && quantity) {
        await client.query(
          "INSERT INTO app_inventory_operations(operation_id,location_type,location_code,fertilizer,quantity,status) VALUES($1,'kiosk',$2,$3,$4,'restored')",
          [req.params.operationId, kioskId, item, quantity]
        );
      }
      await client.query("COMMIT");
      return res.json({ status: quantity ? "restored" : "not_reserved" });
    }
    const operation = result.rows[0];
    if (operation.status === "reserved") {
      await client.query(
        "UPDATE app_stock SET quantity=quantity+$1,updated_at=CURRENT_TIMESTAMP WHERE location_type=$2 AND location_code=$3 AND fertilizer=$4",
        [operation.quantity, operation.location_type, operation.location_code, operation.fertilizer]
      );
      await client.query("UPDATE app_inventory_operations SET status='restored' WHERE operation_id=$1", [req.params.operationId]);
    }
    await client.query("COMMIT");
    res.json({ status: "restored" });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(rollbackError => console.error("Inventory compensation rollback failed:", rollbackError.message));
    console.error("Inventory compensation failed:", error.message);
    res.status(500).json({ error: "Kompensasi stok gagal diproses" });
  } finally {
    if (client) client.release();
  }
});

app.get("/internal/available/:fertilizer", allowRoles("service"), async (req, res) => {
  try {
    const result = await db.query(
      "SELECT COALESCE(SUM(quantity),0)::integer AS quantity FROM app_stock WHERE location_type='warehouse' AND fertilizer=$1",
      [req.params.fertilizer]
    );
    res.json({ quantity: result.rows[0].quantity });
  } catch (error) {
    console.error("Available stock query failed:", error.message);
    res.status(500).json({ error: "Stok gudang tidak dapat diperiksa" });
  }
});

async function start() {
  await db.query("SELECT 1");
  startOutboxPublisher(db);
  const deregister = await registerService("inventory-service", port);
  const server = app.listen(port, "0.0.0.0", () => console.log(`Inventory Service ${instanceId} listening on ${port}`));
  const shutdown = async () => { server.close(); await deregister(); await db.end(); process.exit(0); };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

start().catch(error => {
  console.error("Inventory Service startup failed:", error);
  process.exit(1);
});

function positiveInteger(value) {
  const number = Number(value);
  return Number.isSafeInteger(number) && number > 0 ? number : null;
}

function fertilizerCode(fertilizer) {
  return { "Pupuk Urea": "UREA", "Pupuk NPK": "NPK", "Pupuk Organik": "ORGANIK" }[fertilizer] || fertilizer;
}
