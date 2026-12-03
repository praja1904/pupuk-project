const amqp = require("amqplib");
const express = require("express");
const { Pool } = require("pg");
const { authenticate, allowRoles, benchmarkLoad, registerService } = require("../shared/node/platform");
const { startOutboxPublisher } = require("../shared/node/outbox");

const app = express();
app.get("/health", (_req, res) => res.json({ status: "ok", service: "report" }));
app.use(authenticate);

const port = Number(process.env.PORT || 3105);
const instanceId = process.env.HOSTNAME || "report-unknown";
const db = new Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT || 5432),
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB
});
let reconnectTimer = null;

app.get("/reports/benchmark/load", allowRoles("super_admin"), benchmarkLoad("report", instanceId));

app.get("/reports/export.csv", allowRoles("super_admin", "admin", "warehouse", "kiosk"), async (req, res) => {
  try {
    const result = await getEvents(req.query, req.user);
    const header = ["event_id", "event_type", "occurred_at", "payload"];
    const lines = result.map(row => [
      row.event_id,
      row.event_type,
      row.occurred_at.toISOString(),
      JSON.stringify(row.payload)
    ].map(csvCell).join(","));
    res.setHeader("content-type", "text/csv; charset=utf-8");
    res.setHeader("content-disposition", 'attachment; filename="agripay-report.csv"');
    res.send([header.join(","), ...lines].join("\r\n"));
  } catch (error) {
    console.error("Report export failed:", error.message);
    res.status(500).json({ error: "Laporan tidak dapat diekspor" });
  }
});

app.get("/reports", allowRoles("super_admin", "admin", "warehouse", "kiosk"), async (req, res) => {
  try {
    const events = await getEvents(req.query, req.user);
    const summary = events.reduce((result, event) => {
      result[event.event_type] = (result[event.event_type] || 0) + 1;
      return result;
    }, {});
    res.json({ summary, events });
  } catch (error) {
    console.error("Report query failed:", error.message);
    res.status(500).json({ error: "Laporan tidak dapat dibaca" });
  }
});

async function getEvents(filters, user) {
  const conditions = [];
  const values = [];
  const occurredAt = `CASE WHEN e.event_type='sales.completed'
    THEN COALESCE(s.created_at,e.occurred_at) ELSE e.occurred_at END`;
  if (user.role === "kiosk") {
    values.push(user.kioskCode);
    conditions.push(`(
      e.payload->>'kioskId'=$${values.length}
      OR e.payload->>'kioskCode'=$${values.length}
    )`);
  }
  if (filters.view === "operational")
    conditions.push("e.event_type NOT IN ('allocation.consumed','allocation.restored')");
  if (filters.type === "allocation") {
    conditions.push("e.event_type IN ('allocation.created','allocation.received','allocation.consumed','allocation.restored')");
  } else if (typeof filters.type === "string" && filters.type) {
    values.push(filters.type);
    conditions.push(`e.event_type=$${values.length}`);
  }
  if (typeof filters.from === "string" && filters.from) {
    values.push(filters.from);
    conditions.push(`${occurredAt} >= $${values.length}::date`);
  }
  if (typeof filters.to === "string" && filters.to) {
    values.push(filters.to);
    conditions.push(`${occurredAt} < ($${values.length}::date + INTERVAL '1 day')`);
  }
  const where = conditions.length ? `WHERE ${conditions.join(" AND ")}` : "";
  const result = await db.query(
    `SELECT e.event_id,e.event_type,e.payload,${occurredAt} AS occurred_at
     FROM report_events e
     LEFT JOIN sales_transactions s
       ON e.event_type='sales.completed' AND s.transaction_id=e.payload->>'transactionId'
     ${where} ORDER BY occurred_at DESC LIMIT 500`,
    values
  );
  return result.rows;
}

async function consumeEvents() {
  const connection = await amqp.connect(process.env.RABBITMQ_URL);
  connection.on("close", scheduleConsumerReconnect);
  connection.on("error", error => console.error("Report RabbitMQ error:", error.message));
  const channel = await connection.createChannel();
  const queue = await channel.assertQueue("agripay.report-service", { durable: true });
  channel.prefetch(10);
  channel.consume(queue.queue, async message => {
    if (!message) return;
    try {
      const event = JSON.parse(message.content.toString());
      await db.query(
        `INSERT INTO report_events(event_id,event_type,payload,occurred_at)
         VALUES($1,$2,$3,$4) ON CONFLICT(event_id) DO NOTHING`,
        [event.event_id, event.event_type, event.payload, event.created_at]
      );
      channel.ack(message);
    } catch (error) {
      console.error("Report event projection failed:", error.message);
      channel.nack(message, false, true);
    }
  });
}

function scheduleConsumerReconnect() {
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    consumeEvents().catch(error => {
      console.error("Report event consumer reconnect failed:", error.message);
      scheduleConsumerReconnect();
    });
  }, 2000);
  reconnectTimer.unref();
}

async function start() {
  await db.query("SELECT 1");
  startOutboxPublisher(db);
  const deregister = await registerService("report-service", port);
  const server = app.listen(port, "0.0.0.0", () => console.log(`Report Service listening on ${port}`));
  consumeEvents().catch(error => {
    console.error("Report event consumer startup failed:", error.message);
    scheduleConsumerReconnect();
  });
  const shutdown = async () => { server.close(); await deregister(); await db.end(); process.exit(0); };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

start().catch(error => {
  console.error("Report Service startup failed:", error);
  process.exit(1);
});

function csvCell(value) {
  return `"${String(value ?? "").replace(/"/g, '""')}"`;
}
