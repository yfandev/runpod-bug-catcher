// Bug Catcher - runs inside a Runpod pod and serves one page with three sponsor tabs.
const http = require("http");
const fs = require("fs");
const path = require("path");
const { runScan } = require("./lib/runpod");
const { runSuperplane } = require("./lib/superplane");
const { runEntire } = require("./lib/entire");

const PORT = process.env.PORT || 3000;
const ROUTES = { "/api/scan": runScan, "/api/superplane": runSuperplane, "/api/entire": runEntire };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  try {
    if (ROUTES[url.pathname]) {
      const data = await ROUTES[url.pathname]();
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

server.listen(PORT, "0.0.0.0", () => console.log("bug catcher on " + PORT));
