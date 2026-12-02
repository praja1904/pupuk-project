import { performance } from "node:perf_hooks";

const leastConnectionsUrl = process.env.AGRIPAY_BASE_URL || "http://127.0.0.1";
const roundRobinUrl = process.env.AGRIPAY_ROUND_ROBIN_URL || "http://127.0.0.1:8081";
const requestCount = readPositiveInteger("BENCHMARK_REQUESTS", 240, 5000);
const concurrency = readPositiveInteger("BENCHMARK_CONCURRENCY", 30, 200);
const rounds = readPositiveInteger("BENCHMARK_ROUNDS", 3, 20);
if (requestCount * rounds > 10000) {
  throw new Error("BENCHMARK_REQUESTS × BENCHMARK_ROUNDS tidak boleh lebih dari 10000");
}

function readPositiveInteger(name, fallback, maximum) {
  const value = process.env[name];
  if (value === undefined) return fallback;
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > maximum) {
    throw new Error(`${name} harus berupa bilangan bulat antara 1 dan ${maximum}`);
  }
  return parsed;
}

async function request(baseUrl, path, options = {}) {
  const response = await fetch(`${baseUrl}${path}`, options);
  const body = await response.json();
  if (!response.ok) {
    throw new Error(`${options.method || "GET"} ${path} gagal: ${response.status} ${JSON.stringify(body)}`);
  }
  return body;
}

async function login() {
  const result = await request(leastConnectionsUrl, "/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ username: "superadmin", password: "superadmin123" })
  });
  if (result.user?.role !== "super_admin" || !result.token) {
    throw new Error("Login benchmark tidak menghasilkan token Super Admin");
  }
  return result.token;
}

function createWorkload(round) {
  const delays = [35, 70, 105, 140, 175, 210];
  let state = 0x6d2b79f5 ^ round;
  return Array.from({ length: requestCount }, () => {
    state = Math.imul(state ^ (state >>> 15), state | 1);
    state ^= state + Math.imul(state ^ (state >>> 7), state | 61);
    const random = ((state ^ (state >>> 14)) >>> 0) / 4294967296;
    return delays[Math.floor(random * delays.length)];
  });
}

async function runRound(baseUrl, token, workload) {
  let nextRequest = 0;
  const latencies = [];
  const instances = new Map();
  const failures = [];
  const startedAt = performance.now();

  async function worker() {
    while (true) {
      const index = nextRequest++;
      if (index >= workload.length) return;
      const durationMs = workload[index];
      const requestStartedAt = performance.now();
      try {
        const result = await request(
          baseUrl,
          `/api/sales/benchmark/load?durationMs=${durationMs}`,
          { headers: { Authorization: `Bearer ${token}` } }
        );
        if (typeof result.instanceId !== "string" || result.durationMs !== durationMs) {
          throw new Error("Respons benchmark tidak memuat instanceId dan durationMs yang diharapkan");
        }
        latencies.push(performance.now() - requestStartedAt);
        instances.set(result.instanceId, (instances.get(result.instanceId) || 0) + 1);
      } catch (error) {
        failures.push(error.message);
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(concurrency, workload.length) }, worker));
  return {
    elapsedMs: performance.now() - startedAt,
    latencies,
    instances,
    failures
  };
}

function percentile(values, percentileValue) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return Number(sorted[Math.ceil(percentileValue * sorted.length) - 1].toFixed(2));
}

function summarize(roundResults) {
  const latencies = roundResults.flatMap(result => result.latencies);
  const instances = new Map();
  for (const result of roundResults) {
    for (const [instanceId, count] of result.instances) {
      instances.set(instanceId, (instances.get(instanceId) || 0) + count);
    }
  }
  const failures = roundResults.flatMap(result => result.failures);
  const elapsedMs = roundResults.reduce((total, result) => total + result.elapsedMs, 0);
  return {
    requests: latencies.length + failures.length,
    failures: failures.length,
    elapsedMs: Number(elapsedMs.toFixed(2)),
    throughputRequestsPerSecond: Number((latencies.length / (elapsedMs / 1000)).toFixed(2)),
    latencyMs: {
      p50: percentile(latencies, 0.5),
      p95: percentile(latencies, 0.95),
      max: latencies.length
        ? Number(latencies.reduce((maximum, value) => Math.max(maximum, value), 0).toFixed(2))
        : null
    },
    instanceDistribution: Object.fromEntries([...instances.entries()].sort(([a], [b]) => a.localeCompare(b))),
    errorSamples: failures.slice(0, 5)
  };
}

try {
  const token = await login();
  const resultSets = { round_robin: [], least_connections: [] };
  const gateways = {
    round_robin: roundRobinUrl,
    least_connections: leastConnectionsUrl
  };

  for (let round = 0; round < rounds; round += 1) {
    const workload = createWorkload(round);
    const order = round % 2 === 0
      ? ["round_robin", "least_connections"]
      : ["least_connections", "round_robin"];
    for (const algorithm of order) {
      resultSets[algorithm].push(await runRound(gateways[algorithm], token, workload));
    }
  }

  const report = {
    configuration: {
      requestsPerAlgorithm: requestCount * rounds,
      concurrency,
      rounds,
      requestDurationMs: "deterministic varied workload: 35, 70, 105, 140, 175, 210",
      roundRobinGateway: roundRobinUrl,
      leastConnectionsGateway: leastConnectionsUrl
    },
    results: {
      round_robin: summarize(resultSets.round_robin),
      least_connections: summarize(resultSets.least_connections)
    }
  };
  console.log(JSON.stringify(report, null, 2));
  for (const [algorithm, result] of Object.entries(report.results)) {
    if (result.failures > 0) {
      console.error(`${algorithm}: ${result.failures} request gagal`);
      process.exitCode = 1;
    }
    if (Object.keys(result.instanceDistribution).length < 2) {
      console.error(`${algorithm}: request tidak tersebar ke beberapa instance Sales`);
      process.exitCode = 1;
    }
  }
} catch (error) {
  console.error(`Benchmark load balancing gagal: ${error.message}`);
  process.exitCode = 1;
}
