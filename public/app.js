const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

const SITES = [
  { key: "runpod", label: "Runpod", endpoint: "/api/scan",
    extra: (d) => [["GPUs (REST v2)", d.summary?.gpusV2 ?? 0], ["GPUs (GraphQL)", d.summary?.gpus ?? 0]] },
  { key: "superplane", label: "SuperPlane", endpoint: "/api/superplane", extra: () => [] },
  { key: "entire", label: "Entire", endpoint: "/api/entire", extra: () => [] },
];

function buildShell() {
  $("tabs").innerHTML = SITES.map((s, i) =>
    `<button class="tab${i === 0 ? " on" : ""}" id="tab-${s.key}" role="tab" aria-selected="${i === 0}">${esc(s.label)}</button>`).join("");
  $("panels").innerHTML = SITES.map((s, i) => `
    <section class="panel${i === 0 ? " on" : ""}" id="panel-${s.key}" role="tabpanel">
      <div class="hero" id="${s.key}-hero"></div>
      <div class="card"><h2 class="sec">Scan summary</h2><div class="stats" id="${s.key}-stats"></div></div>
      <div class="card"><h2 class="sec">API probes</h2><div id="${s.key}-probes"></div></div>
      <div class="card"><h2 class="sec">All findings</h2><div id="${s.key}-findings"></div></div>
    </section>`).join("");
  SITES.forEach((s) => { $("tab-" + s.key).onclick = () => selectTab(s.key); });
}

function selectTab(key) {
  SITES.forEach((s) => {
    const on = s.key === key;
    $("tab-" + s.key).classList.toggle("on", on);
    $("tab-" + s.key).setAttribute("aria-selected", String(on));
    $("panel-" + s.key).classList.toggle("on", on);
  });
}

function heroHtml(name, h) {
  if (!h) {
    return `<div class="kicker">Executive summary · ${esc(name)}</div><h2>No contradiction found in this scan</h2>
      <p class="lede">The checks ran, and none of them found conflicting data.</p>`;
  }
  const boxes = [["What is wrong", h.what], ["Scope", h.scope], ["Impact", h.impact], ["Confidence", h.confidence]]
    .map(([k, v]) => `<div class="box"><span>${k}</span><p>${esc(v)}</p></div>`).join("");
  const list = (h.examples || []).map((e) => `<li>${esc(e)}</li>`).join("");
  return `<div class="kicker">Executive summary · ${esc(name)}</div>
    <h2>${esc(h.title)}</h2>
    <p class="lede">${esc(h.oneLine)}</p>
    <div class="grid2">${boxes}</div>
    <div class="box" style="margin-top:12px">
      <span>Reproduce it</span><pre>${esc(h.request)}</pre>
      <span style="margin-top:11px">What I saw</span><pre>${esc(h.response)}</pre>
      <ul class="olist">${list}</ul>
    </div>`;
}

const probesHtml = (probes) => (probes || []).map((p) =>
  `<div class="probe"><i class="dot ${p.ok ? "ok" : ""}"></i><div><b>${esc(p.name)}</b><div class="mono">${esc(p.detail)}</div></div></div>`).join("");

const findingsHtml = (findings) => (findings || []).length
  ? findings.map((f) => `<div class="finding ${f.severity}"><h3>${esc(f.title)}</h3><p>${esc(f.detail)}</p>
      <div class="tags"><span class="tag sev sev-${f.severity}">${f.severity}</span><span class="tag">${esc(f.rule)}</span><span class="tag">${esc(f.displayName)}</span></div></div>`).join("")
  : '<span class="sub">No contradictions found.</span>';

function statsHtml(d, extra) {
  const f = d.findings || [];
  const count = (s) => f.filter((x) => x.severity === s).length;
  const tiles = [...extra, ["High", count("high")], ["Medium", count("medium")], ["Low", count("low")], ["Findings", f.length]];
  return tiles.map(([k, v]) => `<div class="stat"><b>${v}</b><span>${esc(k)}</span></div>`).join("");
}

function render(site, d) {
  $(site.key + "-hero").innerHTML = heroHtml(site.label, d.headline);
  $(site.key + "-stats").innerHTML = statsHtml(d, site.extra(d));
  $(site.key + "-probes").innerHTML = probesHtml(d.probes);
  $(site.key + "-findings").innerHTML = findingsHtml(d.findings);
}

async function loadSite(site) {
  if (site.key === "runpod") { $("run").disabled = true; $("run").textContent = "Scanning…"; }
  try {
    const d = await (await fetch(site.endpoint)).json();
    if (site.key === "runpod" && d.scannedAt) {
      $("stamp").textContent = new Date(d.scannedAt).toLocaleTimeString() + " · " + d.durationMs + " ms";
    }
    render(site, d);
  } catch (e) {
    $(site.key + "-hero").innerHTML = `<div class="kicker">Executive summary · ${esc(site.label)}</div><h2>Scan failed</h2><p class="lede">${esc(e)}</p>`;
  } finally {
    if (site.key === "runpod") { $("run").disabled = false; $("run").textContent = "Scan again"; }
  }
}

$("run").onclick = () => SITES.forEach(loadSite);
buildShell();
SITES.forEach(loadSite);
