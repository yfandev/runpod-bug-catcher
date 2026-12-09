// Creates the Bug Catcher pod through Runpod REST API v2.
const KEY = process.env.RUNPOD_API_KEY;
if (!KEY) throw new Error("RUNPOD_API_KEY is not set");

const RAW = "https://raw.githubusercontent.com/yfandev/runpod-bug-catcher/main/";
const boot = [
  "const fs=require('fs'),path=require('path');",
  `const b='${RAW}';`,
  "(async()=>{fs.mkdirSync('/app/public',{recursive:true});process.chdir('/app');",
  "for(const p of ['server.js','public/index.html']){const r=await fetch(b+p+'?v='+process.env.BOOT_V);",
  "if(!r.ok)throw new Error(p+' HTTP '+r.status);fs.writeFileSync(p,await r.text());console.log('wrote',p);}",
  "require('/app/server.js');})().catch(e=>{console.error('boot failed',e.message);process.exit(1)});",
].join("");

const body = {
  name: "bug-catcher",
  image: "node:22-bookworm-slim",
  disk: 10,
  cloud: "SECURE",
  cpu: { id: "cpu3c", vcpuCount: 2 },
  ports: ["3000/http"],
  env: { PORT: "3000", RUNPOD_API_KEY: KEY, BOOT_V: String(Date.now()) },
  entrypoint: ["node", "-e", boot],
};

(async () => {
  const res = await fetch("https://api.runpod.io/v2/pods", {
    method: "POST",
    headers: { Authorization: `Bearer ${KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  console.log("HTTP", res.status);
  try {
    const pod = JSON.parse(text);
    console.log("POD_ID=" + pod.id, "STATUS=" + pod.status);
    console.log("URL=https://" + pod.id + "-3000.proxy.runpod.net/");
  } catch {
    console.log(text.slice(0, 500));
  }
})();
