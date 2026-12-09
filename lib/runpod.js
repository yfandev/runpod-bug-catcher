// Runpod check: catalog prices and pod fields, from GraphQL and REST v2.
const { money, phantomRows, scanv2Catalog, scanV2Pods, crossCheck } = require("./runpod-rules");
const { buildHeadline } = require("./runpod-headline");

const KEY = process.env.RUNPOD_API_KEY || "";
const GQL = "https://api.runpod.io/graphql";
const V2 = "https://api.runpod.io/v2";
const V2_GPUS = "/catalog/gpus?include=AVAILABILITY&product=POD";
const CATALOG_QUERY = `query Catch {
  gpuTypes { id displayName secureCloud communityCloud securePrice communityPrice
    lowestPrice { minimumBidPrice uninterruptablePrice } }
  dataCenters { id name gpuAvailability { gpuTypeId available stockStatus } }
}`;

async function postGql(query) {
  const t = Date.now();
  const res = await fetch(GQL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ query }), signal: AbortSignal.timeout(15000) });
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

async function runScan() {
  const started = Date.now();
  const result = { scannedAt: new Date().toISOString(), probes: [], summary: null, headline: null, findings: [], durationMs: 0 };

  const gql = await postGql(CATALOG_QUERY);
  const gqlOk = gql.status === 200 && !!gql.json?.data;
  result.probes.push({ name: "GraphQL catalog (no auth)", ok: gqlOk, detail: `HTTP ${gql.status} in ${gql.ms} ms` });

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
    const cat = await getV2(V2_GPUS, KEY);
    const catOk = cat.status === 200 && Array.isArray(cat.json?.gpus);
    result.probes.push({
      name: "REST v2 catalog with RUNPOD_API_KEY", ok: catOk,
      detail: catOk ? `HTTP ${cat.status}, ${cat.json.gpus.length} GPUs in ${cat.ms} ms` : `HTTP ${cat.status} ${String(cat.text).slice(0, 120)}`,
    });
    if (catOk) {
      v2Gpus = cat.json.gpus;
      result.findings.push(...scanv2Catalog(v2Gpus));
      result.findings.push(...crossCheck(gqlGpus, v2Gpus));
      const rows = phantomRows(v2Gpus);
      if (rows.length) result.headline = buildHeadline(v2Gpus, gqlGpus, rows);
    }

    const pods = await getV2("/pods", KEY);
    const podsOk = pods.status === 200 && Array.isArray(pods.json?.pods);
    result.probes.push({
      name: "REST v2 pods with RUNPOD_API_KEY", ok: podsOk,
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

module.exports = { runScan };
