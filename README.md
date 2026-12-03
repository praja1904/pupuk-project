# AgriPay — Sistem Distribusi Pupuk

AgriPay mengelola penerimaan pupuk, stok, alokasi kios, perpindahan antar lokasi, penjualan kepada petani, serta laporan aktivitas.

## Fokus kajian

**Analisis Perbandingan Kinerja Algoritma Least Connections dan Round Robin pada Load Balancing Sistem Inventori dan Distribusi Pupuk Berbasis Microservices**

## Arsitektur yang dapat dibuktikan

- **Frontend:** React dengan tampilan berdasarkan peran pengguna.
- **API Gateway dan load balancer:** Nginx meneruskan API ke enam layanan aplikasi, masing-masing dengan tiga replika. Gateway utama memakai `least_conn`; gateway Round Robin terpisah tersedia untuk benchmark. Nginx menemukan alamat replika melalui DNS Docker.
- **Service discovery:** Consul menyimpan registrasi dan health check layanan. Sales Service mencari Allocation dan Inventory Service melalui Consul saat menjalankan transaksi.
- **Autentikasi:** Auth Service menerbitkan JWT bertanda tangan. Layanan memeriksa token dan peran, sementara panggilan antarlayanan memakai token internal.
- **Backend:** Node.js untuk Auth, Master Data, Inventory, Sales, dan Report; Python/Flask untuk Allocation.
- **Penyimpanan dan event:** PostgreSQL menyimpan data operasional dan outbox. RabbitMQ mengirim event ke Report Service untuk proyeksi laporan.
- **Ketahanan transaksi:** Sales memakai kunci idempotensi dan kompensasi Saga untuk mengembalikan stok/kuota bila tahap transaksi gagal.

## Penerapan materi sistem terdistribusi

Bagian ini membedakan konsep pada materi kuliah dari teknologi dan alur yang benar-benar digunakan AgriPay. Eureka pada materi merupakan contoh service registry; proyek ini menggunakan Consul dengan peran serupa, bukan Eureka.

| Materi/konsep | Penerapan yang benar-benar ada | Bukti dan batas klaim |
|---|---|---|
| Service registry dan service discovery | Layanan mendaftarkan nama, alamat, port, ID instance, dan health check ke Consul. Node.js mencari instance berstatus sehat dengan query Consul `passing=true`; Sales menggunakan hasil discovery untuk memanggil Allocation dan Inventory. | Jalankan `GET /api/discovery` dan lihat Consul UI. Ini membuktikan lookup layanan oleh aplikasi, bukan lookup Sales oleh Nginx. |
| Nama layanan, bukan alamat IP tetap | Antar-container menggunakan nama layanan/alamat yang terdaftar, sehingga alamat IP container tidak ditulis tetap di kode pemanggil. | Pada proyek ini nama/endpoint lookup berasal dari Consul untuk panggilan antarlayanan. Nginx menggunakan DNS internal Docker untuk upstream Sales. |
| API Gateway dan routing | Nginx menerima request dari frontend dan meneruskan path API ke backend yang sesuai. | `nginx/nginx.conf` berisi routing ke service. Berbeda dari contoh gateway yang melakukan discovery registry, upstream Sales di sini di-resolve oleh DNS Docker. |
| Load balancing beberapa instance | Keenam layanan aplikasi berjalan dengan tiga replika. Gateway utama memakai Nginx `least_conn`, yang memilih backend dengan koneksi aktif paling sedikit. | `docker compose ps` menunjukkan replika; benchmark mencatat ID instance untuk setiap layanan. |
| Perbandingan kinerja Round Robin dan Least Connections | Dua gateway memakai konfigurasi Nginx identik kecuali algoritma upstream: gateway utama memakai `least_conn`, gateway profil benchmark memakai Round Robin bawaan Nginx. Keduanya mengakses replika yang sama untuk tiap layanan. | `node tests/load-balancing-benchmark.mjs` menguji endpoint sintetis pada Auth, Master Data, Inventory, Allocation, Sales, dan Report. Hasil memuat throughput, latensi, distribusi instance, dan kegagalan per putaran serta agregat. Endpoint hanya dapat dipakai Super Admin; hasilnya bukan benchmark transaksi bisnis atau bukti bahwa satu algoritma selalu lebih unggul. |
| Komunikasi antarservice | Panggilan layanan yang diperlukan untuk transaksi menggunakan HTTP/JSON secara sinkron setelah alamat tujuan ditemukan. Event laporan dipublikasikan secara asinkron melalui RabbitMQ dengan pola outbox. | Ini setara pada tingkat konsep komunikasi layanan, tetapi bukan implementasi Spring `RestTemplate` `@LoadBalanced` pada materi. |
| Health check dan instance sehat | Registrasi Consul menyertakan pemeriksaan endpoint `/health`; discovery Node.js hanya meminta instance dengan status `passing`. | `GET /api/discovery` menunjukkan layanan yang berhasil ditemukan dan merespons. Waktu pemulihan setelah kegagalan belum diuji sebagai pengujian failover. |
| Replikasi dan kepemilikan data | Tiga replika pada masing-masing layanan aplikasi berbagi PostgreSQL; replika Report juga memakai antrean RabbitMQ bersama. | Ini bukan database terpisah untuk setiap service. Konsistensi transaksi ditangani pada alur aplikasi/database, bukan dijamin hanya oleh load balancing. |

### Cara menyampaikan hasil secara akurat

Kesimpulan yang didukung implementasi: **AgriPay menerapkan service discovery berbasis Consul untuk komunikasi antarlayanan, serta menyediakan perbandingan Round Robin dan `least_conn` pada Nginx terhadap tiga replika dari setiap layanan aplikasi melalui DNS Docker.** Gateway aplikasi tetap memakai `least_conn`; gateway Round Robin hanya diaktifkan untuk eksperimen. Benchmark menggunakan endpoint sintetis dan tidak menjalankan transaksi bisnis.

Demonstrasi yang dapat direproduksi saat stack Docker aktif:

1. Jalankan `docker compose ps` untuk menunjukkan replika dan status layanan.
2. Jalankan `GET /api/discovery` (contoh perintah ada di bagian [Verifikasi service discovery](#f-verifikasi-service-discovery)) untuk menunjukkan Sales menemukan Allocation dan Inventory.
3. Kirim beberapa request paralel ke `/api/sales/whoami` dan simpan respons `instanceId` sebagai bukti request mencapai replika yang berbeda.
4. Aktifkan gateway Round Robin dan jalankan benchmark yang tercantum pada bagian [Benchmark load balancing](#benchmark-load-balancing).
5. Jalankan `node tests/api-smoke.mjs` dan `node tests/allocation-transfer.mjs` untuk pengujian fungsional.

Benchmark menggunakan beban waktu respons sintetis yang bervariasi dan Super Admin, bukan transaksi yang mengubah stok atau kuota. Hasil pengukuran harus disimpan dan dilaporkan bersama kondisi pengujian; jangan mengklaim salah satu algoritma lebih baik sebelum membandingkan hasil aktual.

## Kebutuhan fungsional

| Kebutuhan | Bukti implementasi |
|---|---|
| FR-01 — Data master distributor, gudang, kios, dan petani | Menu **Data Mitra & Produk**, Master Data Service, tabel `app_distributors`, `app_warehouses`, `app_kiosks`, `app_farmers`; empat contoh data tersedia per kategori |
| FR-02 — Penerimaan dari distributor | `POST /api/inventory/receipts`; validasi master, penambahan stok gudang, dan event `inventory.received` |
| FR-03 — Stok setiap lokasi | `GET /api/inventory/stock`; tabel `app_stock` |
| FR-04 — Alokasi kios | `POST /api/allocations/allocations`; tetapkan kuota penerimaan dan kuota penjualan secara terpisah, Allocation Service memeriksa stok gudang melalui Consul |
| FR-05 — Penjualan kepada petani | `POST /api/sales/transactions`; harga per kg diambil dari katalog dan total penjualan disimpan di `sales_transactions` |
| FR-06 — Validasi hak penerimaan | Allocation Service memeriksa alokasi aktif dan mengurangi kuota penerimaan secara atomik saat stok diterima kios; kuota penjualan dicatat terpisah |
| FR-07 — Pemindahan stok | `POST /api/inventory/movements`; validasi stok, konsumsi kuota penerimaan, kompensasi jika tahap stok gagal, dan pencatatan distribusi |
| FR-08 — Riwayat aktivitas | Menu **Laporan & Riwayat** menampilkan penjualan, penerimaan, distribusi, dan alokasi pada kategori terpisah; tampilan operasional menyembunyikan event kuota internal, sedangkan mode audit menampilkan semua event; waktu dalam WIB |
| FR-09 — Laporan | `GET /api/reports` mendukung filter tanggal/jenis; `GET /api/reports/export.csv` mengunduh CSV |

## Matriks menu per peran

| Peran | Menu |
|---|---|
| Super Admin | Semua menu dan Manajemen Pengguna |
| Administrator | Data Mitra, Atur Jatah Kios, dan Laporan & Riwayat |
| Pengelola gudang | Kelola Stok, Pindahkan Pupuk, Atur Jatah Kios, dan Laporan |
| Pengelola kios | Catat Penjualan, Stok Kios Saya, dan Laporan Kios |

## Login demo

| Peran | Username | Password |
|---|---|---|
| Super Admin | `superadmin` | `superadmin123` |
| Administrator | `admin` | `admin123` |
| Pengelola gudang | `gudang` | `gudang123` |
| Pengelola kios | `kios` | `kios123` |

Data contoh awal tersedia untuk gudang `GDG-01`, kios `KIOSK-01`, dan petani `PETANI-01`. Stok awal hanya ditempatkan di gudang; stok kios harus diterima melalui alokasi dan pemindahan. Skrip inisialisasi tidak menghapus stok yang sudah tersimpan pada volume database lama. Password disimpan sebagai bcrypt setelah Auth Service melakukan bootstrap.
Data demo menyediakan empat distributor, gudang, kios, dan petani. Harga katalog juga hanya simulasi (Urea Rp2.500/kg, NPK Rp3.500/kg, Organik Rp2.000/kg), bukan harga resmi; total penjualan dihitung dari harga per kg dikalikan jumlah kg.
Ringkasan beranda menampilkan total penjualan dan jumlah transaksi sepanjang riwayat tersimpan; kartu stok menipis tetap menghitung lokasi dengan stok paling banyak 100 kg.

> Untuk penggunaan produksi, ganti nama data master, tambahkan akun pengguna permanen, dan masukkan harga pupuk resmi pada tabel katalog. Nilai yang ada saat ini hanya data demo.

## Menjalankan

Pastikan Docker aktif, lalu jalankan dari root proyek:

```powershell
docker compose up --build -d
docker compose ps
```

Buka frontend di `http://localhost` (atau port `NGINX_PORT` yang diatur pada `.env`). UI Consul tersedia di `http://localhost:8500`.

Untuk menerapkan perubahan skema dan mengisi event laporan dari data operasional lama pada database yang sudah ada, jalankan `docker compose run --rm schema-init`. Pengisian ini idempoten; event yang sudah tercatat tidak dibuat ulang.

## Cara Pengujian dan Bukti Demonstrasi

Bagian ini digunakan sebagai panduan pengujian untuk dosen atau penguji. Jalankan perintah dari root repository melalui PowerShell.

### A. Verifikasi kondisi infrastruktur

Tunjukkan bahwa seluruh service dan database aktif:

```powershell
docker compose ps
```

Status yang harus ditunjukkan:

- PostgreSQL berstatus `healthy`.
- RabbitMQ berstatus `healthy`.
- Consul berstatus `healthy`.
- Masing-masing dari enam layanan aplikasi (Auth, Master Data, Inventory, Allocation, Sales, dan Report) memiliki tiga replika aktif.
- Nginx load balancer dan frontend aktif.

### B. Verifikasi aplikasi melalui web

Buka `http://localhost` atau `http://127.0.0.1`.

Gunakan akun berikut:

| Peran | Username | Password | Akses utama |
|---|---|---|---|
| Super Admin | `superadmin` | `superadmin123` | Semua menu dan Manajemen Pengguna |
| Administrator | `admin` | `admin123` | Data Mitra, Atur Jatah Kios, dan Laporan |
| Pengelola gudang | `gudang` | `gudang123` | Kelola Stok, Pindahkan Pupuk, dan Alokasi |
| Pengelola kios | `kios` | `kios123` | Catat Penjualan dan Stok Kios Saya |

Urutan demonstrasi web yang direkomendasikan:

1. Login sebagai **Pengelola gudang**.
2. Buka **Kelola Stok**, pilih **Penerimaan**, lalu catat pupuk masuk pada gudang.
3. Buka halaman stok dan tunjukkan jumlah pupuk bertambah.
4. Buka **Atur Jatah Kios**, lalu buat alokasi untuk `KIOSK-01`.
5. Buka **Pindahkan Pupuk**, pindahkan stok dari gudang ke kios, lalu cek stok pada masing-masing lokasi.
6. Login sebagai **Pengelola kios**.
7. Buka **Stok Kios Saya** dan pastikan hanya menampilkan `KIOSK-01`.
8. Buka **Catat Penjualan**, pilih petani dan produk, lalu catat transaksi.
9. Coba penjualan melebihi stok atau kuota untuk membuktikan penolakan dan pesan kesalahan.
10. Buka **Laporan & Riwayat**, coba filter tanggal/kategori, lalu unduh CSV.
11. Login sebagai **Super Admin** untuk membuka **Manajemen Pengguna**.
12. Tambahkan pengguna baru, tetapkan peran, dan pilih kode kios untuk Petugas Kios.

Simpan screenshot untuk bukti: status Docker, halaman Ringkasan, penerimaan stok, alokasi, penjualan berhasil, penjualan ditolak, pemindahan, laporan, dan Manajemen Pengguna.

### C. Verifikasi login dan hak akses melalui terminal

Login sebagai Super Admin:

```powershell
$superAdmin = Invoke-RestMethod `
  -Method Post `
  -Uri "http://127.0.0.1/api/auth/login" `
  -ContentType "application/json" `
  -Body (@{ username="superadmin"; password="superadmin123" } | ConvertTo-Json)

$headers = @{ Authorization = "Bearer $($superAdmin.token)" }
$superAdmin.user
```

Login sebagai Petugas Kios:

```powershell
$kiosk = Invoke-RestMethod `
  -Method Post `
  -Uri "http://127.0.0.1/api/auth/login" `
  -ContentType "application/json" `
  -Body (@{ username="kios"; password="kios123" } | ConvertTo-Json)

$kioskHeaders = @{ Authorization = "Bearer $($kiosk.token)" }
$kiosk.user
```

Respons petugas kios harus menyertakan `"kioskCode": "KIOSK-01"`.

### D. Verifikasi stok dan data milik kios

Gunakan token Petugas Kios:

```powershell
$kioskStock = Invoke-RestMethod `
  "http://127.0.0.1/api/inventory/stock" `
  -Headers $kioskHeaders

$kioskStock
```

Semua baris harus memiliki `location_code = KIOSK-01`. Verifikasi riwayat transaksi kios:

```powershell
$kioskTransactions = Invoke-RestMethod `
  "http://127.0.0.1/api/sales/transactions" `
  -Headers $kioskHeaders

$kioskTransactions
```

Semua baris transaksi harus memiliki `kiosk_id = KIOSK-01`.

### E. Verifikasi load balancing Sales Service

Gunakan token Super Admin:

```powershell
1..12 | ForEach-Object {
  Invoke-RestMethod `
    "http://127.0.0.1/api/sales/whoami" `
    -Headers $headers
}
```

Respons dapat menunjukkan beberapa `instanceId` berbeda:

```text
instanceId
----------
sales-service-1
sales-service-2
sales-service-3
```

Ringkas instance unik yang diterima:

```powershell
$whoamiResults = 1..12 | ForEach-Object {
  Invoke-RestMethod "http://127.0.0.1/api/sales/whoami" -Headers $headers
}

$whoamiResults.instanceId | Sort-Object -Unique
```

### Benchmark load balancing

Benchmark membandingkan gateway Round Robin dengan gateway utama `least_conn` pada endpoint sintetis di keenam layanan aplikasi. Kedua gateway menggunakan konfigurasi proxy dan jumlah replika yang sama. Endpoint hanya dapat diakses Super Admin dan tidak mengubah data bisnis.

Aktifkan gateway Round Robin:

```powershell
docker compose --profile benchmark up -d --build sales-load-balancer-round-robin
```

Jalankan benchmark (default: 240 request per layanan, algoritma, dan ronde; 30 request serentak; tiga ronde). Keenam layanan diuji, sehingga totalnya 4.320 request per algoritma dan 8.640 request untuk kedua algoritma:

```powershell
node tests/load-balancing-benchmark.mjs
```

Jalankan langsung untuk melihat JSON di terminal. Untuk menyimpan salinan UTF-8 bagi laporan:

```powershell
node tests/load-balancing-benchmark.mjs | Out-File -FilePath benchmark-results.json -Encoding utf8
```

Parameter yang dapat diatur: `BENCHMARK_REQUESTS`, `BENCHMARK_CONCURRENCY`, `BENCHMARK_ROUNDS`, `AGRIPAY_BASE_URL`, dan `AGRIPAY_ROUND_ROBIN_URL`. Setiap layanan memiliki endpoint sintetis terlindungi yang memakai waktu kerja deterministik bervariasi 35–210 ms dan tidak mengubah data bisnis. JSON keluaran memuat metrik dan distribusi instance per putaran serta hasil agregat, terpisah menurut layanan dan algoritma. Pengujian ini mengukur endpoint sintetis pada API backend, bukan kinerja keseluruhan transaksi bisnis.

Setelah selesai, hentikan gateway eksperimen:

```powershell
docker compose --profile benchmark stop sales-load-balancer-round-robin
```

### F. Verifikasi service discovery

Panggil discovery dengan token Super Admin:

```powershell
$discovery = Invoke-RestMethod `
  "http://127.0.0.1/api/discovery" `
  -Headers $headers

$discovery
```

Respons harus memuat instance Sales, instance Allocation, dan instance Inventory yang ditemukan melalui Consul.

Bukti visual tambahan dapat dilihat pada:

- Consul UI: `http://127.0.0.1:8500/ui/dc1/services`
- RabbitMQ UI: `http://127.0.0.1:15672`

### G. Verifikasi data tersimpan pada PostgreSQL

Masuk ke PostgreSQL:

```powershell
docker compose exec postgres psql -U $env:POSTGRES_USER -d $env:POSTGRES_DB
```

Contoh query bukti:

```sql
SELECT * FROM app_stock ORDER BY location_type, location_code, fertilizer;
SELECT * FROM sales_transactions ORDER BY created_at DESC LIMIT 20;
SELECT * FROM app_allocations ORDER BY id DESC;
SELECT * FROM app_movements ORDER BY moved_at DESC LIMIT 20;
SELECT * FROM app_receipts ORDER BY received_at DESC LIMIT 20;
SELECT id, username, role, kiosk_code FROM users;
```

Keluar dari PostgreSQL:

```sql
\q
```

Tabel yang harus disebutkan saat presentasi:

- `users`: identitas dan peran pengguna.
- `app_stock`: stok gudang dan kios.
- `app_allocations`: kuota alokasi kios.
- `sales_transactions`: transaksi penjualan.
- `app_movements`: riwayat pemindahan stok.
- `app_receipts`: penerimaan dari distributor.
- `app_domain_outbox` dan `report_events`: event dan proyeksi laporan.

## Pengujian smoke API

Pastikan stack Docker aktif, lalu jalankan:

```powershell
node tests/api-smoke.mjs
```

Pengujian memeriksa login Super Admin, ringkasan penjualan kumulatif, identitas kios, filter stok/transaksi kios, tiga instance Sales, service discovery, status layanan melalui API, dan endpoint laporan.

Uji integrasi kuota (memerlukan stack Docker aktif) menjalankan transfer serentak ke kios sementara, memastikan kuota penerimaan tidak terlampaui, lalu memeriksa bahwa batas penjualan yang terpisah juga diterapkan:

```powershell
node tests/allocation-transfer.mjs
```

Skrip menghapus kios dan transaksi uji serta mengembalikan stok gudang setelah selesai.

### H. Checklist bukti kebutuhan FR-01 sampai FR-09

| Kebutuhan | Bukti web | Bukti terminal/API |
|---|---|---|
| FR-01 | Tambahkan atau periksa distributor, gudang, kios, petani | Query data master pada PostgreSQL |
| FR-02 | Catat penerimaan dari **Kelola Stok** | Stok gudang bertambah dan event penerimaan muncul |
| FR-03 | Bandingkan stok Gudang/Kios | `GET /api/inventory/stock` |
| FR-04 | Buat alokasi untuk kios | `/api/allocations/allocations` dan tabel `app_allocations` |
| FR-05 | Buat penjualan kepada petani | `/api/sales/transactions` dan `sales_transactions` |
| FR-06 | Coba penjualan di atas kuota/stok | Respons penolakan `422/409` beserta pesan |
| FR-07 | Pindahkan stok antar lokasi | `/api/inventory/movements` dan tabel `app_movements` |
| FR-08 | Buka riwayat/laporan | `/api/reports` dan `report_events` |
| FR-09 | Filter laporan, ekspor CSV | `/api/reports/export.csv` |

### I. Paket bukti yang direkomendasikan saat presentasi

Siapkan folder atau arsip yang berisi:

1. Screenshot halaman login dan empat dashboard/peran.
2. Screenshot penerimaan, alokasi, pemindahan, penjualan berhasil, dan penjualan ditolak.
3. Screenshot laporan serta file CSV hasil ekspor.
4. Screenshot `/api/sales/whoami` yang memperlihatkan beberapa instance.
5. Screenshot `/api/discovery` dan Consul UI.
6. Screenshot output `docker compose ps`.
7. Screenshot output `node tests/api-smoke.mjs`.
8. Screenshot query PostgreSQL untuk stok, transaksi, alokasi, dan pengguna.
9. Screenshot Manajemen Pengguna: daftar, tambah, dan perlindungan akun aktif.
10. File kode backend Node.js dan Python/Flask sebagai bukti implementasi arsitektur dua bahasa.

Urutan presentasi yang direkomendasikan:

1. Tunjukkan arsitektur dan status Docker.
2. Demonstrasikan alur dari distributor sampai laporan.
3. Buktikan isolasi data Petugas Kios.
4. Buktikan load balancing tiga instance Sales.
5. Buktikan service discovery melalui Consul.
6. Buktikan penyimpanan database dan event laporan.
7. Jalankan smoke test otomatis.
8. Tunjukkan perbedaan peran dan alur penerimaan/pemindahan/penjualan.

## Membuktikan load balancing dan service discovery

Login untuk memperoleh token:

```powershell
$login = Invoke-RestMethod -Method Post `
  -Uri "http://localhost/api/auth/login" `
  -ContentType "application/json" `
  -Body (@{ username="admin"; password="admin123" } | ConvertTo-Json)
$headers = @{ Authorization = "Bearer $($login.token)" }
```

Panggil endpoint Sales berkali-kali untuk melihat instance yang menangani request:

```powershell
1..8 | ForEach-Object {
  Invoke-RestMethod "http://localhost/api/sales/whoami" -Headers $headers
}
```

Lihat instance yang ditemukan dinamis melalui Consul:

```powershell
Invoke-RestMethod "http://localhost/api/discovery" -Headers $headers
```

Respons discovery menampilkan URL hasil lookup Consul dan ID instance Allocation serta Inventory yang merespons. Di Consul UI, status layanan dapat dilihat pada **Services**. Informasi kesehatan tidak ditampilkan pada UI aplikasi; endpoint `/api/service-status` tetap digunakan oleh smoke test.

## Metode SDLC: V-Model

Proyek menggunakan V-Model, bukan Agile/Scrum/Sprint:

Tahap kiri V-Model ditelusurkan ke pasangan verifikasi di sisi kanan. Status pengujian dibedakan antara otomatis yang tersedia dan pemeriksaan penerimaan manual:

| Tahap kebutuhan/desain | Artefak implementasi | Pasangan verifikasi |
|---|---|---|
| FR-01: data mitra dan pengguna | Master Data Service, Auth Service, menu Data Mitra/Manajemen Pengguna | **Manual:** buat dan periksa data distributor, gudang, kios, petani, serta pengguna dari UI. |
| FR-02: penerimaan pupuk | Inventory Service, tabel penerimaan dan riwayat | **Manual:** catat penerimaan, lalu pastikan stok gudang dan riwayat berubah. |
| FR-03: stok tiap lokasi | Inventory Service, tabel stok | **Otomatis:** `api-smoke.mjs` memeriksa isolasi stok kios; **manual:** periksa stok gudang dan kios sesudah transfer. |
| FR-04: alokasi kios | Allocation Service dan menu Atur Jatah Kios | **Otomatis:** `allocation-transfer.mjs` memeriksa batas penerimaan dan kuota penjualan terpisah. |
| FR-05: penjualan ke petani | Sales Service dan menu Catat Penjualan | **Manual:** catat penjualan berhasil dan pastikan stok serta riwayat diperbarui. |
| FR-06: validasi hak/kuota penerimaan | validasi peran dan konsumsi kuota alokasi secara atomik | **Otomatis:** `api-smoke.mjs` memeriksa isolasi kios dan akses status layanan; `allocation-transfer.mjs` memeriksa batas kuota serentak. |
| FR-07: pemindahan antar lokasi | Inventory Service dengan kompensasi Saga | **Otomatis:** `allocation-transfer.mjs` melakukan transfer serentak dan memeriksa hasil alokasi; **manual:** periksa stok sumber/tujuan. |
| FR-08: riwayat distribusi/transaksi | tabel pergerakan, transaksi, outbox, dan proyeksi laporan | **Otomatis:** kedua skrip memeriksa respons laporan; **manual:** cocokkan detail transaksi dan distribusi. |
| FR-09: laporan | Report Service, filter, dan ekspor CSV | **Otomatis:** `api-smoke.mjs` memeriksa struktur laporan; **manual:** uji filter dan buka hasil CSV. |
| Desain sistem dan komponen | Nginx, Consul, enam service aplikasi (masing-masing tiga replika), PostgreSQL, RabbitMQ, dan Docker Compose | **Otomatis:** smoke test memeriksa load balancing, discovery, status service, dan laporan; benchmark membandingkan Round Robin dengan `least_conn` pada endpoint sintetis keenam service; **manual:** `docker compose ps` serta alur end-to-end berbasis peran. |

Validasi otomatis yang tersedia:

1. `node tests/api-smoke.mjs`: autentikasi/isolasi kios, beberapa replika Sales, pembatasan endpoint benchmark, service discovery, status Consul, dan laporan.
2. `node tests/allocation-transfer.mjs`: persaingan pemindahan, batas penerimaan/penjualan terpisah, dan proyeksi laporan.
3. `node tests/load-balancing-benchmark.mjs`: pengukuran komparatif Round Robin vs Least Connections untuk keenam layanan; bangun ulang stack dan aktifkan gateway profil `benchmark` terlebih dahulu.
4. Pemeriksaan penerimaan FR yang ditandai **Manual** di atas perlu dijalankan dan didokumentasikan saat demonstrasi. Proyek belum mengklaim bahwa seluruh FR memiliki tes otomatis terpisah.
