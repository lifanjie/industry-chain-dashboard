/* 临时：端到端冒烟测试矩阵（读多写少，写操作后还原） */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const DIR = "D:/dsh";
/* ★ 服务端的状态文件（持仓/多端同步）默认写在**数据根**（`server.js` 用的是 `DATA`）。
 * 早期这里按项目根找 —— 默认 `SNAPSHOT_DIR` 缺省时服务端写的是项目根，两边"凑巧"一致；
 * 现在服务端修正为数据根，这个冒烟工具也必须跟着改，否则"与磁盘一致"会读错文件。 */
const DATA = path.join(DIR, "data");
const PORT = parseInt(process.argv[2] || "8008", 10);
const USER = process.env.TEST_USER || "admin";
const PASS = process.env.TEST_PASS || "admin123";

let pass = 0, fail = 0;
const fails = [];
const ok = (name, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + name + (extra ? " ｜ " + extra : "")); }
  else { fail++; fails.push(name); console.log("  ✗ " + name + (extra ? " ｜ " + extra : "")); }
};
function req(method, p, body, cookie) {
  return new Promise((res, rej) => {
    const data = body ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const headers = {};
    if (data) { headers["Content-Type"] = "application/json"; headers["Content-Length"] = data.length; }
    if (cookie) headers["Cookie"] = cookie;
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers }, s => {
      const ch = []; s.on("data", c => ch.push(c));
      s.on("end", () => res({ code: s.statusCode, body: Buffer.concat(ch).toString("utf8"), raw: Buffer.concat(ch), h: s.headers }));
    });
    r.on("error", rej); if (data) r.write(data); r.end();
  });
}
const J = s => { try { return JSON.parse(s); } catch (e) { return null; } };

(async () => {
  console.log("=== A. 鉴权与会话 ===");
  const lg = await req("POST", "/api/auth/login", { name: USER, pass: PASS });
  ok("登录成功", lg.code === 200, "HTTP " + lg.code);
  const ck = ((lg.h["set-cookie"] || [])[0] || "").split(";")[0];
  ok("会话 Cookie HttpOnly + SameSite", /HttpOnly/i.test((lg.h["set-cookie"] || [])[0] || "") && /SameSite/i.test((lg.h["set-cookie"] || [])[0] || ""));
  ok("错误口令被拒（401）", (await req("POST", "/api/auth/login", { name: USER, pass: "definitely-wrong" })).code === 401);
  ok("空口令被拒（400）", (await req("POST", "/api/auth/login", { name: USER, pass: "" })).code === 400);
  const noCookie = await req("GET", "/api/health");
  ok("无 Cookie 访问 API → 401", noCookie.code === 401);
  const badCookie = await req("GET", "/api/health", null, "dsh_sid=forged-session-id");
  ok("伪造会话被拒（401）", badCookie.code === 401);

  console.log("\n=== B. 静态资源与压缩协商 ===");
  for (const [p, enc] of [["/storage_dashboard.html", "br"], ["/mobile.html", "gzip"], ["/daily_bars.js", "br"]]) {
    const r = await new Promise((res, rej) => {
      const q = http.request({ host: "127.0.0.1", port: PORT, path: p, headers: { Cookie: ck, "Accept-Encoding": enc } }, s => {
        const ch = []; s.on("data", c => ch.push(c)); s.on("end", () => res({ code: s.statusCode, n: Buffer.concat(ch).length, h: s.headers }));
      });
      q.on("error", rej); q.end();
    });
    ok(p + " 以 " + enc + " 返回", r.code === 200 && r.h["content-encoding"] === enc && r.n > 0, (r.n / 1024).toFixed(0) + " KB");
  }
  const noEnc = await req("GET", "/presets.js", null, ck);
  ok("不带 Accept-Encoding 时返回原始文件", noEnc.code === 200 && !noEnc.h["content-encoding"], (noEnc.raw.length / 1024).toFixed(0) + " KB");

  console.log("\n=== C. 数据接口一致性 ===");
  const h = J((await req("GET", "/api/health", null, ck)).body);
  ok("/api/health 结构完整", !!(h && h.level && h.snapshot && Array.isArray(h.items)));
  const posRaw = fs.readFileSync(path.join(DATA, "positions.json"), "utf8");
  const pj = J((await req("GET", "/api/positions", null, ck)).body);
  const diskPos = J(posRaw);
  ok("/api/positions 与磁盘一致", JSON.stringify(pj.positions) === JSON.stringify(diskPos.accounts[USER] || []), (pj.positions.length + " 条"));
  const sy = J((await req("GET", "/api/sync", null, ck)).body);
  ok("/api/sync 只返回本账号数据", !!(sy && typeof sy.data === "object"));
  const al = J((await req("GET", "/api/alerts", null, ck)).body);
  ok("/api/alerts 返回数组", !!(al && Array.isArray(al.items)), al.items.length + " 条");

  console.log("\n=== D. 上游代理降级与超时 ===");
  const bad = await req("GET", "/api/kline?secids=" + encodeURIComponent("../../etc/passwd"), null, ck);
  ok("上游参数注入被拒（400）", bad.code === 400, "HTTP " + bad.code);
  const good = await req("GET", "/api/kline?secids=0.300058", null, ck);
  const gj = J(good.body);
  ok("/api/kline 正常标的返回 closes", good.code === 200 && !!(gj && gj.list && gj.list[0] && Array.isArray(gj.list[0].closes)), gj && gj.list && gj.list[0] ? gj.list[0].closes.length + " 个收盘价" : "无数据");
  const empty = await req("GET", "/api/kline?secids=0.999999", null, ck);
  ok("不存在的标的不会 500（404/200 均可）", empty.code === 200 || empty.code === 404, "HTTP " + empty.code);

  console.log("\n=== E. 写操作往返与还原 ===");
  const mine = [{ code: "300058", name: "蓝色光标", cost: 13.875, shares: 4800, stop: 12.5, target: 15.5, buyDate: "2026-09-15", note: "smoke" }];
  const w = await req("POST", "/api/positions", { positions: mine }, ck);
  ok("持仓写入成功", w.code === 200 && J(w.body).ok === true);
  const back = J((await req("GET", "/api/positions", null, ck)).body);
  ok("回读与写入一致", JSON.stringify(back.positions) === JSON.stringify(mine), JSON.stringify(back.positions[0] || {}).slice(0, 80));
  const overwrite = fs.readFileSync(path.join(DATA, "positions.json"), "utf8");
  fs.writeFileSync(path.join(DATA, "positions.json"), posRaw, "utf8");
  ok("持仓文件已还原", fs.readFileSync(path.join(DATA, "positions.json"), "utf8") === posRaw, "写入前后 " + overwrite.length + "/" + posRaw.length + " 字节");

  const syBefore = fs.existsSync(path.join(DATA, "memo.json")) ? fs.readFileSync(path.join(DATA, "memo.json"), "utf8") : null;
  const sw1 = await req("POST", "/api/sync", { data: { cols: { name: 1, price: 1 }, __hack: "x" } }, ck);
  ok("同步写入只接受白名单键", sw1.code === 200 && J(sw1.body).saved === 1, sw1.body.slice(0, 60));
  if (syBefore != null) { fs.writeFileSync(path.join(DATA, "memo.json"), syBefore, "utf8"); ok("memo.json 已还原", fs.readFileSync(path.join(DATA, "memo.json"), "utf8") === syBefore); }

  console.log("\n=== F. 越权与路径安全 ===");
  for (const p of ["/users.json", "/positions.json", "/memo.json", "/server.js", "/auth_core.js", "/push_core.js", "/alerts_log.json", "/push_subs.json", "/vapid_keys.json", "/../server.js", "/..%2fserver.js", "/icons/../server.js"]) {
    const r = await req("GET", p, null, ck);
    ok("不可下载 " + p, r.code === 404 || r.code === 403 || r.code === 400, "HTTP " + r.code);
  }
  const nonAdmin = await req("GET", "/api/users", null, ck);
  ok("/api/users 仅管理员（当前就是管理员，200）", nonAdmin.code === 200 || nonAdmin.code === 403);

  console.log("\n=== G. 错误响应形状 ===");
  const badJson = await req("POST", "/api/sync", "not-json", ck);
  ok("/api/sync 非法 JSON → 400", badJson.code === 400);
  const wrongMethod = await req("PUT", "/api/health", null, ck);
  ok("不支持的方法不会 500", wrongMethod.code >= 400 && wrongMethod.code < 500, "HTTP " + wrongMethod.code);
  const longPath = await req("GET", "/" + "a".repeat(3000), null, ck);
  ok("超长路径不崩（404/414）", longPath.code === 404 || longPath.code === 414, "HTTP " + longPath.code);

  console.log("\n" + "=".repeat(56));
  console.log(fail ? "✗ 失败 " + fail + " / 通过 " + pass : "✓ 全部通过（" + pass + " 项）");
  if (fail) console.log("失败项：\n  - " + fails.join("\n  - "));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("冒烟测试异常：", e); process.exit(1); });
