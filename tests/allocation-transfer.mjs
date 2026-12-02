import { randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";

const baseUrl = process.env.AGRIPAY_BASE_URL || "http://127.0.0.1";
const testId = randomUUID().replaceAll("-", "").slice(0, 12).toUpperCase();
const kioskCode = `TEST-${testId}`;
const saleId = `test-sale-${testId}`;
let token;
let failure;

async function request(path, { method = "GET", body, headers = {} } = {}) {
  const requestHeaders = { ...headers };
  if (token) requestHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) requestHeaders["content-type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const contentType = response.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await response.json() : await response.text();
  return { status: response.status, data };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function expectStatus(result, status, action) {
  assert(result.status === status, `${action}: expected HTTP ${status}, received ${result.status}: ${JSON.stringify(result.data)}`);
}

function cleanup() {
  const sql = `
BEGIN;
UPDATE app_stock AS warehouse
SET quantity = warehouse.quantity + COALESCE((
  SELECT SUM(m.quantity)
  FROM app_movements AS m
  WHERE m.from_location_type='warehouse'
    AND m.from_location_code='GDG-01'
    AND m.to_location_type='kiosk'
    AND m.to_location_code='${kioskCode}'
    AND m.fertilizer='Pupuk Urea'
),0), updated_at=CURRENT_TIMESTAMP
WHERE warehouse.location_type='warehouse'
  AND warehouse.location_code='GDG-01'
  AND warehouse.fertilizer='Pupuk Urea';
DELETE FROM report_events
WHERE payload->>'kioskCode'='${kioskCode}'
   OR payload->>'kioskId'='${kioskCode}'
   OR payload->>'toCode'='${kioskCode}';
DELETE FROM app_domain_outbox
WHERE payload->>'kioskCode'='${kioskCode}'
   OR payload->>'kioskId'='${kioskCode}'
   OR payload->>'toCode'='${kioskCode}';
DELETE FROM app_allocation_operations
WHERE allocation_id IN (SELECT id FROM app_allocations WHERE kiosk_code='${kioskCode}')
   OR operation_id IN (SELECT movement_code FROM app_movements WHERE to_location_code='${kioskCode}');
DELETE FROM allocation_records WHERE kiosk_id='${kioskCode}';
DELETE FROM inventory_reservations WHERE kiosk_id='${kioskCode}';
DELETE FROM app_inventory_operations
WHERE location_code='${kioskCode}' OR operation_id='${saleId}';
DELETE FROM sales_transactions WHERE kiosk_id='${kioskCode}';
DELETE FROM app_movements
WHERE from_location_code='${kioskCode}' OR to_location_code='${kioskCode}';
DELETE FROM app_stock WHERE location_type='kiosk' AND location_code='${kioskCode}';
DELETE FROM app_allocations WHERE kiosk_code='${kioskCode}';
DELETE FROM app_kiosks WHERE code='${kioskCode}';
COMMIT;
`;
  const result = spawnSync(
    "docker",
    ["compose", "exec", "-T", "postgres", "sh", "-c", 'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"'],
    { input: sql, encoding: "utf8", timeout: 30000 }
  );
  if (result.error || result.status !== 0) {
    throw new Error(`Test data cleanup failed: ${result.error?.message || result.stderr}`);
  }
}

try {
  const login = await request("/api/auth/login", {
    method: "POST",
    body: { username: "superadmin", password: "superadmin123" }
  });
  expectStatus(login, 200, "Super Admin login");
  token = login.data.token;

  const kiosk = await request("/api/master/kiosks", {
    method: "POST",
    body: { code: kioskCode, name: "Temporary transfer test kiosk", address: "Test" }
  });
  expectStatus(kiosk, 201, "Create temporary kiosk");

  const allocation = await request("/api/allocations/allocations", {
    method: "POST",
    body: { kioskCode, fertilizer: "Pupuk Urea", quantity: 3, salesQuota: 2 }
  });
  expectStatus(allocation, 201, "Create temporary allocation");

  const firstTransfer = await request("/api/inventory/movements", {
    method: "POST",
    body: {
      fromType: "warehouse",
      fromCode: "GDG-01",
      toType: "kiosk",
      toCode: kioskCode,
      fertilizer: "Pupuk Urea",
      quantity: 2
    }
  });
  expectStatus(firstTransfer, 201, "Transfer within quota");

  const concurrentTransfers = await Promise.all([1, 1].map(quantity => request("/api/inventory/movements", {
    method: "POST",
    body: {
      fromType: "warehouse",
      fromCode: "GDG-01",
      toType: "kiosk",
      toCode: kioskCode,
      fertilizer: "Pupuk Urea",
      quantity
    }
  })));
  assert(concurrentTransfers.filter(result => result.status === 201).length === 1,
    "Concurrent transfer test should allow exactly one request to consume the remaining quota");
  assert(concurrentTransfers.filter(result => result.status === 422).length === 1,
    "Concurrent transfer test should reject the request exceeding the allocation");

  let allocationRows = await request("/api/allocations/allocations");
  expectStatus(allocationRows, 200, "Read allocations after transfers");
  let testAllocation = allocationRows.data.find(row => row.kiosk_code === kioskCode);
  assert(Number(testAllocation?.received_quantity) === 3, "Received quota should be exactly 3 kg");
  assert(Number(testAllocation?.used_quantity) === 0, "Sales quota should remain independent of transfer quota");

  const sale = await request("/api/sales/transactions", {
    method: "POST",
    headers: { "Idempotency-Key": saleId },
    body: { kioskId: kioskCode, farmerId: "PETANI-01", item: "Pupuk Urea", quantity: 1 }
  });
  expectStatus(sale, 201, "Sell from the test kiosk");

  allocationRows = await request("/api/allocations/allocations");
  expectStatus(allocationRows, 200, "Read allocations after sale");
  testAllocation = allocationRows.data.find(row => row.kiosk_code === kioskCode);
  assert(Number(testAllocation?.received_quantity) === 3, "Sale must not change received quantity");
  assert(Number(testAllocation?.used_quantity) === 1, "Sale must increment the separate sales quota");
  assert(Number(testAllocation?.sales_quota) === 2, "Sales quota should retain its separately configured limit");

  const overSalesQuota = await request("/api/sales/transactions", {
    method: "POST",
    headers: { "Idempotency-Key": `${saleId}-over` },
    body: { kioskId: kioskCode, farmerId: "PETANI-01", item: "Pupuk Urea", quantity: 2 }
  });
  expectStatus(overSalesQuota, 409, "Reject sale beyond the separate sales quota");

  const transferIds = [
    firstTransfer.data.movementCode,
    concurrentTransfers.find(result => result.status === 201).data.movementCode
  ];
  let receivedEvents = [];
  for (let attempt = 0; attempt < 12; attempt += 1) {
    const report = await request("/api/reports?type=allocation&view=audit");
    expectStatus(report, 200, "Read allocation audit events");
    receivedEvents = report.data.events.filter(event =>
      event.event_type === "allocation.received" && transferIds.includes(event.payload.operationId)
    );
    if (receivedEvents.length === transferIds.length) break;
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  assert(receivedEvents.length === transferIds.length, "Allocation receipt events should appear in reports");

  console.log("Allocation transfer integration test passed: concurrent quota enforcement, separate counters, and receipt reporting.");
} catch (error) {
  failure = error;
} finally {
  await new Promise(resolve => setTimeout(resolve, 2000));
  try {
    cleanup();
  } catch (error) {
    failure = failure || error;
  }
}

if (failure) {
  console.error(`Allocation transfer integration test failed: ${failure.message}`);
  process.exit(1);
}
