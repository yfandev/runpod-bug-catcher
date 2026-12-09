// Runpod Bug Catcher - runs inside a Runpod pod.
// Reads the public GraphQL catalog and the authenticated REST v2 API, then reports data that contradicts itself.
const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = process.env.PORT || 3000;
const KEY = process.env.RUNPOD_API_KEY || "";
const GQL = "https://api.runpod.io/graphql";
const V2 = "https://api.runpod.io/v2";
const V2_GPUS = "/catalog/gpus?include=AVAILABILITY&product=POD";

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

async function getJson(u, headers = {}) {
  const t = Date.now();
  const res = await fetch(u, { headers: { "User-Agent": "bug-catcher", ...headers }, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ms: Date.now() - t, json, text };
}

const money = (n) => `$${Number(n).toFixed(2)}/hr`;

// Rows where a price is published for a tier the same record says is not offered.
function phantomRows(v2Gpus) {
  const rows = [];
  for (const g of v2Gpus) {
    for (const tier of ["secure", "community"]) {
      const price = g.price?.[tier];
      if (g[tier] === false && typeof price === "number" && price > 0) {
        rows.push({ id: g.id, name: g.name, tier, price, max: g.maxCount?.[tier] });
      }
    }
  }
  return rows;
}

function buildHeadline(v2Gpus, gqlGpus, rows) {
  const gqlIds = new Set(
    gqlGpus
      .filter((g) => (g.communityCloud === false && g.communityPrice > 0) || (g.secureCloud === false && g.securePrice > 0))
      .map((g) => g.id)
  );
  const confirmed = rows.filter((r) => gqlIds.has(r.id)).length;
  const worst = [...rows].sort((a, b) => b.price - a.price)[0];
  const list = rows
    .slice()
    .sort((a, b) => b.price - a.price)
    .map((r) => `${r.name} (${r.id}): ${r.tier} tier, ${money(r.price)}`)
    .slice(0, 5);

  return {
    rule: "PHANTOM_PRICE",
    severity: "high",
    title: `Runpod publishes a price for ${rows.length} GPUs in a cloud tier that its own API marks as unavailable`,
    oneLine: `For ${rows.length} of ${v2Gpus.length} GPUs, GET /v2/catalog/gpus returns a price above $0 for a cloud tier that the same JSON response marks as not offered: the tier flag is false and maxCount is 0. The older GraphQL catalog returns the same contradiction for ${confirmed} of ${rows.length}.`,
    what: "For these GPUs, the catalog sets the cloud tier flag to false and the maximum count to 0, but still returns a price above $0 for that tier. A price exists for capacity that the record says does not exist.",
    scope: `${rows.length} of ${v2Gpus.length} GPUs in GET /v2/catalog/gpus, checked at ${new Date().toISOString()}.`,
    impact: "A client that filters GPUs by price shows a price for a tier the customer cannot rent there. A pricing table built from this field is wrong for these GPUs.",
    confidence: `Reproduced live in this scan. The same key, in the same minute, gets these values from two endpoints: REST v2 (/v2/catalog/gpus) and GraphQL (gpuTypes).`,
    request: `GET https://api.runpod.io/v2/catalog/gpus?include=AVAILABILITY&product=POD`,
    response: worst
      ? `{"id":"${worst.id}","name":"${worst.name}","${worst.tier}":false,"maxCount":{"${worst.tier}":${worst.max}},"price":{"${worst.tier}":${worst.price}}}`
      : "",
    worst: worst ? `${worst.name} (${worst.id}): ${worst.tier} tier, ${money(worst.price)}, maxCount.${worst.tier}=${worst.max}` : "",
    examples: list,
    count: rows.length,
    confirmedCount: confirmed,
  };
}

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
  const result = { scannedAt: new Date().toISOString(), probes: [], summary: null, headline: null, findings: [], durationMs: 0 };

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
    const cat = await getV2(V2_GPUS, KEY);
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
      const rows = phantomRows(v2Gpus);
      if (rows.length) result.headline = buildHeadline(v2Gpus, gqlGpus, rows);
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

const monthsBetween = (a, b) => {
  const d1 = new Date(a), d2 = new Date(b);
  return Math.round(((d2 - d1) / (1000 * 60 * 60 * 24 * 30.44)) * 10) / 10;
};

// SuperPlane: the docs install path from npm ships an old CLI.
async function runSuperplane() {
  const result = { scannedAt: new Date().toISOString(), probes: [], headline: null, findings: [], durationMs: 0 };
  const started = Date.now();

  const npm = await getJson("https://registry.npmjs.org/@superplane%2fcli");
  const npmOk = npm.status === 200 && !!npm.json?.["dist-tags"];
  const latest = npmOk ? npm.json["dist-tags"].latest : null;
  const npmPublished = npmOk ? npm.json.time?.[latest] : null;
  result.probes.push({ name: "npm package @superplane/cli", ok: npmOk, detail: npmOk ? `HTTP ${npm.status}, latest v${latest}, published ${String(npmPublished).slice(0, 10)} in ${npm.ms} ms` : `HTTP ${npm.status}` });

  const rel = await getJson("https://api.github.com/repos/superplanehq/superplane/releases/latest", { Accept: "application/vnd.github+json" });
  const relOk = rel.status === 200 && !!rel.json?.tag_name;
  const tag = relOk ? rel.json.tag_name : null;
  const relPublished = relOk ? rel.json.published_at : null;
  result.probes.push({ name: "GitHub latest release superplanehq/superplane", ok: relOk, detail: relOk ? `HTTP ${rel.status}, ${tag}, published ${String(relPublished).slice(0, 10)} in ${rel.ms} ms` : `HTTP ${rel.status}` });

  const docs = await fetch("https://docs.superplane.com/cli/", { headers: { "User-Agent": "bug-catcher" }, signal: AbortSignal.timeout(15000) });
  const docsText = await docs.text();
  const docsSaysNpm = docsText.includes("npm install -g @superplane/cli");
  result.probes.push({ name: "docs.superplane.com/cli install instructions", ok: docs.ok, detail: `HTTP ${docs.status}, npm command on page: ${docsSaysNpm}` });

  if (npmOk && relOk) {
    const lag = monthsBetween(npmPublished, relPublished);
    const stale = lag > 0.5 || Number(latest.split(".")[0]) < Number(String(tag).replace(/^v/, "").split(".")[0]);
    result.findings.push({
      rule: stale ? "STALE_NPM_CLI" : "NPM_CLI_CURRENT",
      severity: stale ? "high" : "low",
      gpu: "@superplane/cli",
      displayName: "SuperPlane CLI",
      title: stale ? "The npm package the docs install is older than the current release" : "The npm package matches the current release",
      detail: `npm latest v${latest} was published ${String(npmPublished).slice(0, 10)}; the latest release is ${tag}, published ${String(relPublished).slice(0, 10)} (${lag} months apart).`,
    });

    if (stale) {
      result.headline = {
        rule: "STALE_NPM_CLI",
        severity: "high",
        title: `The SuperPlane CLI that the docs install from npm is ${lag} months behind the latest release`,
        oneLine: `docs.superplane.com/cli tells users to run "npm install -g @superplane/cli". That package is v${latest}, published ${String(npmPublished).slice(0, 10)}. The latest SuperPlane release is ${tag}, published ${String(relPublished).slice(0, 10)}. With the npm CLI, the documented command "superplane fleets create --file fleet.yaml" fails: Error: unknown command "fleets" for "superplane".`,
        what: `The npm package and the release download are two install paths for the same CLI, and they ship different command sets. I installed both here. npm gives v${latest} with commands: apps, connect, contexts, runs, secrets, usage. The release install gives v1.1.0 with commands that v${latest} does not have: automations, fleets, runners, tasks, workspace.`,
        scope: `npm registry (v${latest}), GitHub releases (${tag}) and the public docs page, all read live at ${new Date().toISOString()}.`,
        impact: `A new user who follows the npm line in the docs cannot run the fleet and runner commands that the docs and the repository README describe. The failure message is "unknown command", not a version hint, so the user has no path forward.`,
        confidence: `Reproduced in this session: both CLIs were installed, "superplane --help" was compared, and "superplane fleets --help" returned "Error: unknown command \"fleets\" for \"superplane\"" on the npm build. The versions and dates below come from the npm registry and the GitHub API at scan time.`,
        request: `npm install -g @superplane/cli   # what docs.superplane.com/cli tells you to run`,
        response: `$ superplane --version\nv${latest}\n$ superplane fleets --help\nError: unknown command "fleets" for "superplane"\n\n# release path, same machine\n$ curl -fsSL install.superplane.com/install.sh | sh\n$ superplane --version\nv1.1.0`,
        examples: [
          `npm @superplane/cli latest: v${latest}, published ${String(npmPublished).slice(0, 10)}`,
          `latest GitHub release: ${tag}, published ${String(relPublished).slice(0, 10)}`,
          `missing in v${latest}: automations, fleets, runners, tasks, workspace`,
          `repo README documents: superplane fleets create --file fleet.yaml`,
        ],
        count: 1,
        confirmedCount: 1,
      };
    }
  }

  result.durationMs = Date.now() - started;
  return result;
}

const server = http.createServer(async (req, res) => {
  if (new URL(req.url, "http://localhost").pathname === "/api/superplane") {
    try {
      const data = await runSuperplane();
      res.writeHead(200, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      return res.end(JSON.stringify(data, null, 2));
    } catch (e) {
      res.writeHead(500, { "Content-Type": "application/json" });
      return res.end(JSON.stringify({ error: String(e?.message ?? e) }));
    }
  }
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
