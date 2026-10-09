/* 一次性：查服务端下发的 perm 与客户端默认（只读） */
"use strict";
const fs = require("fs"), path = require("path"), http = require("http");
const ROOT = path.join(__dirname, "..", "..");
const J = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "sessions.json"), "utf8"));
const token = Object.keys(J.sessions).filter(k => J.sessions[k] && (J.sessions[k].exp == null || J.sessions[k].exp > Date.now()))
  .sort((a, b) => (J.sessions[b].seen || 0) - (J.sessions[a].seen || 0))[0];
const get = p => new Promise(res => {
  const r = http.get({ host: "127.0.0.1", port: 8008, path: p, timeout: 12000, headers: { Cookie: "dsh_sid=" + token } }, x => {
    let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c); x.on("end", () => res({ http: x.statusCode, body: d }));
  });
  r.on("timeout", () => { r.destroy(); res({ http: "TIMEOUT", body: "" }); });
  r.on("error", e => res({ http: "ERR", body: e.code || "" }));
});
(async () => {
  for (const p of ["/api/sync", "/api/state", "/api/ui"]) {
    const r = await get(p);
    let note = r.body.slice(0, 100);
    try { const j = JSON.parse(r.body);
      const keys = Object.keys(j).slice(0, 10);
      const perm = j.perm || (j.data && j.data.perm) || (j.state && j.state.perm) || null;
      note = "键 " + JSON.stringify(keys) + " · perm=" + JSON.stringify(perm);
    } catch (e) {}
    console.log(p + " ⇒ HTTP " + r.http + " · " + note);
  }
  /* 存储侧：看服务端存了什么 */
  for (const f of ["state.json", "user_state.json", "sync.json"]) {
    const fp = path.join(ROOT, "data", f);
    if (!fs.existsSync(fp)) { console.log("data/" + f + " 不存在"); continue; }
    const s = fs.readFileSync(fp, "utf8");
    const i = s.indexOf("perm");
    console.log("data/" + f + " ⇒ " + (i >= 0 ? s.slice(Math.max(0, i - 60), i + 120).replace(/\s+/g, " ") : "（没有 perm）"));
  }
})();
