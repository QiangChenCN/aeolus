const BASE_URL = (process.env.BASE_URL || 'http://localhost:8787').replace(/\/+$/, '');
const API_KEY = process.env.BI_API_KEY || '';
const PATH_NAME = process.env.BI_PATH || '/api/v1/bi/health';
const DURATION_SEC = Math.max(1, Number(process.env.BI_DURATION_SEC) || 10);
const CONCURRENCY = Math.max(1, Number(process.env.BI_CONCURRENCY) || 5);
const METHOD = (process.env.BI_METHOD || 'GET').toUpperCase();
const BODY = process.env.BI_BODY || '';

if (!API_KEY) {
  console.error('请先设置 BI_API_KEY（bi_...）');
  process.exit(1);
}

const deadline = Date.now() + DURATION_SEC * 1000;
const latencies = [];
const errors = [];
let count = 0;

async function worker() {
  while (Date.now() < deadline) {
    const started = performance.now();
    try {
      const res = await fetch(`${BASE_URL}${PATH_NAME}`, {
        method: METHOD,
        headers: {
          'X-BI-API-Key': API_KEY,
          'Content-Type': 'application/json',
        },
        ...(BODY ? { body: BODY } : {}),
      });
      if (!res.ok) errors.push(`HTTP ${res.status}`);
      await res.arrayBuffer();
    } catch (e) {
      errors.push(e.message);
    }
    latencies.push(performance.now() - started);
    count += 1;
  }
}

await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

const sorted = latencies.sort((a, b) => a - b);
const at = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))] || 0;
const errorCounts = errors.reduce((acc, e) => ({ ...acc, [e]: (acc[e] || 0) + 1 }), {});

console.log(JSON.stringify({
  baseUrl: BASE_URL,
  path: PATH_NAME,
  durationSec: DURATION_SEC,
  concurrency: CONCURRENCY,
  requests: count,
  rps: Number((count / DURATION_SEC).toFixed(2)),
  p50Ms: Number(at(0.5).toFixed(2)),
  p95Ms: Number(at(0.95).toFixed(2)),
  p99Ms: Number(at(0.99).toFixed(2)),
  errors: errorCounts,
}, null, 2));
