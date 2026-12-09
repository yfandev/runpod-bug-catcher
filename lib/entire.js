// Entire check: the six published OpenAPI specifications.
const crypto = require("crypto");
const { buildEntireHeadline } = require("./entire-headline");

const BASE = "https://docs.entire.io";
const SPECS = [
  ["core", "/openapi/core.json"],
  ["git", "/openapi/generated/git.json"],
  ["sessions", "/openapi/generated/sessions.json"],
  ["trails", "/openapi/generated/trails.json"],
  ["webhooks", "/openapi/generated/webhooks.json"],
  ["regional", "/openapi/regional.json"],
];
const HEAD = { "User-Agent": "bug-catcher" };

async function runEntire() {
  const base = BASE;
  const specs = SPECS;
  const result = { scannedAt: new Date().toISOString(), probes: [], headline: null, findings: [], durationMs: 0 };
  const started = Date.now();

  const docs = await fetch(base + "/llms.txt", { headers: HEAD, signal: AbortSignal.timeout(15000) }).catch(() => null);
  const docsText = docs ? await docs.text() : "";
  const listed = specs.filter(([, p]) => docsText.includes(p));
  result.probes.push({ name: "docs index lists the specifications", ok: listed.length === specs.length, detail: `${listed.length} of ${specs.length} spec links found in ${base}/llms.txt` });

  const rows = [];
  for (const [name, p] of specs) {
    try {
      const res = await fetch(base + p, { headers: HEAD, signal: AbortSignal.timeout(20000) });
      const body = await res.text();
      const sha = crypto.createHash("sha256").update(body).digest("hex").slice(0, 16);
      let json = null;
      try { json = JSON.parse(body); } catch {}
      rows.push({
        name, path: p, bytes: body.length, sha,
        title: json?.info?.title ?? null,
        version: json?.info?.version ?? null,
        paths: json ? Object.keys(json.paths || {}).length : null,
        servers: (json?.servers || []).map((s) => s.url).join(", "),
      });
      result.probes.push({ name: `spec ${name}`, ok: !!json, detail: `HTTP ${res.status}, ${body.length} bytes, sha ${sha}, version ${json?.info?.version ?? "?"}` });
    } catch (e) {
      result.probes.push({ name: `spec ${name}`, ok: false, detail: String(e?.message ?? e) });
    }
  }

  const bySha = new Map();
  for (const r of rows) {
    if (!bySha.has(r.sha)) bySha.set(r.sha, []);
    bySha.get(r.sha).push(r);
  }
  const dupGroups = [...bySha.values()].filter((g) => g.length > 1);

  if (dupGroups.length) {
    const g = dupGroups.sort((a, b) => b.length - a.length)[0];
    const names = g.map((r) => r.name);
    const distinct = [...bySha.values()].map((x) => x[0].name);
    result.findings.push({
      rule: "OPENAPI_SPECS_IDENTICAL", severity: "high", gpu: "docs.entire.io", displayName: "Entire OpenAPI",
      title: "Separate OpenAPI specifications are one identical file",
      detail: `${names.join(", ")} all return the same document: ${g[0].bytes} bytes, sha256 ${g[0].sha}, "${g[0].title}" ${g[0].version}, ${g[0].paths} paths. ${distinct.length} distinct document(s) behind ${rows.length} links.`,
    });
    result.findings.push({
      rule: "SPEC_HARDCODED_REGION", severity: "medium", gpu: g[0].servers, displayName: "Entire OpenAPI",
      title: "The shared specification points at one region host",
      detail: `The document that serves trails, sessions, git, webhooks and regional sets servers to "${g[0].servers}". The docs tell users to send repository calls to the placement URL from their own account, so a generated client built from this file will call one fixed region.`,
    });
    result.headline = buildEntireHeadline(base, rows, g, names);
  }

  result.summary = { findings: result.findings.length, specs: rows.length, distinct: bySha.size };
  result.durationMs = Date.now() - started;
  return result;
}

module.exports = { runEntire };
