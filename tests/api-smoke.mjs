const baseUrl = process.env.AGRIPAY_BASE_URL || "http://127.0.0.1";

async function request(path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, options);
  const contentType = response.headers.get("content-type") || "";
  const body = contentType.includes("application/json")
    ? await response.json()
    : await response.text();
  if (!response.ok) {
    throw new Error(`${options.method || "GET"} ${path} gagal: ${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

async function login(username, password) {
  const result = await request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username, password })
  });
  return result;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

try {
  const superAdmin = await login("superadmin", "superadmin123");
  assert(superAdmin.user.role === "super_admin", "Login Super Admin tidak mengembalikan role super_admin");
  const superHeaders = { Authorization: `Bearer ${superAdmin.token}` };
  const salesSummary = await request("/api/sales/summary", { headers: superHeaders });
  const allSales = await request("/api/sales/transactions", { headers: superHeaders });
  assert(
    Number.isInteger(salesSummary.totalTransactions)
    && salesSummary.totalTransactions >= 0
    && Number.isFinite(salesSummary.totalSales)
    && salesSummary.totalSales >= 0,
    "Ringkasan penjualan tidak mengembalikan total transaksi dan penjualan yang valid"
  );
  assert(salesSummary.totalTransactions >= allSales.length, "Total transaksi tidak mencakup riwayat penjualan");

  const kiosk = await login("kios", "kios123");
  assert(kiosk.user.kioskCode === "KIOSK-01", "Login kios tidak menyertakan KIOSK-01");
  const kioskHeaders = { Authorization: `Bearer ${kiosk.token}` };
  const kioskBenchmarkResponse = await fetch(
    `${baseUrl}/api/sales/benchmark/load?durationMs=20`,
    { headers: kioskHeaders }
  );
  assert(kioskBenchmarkResponse.status === 403, "Endpoint benchmark seharusnya hanya dapat diakses Super Admin");
  await kioskBenchmarkResponse.text();

  let kioskSummaryDenied = false;
  try {
    await request("/api/sales/summary", { headers: kioskHeaders });
  } catch (error) {
    kioskSummaryDenied = error.message.includes("403");
  }
  assert(kioskSummaryDenied, "Ringkasan total penjualan seharusnya hanya dapat diakses Super Admin");

  const kioskStock = await request("/api/inventory/stock", { headers: kioskHeaders });
  assert(kioskStock.every(row => row.location_code === "KIOSK-01"), "Filter stok kios mengembalikan lokasi lain");

  const kioskTransactions = await request("/api/sales/transactions", { headers: kioskHeaders });
  assert(kioskTransactions.every(row => row.kiosk_id === "KIOSK-01"), "Filter transaksi kios mengembalikan kios lain");

  let kioskStatusDenied = false;
  try {
    await request("/api/service-status", { headers: kioskHeaders });
  } catch (error) {
    kioskStatusDenied = error.message.includes("403");
  }
  assert(kioskStatusDenied, "Endpoint status layanan seharusnya hanya dapat diakses Super Admin");

  const whoami = await Promise.all(
    Array.from({ length: 6 }, () => request("/api/sales/whoami", { headers: superHeaders }))
  );
  assert(new Set(whoami.map(row => row.instanceId)).size >= 2, "Tidak menemukan beberapa instance Sales");

  const invalidBenchmarkResponse = await fetch(
    `${baseUrl}/api/sales/benchmark/load?durationMs=251`,
    { headers: superHeaders }
  );
  assert(invalidBenchmarkResponse.status === 400, "Endpoint benchmark seharusnya menolak durasi di luar batas");
  await invalidBenchmarkResponse.text();

  const discovery = await request("/api/discovery", { headers: superHeaders });
  assert(discovery.allocationInstance && discovery.inventoryInstance, "Discovery Allocation atau Inventory tidak tersedia");

  const serviceStatus = await request("/api/service-status", { headers: superHeaders });
  const serviceNames = new Set(serviceStatus.services.map(service => service.name));
  assert(
    ["auth-service", "master-data-service", "inventory-service", "allocation-service", "sales-service", "report-service"]
      .every(name => serviceNames.has(name)),
    "Status layanan tidak memuat seluruh service terdaftar"
  );
  assert(
    serviceStatus.services.every(service => ["healthy", "degraded", "unavailable"].includes(service.status)),
    "Status layanan mengandung status yang tidak dikenal"
  );
  assert(
    serviceStatus.services.every(service =>
      service.instances > 0
      && service.healthyInstances === service.instances
      && service.status === "healthy"
    ),
    "Satu atau lebih layanan tidak terdaftar atau tidak sehat"
  );

  const report = await request("/api/reports", { headers: superHeaders });
  assert(Array.isArray(report.events), "Endpoint laporan tidak mengembalikan daftar event");

  console.log("Smoke test berhasil:");
  console.log(`- Instance Sales terdeteksi: ${new Set(whoami.map(row => row.instanceId)).size}`);
  console.log(`- Stok kios: ${kioskStock.length} baris`);
  console.log(`- Transaksi kios: ${kioskTransactions.length} baris`);
  console.log(`- Layanan dipantau: ${serviceStatus.services.length}`);
  console.log(`- Event laporan: ${report.events.length} baris`);
} catch (error) {
  console.error(`Smoke test gagal: ${error.message}`);
  process.exit(1);
}
