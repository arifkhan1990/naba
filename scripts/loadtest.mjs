#!/usr/bin/env node
/**
 * NABA load test — intentionally standalone (not part of `pnpm test`).
 *
 * By default it boots the compiled demo-store in-process on an ephemeral port
 * and fires concurrent checkouts at it through real HTTP. Point --url at any
 * running NABA app instead if you want to test a deployed instance.
 *
 * Examples:
 *   node scripts/loadtest.mjs
 *   node scripts/loadtest.mjs --concurrency 50 --duration 20
 *   node scripts/loadtest.mjs --scenario quote --concurrency 20 --duration 5
 *   node scripts/loadtest.mjs --url http://localhost:3000 --scenario health
 *
 * Output: throughput, p50/p95/p99 latency, error/409/429 counts.
 * Exit code: 0 for a completed run, 1 on network errors or zero requests.
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const HELP = `NABA load test

Usage:
  node scripts/loadtest.mjs [options]

Options:
  --url <base>          Target a running app instead of importing one
  --app <path>          Compiled module exporting \`app\` (default:
                        examples/demo-store/dist/src/server.js)
  --scenario <name>     checkout | quote | health (default: checkout)
  --concurrency <n>     Parallel workers (default: 10)
  --duration <seconds>  Test duration (default: 10)
  --product <id>        Product id for checkout/quote (default: prod_tshirt)
  --quantity <n>        Quantity per request (default: 1)
  --timeout <ms>        Per-request timeout (default: 10000)
  --json                Machine-readable summary
  --help                Show this help

The in-process mode requires a prior \`pnpm build\`.
`;

const DEFAULTS = {
  app: "examples/demo-store/dist/src/server.js",
  scenario: "checkout",
  concurrency: 10,
  duration: 10,
  product: "prod_tshirt",
  quantity: 1,
  timeout: 10_000,
  json: false
};

function parseArgs(argv) {
  const options = { ...DEFAULTS, url: undefined };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg) continue;
    if (arg === "--help" || arg === "-h") return { help: true };
    if (arg === "--json") {
      options.json = true;
      continue;
    }
    if (!arg.startsWith("--")) throw new Error(`Unexpected argument: ${arg}`);

    const equals = arg.indexOf("=");
    const flag = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    let value = equals === -1 ? argv[index + 1] : arg.slice(equals + 1);
    if (equals === -1) {
      if (value === undefined || value.startsWith("--")) {
        throw new Error(`Missing value for --${flag}`);
      }
      index += 1;
    }

    switch (flag) {
      case "url":
        options.url = value;
        break;
      case "app":
        options.app = value;
        break;
      case "scenario": {
        if (!["checkout", "quote", "health"].includes(value)) {
          throw new Error(`Unknown scenario: ${value}`);
        }
        options.scenario = value;
        break;
      }
      case "concurrency":
        options.concurrency = integer(flag, value);
        break;
      case "duration":
        options.duration = number(flag, value);
        break;
      case "product":
        options.product = value;
        break;
      case "quantity":
        options.quantity = integer(flag, value);
        break;
      case "timeout":
        options.timeout = integer(flag, value);
        break;
      default:
        throw new Error(`Unknown option: --${flag}`);
    }
  }

  if (options.concurrency < 1 || options.concurrency > 1000) {
    throw new Error("--concurrency must be between 1 and 1000");
  }
  if (!(options.duration > 0) || options.duration > 3600) {
    throw new Error("--duration must be between 0 and 3600 seconds");
  }
  if (options.quantity < 1) throw new Error("--quantity must be >= 1");
  return options;
}

function integer(flag, value) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed)) throw new Error(`--${flag} must be an integer`);
  return parsed;
}

function number(flag, value) {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) throw new Error(`--${flag} must be a number`);
  return parsed;
}

async function resolveTarget(options) {
  if (options.url) {
    return {
      baseUrl: options.url.replace(/\/+$/, ""),
      close: async () => {}
    };
  }
  const modulePath = resolve(process.cwd(), options.app);
  const loaded = await import(pathToFileURL(modulePath).href);
  const app = loaded.app ?? loaded.default;
  if (!app || typeof app.listen !== "function") {
    throw new Error(`${modulePath} does not export an app with listen()`);
  }
  const server = await app.listen(0, "127.0.0.1");
  return { baseUrl: server.url.replace(/\/+$/, ""), close: () => server.close() };
}

function buildRequest(options, baseUrl, sequence) {
  if (options.scenario === "health") {
    return { url: `${baseUrl}/api/health`, init: { method: "GET" } };
  }
  if (options.scenario === "quote") {
    return {
      url: `${baseUrl}/api/cart/quote`,
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          items: [{ productId: options.product, quantity: options.quantity }]
        })
      }
    };
  }
  return {
    url: `${baseUrl}/api/checkout`,
    init: {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [{ productId: options.product, quantity: options.quantity }],
        customer: {
          name: "Load Test",
          phone: "+8801712345678",
          address: "House 1, Road 1, Dhanmondi, Dhaka 1205",
          postalCode: "1205"
        },
        paymentProvider: "bkash",
        shippingProvider: "pathao",
        // Unique per request so the commerce idempotency map never collapses
        // requests; stock exhaustion still surfaces as 409s.
        idempotencyKey: `lt_${process.pid}_${Date.now().toString(36)}_${sequence}`
      })
    }
  };
}

function percentile(sorted, fraction) {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil(fraction * sorted.length);
  const index = Math.min(sorted.length - 1, Math.max(0, rank - 1));
  return sorted[index] ?? 0;
}

function round(value, digits = 2) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(HELP);
    return;
  }

  const target = await resolveTarget(options);
  const statuses = new Map();
  const latencies = [];
  let completed = 0;
  let networkErrors = 0;
  let sequence = 0;

  const deadline = Date.now() + options.duration * 1000;
  const startedAt = performance.now();

  async function worker() {
    while (Date.now() < deadline) {
      const index = sequence;
      sequence += 1;
      const { url, init } = buildRequest(options, target.baseUrl, index);
      const requestStarted = performance.now();
      try {
        const response = await fetch(url, {
          ...init,
          signal: AbortSignal.timeout(options.timeout)
        });
        await response.arrayBuffer();
        latencies.push(performance.now() - requestStarted);
        completed += 1;
        statuses.set(response.status, (statuses.get(response.status) ?? 0) + 1);
      } catch {
        networkErrors += 1;
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: options.concurrency }, () => worker()));
  } finally {
    await target.close();
  }

  const elapsedSeconds = (performance.now() - startedAt) / 1000;
  const sorted = [...latencies].sort((a, b) => a - b);
  const countStatus = (predicate) =>
    [...statuses.entries()]
      .filter(([status]) => predicate(status))
      .reduce((total, [, count]) => total + count, 0);

  const success = countStatus((status) => status >= 200 && status < 300);
  const conflicts = statuses.get(409) ?? 0;
  const rateLimited = statuses.get(429) ?? 0;
  const serverErrors = countStatus((status) => status >= 500);
  const otherClientErrors = countStatus(
    (status) => status >= 400 && status < 500 && status !== 409 && status !== 429
  );
  const requests = completed + networkErrors;
  const throughput = elapsedSeconds > 0 ? completed / elapsedSeconds : 0;

  const summary = {
    scenario: options.scenario,
    target: target.baseUrl,
    concurrency: options.concurrency,
    durationSeconds: round(elapsedSeconds, 2),
    requests,
    completed,
    success,
    conflicts409: conflicts,
    rateLimited429: rateLimited,
    serverErrors,
    otherClientErrors,
    networkErrors,
    statuses: Object.fromEntries([...statuses.entries()].sort((a, b) => a[0] - b[0])),
    throughputPerSecond: round(throughput),
    latencyMs: {
      p50: round(percentile(sorted, 0.5)),
      p95: round(percentile(sorted, 0.95)),
      p99: round(percentile(sorted, 0.99)),
      max: round(sorted.length > 0 ? (sorted[sorted.length - 1] ?? 0) : 0)
    }
  };

  if (options.json) {
    process.stdout.write(`${JSON.stringify(summary)}\n`);
  } else {
    process.stdout.write(
      [
        `NABA load test: ${summary.scenario}`,
        `target       ${summary.target}   concurrency ${summary.concurrency}   duration ${summary.durationSeconds}s`,
        `requests     ${summary.requests} (2xx ${summary.success}, 409 ${summary.conflicts409}, 429 ${summary.rateLimited429}, other 4xx ${summary.otherClientErrors}, 5xx ${summary.serverErrors}, network ${summary.networkErrors})`,
        `throughput   ${summary.throughputPerSecond} req/s`,
        `latency      p50 ${summary.latencyMs.p50}ms   p95 ${summary.latencyMs.p95}ms   p99 ${summary.latencyMs.p99}ms   max ${summary.latencyMs.max}ms`,
        ""
      ].join("\n")
    );
  }

  process.exitCode = completed === 0 || networkErrors > 0 ? 1 : 0;
}

main().catch((error) => {
  process.stderr.write(`loadtest failed: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
