const amqp = require(require.resolve("amqplib", { paths: [process.cwd()] }));

const reportQueue = "agripay.report-service";
let connectionPromise;

async function publish(event) {
  if (!connectionPromise) {
    connectionPromise = amqp.connect(process.env.RABBITMQ_URL)
      .then(connection => {
        connection.on("close", () => { connectionPromise = null; });
        connection.on("error", error => console.error("RabbitMQ connection error:", error.message));
        return connection;
      })
      .catch(error => {
        connectionPromise = null;
        throw error;
      });
  }

  const connection = await connectionPromise;
  const channel = await connection.createConfirmChannel();
  try {
    await channel.assertQueue(reportQueue, { durable: true });
    await new Promise((resolve, reject) => {
      channel.sendToQueue(reportQueue, Buffer.from(JSON.stringify(event)), { persistent: true }, error => {
        if (error) reject(error);
        else resolve();
      });
    });
  } finally {
    await channel.close();
  }
}

async function insertOutbox(client, eventId, eventType, payload) {
  await client.query(
    "INSERT INTO app_domain_outbox(event_id,event_type,payload) VALUES($1,$2,$3)",
    [eventId, eventType, payload]
  );
}

function startOutboxPublisher(pool) {
  let running = false;
  const flush = async () => {
    if (running) return;
    running = true;
    let client;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      const { rows } = await client.query(
        `SELECT event_id,event_type,payload,created_at FROM app_domain_outbox
         WHERE published_at IS NULL ORDER BY created_at LIMIT 20 FOR UPDATE SKIP LOCKED`
      );
      for (const event of rows) {
        await publish(event);
        await client.query("UPDATE app_domain_outbox SET published_at=CURRENT_TIMESTAMP WHERE event_id=$1", [event.event_id]);
      }
      await client.query("COMMIT");
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(rollbackError => console.error("Outbox rollback failed:", rollbackError.message));
      if (error.code !== "ECONNREFUSED" && error.code !== "ECONNRESET")
        console.error("Outbox publish failed; will retry:", error.message);
    } finally {
      if (client) client.release();
      running = false;
    }
  };
  const timer = setInterval(flush, 1500);
  timer.unref();
  flush();
}

module.exports = { insertOutbox, startOutboxPublisher };
