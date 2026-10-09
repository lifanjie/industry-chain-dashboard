/* 一次性：服务端 /api/ulist 对北证 secid 的处理（带对照与混合批次；只读） */
"use strict";
const fs = require("fs"), path = require("path"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
  .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
const get = p => new Promise(res => {
  const r = http.get({ host: "127.0.0.1", port: 8008, path: p, timeout: 15000, headers: { Cookie: "dsh_sid=" + token } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res({ http: x.statusCode, body: d }));
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", body: "" }); });
  r.on("error", e => res({ http: "ERR", body: e.code || "" }));
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const CASES = [["1.600000", "沪对照"], ["0.000001", "深对照"],
    ["0.002565,0.920627", "深+北证(0.)"], ["0.002565,1.920627", "深+北证(1.)"]];
  for (const [ids, label] of CASES) {
    const r = await get("/api/ulist?secids=" + encodeURIComponent(ids));
    let n = "-", codes = "";
    try { const j = JSON.parse(r.body); const diff = j && j.data && j.data.diff;
      const arr = Array.isArray(diff) ? diff : (diff ? Object.values(diff) : []);
      n = arr.length; codes = arr.map(x => x.f12).slice(0, 4).join("/"); } catch (e) { codes = r.body.slice(0, 60); }
    console.log(ids.padEnd(20) + label.padEnd(12) + " ⇒ HTTP " + r.http + " · 行数 " + n + (codes ? " · " + codes : ""));
    await sleep(800);
  }
})();
