const bcrypt = require("bcryptjs");
const express = require("express");
const jwt = require("jsonwebtoken");
const { Pool } = require("pg");
const { authenticate, allowRoles, registerService } = require("../shared/node/platform");

const app = express();
app.use(express.json({ limit: "32kb" }));

const port = Number(process.env.PORT || 3100);
const db = new Pool({
  host: process.env.POSTGRES_HOST,
  port: Number(process.env.POSTGRES_PORT || 5432),
  user: process.env.POSTGRES_USER,
  password: process.env.POSTGRES_PASSWORD,
  database: process.env.POSTGRES_DB
});

async function prepareDemoUsers() {
  await db.query("ALTER TABLE users ADD COLUMN IF NOT EXISTS kiosk_code VARCHAR(32)");
  const demoUsers = [
    { username: "admin", password: "admin123", role: "admin", kioskCode: null },
    { username: "gudang", password: "gudang123", role: "warehouse", kioskCode: null },
    { username: "kios", password: "kios123", role: "kiosk", kioskCode: "KIOSK-01" },
    { username: "superadmin", password: "superadmin123", role: "super_admin", kioskCode: null }
  ];

  for (const user of demoUsers) {
    const existing = await db.query("SELECT password FROM users WHERE username=$1", [user.username]);
    const hash = await bcrypt.hash(user.password, 12);
    if (!existing.rows.length) {
      await db.query("INSERT INTO users(username,password,role,kiosk_code) VALUES($1,$2,$3,$4)", [user.username, hash, user.role, user.kioskCode]);
    } else {
      await db.query("UPDATE users SET role=$1,kiosk_code=$2 WHERE username=$3", [user.role, user.kioskCode, user.username]);
      if (!existing.rows[0].password.startsWith("$2")) {
        const legacyPassword = existing.rows[0].password;
        const legacyHash = await bcrypt.hash(legacyPassword, 12);
        await db.query("UPDATE users SET password=$1 WHERE username=$2", [legacyHash, user.username]);
      }
    }
  }
}

app.get("/health", (_req, res) => res.json({ status: "ok", service: "auth" }));

app.post("/login", async (req, res) => {
  const { username, password } = req.body || {};
  if (typeof username !== "string" || typeof password !== "string" || !username || !password)
    return res.status(400).json({ error: "Username dan password wajib diisi" });

  try {
    const result = await db.query("SELECT id,username,password,role,kiosk_code FROM users WHERE username=$1", [username]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password)))
      return res.status(401).json({ error: "Username atau password salah" });

    const token = jwt.sign(
      {
        sub: String(user.id),
        username: user.username,
        role: user.role,
        kioskCode: user.role === "kiosk" ? user.kiosk_code : undefined
      },
      process.env.JWT_SECRET,
      { expiresIn: "1h", issuer: "agripay-auth" }
    );
    res.json({
      token,
      expiresIn: 3600,
      user: {
        id: user.id,
        username: user.username,
        role: user.role,
        kioskCode: user.role === "kiosk" ? user.kiosk_code : undefined
      }
    });
  } catch (error) {
    console.error("Login failed:", error.message);
    res.status(500).json({ error: "Tidak dapat memproses login" });
  }
});

app.use(authenticate);

app.get("/users", allowRoles("super_admin"), async (_req, res) => {
  try {
    const result = await db.query(
      "SELECT id,username,role,kiosk_code FROM users ORDER BY id"
    );
    res.json(result.rows);
  } catch (error) {
    console.error("User list failed:", error.message);
    res.status(500).json({ error: "Daftar pengguna tidak dapat dibaca" });
  }
});

app.post("/users", allowRoles("super_admin"), async (req, res) => {
  const { username, password, role, kioskCode } = req.body || {};
  const allowedRoles = ["super_admin", "admin", "warehouse", "kiosk"];
  if (!username || !password || !allowedRoles.includes(role))
    return res.status(400).json({ error: "Username, password, dan peran pengguna wajib valid" });
  if (role === "kiosk" && !kioskCode)
    return res.status(400).json({ error: "Petugas kios wajib memiliki kode kios" });
  try {
    const hash = await bcrypt.hash(password, 12);
    const result = await db.query(
      `INSERT INTO users(username,password,role,kiosk_code)
       VALUES($1,$2,$3,$4)
       RETURNING id,username,role,kiosk_code`,
      [username, hash, role, role === "kiosk" ? kioskCode : null]
    );
    res.status(201).json(result.rows[0]);
  } catch (error) {
    if (error.code === "23505")
      return res.status(409).json({ error: "Username sudah digunakan" });
    console.error("User creation failed:", error.message);
    res.status(500).json({ error: "Pengguna tidak dapat ditambahkan" });
  }
});

app.patch("/users/:id", allowRoles("super_admin"), async (req, res) => {
  const { role, kioskCode, password } = req.body || {};
  const allowedRoles = ["super_admin", "admin", "warehouse", "kiosk"];
  if (role && !allowedRoles.includes(role))
    return res.status(400).json({ error: "Peran pengguna tidak valid" });
  if (role === "kiosk" && !kioskCode)
    return res.status(400).json({ error: "Petugas kios wajib memiliki kode kios" });
  try {
    let result;
    if (password) {
      const hash = await bcrypt.hash(password, 12);
      result = await db.query(
        `UPDATE users SET role=COALESCE($1,role),kiosk_code=CASE WHEN COALESCE($1,role)='kiosk' THEN $2 ELSE NULL END,password=$3
         WHERE id=$4 RETURNING id,username,role,kiosk_code`,
        [role || null, kioskCode || null, hash, req.params.id]
      );
    } else {
      result = await db.query(
        `UPDATE users SET role=COALESCE($1,role),kiosk_code=CASE WHEN COALESCE($1,role)='kiosk' THEN $2 ELSE NULL END
         WHERE id=$3 RETURNING id,username,role,kiosk_code`,
        [role || null, kioskCode || null, req.params.id]
      );
    }
    if (!result.rows.length)
      return res.status(404).json({ error: "Pengguna tidak ditemukan" });
    res.json(result.rows[0]);
  } catch (error) {
    console.error("User update failed:", error.message);
    res.status(500).json({ error: "Pengguna tidak dapat diperbarui" });
  }
});

app.delete("/users/:id", allowRoles("super_admin"), async (req, res) => {
  if (String(req.user.sub) === String(req.params.id))
    return res.status(409).json({ error: "Akun yang sedang digunakan tidak dapat dihapus" });
  try {
    const result = await db.query(
      "DELETE FROM users WHERE id=$1 RETURNING id,username",
      [req.params.id]
    );
    if (!result.rows.length)
      return res.status(404).json({ error: "Pengguna tidak ditemukan" });
    res.json({ deleted: result.rows[0] });
  } catch (error) {
    console.error("User deletion failed:", error.message);
    res.status(500).json({ error: "Pengguna tidak dapat dihapus" });
  }
});

async function start() {
  await prepareDemoUsers();
  const deregister = await registerService("auth-service", port);
  const server = app.listen(port, "0.0.0.0", () => console.log(`Auth Service listening on ${port}`));
  const shutdown = async () => {
    server.close();
    await deregister();
    await db.end();
    process.exit(0);
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

start().catch(error => {
  console.error("Auth Service startup failed:", error);
  process.exit(1);
});
