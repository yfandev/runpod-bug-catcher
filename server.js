// Runpod Bug Catcher - runs inside a Runpod pod.
// Reads the public GraphQL catalog and the authenticated REST v2 API, then reports data that contradicts itself.
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const KEY = process.env.RUNPOD_API_KEY || "";
const GQL = "https://api.runpod.io/graphql";
const V2 = "https://api.runpod.io/v2";

const CATALOG_QUERY = `query Catch {
  gpuTypes {
    id displayName
    secureCloud communityCloud
    securePrice communityPrice
    lowestPrice { minimumBidPrice uninterruptablePrice }
  }
  dataCenters { id name gpuAvailability { gpuTypeId available stockStatus } }
}`;

async function postGql(query, token) {
  const t = Date.now();
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(GQL, {
    method: "POST", headers, body: JSON.stringify({ query }),
    signal: AbortSignal.timeout(15000),
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ms: Date.now() - t, json, text };
}

async function getV2(p, token) {
  const t = Date.now();
  const headers = token ? { Authorization: `Bearer ${token}` } : {};
  const res = await fetch(V2 + p, { headers, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ms: Date.now() - t, json, text };
}

const money = (n) => `$${Number(n).toFixed(2)}/hr`;

function scanv2Catalog(gpus) {
  const out = [];
  for (const g of gpus) {
    for (const tier of ["secure", "community"]) {
      const flag = g[tier];
      const price = g.price?.[tier];
      const max = g.maxCount?.[tier];
      if (flag === false && typeof price === "number" && price > 0) {
        out.push({
          rule: "PHANTOM_PRICE_V2", severity: "high", gpu: g.id, displayName: g.name,
          title: "REST v2 sells a cloud tier it marks as off",
          detail: `GET /v2/catalog/gpus returns ${tier}=false and maxCount.${tier}=${max}, but price.${tier}=${money(price)}. A price exists for a tier with zero GPUs allowed.`,
        });
      }
      if (flag === true && !(price > 0)) {
        out.push({
          rule: "ZERO_PRICE_V2", severity: "high", gpu: g.id, displayName: g.name,
          title: "REST v2 offers a tier with no price",
          detail: `${tier}=true but price.${tier}=${price}. Sorting by price puts a rentable GPU at the top for free.`,
        });
      }
    }
    if (g.availability === "NONE" && (g.maxCount?.secure > 0 || g.maxCount?.community > 0)) {
      out.push({
        rule: "NO_CAPACITY_BUT_LISTED", severity: "low", gpu: g.id, displayName: g.name,
        title: "Availability NONE while max counts are above zero",
        detail: `availability="NONE" but maxCount.secure=${g.maxCount?.secure}, maxCount.community=${g.maxCount?.community}. The same record says "none" and "some".`,
      });
    }
  }
  return out;
}

function scanV2Pods(pods) {
  const out = [];
  for (const p of pods) {
    if (p.status === "RUNNING" && !p.runtime) {
      out.push({
        rule: "RUNNING_WITHOUT_RUNTIME", severity: "high", gpu: p.id, displayName: p.name,
        title: "Pod is RUNNING but the runtime field stays null",
        detail: `status="RUNNING", startedAt=${p.startedAt}, cost=${money(p.cost ?? 0)}, but runtime=null. The pod proxy on port 3000 answers traffic while this field stays null, so the field does not report the real address. A client that waits for runtime cannot tell when the pod is ready.`,
      });
    }
    if (p.status === "RUNNING" && (!p.ports || p.ports.length === 0)) {
      out.push({
        rule: "RUNNING_WITHOUT_PORTS", severity: "medium", gpu: p.id, displayName: p.name,
        title: "Pod is RUNNING with no exposed port",
        detail: `status="RUNNING" but ports=[] for image ${p.image}.`,
      });
    }
  }
  return out;
}

function crossCheck(gqlGpus, v2Gpus) {
  const out = [];
  const byId = new Map(v2Gpus.map((g) => [g.id, g]));
  for (const g of gqlGpus) {
    const v = byId.get(g.id);
    if (!v) continue;
    const pairs = [
      ["securePrice", g.securePrice, v.price?.secure],
      ["communityPrice", g.communityPrice, v.price?.community],
    ];
    for (const [field, a, b] of pairs) {
      if (typeof a === "number" && typeof b === "number" && Math.abs(a - b) > 0.005) {
        out.push({
          rule: "APIS_DISAGREE_ON_PRICE", severity: "high", gpu: g.id, displayName: g.displayName,
          title: "GraphQL and REST v2 give different prices for the same GPU",
          detail: `GraphQL ${field}=${money(a)}; REST v2 ${field.replace("Price", "")} price=${money(b)}. Same GPU, same tier, two public APIs, two prices.`,
        });
      }
    }
    if (g.secureCloud !== v.secure) {
      out.push({
        rule: "APIS_DISAGREE_ON_TIER", severity: "high", gpu: g.id, displayName: g.displayName,
        title: "GraphQL and REST v2 disagree on Secure Cloud availability",
        detail: `GraphQL secureCloud=${g.secureCloud}; REST v2 secure=${v.secure}.`,
      });
    }
    if (g.communityCloud !== v.community) {
      out.push({
        rule: "APIS_DISAGREE_ON_TIER", severity: "high", gpu: g.id, displayName: g.displayName,
        title: "GraphQL and REST v2 disagree on Community Cloud availability",
        detail: `GraphQL communityCloud=${g.communityCloud}; REST v2 community=${v.community}.`,
      });
    }
  }
  return out;
}

async function runScan() {
  const started = Date.now();
  const result = { scannedAt: new Date().toISOString(), probes: [], summary: null, findings: [], durationMs: 0 };

  const gql = await postGql(CATALOG_QUERY, null);
  const gqlOk = gql.status === 200 && !!gql.json?.data;
  result.probes.push({
    name: "GraphQL catalog (no auth)",
    ok: gqlOk,
    detail: `HTTP ${gql.status} in ${gql.ms} ms`,
  });

  const gqlGpus = gql.json?.data?.gpuTypes ?? [];
  for (const g of gqlGpus) {
    for (const tier of ["secure", "community"]) {
      if (g[`${tier}Cloud`] === false && g[`${tier}Price`] > 0) {
        result.findings.push({
          rule: "PHANTOM_PRICE_GQL", severity: "high", gpu: g.id, displayName: g.displayName,
          title: "GraphQL sells a cloud tier it marks as off",
          detail: `${tier}Cloud=false but ${tier}Price=${money(g[`${tier}Price`])}.`,
        });
      }
    }
  }

  let v2Gpus = [];
  if (KEY) {
    const cat = await getV2("/catalog/gpus?include=AVAILABILITY&product=POD", KEY);
    const catOk = cat.status === 200 && Array.isArray(cat.json?.gpus);
    result.probes.push({
      name: "REST v2 catalog with RUNPOD_API_KEY",
      ok: catOk,
      detail: catOk ? `HTTP ${cat.status}, ${cat.json.gpus.length} GPUs in ${cat.ms} ms` : `HTTP ${cat.status} ${String(cat.text).slice(0, 120)}`,
    });
    if (catOk) {
      v2Gpus = cat.json.gpus;
      result.findings.push(...scanv2Catalog(v2Gpus));
      result.findings.push(...crossCheck(gqlGpus, v2Gpus));
    }

    const pods = await getV2("/pods", KEY);
    const podsOk = pods.status === 200 && Array.isArray(pods.json?.pods);
    result.probes.push({
      name: "REST v2 pods with RUNPOD_API_KEY",
      ok: podsOk,
      detail: podsOk ? `HTTP ${pods.status}, ${pods.json.pods.length} pod(s) in ${pods.ms} ms` : `HTTP ${pods.status} ${String(pods.text).slice(0, 120)}`,
    });
    if (podsOk) result.findings.push(...scanV2Pods(pods.json.pods));
  } else {
    result.probes.push({ name: "REST v2 with RUNPOD_API_KEY", ok: false, detail: "RUNPOD_API_KEY is not set in the pod environment" });
  }

  result.summary = {
    gpus: gqlGpus.length,
    gpusV2: v2Gpus.length,
    findings: result.findings.length,
    bySeverity: {
      high: result.findings.filter((f) => f.severity === "high").length,
      medium: result.findings.filter((f) => f.severity === "medium").length,
      low: result.findings.filter((f) => f.severity === "low").length,
    },
    byRule: result.findings.reduce((a, f) => ((a[f.rule] = (a[f.rule] ?? 0) + 1), a), {}),
  };
  result.durationMs = Date.now() - started;
  return result;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (url.pathname === "/api/scan") {
      const data = await runScan();
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify(data, null, 2));
    }
    if (url.pathname === "/healthz") { res.writeHead(200); return res.end("ok"); }
    const file = url.pathname === "/" ? "index.html" : url.pathname.replace(/^\//, "");
    const root = path.join(__dirname, "public");
    const full = path.join(root, file);
    if (!full.startsWith(root) || !fs.existsSync(full)) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, { "Content-Type": full.endsWith(".html") ? "text/html" : "text/plain" });
    fs.createReadStream(full).pipe(res);
  } catch (e) {
    res.writeHead(500, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: String(e?.message ?? e) }));
  }
});

server.listen(PORT, "0.0.0.0", () => console.log(`bug catcher on ${PORT}`));
