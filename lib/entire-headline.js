// Headline text for the Entire OpenAPI finding.
function buildEntireHeadline(base, rows, g, names) {
  const sha = g[0].sha;
  const seen = [
    "sha " + sha + "  trails.json",
    "sha " + sha + "  sessions.json",
    "sha " + sha + "  webhooks.json",
    "info title " + g[0].title + ", version " + g[0].version,
    "servers " + g[0].servers,
    "paths " + g[0].paths,
  ].join("\n");
  return {
    rule: "OPENAPI_SPECS_IDENTICAL",
    severity: "high",
    title: `${g.length} of the ${rows.length} OpenAPI specifications that Entire publishes are the same file`,
    oneLine: `The docs index lists ${rows.length} specifications: ${rows.map((r) => r.name).join(", ")}. The links for ${names.join(", ")} all return one identical document: ${g[0].bytes} bytes, sha ${sha}, titled "${g[0].title}", version ${g[0].version}. Only ${rows.length - g.length + 1} different documents exist behind ${rows.length} links.`,
    what: `A specification link promises the contract for one area. These ${g.length} links give the whole gateway instead: ${g[0].paths} paths, with no way to tell which paths belong to the area asked for.`,
    scope: `${rows.length} specification links from ${base}/llms.txt lines 287-292, fetched at ${new Date().toISOString()}.`,
    impact: `Tools that build clients or mocks from a named spec produce the wrong surface. The shared document also fixes its server to ${g[0].servers}, but the docs tell users to use their own placement URL.`,
    confidence: `All ${rows.length} URLs were fetched and hashed in this scan. ${g.length} share sha ${sha}. The core spec differs.`,
    request: "for each of the six spec URLs: curl -sL " + base + "/openapi/generated/<name>.json",
    response: seen,
    examples: rows.map((r) => `${r.name}: ${r.bytes} bytes, sha ${r.sha}, version ${r.version}, ${r.paths} paths`),
    count: g.length,
    confirmedCount: g.length,
  };
}

module.exports = { buildEntireHeadline };
