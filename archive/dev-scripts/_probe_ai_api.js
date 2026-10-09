/* 一次性：查 /api/ai 的 picks 载荷里 snapshot 字段实际给了什么（只读） */
"use strict";
const fs = require("fs"), path = require("path"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
  .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
const get = p => new Promise(res => {
  const r = http.get({ host: "127.0.0.1", port: 8008, path: p, timeout: 20000, headers: { Cookie: "dsh_sid=" + token } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res({ http: x.statusCode, body: d }));
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", body: "" }); });
  r.on("error", e => res({ http: "ERR", body: e.code || "" }));
});
(async () => {
  for (const p of ["/api/ai?track=short", "/api/ai"]) {
    const r = await get(p);
    let note = r.body.slice(0, 120);
    try {
      const j = JSON.parse(r.body);
      note = JSON.stringify({ 顶层键: Object.keys(j).slice(0, 14), snapshot: j.snapshot || (j.data && j.data.snapshot) || null,
        items: ((j.items || (j.data && j.data.items) || [])).length,
        caveats: (j.caveats || []).filter(c => /快照/.test(c)) });
    } catch (e) {}
    console.log(p + " ⇒ HTTP " + r.http + "\n   " + String(note).slice(0, 500));
  }
})();
