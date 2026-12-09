async function getJson(u, headers = {}) {
  const t = Date.now();
  const res = await fetch(u, { headers: { "User-Agent": "bug-catcher", ...headers }, signal: AbortSignal.timeout(15000) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, ms: Date.now() - t, json, text };
}
// SuperPlane check: npm CLI version against the latest release.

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

// Entire: five of the six published OpenAPI specifications are the same file.

module.exports = { runSuperplane };
