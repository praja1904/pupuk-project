const jwt = require(require.resolve("jsonwebtoken", { paths: [process.cwd()] }));

function authenticate(req, res, next) {
  const internalToken = process.env.INTERNAL_SERVICE_TOKEN;
  if (internalToken && req.get("x-internal-service-token") === internalToken) {
    req.user = { role: "service", service: true };
    return next();
  }

  const authorization = req.get("authorization") || "";
  const token = authorization.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!token) return res.status(401).json({ error: "Token autentikasi diperlukan" });

  try {
    req.user = jwt.verify(token, process.env.JWT_SECRET, { issuer: "agripay-auth" });
    next();
  } catch {
    res.status(401).json({ error: "Token tidak valid atau sudah kedaluwarsa" });
  }
}

function allowRoles(...roles) {
  return (req, res, next) => {
    if (req.user?.service || roles.includes(req.user?.role)) return next();
    res.status(403).json({ error: "Anda tidak memiliki hak untuk melakukan tindakan ini" });
  };
}

function benchmarkLoad(service, instanceId) {
  return async (req, res) => {
    const durationMs = Number(req.query.durationMs);
    if (!Number.isSafeInteger(durationMs) || durationMs < 20 || durationMs > 250) {
      return res.status(400).json({ error: "durationMs harus berupa bilangan bulat antara 20 dan 250" });
    }
    await new Promise(resolve => setTimeout(resolve, durationMs));
    res.json({ service, instanceId, durationMs });
  };
}

async function registerService(name, port) {
  const id = process.env.HOSTNAME || `${name}-${process.pid}`;
  const address = process.env.HOSTNAME || process.env.SERVICE_ADDRESS || name;
  const response = await fetch(`${process.env.CONSUL_URL}/v1/agent/service/register`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      ID: id,
      Name: name,
      Address: address,
      Port: Number(port),
      Check: {
        HTTP: `http://${address}:${port}/health`,
        Interval: "10s",
        Timeout: "3s",
        DeregisterCriticalServiceAfter: "1m"
      }
    })
  });
  if (!response.ok) throw new Error(`Consul registration failed for ${name}: ${response.status}`);
  return async () => {
    const deregister = await fetch(`${process.env.CONSUL_URL}/v1/agent/service/deregister/${id}`, { method: "PUT" });
    if (!deregister.ok) throw new Error(`Consul deregistration failed for ${id}: ${deregister.status}`);
  };
}

async function discoverService(name) {
  const response = await fetch(`${process.env.CONSUL_URL}/v1/health/service/${encodeURIComponent(name)}?passing=true`);
  if (!response.ok) throw new Error(`Consul lookup failed for ${name}: ${response.status}`);
  const instances = await response.json();
  if (!instances.length) throw new Error(`No healthy instance registered for ${name}`);
  const instance = instances[Math.floor(Math.random() * instances.length)].Service;
  const address = instance.Address || instance.Service;
  return `http://${address}:${instance.Port}`;
}

function internalHeaders() {
  return { "content-type": "application/json", "x-internal-service-token": process.env.INTERNAL_SERVICE_TOKEN };
}

module.exports = { authenticate, allowRoles, benchmarkLoad, registerService, discoverService, internalHeaders };
