// Runpod rule checks: catalog prices, pod fields and cross-API agreement.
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

module.exports = { money, phantomRows, scanv2Catalog, scanV2Pods, crossCheck };
