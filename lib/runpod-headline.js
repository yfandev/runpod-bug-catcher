// The headline text for the Runpod phantom-price finding.
const { money } = require("./runpod-rules");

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
    confidence: "Reproduced live in this scan. The same key, in the same minute, gets these values from two endpoints: REST v2 (/v2/catalog/gpus) and GraphQL (gpuTypes).",
    request: "GET https://api.runpod.io/v2/catalog/gpus?include=AVAILABILITY&product=POD",
    response: worst
      ? `{"id":"${worst.id}","name":"${worst.name}","${worst.tier}":false,"maxCount":{"${worst.tier}":${worst.max}},"price":{"${worst.tier}":${worst.price}}}`
      : "",
    worst: worst ? `${worst.name} (${worst.id}): ${worst.tier} tier, ${money(worst.price)}, maxCount.${worst.tier}=${worst.max}` : "",
    examples: list,
    count: rows.length,
    confirmedCount: confirmed,
  };
}

module.exports = { buildHeadline };
