// Runs inside the Runpod pod: pulls the app from GitHub, then starts the server.
const fs = require("fs");
const path = require("path");

const base = "https://raw.githubusercontent.com/yfandev/runpod-bug-catcher/main/";

(async () => {
  for (const p of ["server.js", "public/index.html"]) {
    const res = await fetch(base + p);
    if (!res.ok) throw new Error(`${p} -> HTTP ${res.status}`);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, await res.text());
    console.log("wrote", p);
  }
  require("./server.js");
})().catch((e) => {
  console.error("bootstrap failed:", e.message);
  process.exit(1);
});
