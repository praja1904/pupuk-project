import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import "./main.css";

const fertilizerPresentation = {
  UREA: { type: "Nitrogen", image: "/images/urea.svg" },
  NPK: { type: "NPK", image: "/images/npk.svg" },
  ORGANIK: { type: "Organik", image: "/images/organik.svg" }
};

const navItems = [
  { id: "dashboard", icon: "dashboard", label: "Ringkasan", roles: ["super_admin"] },
  { id: "master", icon: "master", label: "Data Mitra", roles: ["super_admin", "admin"] },
  { id: "allocation", icon: "allocation", label: "Atur Jatah Kios", roles: ["super_admin", "admin", "warehouse"] },
  { id: "stock", icon: "stock", label: "Kelola Stok", roles: ["super_admin", "warehouse"] },
  { id: "distribution", icon: "distribution", label: "Pindahkan Pupuk", roles: ["super_admin", "warehouse"] },
  { id: "reports", icon: "reports", label: "Laporan & Riwayat", roles: ["super_admin", "admin", "warehouse", "kiosk"] },
  { id: "sales", icon: "sales", label: "Catat Penjualan", roles: ["super_admin", "kiosk"] },
  { id: "kiosk-stock", icon: "stock", label: "Stok Kios Saya", roles: ["kiosk"] },
  { id: "users", icon: "master", label: "Manajemen Pengguna", roles: ["super_admin"] }
];

async function api(path, options = {}) {
  let session = null;
  try { session = JSON.parse(localStorage.getItem("agripay_session")); } catch { session = null; }
  const headers = new Headers(options.headers || {});
  if (session?.token) headers.set("Authorization", `Bearer ${session.token}`);
  const response = await fetch(path, { ...options, headers });
  if (response.status === 401) {
    localStorage.removeItem("agripay_session");
    window.dispatchEvent(new Event("agripay-unauthorized"));
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || data.message || "Permintaan tidak berhasil.");
  return data;
}

function formatWibTimestamp(value) {
  return value
    ? new Date(value).toLocaleString("id-ID", { timeZone: "Asia/Jakarta" })
    : "-";
}

function formatRupiah(value) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0
  }).format(Number(value) || 0);
}

function formatKioskCode(value) {
  const match = /^KIOSK-(\d+)$/i.exec(String(value || ""));
  return match ? `KIOSK-${match[1].padStart(2, "0")}` : (value || "-");
}

function formatRelativeTime(value) {
  if (!value) return "Waktu tidak tersedia";
  const elapsedSeconds = Math.max(0, (Date.now() - new Date(value).getTime()) / 1000);
  const units = [
    ["year", 31536000],
    ["month", 2592000],
    ["day", 86400],
    ["hour", 3600],
    ["minute", 60]
  ];
  const relative = new Intl.RelativeTimeFormat("id", { numeric: "auto" });
  const unit = units.find(([, seconds]) => elapsedSeconds >= seconds);
  if (!unit) return "Baru saja";
  return relative.format(-Math.floor(elapsedSeconds / unit[1]), unit[0]);
}

function LeafMark() {
  return <svg viewBox="0 0 32 32" aria-hidden="true"><path d="M27 5C15 5 7 11 7 19c0 5 4 8 9 7 8-2 11-10 11-21Z" fill="currentColor"/><path d="M7 27c4-8 9-12 16-17" fill="none" stroke="#fff" strokeWidth="2"/></svg>;
}

function Icon({ name, size = 20 }) {
  const shapes = {
    dashboard: <><rect x="3" y="3" width="8" height="8" rx="2"/><rect x="13" y="3" width="8" height="5" rx="2"/><rect x="13" y="10" width="8" height="11" rx="2"/><rect x="3" y="13" width="8" height="8" rx="2"/></>,
    sales: <><path d="M5 7h14l-1.3 13H6.3L5 7Z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/><path d="M12 12v4m-2-2h4"/></>,
    stock: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 12 9 5 9-5M3 16l9 5 9-5"/></>,
    allocation: <><circle cx="12" cy="12" r="9"/><path d="M12 7v10m-3-7 3-3 3 3m-6 4 3 3 3-3"/></>,
    distribution: <><path d="M7 7h13l-3-3m3 3-3 3M17 17H4l3 3m-3-3 3-3"/></>,
    master: <><circle cx="9" cy="8" r="3"/><path d="M3 20v-1a6 6 0 0 1 12 0v1H3Zm13-9a3 3 0 1 0 0-6m1 9a5 5 0 0 1 4 5"/></>,
    reports: <><path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5m-10 4h7m-7 4h7m-7 4h4"/></>,
    menu: <><path d="M4 6h16M4 12h16M4 18h16"/></>,
    collapse: <><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16m6-10-2 2 2 2"/></>,
    chevron: <><path d="m7 10 5 5 5-5"/></>,
    logout: <><path d="M10 17l5-5-5-5m5 5H3"/><path d="M12 3h6a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-6"/></>,
    close: <><path d="m6 6 12 12M18 6 6 18"/></>,
    copy: <><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
    chart: <><path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 6-7"/></>,
    warehouse: <><path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V10Z"/><path d="M9 21v-7h6v7"/></>,
    store: <><path d="M3 10h18l-2-6H5l-2 6Z"/><path d="M5 10v10h14V10m-9 10v-6h4v6"/></>,
    clock: <><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></>,
    package: <><path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="M3 8v9l9 5 9-5V8m-9 5v9"/></>,
    trend: <><path d="m3 17 6-6 4 4 8-9"/><path d="M15 6h6v6"/></>,
    search: <><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></>,
    check: <><path d="m5 12 4 4L19 6"/></>,
    alert: <><path d="M10.3 4.3 2.8 17.4A2 2 0 0 0 4.5 20h15a2 2 0 0 0 1.7-2.6L13.7 4.3a2 2 0 0 0-3.4 0Z"/><path d="M12 9v4m0 3h.01"/></>
  };
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">{shapes[name] || shapes.package}</svg>;
}

function Login({ onLogin }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ username, password })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Login gagal");
      localStorage.setItem("agripay_session", JSON.stringify(data));
      onLogin(data);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-page">
      <section className="login-visual">
        <div className="login-brand"><span><LeafMark /></span><strong>AgriPay</strong></div>
        <div className="login-copy">
          <span className="login-kicker">PORTAL DISTRIBUSI PUPUK</span>
          <h1>Distribusi pupuk yang terukur untuk petani Indonesia.</h1>
          <p>Kelola stok, alokasi, penjualan, dan pemantauan distribusi dalam satu platform terpadu.</p>
        </div>
        <div className="login-farm"><img src="/images/hero-farm.svg" alt="Pertanian Indonesia" /></div>
      </section>
      <section className="login-form-side">
        <form className="login-card" onSubmit={submit}>
          <span className="login-welcome">Selamat datang kembali</span>
          <h2>Masuk ke AgriPay</h2>
          <label>Username
            <input value={username} onChange={(e) => setUsername(e.target.value)} placeholder="nama pengguna" required />
          </label>
          <label>Password
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required />
          </label>
          {error && <div className="login-error">{error}</div>}
          <button className="login-button" disabled={loading}>{loading ? "Memeriksa..." : "Masuk ke aplikasi"}</button>
        </form>
      </section>
    </main>
  );
}

function App({ user, onLogout }) {
  const initialActive = {
    super_admin: "dashboard",
    admin: "master",
    warehouse: "stock",
    kiosk: "sales"
  }[user.role] || "dashboard";
  const [active, setActive] = useState(initialActive);
  const [mobileMenu, setMobileMenu] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [stockLocationFilter, setStockLocationFilter] = useState("all");
  const [copiedTransactionId, setCopiedTransactionId] = useState("");
  const [history, setHistory] = useState([]);
  const [stock, setStock] = useState([]);
  const [dataLoading, setDataLoading] = useState(true);
  const [dashboardSummary, setDashboardSummary] = useState(null);
  const [dashboardSummaryLoading, setDashboardSummaryLoading] = useState(false);
  const [reportsLoading, setReportsLoading] = useState(false);
  const [allocations, setAllocations] = useState([]);
  const [movements, setMovements] = useState([]);
  const [master, setMaster] = useState({ distributors: [], warehouses: [], kiosks: [], farmers: [], fertilizers: [] });
  const [masterLoading, setMasterLoading] = useState(true);
  const masterLoadCount = useRef(0);
  const [users, setUsers] = useState([]);
  const [usersLoading, setUsersLoading] = useState(false);
  const [reports, setReports] = useState({ summary: {}, events: [] });
  const [reportSummary, setReportSummary] = useState({});
  const [reportFilters, setReportFilters] = useState({ from: "", to: "", type: "", view: "operational" });
  const [kioskId, setKioskId] = useState(user.role === "kiosk" ? (user.kioskCode || "KIOSK-01") : "KIOSK-01");
  const [farmerId, setFarmerId] = useState("PETANI-01");
  const [receipts, setReceipts] = useState([]);
  const [item, setItem] = useState("Pupuk Urea");
  const [quantity, setQuantity] = useState(1);
  const [notice, setNotice] = useState(null);
  const [processing, setProcessing] = useState(false);
  const [dialog, setDialog] = useState(null);
  const products = master.fertilizers.map(fertilizer => ({
    ...fertilizer,
    ...(fertilizerPresentation[fertilizer.code] || { type: "Pupuk", image: "/images/urea.svg" })
  }));
  const selectedProduct = products.find(product => product.name === item);
  const estimatedTotal = Number(quantity) > 0
    ? Number(quantity) * Number(selectedProduct?.price_per_kg || 0)
    : 0;

  async function loadAll() {
    setDataLoading(true);
    try {
      if (user.role === "kiosk") {
        const [transactions, stockRows] = await Promise.all([
          api("/api/sales/transactions"),
          api("/api/inventory/stock")
        ]);
        setHistory(transactions);
        setStock(stockRows);
      } else if (user.role === "admin") {
        const [allocationRows] = await Promise.all([
          api("/api/allocations/allocations")
        ]);
        setAllocations(allocationRows);
      } else {
        const requests = [
          api("/api/sales/transactions"),
          api("/api/inventory/stock"),
          api("/api/allocations/allocations")
        ];
        if (user.role === "warehouse" || user.role === "super_admin") {
          requests.push(api("/api/inventory/movements"), api("/api/inventory/receipts"));
        }
        const results = await Promise.all(requests);
        setHistory(results[0]);
        setStock(results[1]);
        setAllocations(results[2]);
        if (results.length > 3) {
          setMovements(results[3]);
          setReceipts(results[4]);
        }
      }
    } finally {
      setDataLoading(false);
    }
  }

  async function loadMaster() {
    masterLoadCount.current += 1;
    setMasterLoading(true);
    try {
      const entries = await Promise.all(["distributors", "warehouses", "kiosks", "farmers", "fertilizers"].map(async type => {
        return [type, await api(`/api/master/${type}`)];
      }));
      setMaster(Object.fromEntries(entries));
    } finally {
      masterLoadCount.current -= 1;
      if (masterLoadCount.current === 0) setMasterLoading(false);
    }
  }

  async function loadDashboardSummary() {
    setDashboardSummaryLoading(true);
    try {
      setDashboardSummary(await api("/api/sales/summary"));
    } finally {
      setDashboardSummaryLoading(false);
    }
  }

  async function loadReports() {
    setReportsLoading(true);
    const query = new URLSearchParams(Object.entries(reportFilters).filter(([, value]) => value));
    const summaryQuery = new URLSearchParams(Object.entries({ ...reportFilters, type: "" }).filter(([, value]) => value));
    try {
      const [filteredReports, summary] = await Promise.all([
        api(`/api/reports${query.toString() ? `?${query}` : ""}`),
        api(`/api/reports?${summaryQuery}`)
      ]);
      setReports(filteredReports);
      setReportSummary(summary.summary);
    } finally {
      setReportsLoading(false);
    }
  }

  async function loadUsers() {
    setUsersLoading(true);
    try {
      setUsers(await api("/api/auth/users"));
    } finally {
      setUsersLoading(false);
    }
  }

  async function deleteUser(row) {
    if (!window.confirm(`Hapus pengguna ${row.username}?`)) return;
    try {
      await api(`/api/auth/users/${row.id}`, { method: "DELETE" });
      setNotice({ type: "success", text: `Pengguna ${row.username} berhasil dihapus.` });
      await loadUsers();
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    }
  }

  async function exportReports() {
    const query = new URLSearchParams(Object.entries(reportFilters).filter(([, value]) => value));
    let session = null;
    try { session = JSON.parse(localStorage.getItem("agripay_session")); } catch { session = null; }
    const response = await fetch(`/api/reports/export.csv${query.toString() ? `?${query}` : ""}`, {
      headers: session?.token ? { Authorization: `Bearer ${session.token}` } : {}
    });
    if (response.status === 401) {
      localStorage.removeItem("agripay_session");
      window.dispatchEvent(new Event("agripay-unauthorized"));
    }
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      throw new Error(error.error || "Laporan tidak dapat diekspor.");
    }
    const link = document.createElement("a");
    link.href = URL.createObjectURL(await response.blob());
    link.download = "agripay-report.csv";
    link.click();
    URL.revokeObjectURL(link.href);
  }

  useEffect(() => {
    loadAll().catch(error => setNotice({ type: "error", text: error.message }));
    loadMaster().catch(error => setNotice({ type: "error", text: error.message }));
  }, []);
  useEffect(() => {
    if (active === "dashboard") loadDashboardSummary().catch(error => setNotice({ type: "error", text: error.message }));
    if (active === "master") loadMaster().catch(error => setNotice({ type: "error", text: error.message }));
    if (active === "reports") loadReports().catch(error => setNotice({ type: "error", text: error.message }));
    if (active === "users") loadUsers().catch(error => setNotice({ type: "error", text: error.message }));
  }, [active, reportFilters]);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(null), 4500);
    return () => window.clearTimeout(timer);
  }, [notice]);
  async function submitSale(event) {
    event.preventDefault();
    setNotice(null);
    setProcessing(true);
    try {
      const data = await api("/api/sales/transactions", {
        method: "POST",
        headers: { "content-type": "application/json", "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ kioskId, farmerId, item, quantity: Number(quantity) })
      });
      setNotice({ type: "success", text: `Transaksi ${data.transactionId} berhasil. Total ${formatRupiah(data.totalAmount)}.` });
      await loadAll();
    } catch (error) {
      setNotice({ type: "error", text: error.message });
    } finally {
      setProcessing(false);
    }
  }

  async function copyTransactionId(transactionId) {
    try {
      await navigator.clipboard.writeText(transactionId);
      setCopiedTransactionId(transactionId);
      window.setTimeout(() => setCopiedTransactionId(""), 1500);
    } catch {
      setNotice({ type: "error", text: "Kode transaksi tidak dapat disalin di browser ini." });
    }
  }

  async function quickAction(type) {
    setNotice(null);
    setDialog({ type });
  }

  async function addMaster(type) {
    setDialog({ type: "master", masterType: type });
  }

  async function submitAction(event) {
    event.preventDefault();
    setProcessing(true);
    setNotice(null);
    const values = Object.fromEntries(new FormData(event.currentTarget).entries());
    const action = dialog.type;
    const endpoint = action === "receipt" ? "receipts" : action === "allocation" ? "allocations" : action === "movement" ? "movements" : action === "user" ? "users" : `master/${dialog.masterType}`;
    const body = action === "receipt"
      ? { ...values, quantity: Number(values.quantity) }
      : action === "allocation"
        ? { ...values, quantity: Number(values.quantity), salesQuota: Number(values.salesQuota) }
        : action === "movement"
          ? {
            ...values,
            fromType: values.fromCode.startsWith("GDG") ? "warehouse" : "kiosk",
            toType: values.toCode.startsWith("GDG") ? "warehouse" : "kiosk",
            quantity: Number(values.quantity)
          }
          : action === "user"
            ? { ...values, kioskCode: values.kioskCode || undefined }
            : values;
    try {
      const apiPath = action === "receipt" || action === "movement"
        ? `/api/inventory/${endpoint}`
        : action === "allocation"
          ? `/api/allocations/${endpoint}`
          : action === "user"
            ? "/api/auth/users"
            : `/api/master/${dialog.masterType}`;
      const data = await api(apiPath, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body)
      });
      setDialog(null);
      setNotice({
        type: "success",
        text: action === "user"
          ? "Pengguna berhasil ditambahkan."
          : data.receiptCode || data.allocation_code || data.movementCode
            ? "Berhasil disimpan."
            : "Data mitra berhasil ditambahkan."
      });
      await Promise.all([loadAll(), loadMaster()]);
      if (action === "user") await loadUsers();
      if (active === "reports") await loadReports();
    } catch (error) {
      setDialog(current => current ? { ...current, error: error.message } : current);
    } finally {
      setProcessing(false);
    }
  }

  const kioskCode = user.kioskCode || (user.username === "kios" ? "KIOSK-01" : "");
  const roleVisibleStock = user.role === "kiosk" && kioskCode
    ? stock.filter(row => row.location_type === "kiosk" && row.location_code === kioskCode)
    : stock;
  const roleVisibleHistory = user.role === "kiosk" && kioskCode
    ? history.filter(row => row.kiosk_id === kioskCode)
    : history;
  const stockTotal = roleVisibleStock.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const lowStockCount = roleVisibleStock.filter(row => Number(row.quantity) <= 100).length;
  const stockForDashboard = roleVisibleStock.filter(row => stockLocationFilter === "all" || row.location_type === stockLocationFilter);
  const maxVisibleStock = Math.max(1, ...stockForDashboard.map(row => Number(row.quantity) || 0));
  const dashboardLoading = (dataLoading && !roleVisibleStock.length && !roleVisibleHistory.length) || dashboardSummaryLoading;
  const stockComposition = Object.values(roleVisibleStock.reduce((result, row) => {
    const name = row.fertilizer;
    result[name] = result[name] || { name, quantity: 0 };
    result[name].quantity += Number(row.quantity) || 0;
    return result;
  }, {}));
  const warehousesByCode = Object.fromEntries(master.warehouses.map(row => [row.code, row.name]));
  const kiosksByCode = Object.fromEntries(master.kiosks.map(row => [row.code, row.name]));
  const pageTitle = navItems.find((item) => item.id === active)?.label || "Ringkasan";
  const visibleNavItems = navItems.filter(item => item.roles.includes(user.role));
  const locations = [
    ...master.warehouses.map(row => ({ code: row.code, label: `${row.code} • ${row.name}` })),
    ...master.kiosks.map(row => ({ code: row.code, label: `${row.code} • ${row.name}` }))
  ];
  const allocationCount = ["allocation.created", "allocation.received", "allocation.consumed", "allocation.restored"]
    .reduce((count, eventType) => count + (reportSummary[eventType] || 0), 0);
  const totalReportEvents = Object.values(reportSummary).reduce((count, eventCount) => count + eventCount, 0);
  const reportCategories = [
    { type: "", label: "Semua riwayat", count: totalReportEvents },
    { type: "sales.completed", label: "Penjualan", count: reportSummary["sales.completed"] || 0 },
    { type: "inventory.received", label: "Penerimaan", count: reportSummary["inventory.received"] || 0 },
    { type: "inventory.moved", label: "Distribusi", count: reportSummary["inventory.moved"] || 0 },
    { type: "allocation", label: "Alokasi", count: allocationCount }
  ];
  const roleLabel = {
    super_admin: "Super Admin",
    admin: "Administrator",
    warehouse: "Pengelola Gudang",
    kiosk: "Petugas Kios"
  }[user.role] || user.role;

  return (
    <div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`}>
      {mobileMenu && <button className="sidebar-backdrop" type="button" aria-label="Tutup menu" onClick={() => setMobileMenu(false)} />}
      <aside className={`sidebar ${mobileMenu ? "open" : ""}`}>
        <div className="side-brand">
          <span><LeafMark /></span><div><strong>AgriPay</strong><small>Sistem Pengelolaan</small></div>
          <button className="sidebar-collapse-toggle" type="button" aria-label={sidebarCollapsed ? "Perluas menu" : "Ciutkan menu"} title={sidebarCollapsed ? "Perluas menu" : "Ciutkan menu"} onClick={() => setSidebarCollapsed(!sidebarCollapsed)}><Icon name="collapse" size={18}/></button>
        </div>
        <nav>
          <span className="nav-label">PILIH KEGIATAN</span>
          {visibleNavItems.map((item) => (
            <button key={item.id} type="button" title={sidebarCollapsed ? item.label : undefined} aria-current={active === item.id ? "page" : undefined} className={active === item.id ? "active" : ""} onClick={() => { setActive(item.id); setMobileMenu(false); }}>
              <b><Icon name={item.icon}/></b><span>{item.label}</span>
            </button>
          ))}
        </nav>
        <div className="side-user">
          <div className="side-avatar">{user.username.slice(0, 2).toUpperCase()}</div>
          <div><strong>{user.username}</strong><small>{roleLabel}</small></div>
        </div>
      </aside>

      <section className="workspace">
        <header className="workspace-header">
          <button className="menu-toggle" type="button" aria-label="Buka menu" aria-expanded={mobileMenu} onClick={() => setMobileMenu(!mobileMenu)}><Icon name="menu"/></button>
          <div className="breadcrumbs"><span>AgriPay</span><span aria-hidden="true">/</span><strong>{pageTitle}</strong></div>
          <div className="header-actions">
            <div className="profile-menu">
              <button className="profile-trigger" type="button" aria-haspopup="menu" aria-expanded={profileOpen} onClick={() => setProfileOpen(!profileOpen)}>
                <span className="header-avatar">{user.username[0].toUpperCase()}</span><span className="profile-name">{user.username}</span><Icon name="chevron" size={16}/>
              </button>
              {profileOpen && <div className="profile-dropdown" role="menu">
                <div><strong>{user.username}</strong><small>{roleLabel}</small></div>
                <button type="button" role="menuitem" onClick={() => { setProfileOpen(false); localStorage.removeItem("agripay_session"); onLogout(); }}><Icon name="logout" size={16}/> Keluar</button>
              </div>}
            </div>
          </div>
        </header>

        <main className="page">
          {active === "dashboard" && (
            <>
              <section className="welcome-banner">
                <div><span className="overline">RINGKASAN OPERASIONAL</span><h1>Selamat datang, {user.username}</h1><p>{stockTotal.toLocaleString("id-ID")} kg stok tercatat di seluruh lokasi. Berikut kondisi operasional hari ini.</p></div>
                <div className="welcome-banner-meta"><span>{new Intl.DateTimeFormat("id-ID", { dateStyle: "full", timeZone: "Asia/Jakarta" }).format(new Date())}</span>{user.role !== "warehouse" && <button className="primary-action" type="button" onClick={() => setActive("sales")}><Icon name="sales" size={17}/> Catat penjualan</button>}</div>
              </section>
              <div className="stat-grid">
                {dashboardLoading ? Array.from({ length: 4 }, (_, index) => <StatSkeleton key={index}/>) : <>
                  <StatCard icon="package" tone="green" label="Total stok" value={`${stockTotal.toLocaleString("id-ID")} kg`} helper="Semua lokasi"/>
                  <StatCard icon="trend" tone="blue" label="Total penjualan" value={formatRupiah(dashboardSummary?.totalSales)} helper="Seluruh riwayat transaksi"/>
                  <StatCard icon="sales" tone="amber" label="Total transaksi" value={Number(dashboardSummary?.totalTransactions || 0).toLocaleString("id-ID")} helper="Seluruh riwayat"/>
                  <StatCard icon="alert" tone={lowStockCount ? "red" : "green"} label="Stok menipis" value={lowStockCount.toLocaleString("id-ID")} helper="Lokasi dengan stok ≤ 100 kg"/>
                </>}
              </div>
              <section className="dashboard-chart surface">
                <div className="surface-head"><div><h2>Komposisi Stok Pupuk</h2><p>Total persediaan menurut jenis pupuk di seluruh lokasi.</p></div><Icon name="chart" size={20}/></div>
                <StockCompositionChart rows={stockComposition} loading={dashboardLoading}/>
              </section>
              <div className="dashboard-grid">
                <section className="surface stock-overview">
                  <div className="surface-head"><div><h2>Stok Pupuk</h2><p>Pantau persediaan per lokasi.</p></div><button type="button" onClick={() => setActive("stock")}>Lihat semua</button></div>
                  <div className="stock-location-tabs" role="group" aria-label="Filter lokasi stok">
                    {[["all", "Semua"], ["warehouse", "Gudang"], ["kiosk", "Kios"]].map(([value, label]) => <button key={value} type="button" className={stockLocationFilter === value ? "active" : ""} aria-pressed={stockLocationFilter === value} onClick={() => setStockLocationFilter(value)}>{label}</button>)}
                  </div>
                  <div className="stock-table">
                    {dashboardLoading ? <ListSkeleton/> : stockForDashboard.slice(0, 8).map(row => {
                      const locationName = row.location_type === "warehouse" ? warehousesByCode[row.location_code] : kiosksByCode[row.location_code];
                      const status = Number(row.quantity) <= 0 ? ["Habis", "danger"] : Number(row.quantity) <= 100 ? ["Menipis", "warning"] : ["Aman", "success"];
                      return <div className="stock-row" key={row.id}>
                        <img src={row.fertilizer.includes("NPK") ? "/images/npk.svg" : row.fertilizer.includes("Organik") ? "/images/organik.svg" : "/images/urea.svg"} alt="" />
                        <div className="stock-row-details"><strong>{row.fertilizer}</strong><small>{locationName || (row.location_type === "warehouse" ? "Gudang" : "Kios")} • {row.location_code}</small><ProgressBar value={Number(row.quantity)} max={maxVisibleStock}/></div>
                        <div className="stock-row-value"><b>{Number(row.quantity).toLocaleString("id-ID")} kg</b><Badge tone={status[1]}>{status[0]}</Badge></div>
                      </div>;
                    })}
                    {!stockForDashboard.length && <EmptyState icon="stock" title="Belum ada data stok" description="Stok akan tampil di sini setelah dicatat."/>}
                  </div>
                </section>
                <section className="surface transaction-panel">
                  <div className="surface-head"><div><h2>Transaksi Terbaru</h2><p>Penjualan yang tercatat di kios.</p></div><button type="button" onClick={() => setActive("reports")}>Lihat riwayat</button></div>
                  <div className="transaction-list">
                    {dashboardLoading ? <ListSkeleton/> : roleVisibleHistory.slice(0, 5).map(row => (
                      <article className="transaction-row" key={row.transaction_id}>
                        <span className="tx-icon"><Icon name="check" size={17}/></span>
                        <div className="transaction-details"><strong>{row.item} • {Number(row.quantity).toLocaleString("id-ID")} kg</strong><small>{formatKioskCode(row.kiosk_id)} · {formatRelativeTime(row.created_at)}</small></div>
                        <div className="transaction-actions"><Badge tone="success">Berhasil</Badge><button type="button" aria-label={`Salin kode transaksi ${row.transaction_id}`} title="Salin kode transaksi" onClick={() => copyTransactionId(row.transaction_id)}><Icon name={copiedTransactionId === row.transaction_id ? "check" : "copy"} size={15}/></button><code title={row.transaction_id}>{row.transaction_id.slice(0, 8)}…{row.transaction_id.slice(-6)}</code></div>
                      </article>
                    ))}
                    {!history.length && <EmptyState icon="sales" title="Belum ada transaksi" description="Transaksi penjualan terbaru akan tampil di sini."/>}
                  </div>
                </section>
              </div>
            </>
          )}

          {active === "sales" && (
            <>
              <PageHeader eyebrow="TRANSAKSI" title="Penjualan Pupuk" description="Buat transaksi penjualan kepada petani melalui kios."/>
              <div className="sales-layout">
                <section className="surface">
                  <div className="surface-head"><div><h2>Pilih Produk</h2><p>Pilih pupuk yang akan dijual</p></div></div>
                  <div className="product-grid">{products.map(product => {
                    const available = stock.find(row => row.location_type === "kiosk" && row.location_code === kioskId && row.fertilizer === product.name)?.quantity || 0;
                    return (
                    <button type="button" key={product.name} className={`product-card ${item === product.name ? "selected" : ""}`} onClick={() => setItem(product.name)}>
                      <img src={product.image} alt={product.name}/>                      <div><strong>{product.name}</strong><small>{product.type} • {formatRupiah(product.price_per_kg)}/kg</small></div><span>{available} kg tersedia</span>
                    </button>
                  );})}</div>
                </section>
                <section className="surface sale-form">
                  <div className="surface-head"><div><h2>Detail Penjualan</h2><p>Lengkapi data transaksi</p></div></div>
                  <form onSubmit={submitSale}>
                    <label>Petani<select value={farmerId} onChange={e => setFarmerId(e.target.value)}>{master.farmers.map(row => <option key={row.id} value={row.code}>{row.code} • {row.name}</option>)}</select></label>
                    <label>Kios Pengecer<select value={kioskId} disabled={user.role === "kiosk"} onChange={e => setKioskId(e.target.value)}>{(user.role === "kiosk" ? master.kiosks.filter(row => row.code === (user.kioskCode || "KIOSK-01")) : master.kiosks).map(row => <option key={row.id} value={row.code}>{row.code} • {row.name}</option>)}</select></label>
                    <label>Jenis Pupuk<select value={item} onChange={e => setItem(e.target.value)}>{products.map(p => <option key={p.name}>{p.name}</option>)}</select></label>
                    <label>Jumlah penjualan<input type="number" min="1" value={quantity} onChange={e => setQuantity(e.target.value)} /><small>Satuan: kilogram (kg)</small></label>
                    <div className="sale-price-summary">
                      <small>Harga simulasi, bukan harga resmi</small>
                      <div><span>Harga per kg</span><strong>{formatRupiah(selectedProduct?.price_per_kg || 0)}</strong></div>
                      <div><span>Perkiraan total</span><strong>{formatRupiah(estimatedTotal)}</strong></div>
                    </div>
                    <button className="primary-action full" type="submit" disabled={processing}>{processing ? "Memproses..." : "Proses Penjualan"}</button>
                  </form>
                </section>
              </div>
              <section className="surface recent-full"><div className="surface-head"><div><h2>Riwayat Penjualan</h2><p>Transaksi terakhir</p></div></div><TransactionTable rows={roleVisibleHistory} loading={dataLoading}/></section>
            </>
          )}

          {active === "stock" && (
            <>
              <PageHeader eyebrow="INVENTORI" title="Stok & Gudang" description="Monitor persediaan pada gudang dan kios." actions={<><button type="button" onClick={() => quickAction("receipt")}><Icon name="package" size={16}/> Penerimaan</button><button type="button" onClick={() => quickAction("movement")}><Icon name="distribution" size={16}/> Pindahkan</button></>}/>
              <section className="surface"><div className="surface-head"><div><h2>Persediaan per Lokasi</h2><p>{stock.length} baris stok aktif</p></div></div><StockTable rows={stock} loading={dataLoading}/></section>
              <section className="surface recent-full"><div className="surface-head"><div><h2>Penerimaan dari Distributor</h2><p>Riwayat pupuk masuk ke gudang</p></div></div><ReceiptTable rows={receipts} loading={dataLoading}/></section>
            </>
          )}

          {active === "allocation" && (
            <>
              <PageHeader eyebrow="ALOKASI" title="Hak Penerimaan Kios" description="Kelola kuota pupuk untuk setiap kios pengecer." actions={<button className="primary-action" type="button" onClick={() => quickAction("allocation")}><Icon name="allocation" size={16}/> Buat alokasi</button>}/>
              <section className="surface"><div className="surface-head"><div><h2>Daftar Alokasi</h2><p>Kuota dan pemakaian pupuk</p></div></div><AllocationTable rows={allocations} loading={dataLoading}/></section>
            </>
          )}

          {active === "distribution" && (
            <>
              <PageHeader eyebrow="DISTRIBUSI" title="Riwayat Pemindahan" description="Pemantauan perpindahan stok antar gudang dan kios." actions={<button className="primary-action" type="button" onClick={() => quickAction("movement")}><Icon name="distribution" size={16}/> Pindahkan stok</button>}/>
              <section className="surface"><div className="surface-head"><div><h2>Riwayat Distribusi</h2><p>Seluruh transaksi perpindahan stok</p></div></div><MovementTable rows={movements} loading={dataLoading}/></section>
            </>
          )}

          {active === "kiosk-stock" && (
            <>
              <PageHeader eyebrow="STOK KIOS" title={`Stok ${kioskCode || "Kios Saya"}`} description="Pantau pupuk yang tersedia pada kios ini."/>
              <section className="surface"><div className="surface-head"><div><h2>Persediaan Kios</h2><p>Stok milik kios yang sedang masuk.</p></div></div><StockTable rows={roleVisibleStock} loading={dataLoading}/></section>
              <section className="surface recent-full"><div className="surface-head"><div><h2>Transaksi Kios</h2><p>Penjualan pada kios ini.</p></div></div><TransactionTable rows={roleVisibleHistory} loading={dataLoading}/></section>
            </>
          )}

          {active === "users" && (
            <>
              <PageHeader eyebrow="SUPER ADMIN" title="Manajemen Pengguna" description="Kelola akun, peran, dan asosiasi kios pengguna." actions={<button className="primary-action" type="button" onClick={() => quickAction("user")}><Icon name="master" size={16}/> Tambah pengguna</button>}/>
              <section className="surface">
                <div className="surface-head"><div><h2>Daftar Pengguna</h2><p>{usersLoading ? "Memuat pengguna..." : `${users.length} akun terdaftar`}</p></div></div>
                {usersLoading ? <ListSkeleton/> : <DataTable
                  label="pengguna"
                  rows={users}
                  emptyTitle="Belum ada pengguna"
                  columns={[
                    { key: "username", label: "Username" },
                    { key: "role", label: "Peran", render: row => ({
                      super_admin: "Super Admin",
                      admin: "Admin",
                      warehouse: "Pengelola Gudang",
                      kiosk: "Petugas Kios"
                    }[row.role] || row.role) },
                    { key: "kiosk_code", label: "Kios", render: row => row.kiosk_code ? formatKioskCode(row.kiosk_code) : "-" },
                    { key: "actions", label: "Aksi", render: row => row.username === user.username
                      ? <span className="status-badge info">Sedang digunakan</span>
                      : <button type="button" className="danger-text-button" onClick={() => deleteUser(row)}>Hapus</button> }
                  ]}
                />}
              </section>
            </>
          )}

          {active === "master" && (
            <>
              <PageHeader eyebrow="DATA REFERENSI" title="Data Mitra & Produk" description="Kelola distributor, gudang, kios, petani, serta katalog dan harga pupuk."/>
              <section className="master-grid-page">{Object.entries(master).map(([type, rows]) => (
                <article className="surface master-card-page" key={type}>
                  <div className="surface-head"><div><h2>{{ distributors:"Distributor", warehouses:"Gudang", kiosks:"Kios Pengecer", farmers:"Petani", fertilizers:"Jenis Pupuk" }[type]}</h2><p>{rows.length} data terdaftar</p></div><button type="button" onClick={() => addMaster(type)}>+ Tambah</button></div>
                  <DataTable
                    label={{ distributors: "distributor", warehouses: "gudang", kiosks: "kios", farmers: "petani", fertilizers: "produk" }[type]}
                    rows={rows}
                    loading={masterLoading}
                    columns={type === "fertilizers" ? [
                      { key: "code", label: "Kode" },
                      { key: "name", label: "Produk" },
                      { key: "price_per_kg", label: "Harga/kg", render: row => `${formatRupiah(row.price_per_kg)} • Simulasi` }
                    ] : [
                      { key: "code", label: "Kode" },
                      { key: "name", label: "Nama" },
                      { key: type === "farmers" ? "phone" : "address", label: type === "farmers" ? "Telepon" : "Alamat" }
                    ]}
                  />
                </article>
              ))}</section>
            </>
          )}

          {active === "reports" && (
            <>
              <PageHeader eyebrow="PELAPORAN BERBASIS EVENT" title="Laporan Pupuk" description={reportFilters.view === "operational" ? "Ringkasan kegiatan utama yang mudah dibaca, tanpa baris teknis pemakaian kuota." : "Jejak event lengkap untuk menelusuri proses dan kompensasi antarservice."} actions={<><button className="secondary-button" type="button" onClick={() => window.print()}>Cetak / Simpan PDF</button><button className="primary-action" type="button" onClick={() => exportReports().catch(error => setNotice({ type: "error", text: error.message }))}>Unduh Excel (CSV)</button></>}/>
              <section className="surface report-filters">
                <div className="surface-head"><div><h2>Filter aktivitas</h2><p>Pilih rentang waktu dan jenis kegiatan.</p></div></div>
                <div className="filter-fields">
                  <label>Tampilan<select value={reportFilters.view} onChange={event => setReportFilters({ ...reportFilters, view: event.target.value, type: "" })}><option value="operational">Operasional</option><option value="audit">Audit teknis</option></select></label>
                  <label>Dari tanggal<input type="date" value={reportFilters.from} onChange={event => setReportFilters({ ...reportFilters, from: event.target.value })} /></label>
                  <label>Sampai tanggal<input type="date" value={reportFilters.to} onChange={event => setReportFilters({ ...reportFilters, to: event.target.value })} /></label>
                </div>
                <div className="report-category-tabs" aria-label="Filter kategori laporan">
                  {reportCategories.map(category => <button key={category.type || "all"} type="button" className={reportFilters.type === category.type ? "active" : ""} onClick={() => setReportFilters({ ...reportFilters, type: category.type })}>{category.label}<strong>{category.count}</strong></button>)}
                </div>
              </section>
              <div className="stat-grid reports">
                <article><span className="stat-icon green">▦</span><div><small>Total aktivitas</small><strong>{totalReportEvents}</strong></div></article>
                <article><span className="stat-icon gold">↗</span><div><small>Penjualan</small><strong>{reportSummary["sales.completed"] || 0}</strong></div></article>
                <article><span className="stat-icon blue">◇</span><div><small>Penerimaan</small><strong>{reportSummary["inventory.received"] || 0}</strong></div></article>
                <article><span className="stat-icon red">⇄</span><div><small>Distribusi</small><strong>{reportSummary["inventory.moved"] || 0}</strong></div></article>
              </div>
              <section className="surface recent-full"><div className="surface-head"><div><h2>Aktivitas terbaru</h2><p>{reportFilters.view === "operational" ? "Referensi bisnis ditampilkan, ID event internal disembunyikan." : "Mode audit menampilkan ID event untuk penelusuran teknis."}</p></div></div><EventTable rows={user.role === "kiosk" && kioskCode ? reports.events.filter(row => (row.payload?.kioskId || row.payload?.kioskCode) === kioskCode) : reports.events} mode={reportFilters.view} loading={reportsLoading}/></section>
            </>
          )}
        </main>
      </section>
      {dialog && (
        <ActionDialog
          dialog={dialog}
          master={master}
          locations={locations}
          products={products}
          processing={processing}
          error={dialog.error}
          onClose={() => setDialog(null)}
          onSubmit={submitAction}
        />
      )}
      {notice && <Toast notice={notice} onClose={() => setNotice(null)}/>}
    </div>
  );
}

function ActionDialog({ dialog, master, locations, products, processing, error, onClose, onSubmit }) {
  const isMaster = dialog.type === "master";
  const type = isMaster ? "master" : dialog.type;
  const title = isMaster
    ? `Tambah ${({ distributors: "distributor", warehouses: "gudang", kiosks: "kios", farmers: "petani" })[dialog.masterType]}`
    : dialog.type === "user"
      ? "Tambah pengguna"
      : ({ receipt: "Catat pupuk masuk", allocation: "Atur jatah kios", movement: "Pindahkan pupuk" })[type];
  const typeLabel = { distributors: "distributor", warehouses: "gudang", kiosks: "kios pengecer", farmers: "petani", fertilizers: "jenis pupuk" }[dialog.masterType];
  const codePrefix = { distributors: "DIST", warehouses: "GDG", kiosks: "KIOSK", farmers: "PETANI", fertilizers: "PUPUK" }[dialog.masterType];

  function optionList(rows) {
    return rows.map(row => <option key={row.id} value={row.code}>{row.code} • {row.name}</option>);
  }

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="action-dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title">
        <header><div><span className="overline">FORMULIR</span><h2 id="dialog-title">{title}</h2></div><button type="button" className="dialog-close" onClick={onClose} aria-label="Tutup">×</button></header>
        <p className="dialog-description">
          {type === "receipt" && "Catat jumlah pupuk yang diterima. Stok gudang akan bertambah otomatis."}
          {type === "allocation" && "Tentukan batas jumlah pupuk yang dapat diterima oleh kios."}
          {type === "movement" && "Pilih lokasi asal dan tujuan. Jumlah harus tersedia pada lokasi asal."}
          {dialog.type === "user" && "Buat akun pengguna baru dan tetapkan peran serta kios yang ditanggung."}
          {isMaster && `Masukkan informasi ${typeLabel} baru.`}
        </p>
        <form onSubmit={onSubmit}>
          {dialog.type === "user" && <>
            <label>Username<input name="username" autoComplete="username" placeholder="nama pengguna" required /></label>
            <label>Password<input name="password" type="password" autoComplete="new-password" placeholder="Minimal 8 karakter" minLength="8" required /></label>
            <label>Peran pengguna<select name="role" defaultValue="kiosk" required>
              <option value="super_admin">Super Admin</option>
              <option value="admin">Admin</option>
              <option value="warehouse">Pengelola Gudang</option>
              <option value="kiosk">Petugas Kios</option>
            </select></label>
            <label>Kode kios (khusus petugas kios)<select name="kioskCode" defaultValue="">{master.kiosks.map(row => <option key={row.id} value={row.code}>{row.code} • {row.name}</option>)}</select></label>
          </>}
          {isMaster && <>
            <label>Kode {typeLabel}<input name="code" placeholder={`${codePrefix}-02`} required /></label>
            <label>Nama<input name="name" placeholder={`Nama ${typeLabel}`} required /></label>
            {dialog.masterType === "fertilizers" && <label>Harga simulasi per kg (Rp)<input name="price_per_kg" type="number" min="1" step="1" placeholder="2500" required /></label>}
            {dialog.masterType === "distributors" && <label>Kontak<input name="contact" placeholder="Nomor telepon / kontak" /></label>}
            {dialog.masterType === "farmers" && <label>Nomor telepon<input name="phone" placeholder="08xxxxxxxxxx" /></label>}
            {dialog.masterType !== "fertilizers" && <label>Alamat<textarea name="address" placeholder="Alamat (boleh dikosongkan)" rows="2" /></label>}
            {dialog.masterType === "fertilizers" && <small className="price-demo-note">Harga ini hanya untuk simulasi dan bukan harga resmi.</small>}
          </>}
          {type === "receipt" && <>
            <label>Distributor<select name="distributorCode" required>{optionList(master.distributors)}</select></label>
            <label>Gudang tujuan<select name="warehouseCode" required>{optionList(master.warehouses)}</select></label>
            <label>Jenis pupuk<select name="fertilizer">{products.map(product => <option key={product.name}>{product.name}</option>)}</select></label>
            <label>Jumlah diterima (kg)<input name="quantity" type="number" min="1" defaultValue="100" required /></label>
          </>}
          {type === "allocation" && <>
            <label>Kios penerima<select name="kioskCode" required>{optionList(master.kiosks)}</select></label>
            <label>Jenis pupuk<select name="fertilizer">{products.map(product => <option key={product.name}>{product.name}</option>)}</select></label>
            <label>Kuota penerimaan ke kios (kg)<input name="quantity" type="number" min="1" defaultValue="100" required /></label>
            <label>Kuota penjualan ke petani (kg)<input name="salesQuota" type="number" min="1" defaultValue="100" required /></label>
          </>}
          {type === "movement" && <>
            <label>Lokasi asal<select name="fromCode" defaultValue={locations[0]?.code} required>{locations.map(location => <option key={location.code} value={location.code}>{location.label}</option>)}</select></label>
            <label>Lokasi tujuan<select name="toCode" defaultValue={locations[1]?.code || locations[0]?.code} required>{locations.map(location => <option key={location.code} value={location.code}>{location.label}</option>)}</select></label>
            <label>Jenis pupuk<select name="fertilizer">{products.map(product => <option key={product.name}>{product.name}</option>)}</select></label>
            <label>Jumlah dipindahkan (kg)<input name="quantity" type="number" min="1" defaultValue="50" required /></label>
          </>}
          {error && <div className="notice error" role="alert">{error}</div>}
          <footer><button type="button" className="secondary-button" onClick={onClose}>Batal</button><button type="submit" className="primary-action" disabled={processing}>{processing ? "Menyimpan..." : "Simpan"}</button></footer>
        </form>
      </section>
    </div>
  );
}

function StatCard({ icon, tone, label, value, helper }) {
  return <article className={`stat-card ${tone}`}>
    <span className={`stat-card-icon ${tone}`}><Icon name={icon} size={21}/></span>
    <div><small>{label}</small><strong>{value}</strong><em>{helper}</em></div>
  </article>;
}

function Badge({ tone, children }) {
  return <span className={`status-badge ${tone}`}>{children}</span>;
}

function ProgressBar({ value, max }) {
  const percentage = Math.max(0, Math.min(100, (Number(value) / Math.max(1, Number(max))) * 100));
  return <div className="progress-track" role="progressbar" aria-label={`Tingkat stok ${Math.round(percentage)} persen`} aria-valuenow={Math.round(percentage)} aria-valuemin="0" aria-valuemax="100">
    <span className="progress-fill" style={{ width: `${percentage}%` }}/>
  </div>;
}

function EmptyState({ icon, title, description }) {
  return <div className="empty-state">
    <span><Icon name={icon} size={22}/></span><strong>{title}</strong><p>{description}</p>
  </div>;
}

function SkeletonBlock({ className = "" }) {
  return <div className={`skeleton ${className}`} aria-hidden="true"/>;
}

function StatSkeleton() {
  return <article className="stat-card-skeleton" aria-label="Memuat ringkasan">
    <SkeletonBlock className="skeleton-icon"/>
    <div><SkeletonBlock className="skeleton-line short"/><SkeletonBlock className="skeleton-line"/><SkeletonBlock className="skeleton-line small"/></div>
  </article>;
}

function ListSkeleton() {
  return <div className="list-skeleton" aria-label="Memuat data">
    {Array.from({ length: 4 }, (_, index) => <div key={index}><SkeletonBlock className="skeleton-icon"/><div><SkeletonBlock className="skeleton-line"/><SkeletonBlock className="skeleton-line short"/></div></div>)}
  </div>;
}

function PageHeader({ eyebrow, title, description, actions }) {
  return <div className="page-heading">
    <div><span className="overline">{eyebrow}</span><h1>{title}</h1><p>{description}</p></div>
    {actions && <div className="page-heading-actions">{actions}</div>}
  </div>;
}

function Toast({ notice, onClose }) {
  const isError = notice.type === "error";
  return <div className={`toast ${isError ? "error" : "success"}`} role={isError ? "alert" : "status"} aria-live={isError ? "assertive" : "polite"}>
    <span><Icon name={isError ? "alert" : "check"} size={19}/></span>
    <p>{notice.text}</p>
    <button type="button" aria-label="Tutup notifikasi" onClick={onClose}><Icon name="close" size={16}/></button>
  </div>;
}

function buildFilterOptions(rows, key, format = value => value) {
  return [...new Set(rows.map(row => row[key]).filter(value => value != null && value !== ""))]
    .sort()
    .map(value => ({ value: String(value), label: format(value) }));
}

function DataTable({ label, rows, columns, searchText, filters = [], loading = false, emptyTitle = "Belum ada data", emptyDescription = "Data akan tampil di sini setelah tersedia." }) {
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [filterValues, setFilterValues] = useState({});
  const pageSize = 8;
  const normalizedQuery = query.trim().toLocaleLowerCase("id-ID");
  const filteredRows = rows.filter(row => {
    const matchesText = !normalizedQuery || (searchText
      ? searchText(row)
      : Object.values(row).filter(value => value != null).map(String).join(" "))
      .toLocaleLowerCase("id-ID").includes(normalizedQuery);
    const matchesFilters = filters.every(filter => {
      const selected = filterValues[filter.key];
      return !selected || String(filter.getValue ? filter.getValue(row) : row[filter.key]) === selected;
    });
    return matchesText && matchesFilters;
  });
  const pageCount = Math.max(1, Math.ceil(filteredRows.length / pageSize));
  const visibleRows = filteredRows.slice(page * pageSize, (page + 1) * pageSize);
  const hasActiveFilters = Object.values(filterValues).some(Boolean);

  return <div className="data-table" aria-busy={loading}>
    <div className="table-toolbar">
      <label className="table-search">
        <Icon name="search" size={17}/>
        <input aria-label={`Cari ${label}`} value={query} onChange={event => { setQuery(event.target.value); setPage(0); }} placeholder={`Cari ${label.toLocaleLowerCase("id-ID")}...`}/>
      </label>
      {filters.length > 0 && <div className="table-filters">{filters.map(filter => <label key={filter.key}>
        <span className="sr-only">{filter.label}</span>
        <select aria-label={`Filter ${label} berdasarkan ${filter.label.toLocaleLowerCase("id-ID")}`} value={filterValues[filter.key] || ""} onChange={event => { setFilterValues({ ...filterValues, [filter.key]: event.target.value }); setPage(0); }}>
          <option value="">Semua {filter.label.toLocaleLowerCase("id-ID")}</option>
          {filter.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>)}</div>}
      <span aria-live="polite">{filteredRows.length.toLocaleString("id-ID")} data</span>
    </div>
    {loading ? <div className="table-scroll table-loading" role="status" aria-label={`Memuat ${label}`}>
      <span className="sr-only">Memuat data {label}.</span>
      <table aria-hidden="true"><thead><tr>{columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead><tbody>
        {Array.from({ length: 5 }, (_, rowIndex) => <tr key={rowIndex}>{columns.map(column => <td key={column.key}><SkeletonBlock className="table-skeleton-cell"/></td>)}</tr>)}
      </tbody></table>
    </div> : visibleRows.length ? <>
      <div className="table-scroll"><table><thead><tr>{columns.map(column => <th key={column.key}>{column.label}</th>)}</tr></thead><tbody>
        {visibleRows.map((row, index) => <tr key={row.id ?? row.transaction_id ?? row.event_id ?? `${page}-${index}`}>{columns.map(column => <td key={column.key}>{column.render ? column.render(row) : (row[column.key] ?? "-")}</td>)}</tr>)}
      </tbody></table></div>
      {filteredRows.length > pageSize && <nav className="table-pagination" aria-label={`Halaman ${label}`}>
        <span>Halaman {page + 1} dari {pageCount}</span>
        <div><button type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Sebelumnya</button><button type="button" disabled={page + 1 >= pageCount} onClick={() => setPage(page + 1)}>Berikutnya</button></div>
      </nav>}
    </> : <EmptyState icon="search" title={normalizedQuery || hasActiveFilters ? "Tidak ada hasil" : emptyTitle} description={normalizedQuery || hasActiveFilters ? "Coba ubah kata kunci atau filter pencarian." : emptyDescription}/>}
  </div>;
}

function StockCompositionChart({ rows, loading }) {
  const colors = { "Pupuk Urea": "#258457", "Pupuk NPK": "#3e83aa", "Pupuk Organik": "#c18a32" };
  const maxQuantity = Math.max(1, ...rows.map(row => row.quantity));
  if (loading) return <div className="composition-chart" aria-label="Memuat grafik"><SkeletonBlock className="skeleton-line"/><SkeletonBlock className="skeleton-line"/><SkeletonBlock className="skeleton-line"/></div>;
  if (!rows.length) return <EmptyState icon="chart" title="Belum ada data untuk grafik" description="Komposisi stok akan muncul setelah tersedia." />;
  return <div className="composition-chart" role="img" aria-label="Grafik komposisi stok berdasarkan jenis pupuk">
    {rows.map(row => {
      const color = colors[row.name] || "#71877c";
      const width = Math.max(2, (row.quantity / maxQuantity) * 100);
      return <div className="composition-row" key={row.name} title={`${row.name}: ${row.quantity.toLocaleString("id-ID")} kg`}>
        <div className="composition-label"><span><i style={{ backgroundColor: color }}/> {row.name}</span><strong>{row.quantity.toLocaleString("id-ID")} kg</strong></div>
        <div className="composition-track"><span style={{ width: `${width}%`, backgroundColor: color }}/></div>
      </div>;
    })}
  </div>;
}

function StockTable({ rows, loading }) {
  return <DataTable label="stok" rows={rows} loading={loading} emptyTitle="Belum ada stok" filters={[
    { key: "location_type", label: "Lokasi", options: [{ value: "warehouse", label: "Gudang" }, { value: "kiosk", label: "Kios" }] }
  ]} columns={[
    { key: "location_type", label: "Lokasi", render: row => row.location_type === "warehouse" ? "Gudang" : "Kios" },
    { key: "location_code", label: "Kode lokasi" },
    { key: "fertilizer", label: "Produk" },
    { key: "quantity", label: "Jumlah", render: row => `${Number(row.quantity).toLocaleString("id-ID")} kg` },
    { key: "status", label: "Status", render: row => {
      const quantity = Number(row.quantity);
      return <Badge tone={quantity <= 0 ? "danger" : quantity <= 100 ? "warning" : "success"}>{quantity <= 0 ? "Habis" : quantity <= 100 ? "Menipis" : "Aman"}</Badge>;
    } }
  ]}/>;
}
function AllocationTable({ rows, loading }) {
  return <DataTable label="alokasi" rows={rows} loading={loading} filters={[
    { key: "status", label: "Status", options: buildFilterOptions(rows, "status", value => value === "active" ? "Aktif" : value) }
  ]} columns={[
    { key: "allocation_code", label: "Kode alokasi" }, { key: "kiosk_code", label: "Kios", render: row => formatKioskCode(row.kiosk_code) },
    { key: "fertilizer", label: "Produk" },
    { key: "quantity", label: "Kuota terima", render: row => `${row.quantity} kg` },
    { key: "sales_quota", label: "Kuota jual", render: row => `${row.sales_quota} kg` },
    { key: "received_quantity", label: "Diterima", render: row => `${row.received_quantity} kg` },
    { key: "used_quantity", label: "Terjual", render: row => `${row.used_quantity} kg` },
    { key: "status", label: "Status", render: row => <Badge tone={row.status === "active" ? "success" : "info"}>{row.status === "active" ? "Aktif" : row.status}</Badge> }
  ]}/>;
}
function MovementTable({ rows, loading }) {
  return <DataTable label="distribusi" rows={rows} loading={loading} filters={[
    { key: "fertilizer", label: "Produk", options: buildFilterOptions(rows, "fertilizer") }
  ]} columns={[
    { key: "movement_code", label: "Kode" }, { key: "from_location_code", label: "Asal", render: row => formatKioskCode(row.from_location_code) },
    { key: "to_location_code", label: "Tujuan", render: row => formatKioskCode(row.to_location_code) }, { key: "fertilizer", label: "Produk" },
    { key: "quantity", label: "Jumlah", render: row => `${row.quantity} kg` },
    { key: "moved_at", label: "Waktu (WIB)", render: row => formatWibTimestamp(row.moved_at) }
  ]}/>;
}
function ReceiptTable({ rows, loading }) {
  return <DataTable label="penerimaan" rows={rows} loading={loading} filters={[
    { key: "distributor_code", label: "Distributor", options: buildFilterOptions(rows, "distributor_code") }
  ]} columns={[
    { key: "receipt_code", label: "Kode penerimaan" }, { key: "distributor_code", label: "Distributor" },
    { key: "warehouse_code", label: "Gudang tujuan" }, { key: "fertilizer", label: "Produk" },
    { key: "quantity", label: "Jumlah", render: row => `${row.quantity} kg` },
    { key: "received_at", label: "Waktu (WIB)", render: row => formatWibTimestamp(row.received_at) }
  ]}/>;
}
function TransactionTable({ rows, loading }) {
  return <DataTable label="transaksi" rows={rows} loading={loading} filters={[
    { key: "kiosk_id", label: "Kios", options: buildFilterOptions(rows, "kiosk_id", formatKioskCode) }
  ]} columns={[
    { key: "transaction_id", label: "ID transaksi" }, { key: "kiosk_id", label: "Kios", render: row => formatKioskCode(row.kiosk_id) },
    { key: "farmer_id", label: "Petani" }, { key: "item", label: "Produk" },
    { key: "quantity", label: "Jumlah", render: row => `${row.quantity} kg` },
    { key: "unit_price", label: "Harga/kg", render: row => row.unit_price == null ? "-" : formatRupiah(row.unit_price) },
    { key: "total_amount", label: "Total", render: row => row.total_amount == null ? "-" : formatRupiah(row.total_amount) },
    { key: "created_at", label: "Waktu (WIB)", render: row => formatWibTimestamp(row.created_at) }
  ]}/>;
}

function EventTable({ rows, mode, loading }) {
  const labels = {
    "inventory.received": "Pupuk diterima",
    "inventory.moved": "Stok dipindahkan",
    "allocation.created": "Alokasi dibuat",
    "allocation.received": "Hak penerimaan digunakan",
    "allocation.consumed": "Pemakaian kuota (internal)",
    "allocation.restored": "Kompensasi: kuota dipulihkan",
    "sales.completed": "Penjualan selesai"
  };
  function details(row) {
    const payload = row.payload || {};
    if (row.event_type === "sales.completed") {
      return [
        payload.item,
        payload.quantity != null && `${payload.quantity} kg`,
        payload.farmerId && `Petani ${payload.farmerId}`,
        payload.kioskId && `Kios ${formatKioskCode(payload.kioskId)}`,
        payload.unitPrice != null && `${formatRupiah(payload.unitPrice)}/kg`,
        payload.totalAmount != null && `Total ${formatRupiah(payload.totalAmount)}`
      ].filter(Boolean).join(" • ");
    }
    if (row.event_type === "inventory.received") {
      return [
        payload.fertilizer,
        payload.quantity != null && `${payload.quantity} kg`,
        payload.distributorCode && `Distributor ${payload.distributorCode}`,
        payload.warehouseCode && `Gudang ${payload.warehouseCode}`
      ].filter(Boolean).join(" • ");
    }
    if (row.event_type === "inventory.moved") {
      return [
        payload.fertilizer,
        payload.quantity != null && `${payload.quantity} kg`,
        payload.fromCode && `Dari ${payload.fromCode}`,
        payload.toCode && `ke ${payload.toCode}`
      ].filter(Boolean).join(" • ");
    }
    if (row.event_type === "allocation.created" || row.event_type === "allocation.received" || row.event_type === "allocation.consumed") {
      return [
        payload.fertilizer,
        payload.quantity != null && `${row.event_type === "allocation.created" ? "Kuota terima " : ""}${payload.quantity} kg`,
        payload.salesQuota != null && `Kuota jual ${payload.salesQuota} kg`,
        payload.kioskCode && `Kios ${formatKioskCode(payload.kioskCode)}`
      ].filter(Boolean).join(" • ");
    }
    if (row.event_type === "allocation.restored") {
      return payload.operationType === "transfer"
        ? "Kuota penerimaan dikembalikan karena pemindahan stok tidak selesai."
        : "Kuota penjualan dikembalikan karena proses penjualan tidak selesai.";
    }
    return "Rincian aktivitas tidak tersedia.";
  }
  function reference(row) {
    const payload = row.payload || {};
    if (mode === "audit") return row.event_id;
    return payload.transactionId || payload.receiptCode || payload.movementCode || payload.allocationCode || payload.operationId || "-";
  }
  function shortReference(value) {
    return value.length > 24 ? `${value.slice(0, 12)}…${value.slice(-8)}` : value;
  }
  return <DataTable label="aktivitas" rows={rows} loading={loading} searchText={row => [row.event_id, row.event_type, JSON.stringify(row.payload), details(row)].join(" ")} filters={[
    { key: "event_type", label: "Kegiatan", options: buildFilterOptions(rows, "event_type", value => labels[value] || value) }
  ]} columns={[
    { key: "occurred_at", label: "Waktu (WIB)", render: row => formatWibTimestamp(row.occurred_at) },
    { key: "event_type", label: "Kegiatan", render: row => <>{labels[row.event_type] || row.event_type}{mode === "audit" && <small className="event-type-code">{row.event_type}</small>}</> },
    { key: "details", label: "Ringkasan", render: row => details(row) },
    { key: "reference", label: mode === "audit" ? "ID Event" : "No. Referensi", render: row => {
      const referenceValue = reference(row);
      return <code title={referenceValue}>{shortReference(referenceValue)}</code>;
    } }
  ]}/>;
}

function Root() {
  const [session, setSession] = useState(() => {
    try { return JSON.parse(localStorage.getItem("agripay_session")); } catch { return null; }
  });
  useEffect(() => {
    const logout = () => setSession(null);
    window.addEventListener("agripay-unauthorized", logout);
    return () => window.removeEventListener("agripay-unauthorized", logout);
  }, []);
  return session?.token && session?.user
    ? <App user={session.user} onLogout={() => setSession(null)} />
    : <Login onLogin={setSession} />;
}

createRoot(document.getElementById("root")).render(<Root />);
