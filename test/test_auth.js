#!/usr/bin/env node
"use strict";
/* =============================================================================
 * test/test_auth.js — 登录 / 注册（`src/server/auth_core.js`）的专项套件
 *
 * 为什么单独一套：这一块是**唯一对外暴露的无鉴权入口**（注册/登录），
 * 而 `test_dashboard.js` 对它的检查几乎全是"源码里有没有这行字"（静态），
 * 只有带 `--server` 才顺手打两下真接口；`--deploy` 更是连接口契约都验不全
 * （它跑在**真实账号库**上，不敢试锁定、不敢试刷注册）。
 *
 * 本套件的做法：在**临时数据目录**上起一个只挂 auth_core 的 HTTP 服务（端口 0 自动分配），
 * 真发请求、真读响应，覆盖：
 *   ① 首个管理员 / 登录成功与 Cookie 属性（7 天 vs「记住我」30 天）
 *   ② 未登录/伪造会话/开放重定向（`?next=` 白名单，前后端一套）
 *   ③ 注册：用户名规则、弱口令策略（与前端逐字一致的清单与判定）、重复注册
 *   ④ 请求体闸门：415 非 JSON / 413 超限 / 400 坏 JSON / 408 半开连接（都回 JSON，不掐连接）
 *   ⑤ 登录失败剩余次数 → 5 次锁定 → 429 + Retry-After；**不同 IP 互不影响**
 *   ⑥ `TRUSTED_PROXY`：默认不信 XFF（换 XFF 绕不开锁定）；开启后按**最右**一跳分桶
 *      —— 这两条正对着"反代部署下全站共享 5 次锁定 / 10 次注册"那个真缺陷
 *   ⑦ 注册限速 10 次/10 分钟 + Retry-After
 *   ⑧ 会话持久化（sessions.json 重启恢复）、改密踢其它会话、管理员重置/删除/降级保护
 *   ⑨ scrypt 异步化：并发登录不再互相排队（同步版会串行堵住事件循环）
 *   ⑩ 前端 auth_app.js 与后端同一套口令规则（清单 + 判定结果逐条比对，防漂移）
 *   ⑪ 登录页自己的静态资源必须匿名可取（`auth.css`/`auth_app.js`/`event_delegate.js`）——
 *      守卫跑在静态服务之前，漏登记就会让登录页"打得开、点不动"（已实测复现）
 *   ⑫ 登录设备台账：`GET /api/auth/sessions` 只回 sid（**不回 token**）且只含本人会话；
 *      `POST /api/auth/sessions/revoke` 按 sid / `{others:true}` 踢设备（只能踢自己的）；
 *      每账号会话上限；死会话从 sessions.json 写回剔除
 *
 * 用法：
 *   node test/test_auth.js              # HTTP + 单元（约 5s，不需要服务在跑）
 *   node test/test_auth.js --browser    # 追加真实浏览器检查（自己起服务 + headless Chrome）：
 *                                       #   登录页按钮/标签页真的能点（data-act 委托层已加载）、
 *                                       #   点「登录」真的提交、开放重定向真的被拒、无 CSP 违规
 * ==========================================================================*/
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const vm = require("vm");
const crypto = require("crypto");

const DIR = path.resolve(__dirname, "..");
const AUTH_PATH = path.join(DIR, "src", "server", "auth_core.js");
const SESS_PATH = path.join(DIR, "src", "server", "auth_sessions.js");
/* 「重启」模拟：auth_core 与其会话存储是**两个模块**，两个缓存都要丢，
 * 否则新 auth_core 会拿到**旧** store 实例（等于没重启，还会把主实例的 DIR 改掉）。 */
function freshAuth() {
  delete require.cache[require.resolve(AUTH_PATH)];
  delete require.cache[require.resolve(SESS_PATH)];
  return require(AUTH_PATH);
}
const AUTH_APP = path.join(DIR, "public", "js", "auth_app.js");
/* 口令规则的**前端唯一实现**（登录页与看板共用；auth_app/dashboard_app 里不许再有副本） */
const PW_POLICY = path.join(DIR, "public", "js", "pw_policy.js");
const AUTH_HTML = path.join(DIR, "public", "auth.html");
/* 半开连接的超时：生产默认 10s，测试压到 400ms（否则这条用例要跑 10 秒） */
process.env.AUTH_BODY_TIMEOUT_MS = process.env.AUTH_BODY_TIMEOUT_MS || "400";
/* 死会话清盘周期：生产默认 1 小时，测试压到 300ms（否则这条用例要等一小时） */
process.env.AUTH_PRUNE_MS = process.env.AUTH_PRUNE_MS || "300";
/* 本套件默认按"反代已配置"跑（每个用例给不同 XFF = 不同客户端），这样各用例的限速桶互不干扰；
 * "默认不信 XFF"与 ipOf 的分支另有专门用例（会显式改/删这个变量）。 */
process.env.TRUSTED_PROXY = "1";

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-auth-"));
/* ★ 2026-10-07（第十三/十五轮）：数据根要**像个真的** —— `data/` 下每个**脚本**（<2MB：长历史十几 MB 跳过）都复制进临时根。
 *   静态加载的与**懒加载**的（`loadNight`/`loadPicks`/`cyq_view` 按需插 `<script>`）都算：缺一个就 404 ⇒ 浏览器报 CSP 违规 ⇒ 页面里 `FIN`/`H1`/`PRESETS`… 全 undefined ⇒ 看板初始化走不完。 */
for (const f of fs.readdirSync(path.join(DIR, "data")).filter(x => x.endsWith(".js"))) { try { const s0 = path.join(DIR, "data", f); if (fs.statSync(s0).size < 2e6) fs.copyFileSync(s0, path.join(TMP, f)); } catch (e) { } }
const auth = require(AUTH_PATH);
auth.init(TMP);

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
};
const section = t => console.log("\n=== " + t + " ===");
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* ---------- 被测服务（只挂 auth_core，不碰任何数据文件） ---------- */
const server = http.createServer((req, res) => {
  let u;
  try { u = new URL(req.url, "http://127.0.0.1"); } catch (e) { res.writeHead(400); return res.end(); }
  if (auth.handle(req, res, u)) return;                       // 鉴权路由（可能异步响应）
  if (auth.isPublic(u.pathname)) {                            // 公开页：/login /register /auth.html
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    return res.end("<html>login</html>");
  }
  const isPage = u.pathname === "/" || /\.html?$/.test(u.pathname);
  if (!auth.requireAuth(req, res, u, isPage)) return;         // 页面 302 / 接口 401
  res.writeHead(200, { "Content-Type": "application/json; charset=utf-8" });
  res.end('{"ok":true}');
});

let PORT = 0;
function req(o) {
  const body = o.body === undefined || o.body === null ? null
    : (Buffer.isBuffer(o.body) ? o.body : Buffer.from(typeof o.body === "string" ? o.body : JSON.stringify(o.body), "utf8"));
  const headers = Object.assign({}, o.headers || {});
  if (body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
  if (body) headers["Content-Length"] = String(body.length);
  if (o.cookie) headers["Cookie"] = o.cookie;
  if (o.xff) headers["X-Forwarded-For"] = o.xff;
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port: PORT, path: o.path, method: o.method || "GET", headers, agent: false }, s => {
      const chunks = [];
      s.on("data", c => chunks.push(c));
      s.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        let j = null; try { j = JSON.parse(text); } catch (e) { }
        resolve({ code: s.statusCode, headers: s.headers, body: text, j: j });
      });
    });
    r.on("error", reject);
    if (body) r.write(body);
    r.end();
  });
}
const cookieOf = r => ((r.headers["set-cookie"] || [])[0] || "").split(";")[0];
const maxAgeOf = r => {
  const c = (r.headers["set-cookie"] || [])[0] || "";
  const m = c.match(/Max-Age=(\d+)/i);
  return m ? parseInt(m[1], 10) : null;
};
const login = (name, pw, xff, extra) => req({
  method: "POST", path: "/api/auth/login", xff: xff,
  body: Object.assign({ name: name, pass: pw }, extra || {})
});
const freePort = () => new Promise(res => {
  const s = http.createServer();
  s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); });
});

(async () => {
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  PORT = server.address().port;

  /* ================= 1. 首个管理员 ================= */
  section("1. 账号库初始化（首个管理员）");
  chk("首次启动自动建 admin/admin（管理员角色）",
    auth.list().length === 1 && auth.list()[0].name === "admin" && auth.list()[0].role === "admin",
    JSON.stringify(auth.list()));
  chk("users.json 已落盘（临时数据目录）", fs.existsSync(path.join(TMP, "users.json")));
  {
    const uj = JSON.parse(fs.readFileSync(path.join(TMP, "users.json"), "utf8"));
    const au = (uj.users || []).find(u => u.name === "admin") || {};
    chk("口令库里没有明文口令（只存 128 位 hex scrypt 哈希 + 32 位盐）",
      /^[0-9a-f]{128}$/.test(au.pass || "") && au.pass !== "admin" && /^[0-9a-f]{32}$/.test(au.salt || ""));
  }

  /* ================= 2. 登录成功 / Cookie 属性 ================= */
  section("2. 登录成功与会话 Cookie");
  const L1 = await login("admin", "admin", "203.0.113.10");
  chk("admin/admin 登录成功（用户不存在时也跑 scrypt，这里是真的走通）", L1.code === 200 && L1.j && L1.j.ok, L1.body.slice(0, 80));
  chk("返回用户信息（管理员 + 默认口令待改提示）",
    L1.j.user && L1.j.user.name === "admin" && L1.j.user.role === "admin" && L1.j.user.mustChange === true);
  const cAdmin = cookieOf(L1);
  const sc = (L1.headers["set-cookie"] || [])[0] || "";
  chk("会话 Cookie 带 HttpOnly + SameSite=Lax + Path=/",
    /HttpOnly/i.test(sc) && /SameSite=Lax/i.test(sc) && /Path=\//.test(sc), sc.replace(/dsh_sid=[^;]+/, "dsh_sid=…"));
  chk("默认会话 7 天（Max-Age 604800，ttlDays=7）",
    maxAgeOf(L1) === 604800 && L1.j.ttlDays === 7, "Max-Age=" + maxAgeOf(L1));
  chk("HTTP 直连时**不**带 Secure（本机 http 访问不受影响）", !/;\s*Secure/i.test(sc));
  const me1 = await req({ path: "/api/auth/me", cookie: cAdmin });
  chk("凭证可用：GET /api/auth/me → 200 + admin:true",
    me1.code === 200 && me1.j.user && me1.j.user.name === "admin" && me1.j.admin === true);
  chk("响应不被缓存（Cache-Control: no-store）", /no-store/i.test(me1.headers["cache-control"] || ""));

  /* ================= 3. 未登录 / 伪造会话 / 开放重定向 ================= */
  section("3. 未登录、伪造会话与 ?next= 白名单");
  chk("匿名 /login 可访问（公开路径）", (await req({ path: "/login" })).code === 200);
  const dash = await req({ path: "/storage_dashboard.html" });
  chk("匿名访问看板页 → 302 到登录页并带 next",
    dash.code === 302 && /^\/login\?next=%2Fstorage_dashboard\.html/.test(dash.headers.location || ""), dash.headers.location);
  chk("匿名访问接口 → 401 JSON（不是 302）", (await req({ path: "/api/health" })).code === 401);
  chk("伪造会话 ID → 401", (await req({ path: "/api/auth/me", cookie: "dsh_sid=forged" })).code === 401);
  chk("畸形 Cookie（% 等）不崩：仍走 401", (await req({ path: "/api/auth/me", cookie: "x=%" })).code === 401);
  /* safeNext 是**服务端**的白名单；前端 auth_app.js 有一份同规则实现（下面第 11 节行为比对） */
  chk("safeNext：协议相对 URL `//evil.com` 被拒", auth.safeNext("//evil.com") === "/storage_dashboard.html");
  chk("safeNext：绝对 URL/反斜杠/换行 都被拒",
    auth.safeNext("https://evil.com") === "/storage_dashboard.html" &&
    auth.safeNext("/a\\b") === "/storage_dashboard.html" &&
    auth.safeNext("/ok\r\nSet-Cookie: x") === "/storage_dashboard.html");
  chk("safeNext：正常相对路径原样保留", auth.safeNext("/mobile.html?a=1") === "/mobile.html?a=1");

  /* ================= 4. 注册与口令策略 ================= */
  section("4. 注册与弱口令策略");
  const R1 = await req({ method: "POST", path: "/api/auth/register", xff: "10.1.0.1", body: { name: "alice", pass: "AlicePass123" } });
  chk("新用户注册成功（普通用户 + 自动登录）",
    R1.code === 200 && R1.j.ok && R1.j.user.role === "user" && R1.j.user.mustChange === false, R1.body.slice(0, 80));
  const cAlice = cookieOf(R1);
  chk("注册后会话可用（me → alice）", (await req({ path: "/api/auth/me", cookie: cAlice })).j.user.name === "alice");
  chk("注册口令不以明文落库", fs.readFileSync(path.join(TMP, "users.json"), "utf8").indexOf("AlicePass123") < 0);
  chk("重复用户名 → 409", (await req({ method: "POST", path: "/api/auth/register", xff: "10.1.0.2", body: { name: "alice", pass: "AlicePass123" } })).code === 409);
  const badNames = ["a", "这个用户名实在是太长了超过二十个字符了吧啊", "bad name!"];
  for (const n of badNames) {
    const r = await req({ method: "POST", path: "/api/auth/register", xff: "10.1.0.3", body: { name: n, pass: "GoodPass123" } });
    chk("非法用户名被拒（" + JSON.stringify(n).slice(0, 24) + "）", r.code === 400, r.j && r.j.error);
  }
  const weakCases = [
    ["abc123", /至少 8 位/],
    ["12345678", /太常见/],
    ["88888888", /太常见/],
    ["12345679", /纯数字/],
    ["uuuuuuuu", /同一个字符重复/],
    ["weakuser", /与用户名相同/],
    ["A".repeat(65), /最多 64 位/]
  ];
  for (const [pw, re] of weakCases) {
    const r = await req({ method: "POST", path: "/api/auth/register", xff: "10.1.0.4", body: { name: "weakuser", pass: pw } });
    chk("弱口令被拒（" + (pw.length > 12 ? pw.slice(0, 6) + "…" + pw.length + "位" : pw) + "）", r.code === 400 && re.test(r.j.error || ""), r.j && r.j.error);
  }
  chk("服务端 weakReason：合格口令返回 null", auth.weakReason("Str0ng-Pass!", "bob") === null);

  /* ================= 5. 请求体闸门 ================= */
  section("5. 请求体闸门（415 / 413 / 400 / 408）");
  const ct = await req({ method: "POST", path: "/api/auth/login", xff: "10.1.1.1", body: { name: "admin", pass: "admin" }, headers: { "Content-Type": "text/plain" } });
  chk("非 application/json → 415（跨站表单提交带不了这个类型）", ct.code === 415 && /json/.test(ct.j.error || ""), ct.body.slice(0, 60));
  const big = await req({ method: "POST", path: "/api/auth/login", xff: "10.1.1.2", headers: { "Content-Type": "application/json", "Content-Length": "70000" } });
  chk("Content-Length 超限 → 413（不再静默掐连接）",
    big.code === 413 && (big.j.error === "payload too large" || /过大/.test(big.j.hint || "")), big.body.slice(0, 80));
  const bad = await req({ method: "POST", path: "/api/auth/login", xff: "10.1.1.3", body: "{不是 JSON" });
  chk("坏 JSON → 400 bad json", bad.code === 400 && bad.j.error === "bad json");
  const arr = await req({ method: "POST", path: "/api/auth/login", xff: "10.1.1.4", body: "[]" });
  chk("JSON 数组（不是对象）→ 400", arr.code === 400);
  /* 半开连接：声明 10 字节只发 3 字节，超时（测试态 400ms）必须回 408 而不是一直挂着 */
  const half = await new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", agent: false,
      headers: { "Content-Type": "application/json", "Content-Length": "10" } }, s => {
      let d = ""; s.setEncoding("utf8"); s.on("data", c => d += c);
      s.on("end", () => resolve({ code: s.statusCode, body: d }));
    });
    r.on("error", () => resolve({ code: 0, body: "socket error（响应还没发出就断了）" }));
    r.write("abc");
    setTimeout(() => { try { r.destroy(); } catch (e) { } }, 1500);
  });
  chk("半开连接（只发头/半个体）→ 408 JSON，不挂死", half.code === 408 && /超时/.test(half.body), "HTTP " + half.code);

  /* ================= 6. 注册限速 ================= */
  section("6. 注册限速（同 IP 每 10 分钟 10 个）");
  let ok10 = 0, last = null;
  for (let i = 0; i < 10; i++) {
    last = await req({ method: "POST", path: "/api/auth/register", xff: "10.1.9.9", body: { name: "t" + i + "user", pass: "Throttle123" } });
    if (last.code === 200) ok10++;
  }
  chk("窗口内前 10 次注册都放行", ok10 === 10, ok10 + "/10");
  const t11 = await req({ method: "POST", path: "/api/auth/register", xff: "10.1.9.9", body: { name: "t11user", pass: "Throttle123" } });
  chk("第 11 次 → 429 且带 Retry-After", t11.code === 429 && !!t11.headers["retry-after"], "HTTP " + t11.code + " Retry-After=" + t11.headers["retry-after"]);
  chk("另一个 IP 不受影响（限速按客户端分桶）",
    (await req({ method: "POST", path: "/api/auth/register", xff: "10.1.9.10", body: { name: "other_ip", pass: "Throttle123" } })).code === 200);

  /* ================= 7. 登录失败 / 锁定 /「记住我」 ================= */
  section("7. 失败剩余次数、5 次锁定、「记住我」30 天、按 IP 隔离");
  const BADIP = "10.2.0.5";
  const f1 = await login("admin", "wrong-pass", BADIP);
  chk("第 1 次失败 → 401 且提示还剩 4 次", f1.code === 401 && f1.j.left === 4 && /还可尝试 4 次/.test(f1.j.error), f1.j && f1.j.error);
  await login("admin", "wrong-pass", BADIP);
  await login("admin", "wrong-pass", BADIP);
  const f4 = await login("admin", "wrong-pass", BADIP);
  chk("第 4 次失败 → 还剩 1 次", f4.code === 401 && f4.j.left === 1, f4.j && f4.j.error);
  const f5 = await login("admin", "wrong-pass", BADIP);
  chk("第 5 次失败 → 提示已锁定 5 分钟", f5.code === 401 && f5.j.left === 0 && /已锁定/.test(f5.j.error), f5.j && f5.j.error);
  const f6 = await login("admin", "admin", BADIP);
  chk("锁定期间**正确口令也拒**且带 Retry-After（429）", f6.code === 429 && !!f6.headers["retry-after"], "HTTP " + f6.code + " Retry-After=" + f6.headers["retry-after"]);
  const other = await login("admin", "admin", "10.2.0.6");
  chk("★ 另一个客户端 IP 不受锁定影响（反代下不再「一个人拖垮全站」）", other.code === 200, "HTTP " + other.code);
  const rem = await login("admin", "admin", "10.2.0.7", { remember: true });
  chk("「记住我」→ 30 天（Max-Age 2592000，ttlDays=30）",
    rem.code === 200 && maxAgeOf(rem) === 2592000 && rem.j.ttlDays === 30, "Max-Age=" + maxAgeOf(rem));
  chk("不勾「记住我」仍是 7 天（老行为不变）", maxAgeOf(other) === 604800);
  const empty = await req({ method: "POST", path: "/api/auth/login", xff: "10.2.0.8", body: { name: "admin", pass: "" } });
  chk("空口令 → 400（不误计失败次数：第 1 次失败提示仍是「还可尝试 4 次」）",
    empty.code === 400 && (await login("admin", "x", "10.2.0.8")).j.left === 4);

  /* ================= 8. ipOf：默认不信 XFF / TRUSTED_PROXY 取最右一跳 ================= */
  section("8. 客户端 IP（XFF 默认不可信；TRUSTED_PROXY 才取最右一跳）");
  const mk = (sock, xff) => ({ socket: { remoteAddress: sock }, headers: xff ? { "x-forwarded-for": xff } : {} });
  const savedProxy = process.env.TRUSTED_PROXY;
  delete process.env.TRUSTED_PROXY;
  chk("默认只信 socket（伪造 XFF 无效）", auth.clientIp(mk("1.2.3.4", "9.9.9.9")) === "1.2.3.4");
  process.env.TRUSTED_PROXY = "1";
  chk("TRUSTED_PROXY=1：取 XFF **最右**一跳（左边可伪造）", auth.clientIp(mk("127.0.0.1", "1.1.1.1, 2.2.2.2")) === "2.2.2.2");
  chk("TRUSTED_PROXY=1 但没有 XFF：回退到 socket", auth.clientIp(mk("127.0.0.1", "")) === "127.0.0.1");
  process.env.TRUSTED_PROXY = "10.0.0.1";
  chk("TRUSTED_PROXY=白名单：对端匹配才看 XFF", auth.clientIp(mk("10.0.0.1", "7.7.7.7")) === "7.7.7.7");
  chk("TRUSTED_PROXY=白名单：对端不匹配则忽略 XFF", auth.clientIp(mk("8.8.8.8", "7.7.7.7")) === "8.8.8.8");
  process.env.TRUSTED_PROXY = savedProxy;

  /* ================= 9. 默认不信 XFF ⇒ 换 XFF 绕不开锁定 ================= */
  section("9. 默认配置下换 XFF 绕不开锁定（这就是原实现的漏洞形状）");
  delete process.env.TRUSTED_PROXY;
  let codes = [];
  for (let i = 0; i < 5; i++) codes.push((await login("admin", "wrong", "198.51.100." + i)).code);
  const bypass = await login("admin", "admin", "198.51.100.99");
  chk("5 次失败（每次换一个 XFF）都记在**同一个** socket 桶上", codes.every(c => c === 401), codes.join(","));
  chk("★ 第 6 次换新 XFF + 正确口令 → 仍 429（XFF 不能用来绕锁定）", bypass.code === 429, "HTTP " + bypass.code);
  process.env.TRUSTED_PROXY = "1";

  /* ================= 10. 会话持久化 / 改密 / 管理员接口 ================= */
  section("10. 会话持久化、改密踢会话、管理员接口");
  const a1 = await login("alice", "AlicePass123", "10.3.0.1");
  const a2 = await login("alice", "AlicePass123", "10.3.0.2");
  const cA = cookieOf(a1), cB = cookieOf(a2);
  chk("同一账号可以有多个会话（两端同时在线）", a1.code === 200 && a2.code === 200 && cA !== cB);
  {
    const sf = JSON.parse(fs.readFileSync(path.join(TMP, "sessions.json"), "utf8"));
    const tok = cA.split("=").slice(1).join("=");
    chk("会话已持久化到 sessions.json（含 token→{name,exp}）",
      !!(sf.sessions && sf.sessions[tok] && sf.sessions[tok].name === "alice" && sf.sessions[tok].exp > Date.now()));
    /* 重启恢复：丢掉**两个**模块的缓存再 init 一次（模拟进程重启后的 load()+init()） */
    const bak = require.cache[require.resolve(AUTH_PATH)], bakS = require.cache[require.resolve(SESS_PATH)];
    const auth2 = freshAuth();
    auth2.init(TMP);
    chk("★ 重启后会话仍在（sessions.json 恢复，不再人人掉线）",
      auth2.sessionCount() >= 2 && !!auth2.currentUser({ headers: { cookie: cA } }));
    delete require.cache[require.resolve(AUTH_PATH)];
    delete require.cache[require.resolve(SESS_PATH)];
    require.cache[require.resolve(AUTH_PATH)] = bak;
    if (bakS) require.cache[require.resolve(SESS_PATH)] = bakS;
  }
  chk("改密：原密码错误 → 403", (await req({ method: "POST", path: "/api/auth/pass", cookie: cA, body: { old: "nope", pass: "NewPass1234" } })).code === 403);
  const weakNew = await req({ method: "POST", path: "/api/auth/pass", cookie: cA, body: { old: "AlicePass123", pass: "12345678" } });
  chk("改密：新口令过**同一套**策略（弱口令 → 400 且给出原因）",
    weakNew.code === 400 && /太常见/.test(weakNew.j.error || ""), weakNew.j && weakNew.j.error);
  chk("改密成功 → 200", (await req({ method: "POST", path: "/api/auth/pass", cookie: cA, body: { old: "AlicePass123", pass: "NewPass1234" } })).code === 200);
  chk("★ 改密踢掉**其它**会话（B 失效）", (await req({ path: "/api/auth/me", cookie: cB })).code === 401);
  chk("★ 当前会话保留（A 仍可用，不把自己踢下线）", (await req({ path: "/api/auth/me", cookie: cA })).code === 200);
  chk("旧口令失效、新口令可登录",
    (await login("alice", "AlicePass123", "10.3.0.3")).code === 401 &&
    (await login("alice", "NewPass1234", "10.3.0.3")).code === 200);

  const adm = cookieOf(await login("admin", "admin", "10.4.0.1"));
  const ul = await req({ path: "/api/users", cookie: adm });
  chk("管理员可列用户（含 online 会话数）", ul.code === 200 && Array.isArray(ul.j.users) && ul.j.users.length >= 3 && typeof ul.j.online === "number",
    ul.j && (ul.j.users.length + " 个账号 / 在线 " + ul.j.online));
  chk("普通用户访问 /api/users → 403", (await req({ path: "/api/users", cookie: cA })).code === 403);
  const reset = await req({ method: "POST", path: "/api/users/reset", cookie: adm, body: { name: "alice" } });
  chk("管理员重置生成 12 位随机强口令（且自身通过口令策略）",
    reset.code === 200 && typeof reset.j.pass === "string" && reset.j.pass.length === 12 && auth.weakReason(reset.j.pass, "alice") === null,
    reset.j && ("长度 " + (reset.j.pass || "").length));
  chk("重置后新口令可登录（旧会话被踢）",
    (await login("alice", reset.j.pass, "10.4.0.2")).code === 200 && (await req({ path: "/api/auth/me", cookie: cA })).code === 401);
  chk("管理员手填弱口令做重置 → 400", (await req({ method: "POST", path: "/api/users/reset", cookie: adm, body: { name: "alice", pass: "12345678" } })).code === 400);
  chk("不能删除当前登录账号 → 400", (await req({ method: "POST", path: "/api/users/delete", cookie: adm, body: { name: "admin" } })).code === 400);
  chk("不能把最后一个管理员降级 → 400", (await req({ method: "POST", path: "/api/users/role", cookie: adm, body: { name: "admin", role: "user" } })).code === 400);
  chk("删除普通账号 → 200 且从列表消失",
    (await req({ method: "POST", path: "/api/users/delete", cookie: adm, body: { name: "other_ip" } })).code === 200 &&
    !auth.list().some(u => u.name === "other_ip"));

  /* ================= 11. 前后端口令规则一致（防漂移） ================= */
  section("11. 前端口令规则（pw_policy.js，唯一实现）与后端同一套");
  {
    const fe = fs.readFileSync(PW_POLICY, "utf8");
    const feCommon = (fe.match(/const COMMON_PASS = (\[[\s\S]*?\]);/) || [])[1];
    const appSrc = fs.readFileSync(AUTH_APP, "utf8");
    chk("★ 前端规则只有一份（auth_app.js / dashboard_app.js 里都没有第二个 COMMON_PASS）",
      !/const COMMON_PASS = \[/.test(appSrc) &&
      !/const COMMON_PASS = \[/.test(fs.readFileSync(path.join(DIR, "public", "js", "dashboard_app.js"), "utf8")));
    chk("两处 COMMON_PASS 清单逐字一致（pw_policy.js ↔ auth_core.js）",
      !!feCommon && feCommon.replace(/\s+/g, "") === JSON.stringify(auth.COMMON_PASS).replace(/\s+/g, ""),
      feCommon ? feCommon.replace(/\s+/g, "").slice(0, 60) + "…" : "pw_policy.js 里找不到 COMMON_PASS");
    const mWeak = (fe.match(/function weakReason\(pass, name\) \{[\s\S]*?\n\}/) || [])[0];
    let feWeak = null;
    try {
      const sandbox = { __out: null };
      vm.createContext(sandbox);
      vm.runInContext("const PASS_MIN=8;const PASS_MAX=64;const COMMON_PASS=" + feCommon + ";" + mWeak + "; __out = weakReason;", sandbox);
      feWeak = sandbox.__out;
    } catch (e) { /* 下面的断言会报出来 */ }
    chk("前端 weakReason 可独立求值（正则/常量都在）", typeof feWeak === "function");
    if (typeof feWeak === "function") {
      const vectors = [["abc123", "bob"], ["12345678", "bob"], ["12345679", "bob"], ["uuuuuuuu", "bob"],
        ["Str0ng-Pass!", "bob"], ["bob", "bob"], ["BobPass123", "bob"], ["A".repeat(65), "bob"],
        ["AlicePass123", "alice"], ["", "bob"]];
      const diff = vectors.filter(([p, n]) => feWeak(p, n) !== auth.weakReason(p, n));
      chk("同一批口令在前后端得到**同一结论**（" + vectors.length + " 条向量）", diff.length === 0,
        diff.length ? JSON.stringify(diff.slice(0, 3)) : "零分歧");
    }
    /* 前端 nextUrl 的开放重定向白名单：从源码里取出函数在沙箱里真跑一遍
     * （它在 auth_app.js 里 —— 口令规则搬去 pw_policy.js 后，两份源码别拿混） */
    const mNext = (appSrc.match(/function nextUrl\(\) \{[\s\S]*?\n\}/) || [])[0];
    const nextCases = [["?next=/mobile.html", "/mobile.html"], ["?next=/x?a=1", "/x?a=1"],
      ["?next=//127.0.0.1:9/evil", "/storage_dashboard.html"], ["?next=https://evil.com", "/storage_dashboard.html"],
      ["", "/storage_dashboard.html"], ["?next=/login", "/storage_dashboard.html"], ["?next=/a\\b", "/storage_dashboard.html"]];
    let nextBad = [];
    try {
      for (const [search, want] of nextCases) {
        const got = vm.runInNewContext(mNext + "; nextUrl();", { location: { search: search }, URLSearchParams: URLSearchParams });
        if (got !== want) nextBad.push(search + " → " + got + "（期望 " + want + "）");
      }
    } catch (e) { nextBad.push("求值失败：" + e.message); }
    chk("前端 nextUrl 对着 " + nextCases.length + " 条用例都正确（开放重定向两端同规则）", nextBad.length === 0, nextBad.join("；"));
  }

  /* ================= 12. scrypt 异步化：并发登录不再排队 ================= */
  section("12. scrypt 异步化（不阻塞事件循环）");
  {
    const salt = crypto.randomBytes(16).toString("hex");
    const t0 = Date.now();
    crypto.scryptSync("bench-pass", salt, 64);
    const tSync = Date.now() - t0;
    if (tSync < 5) {
      console.log("  ⚠ 单次 scrypt 仅 " + tSync + "ms（本机太快），并发测量无区分度，跳过");
    } else {
      const t1 = Date.now();
      const rs = await Promise.all([1, 2, 3, 4, 5].map(i => login("admin", "admin", "10.5.0." + i)));
      const total = Date.now() - t1;
      chk("5 个并发登录全部成功", rs.every(r => r.code === 200), rs.map(r => r.code).join(","));
      /* 同步 scrypt 会把 5 个请求**串行**堵住 ⇒ ≈5×tSync；异步只用 1–2 轮（libuv 线程池 4 个） */
      chk("5 个并发登录的总耗时 < 3.5 × 单次 scrypt（证明没有串行阻塞）",
        total < tSync * 3.5, "单次 " + tSync + "ms · 5 并发共 " + total + "ms（同步版约 " + (tSync * 5) + "ms）");
    }
  }

  /* ================= 13. 登录设备（会话台账）与会话生命周期 ================= */
  section("13. 登录设备（会话台账）、踢设备、会话上限、死会话清盘");
  const cDev1 = cookieOf(await req({ method: "POST", path: "/api/auth/register", xff: "10.6.0.1", body: { name: "devuser", pass: "DevPass1234" } }));
  const cDev2 = cookieOf(await req({
    method: "POST", path: "/api/auth/login", xff: "10.6.0.2", body: { name: "devuser", pass: "DevPass1234" },
    headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36" }
  }));
  {
    const S = await req({ path: "/api/auth/sessions", cookie: cDev1 });
    chk("GET /api/auth/sessions → 200，列出 2 台设备且恰好 1 台标记当前",
      S.code === 200 && S.j.count === 2 && S.j.sessions.filter(s => s.current).length === 1, "count=" + (S.j && S.j.count));
    chk("★ 会话列表**不回传 token**（只有 sid = sha1(token) 前 16 位）",
      S.body.indexOf(cDev1.split("=")[1]) < 0 && S.body.indexOf(cDev2.split("=")[1]) < 0 &&
      S.j.sessions.every(s => /^[0-9a-f]{16}$/.test(s.sid)));
    chk("台账字段齐全（sid / ip / ua / created / seen / exp）",
      S.j.sessions.every(s => s.sid && s.ip && typeof s.ua === "string" && s.created > 0 && s.seen > 0 && s.exp > Date.now()));
    chk("UA 与客户端 IP 真的落到了台账（Windows·Chrome / 各自那一跳 XFF）",
      S.j.sessions.some(s => /Chrome/.test(s.ua) && s.ip === "10.6.0.2") && S.j.sessions.some(s => s.ip === "10.6.0.1"));
    const adminS = await req({ path: "/api/auth/sessions", cookie: cAdmin });
    const devSids = new Set(S.j.sessions.map(s => s.sid));
    chk("会话列表按账号隔离（管理员也看不到别人的设备）",
      adminS.code === 200 && adminS.j.sessions.every(s => !devSids.has(s.sid)));
    chk("匿名查设备列表 → 401", (await req({ path: "/api/auth/sessions" })).code === 401);

    const other = S.j.sessions.find(s => !s.current);
    const RV = await req({ method: "POST", path: "/api/auth/sessions/revoke", cookie: cDev1, body: { sid: other.sid } });
    chk("按 sid 踢设备 → 200 revoked=1（不是踢自己）",
      RV.code === 200 && RV.j.ok && RV.j.revoked === 1 && RV.j.selfRevoked === false);
    chk("被踢设备立刻 401，当前设备仍 200",
      (await req({ path: "/api/auth/me", cookie: cDev2 })).code === 401 &&
      (await req({ path: "/api/auth/me", cookie: cDev1 })).code === 200);
    chk("踢不存在的 sid → 404；缺 sid → 400；匿名 → 401",
      (await req({ method: "POST", path: "/api/auth/sessions/revoke", cookie: cDev1, body: { sid: "0".repeat(16) } })).code === 404 &&
      (await req({ method: "POST", path: "/api/auth/sessions/revoke", cookie: cDev1, body: {} })).code === 400 &&
      (await req({ method: "POST", path: "/api/auth/sessions/revoke", body: { others: true } })).code === 401);
    chk("★ 只能踢自己的设备（管理员拿别人的 sid 也是 404）",
      (await req({ method: "POST", path: "/api/auth/sessions/revoke", cookie: cAdmin, body: { sid: other.sid } })).code === 404);

    /* 一键退出其它设备 */
    const cDev3 = cookieOf(await req({ method: "POST", path: "/api/auth/login", xff: "10.6.0.3", body: { name: "devuser", pass: "DevPass1234" } }));
    const cDev4 = cookieOf(await req({ method: "POST", path: "/api/auth/login", xff: "10.6.0.4", body: { name: "devuser", pass: "DevPass1234" } }));
    chk("三台设备都在列表里", (await req({ path: "/api/auth/sessions", cookie: cDev1 })).j.count === 3);
    const RO = await req({ method: "POST", path: "/api/auth/sessions/revoke", cookie: cDev1, body: { others: true } });
    chk("一键「退出其它所有设备」→ revoked=2、left=1",
      RO.code === 200 && RO.j.revoked === 2 && RO.j.left === 1, JSON.stringify(RO.j));
    chk("其它设备全部 401、当前设备保留 200",
      (await req({ path: "/api/auth/me", cookie: cDev3 })).code === 401 &&
      (await req({ path: "/api/auth/me", cookie: cDev4 })).code === 401 &&
      (await req({ path: "/api/auth/me", cookie: cDev1 })).code === 200);
    chk("再点一次「退出其它所有设备」→ revoked=0（幂等，不报错）",
      (await req({ method: "POST", path: "/api/auth/sessions/revoke", cookie: cDev1, body: { others: true } })).j.revoked === 0);

    /* 踢掉"当前设备" = 退出登录：Cookie 一并清掉 */
    const cur = (await req({ path: "/api/auth/sessions", cookie: cDev1 })).j.sessions.find(s => s.current);
    const RS = await req({ method: "POST", path: "/api/auth/sessions/revoke", cookie: cDev1, body: { sid: cur.sid } });
    chk("踢当前设备 → selfRevoked=true 且响应清 Cookie",
      RS.code === 200 && RS.j.selfRevoked === true && /dsh_sid=;/.test((RS.headers["set-cookie"] || [])[0] || ""),
      (RS.headers["set-cookie"] || [""])[0]);
    chk("当前设备随后 401（等价退出登录）", (await req({ path: "/api/auth/me", cookie: cDev1 })).code === 401);
  }
  {
    /* 每账号会话上限：连开 22 条，最久未用的必须被挤掉（防 sessions.json 被刷爆） */
    const ck = [];
    for (let i = 0; i < 22; i++) ck.push(cookieOf(await login("devuser", "DevPass1234", "10.7.0." + i)));
    const S3 = (await req({ path: "/api/auth/sessions", cookie: ck[21] })).j;
    chk("每账号最多 20 条会话（超出踢最久未用）", S3.count === 20, "count=" + S3.count);
    chk("最久未用的两条已被挤掉（401），最新一条仍在（200）",
      (await req({ path: "/api/auth/me", cookie: ck[0] })).code === 401 &&
      (await req({ path: "/api/auth/me", cookie: ck[1] })).code === 401 &&
      (await req({ path: "/api/auth/me", cookie: ck[21] })).code === 200);
    const sf = JSON.parse(fs.readFileSync(path.join(TMP, "sessions.json"), "utf8"));
    const rec = sf.sessions[ck[21].split("=")[1]];
    chk("台账（ip/ua/created/seen）随会话一起持久化到 sessions.json",
      !!rec && rec.name === "devuser" && rec.created > 0 && rec.seen > 0 && typeof rec.ip === "string" && typeof rec.ua === "string");
  }
  {
    /* 死会话清盘：sessions.json 里躺着的过期条目要被**写回剔除**（token 留着没有任何好处）。
     * 用**独立的临时目录**跑，避免动到主实例的文件。 */
    const TMP2 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-auth2-"));
    const liveTok = "f".repeat(48), deadTok = "e".repeat(48);
    /* ⚠ 时间戳必须是**真实量级**：本轮加了"长期未用自动失效"，`created: 5 / seen: 7`（1970 年）
     * 会被当成 20 亿天没活动 ⇒ 连"有效会话"一起丢掉（实测踩过）。 */
    const t0 = Date.now();
    fs.writeFileSync(path.join(TMP2, "sessions.json"), JSON.stringify({
      updated: new Date().toISOString(),
      sessions: {
        [deadTok]: { name: "admin", exp: t0 - 1000, ip: "1.1.1.1", ua: "x", created: t0 - 9e5, seen: t0 - 9e5 },
        [liveTok]: { name: "admin", exp: t0 + 3600e3, ip: "2.2.2.2", ua: "UA-LIVE", created: t0 - 12e4, seen: t0 - 6e4 }
      }
    }, null, 1), "utf8");
    const bak2 = require.cache[require.resolve(AUTH_PATH)], bak2S = require.cache[require.resolve(SESS_PATH)];
    const auth3 = freshAuth();
    auth3.init(TMP2);
    chk("启动时丢弃过期会话、保留有效会话（元数据一起保留）",
      auth3.sessionCount() === 1 && !!auth3.currentUser({ headers: { cookie: "dsh_sid=" + liveTok } }),
      "sessionCount=" + auth3.sessionCount());
    await sleep(900);   // AUTH_PRUNE_MS=300：等一次清理周期
    const after = JSON.parse(fs.readFileSync(path.join(TMP2, "sessions.json"), "utf8"));
    chk("★ 清理周期把死会话从 sessions.json 里**写回剔除**（盘上不再留 token）",
      !after.sessions[deadTok] && !!after.sessions[liveTok] &&
      after.sessions[liveTok].ua === "UA-LIVE" && after.sessions[liveTok].created === t0 - 12e4 && after.sessions[liveTok].seen >= t0 - 6e4,
      Object.keys(after.sessions).length + " 条，" + JSON.stringify(after.sessions[liveTok] || {}).slice(0, 90));
    auth3.store.stopPrune();   // 夹具实例停表（临时目录马上要删）
    delete require.cache[require.resolve(AUTH_PATH)];
    delete require.cache[require.resolve(SESS_PATH)];
    require.cache[require.resolve(AUTH_PATH)] = bak2;
    if (bak2S) require.cache[require.resolve(SESS_PATH)] = bak2S;
    try { fs.rmSync(TMP2, { recursive: true, force: true }); } catch (e) { }
  }

  /* ================= 14. 长期未用设备自动失效（空闲窗） ================= */
  section("14. 长期未用设备自动失效（默认 14 天，可按环境变量调）");
  {
    /* ① 默认空闲窗：设备列表给出的 exp 应是"实际失效时间" = min(绝对 exp, seen + 14 天) */
    const cIdle = cookieOf(await login("devuser", "DevPass1234", "10.8.0.1"));
    const S = await req({ path: "/api/auth/sessions", cookie: cIdle });
    const mine = (S.j.sessions || []).find(s => s.current);
    chk("设备列表给出**实际**失效时间（= min(绝对到期, 最近活动 + 空闲窗)）",
      S.code === 200 && !!mine && mine.exp <= mine.seen + 14 * 86400e3 + 2000 && mine.exp > Date.now(),
      mine ? ("seen→exp " + ((mine.exp - mine.seen) / 86400e3).toFixed(2) + " 天 · idle=" + mine.idle) : "没拿到当前会话");
    chk("绝对到期（7 天）仍在，空闲窗不改变默认登录时长",
      maxAgeOf(await login("devuser", "DevPass1234", "10.8.0.2")) === 604800);
  }
  {
    /* ② HTTP 层：停手超过空闲窗 → 401。⚠ `AUTH_IDLE_MS` 是**进程级**的，压小之后
     *   本进程里所有会话都会按新窗口判活 ⇒ 只在这几行里改，测完立刻恢复。 */
    process.env.AUTH_IDLE_MS = "1200";
    try {
      const cFast = cookieOf(await login("devuser", "DevPass1234", "10.8.0.3"));
      chk("空闲窗内活跃 → 仍然有效（200）", (await req({ path: "/api/auth/me", cookie: cFast })).code === 200);
      await sleep(1700);
      chk("★ 停手超过空闲窗 → 自动失效（401）", (await req({ path: "/api/auth/me", cookie: cFast })).code === 401);
    } finally { delete process.env.AUTH_IDLE_MS; }
  }
  {
    /* ③ 隔离实例（临时目录）：活跃顺延 / 启动即认出长期未用 / 写回剔除。
     *   用独立目录 + 独立模块实例，避免污染主实例（`freshAuth()` 会同时丢掉 auth_core 与台账的缓存）。 */
    const TMP3 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-auth3-"));
    const idleTok = "d".repeat(48), liveTok2 = "c".repeat(48);
    const now = Date.now();
    fs.writeFileSync(path.join(TMP3, "sessions.json"), JSON.stringify({
      updated: new Date().toISOString(),
      sessions: {
        [idleTok]: { name: "admin", exp: now + 3 * 86400e3, ip: "9.9.9.9", ua: "UA-IDLE", created: now - 40 * 86400e3, seen: now - 20 * 86400e3 },
        [liveTok2]: { name: "admin", exp: now + 3 * 86400e3, ip: "9.9.9.8", ua: "UA-LIVE2", created: now - 40 * 86400e3, seen: now - 60e3 }
      }
    }, null, 1), "utf8");
    const bak3 = require.cache[require.resolve(AUTH_PATH)], bak3S = require.cache[require.resolve(SESS_PATH)];
    const auth4 = freshAuth();
    auth4.init(TMP3);
    chk("★ 启动时丢弃「绝对未到期但 20 天没活动」的，保留 1 分钟前活动过的",
      auth4.sessionCount() === 1 && !auth4.currentUser({ headers: { cookie: "dsh_sid=" + idleTok } }) &&
      !!auth4.currentUser({ headers: { cookie: "dsh_sid=" + liveTok2 } }), "sessionCount=" + auth4.sessionCount());
    chk("长期未用的那条也不出现在设备列表里", auth4.store.publicList("admin").length === 1);
    await sleep(800);   // AUTH_PRUNE_MS=300：等写回
    const after3 = JSON.parse(fs.readFileSync(path.join(TMP3, "sessions.json"), "utf8"));
    chk("★ 长期未用的那条被**写回文件**剔除（不只是内存丢弃）",
      !after3.sessions[idleTok] && !!after3.sessions[liveTok2], Object.keys(after3.sessions).length + " 条");
    /* 活跃顺延：窗口压到 400ms —— 对照组（一次都不访问）会死，实验组（访问一次刷新 seen）活着。
     * 时间账：250ms 时访问一次（窗口内 ✓ 并刷新 seen），再等 300ms ⇒ 距首次 550ms > 400ms，
     * 只有"touch 真的刷新了 seen"才能活下来 —— 这是 A/B 对照，不是"窗口还没到"的侥幸。 */
    process.env.AUTH_IDLE_MS = "400";
    try {
      const keepTok = auth4.store.create({ name: "admin", ip: "1.2.3.4", ua: "UA-KEEP", ttl: 7 * 86400e3 });
      const dropTok = auth4.store.create({ name: "admin", ip: "1.2.3.5", ua: "UA-DROP", ttl: 7 * 86400e3 });
      await sleep(250);
      chk("空闲窗内的活跃设备仍然有效（200 语义）",
        !!auth4.currentUser({ headers: { cookie: "dsh_sid=" + keepTok } }));
      await sleep(300);
      chk("★ 活跃使用会顺延（访问把 seen 刷新，距首次已 550ms 仍有效）",
        !!auth4.currentUser({ headers: { cookie: "dsh_sid=" + keepTok } }));
      chk("★ 对照组：同样 550ms 但一次都没访问 → 失效（顺延不是靠窗口没到）",
        !auth4.currentUser({ headers: { cookie: "dsh_sid=" + dropTok } }));
    } finally { delete process.env.AUTH_IDLE_MS; }
    auth4.store.stopPrune();          // 夹具实例停表：临时目录删掉后不再刷 ENOENT 噪音
    delete require.cache[require.resolve(AUTH_PATH)];
    delete require.cache[require.resolve(SESS_PATH)];
    require.cache[require.resolve(AUTH_PATH)] = bak3;
    if (bak3S) require.cache[require.resolve(SESS_PATH)] = bak3S;
    try { fs.rmSync(TMP3, { recursive: true, force: true }); } catch (e) { }
  }

  /* ================= 15. 登录页资源匿名可取 ================= */
  section("15. 登录页自己的资源必须匿名可取（否则登录页是死的）");
  {
    /* 为什么单列一节：守卫跑在静态服务**之前**，所以 `auth.css`/`auth_app.js` 这类
     * "登录页要用、但不在公开名单里"的文件会被拦成 401 JSON —— 页面打得开、却没有任何交互，
     * 且只在**没有 Service Worker 缓存**的新访客身上出现（老访客本地有缓存，看着正常）。
     * 实测在真实浏览器里复现过，所以这里既查白名单也真发请求。 */
    const htmlSrc = fs.readFileSync(AUTH_HTML, "utf8");
    const refs = [...htmlSrc.matchAll(/<script[^>]*\bsrc="([^"]+)"|<link[^>]*\bhref="([^"]+)"/g)]
      .map(m => m[1] || m[2]).filter(u => u && !/^https?:/i.test(u))
      .map(u => { const p = u.split("?")[0].split("#")[0]; return p.charAt(0) === "/" ? p : "/" + p; });
    const notPublic = refs.filter(u => !auth.isPublic(u) && u.indexOf("/icons/") !== 0);
    chk("auth.html 引用的 " + refs.length + " 个本地资源全在公开白名单（" + refs.join(" ") + "）",
      refs.length >= 3 && notPublic.length === 0, notPublic.length ? "缺 " + notPublic.join(", ") : "全部公开");
    for (const u of refs) {
      const r = await req({ path: u });
      chk("匿名 GET " + u + " → 200（不是 401 JSON）", r.code === 200 && (r.headers["content-type"] || "").indexOf("json") < 0,
        "HTTP " + r.code + " · " + (r.headers["content-type"] || ""));
    }
  }

  { /* 15b 调色板同源：涨跌色曾自成一派（深色 --down 是 #3fb950），与 dashboard/mobile/lhb/us 的 #2ea043 不一致 */
    const authCssSrc = fs.readFileSync(path.join(DIR, "public", "css", "auth.css"), "utf8");
    chk("登录页调色板与主看板同源（--up #f85149 / --down #2ea043 / --warn #d29922，不许退回 #3fb950 / #e3b341）", authCssSrc.indexOf("--up:#f85149") >= 0 && authCssSrc.indexOf("--down:#2ea043") >= 0 && authCssSrc.indexOf("--warn:#d29922") >= 0 && authCssSrc.indexOf("--down:#3fb950") < 0 && authCssSrc.indexOf("--warn:#e3b341") < 0, "down=" + ((authCssSrc.match(/--down:(#[0-9a-f]{6})/i) || [])[1] || "?") + " · warn=" + ((authCssSrc.match(/--warn:(#[0-9a-f]{6})/i) || [])[1] || "?"));
  }

  /* ================= 16. 可选：真实浏览器（--browser） ================= */
  if (process.argv.indexOf("--browser") >= 0) await browserChecks();
  else console.log("\n（提示：node test/test_auth.js --browser 会再跑真实浏览器检查：按钮真的能点、对话框真的提交）");

  /* ---------- 收尾 ---------- */
  await new Promise(r => server.close(r));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { }
  console.log("\n" + "=".repeat(56));
  console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
  if (fail) console.log("失败项：\n  - " + failures.join("\n  - "));
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error("套件异常中止：" + (e && e.stack || e));
  process.exit(1);
});

/* =============================================================================
 * 真实浏览器检查（`--browser`）：自己起服务（临时数据目录）+ headless Chrome，
 * 用 CDP 真的点按钮。为什么必须做：
 *   auth.html 的三个按钮全是 `data-act`，但页面**一度没有加载 event_delegate.js**
 *   （内联 on* 被搬走、委托层没跟着进页面）⇒ CSP 下内联失效、委托又不在，
 *   表现为"点登录/注册完全没反应，只有按 Enter 能进"——
 *   静态检查（函数定义都在）全部通过，只有真的点一下才看得见。
 * ==========================================================================*/
async function browserChecks() {
  const { spawn } = require("child_process");
  section("16. 真实浏览器：登录页交互（点按钮/切标签页/开放重定向）");
  const CHROME = process.env.CHROME_PATH || [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
  if (!CHROME) { console.log("  ⚠ 找不到 Chrome/Edge（可用 CHROME_PATH 指定），跳过"); return; }

  const bport = await freePort();
  const CDP = await freePort();
  const srv = spawn(process.execPath, [path.join(DIR, "server.js"), String(bport)],
    { env: Object.assign({}, process.env, { DSH_DATA_DIR: TMP, HOST: "127.0.0.1", TRUSTED_PROXY: "" }), stdio: "ignore" });
  const base = "http://127.0.0.1:" + bport;
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-auth-cdp-" + process.pid), "about:blank"], { stdio: "ignore" });
  const kill = () => { try { chrome.kill(); } catch (e) { } try { srv.kill(); } catch (e) { } };
  try {
    let up = false;
    for (let i = 0; i < 40 && !up; i++) {
      await sleep(250);
      try { up = (await req0(base + "/login")).code === 200; } catch (e) { }
    }
    if (!up) { chk("测试服务已启动（自起 server.js）", false, base); return; }
    chk("测试服务已启动（临时数据目录，admin/admin）", true, base);

    let ver = null;
    for (let i = 0; i < 60; i++) {
      try {
        const r = await new Promise((res, rej) => http.get("http://127.0.0.1:" + CDP + "/json/version", s => {
          let b = ""; s.on("data", c => b += c); s.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(null); } });
        }).on("error", rej));
        if (r && r.webSocketDebuggerUrl) { ver = r; break; }
      } catch (e) { }
      await sleep(200);
    }
    if (!ver) { chk("headless Chrome 已就绪", false); return; }
    const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0; const pend = new Map(); const secLogs = [];
    ws.onmessage = e => {
      const m = JSON.parse(e.data);
      if (m.method === "Log.entryAdded" && m.params && m.params.entry && m.params.entry.source === "security") secLogs.push(m.params.entry);
      if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
    };
    const send = (method, params, sid) => new Promise(r => {
      const i = ++id; pend.set(i, r);
      ws.send(JSON.stringify(sid ? { id: i, method: method, params: params, sessionId: sid } : { id: i, method: method, params: params }));
    });
    const t = await send("Target.createTarget", { url: "about:blank" });
    const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
    const sid = at.result.sessionId;
    await send("Page.enable", {}, sid);
    await send("Runtime.enable", {}, sid);
    await send("Network.enable", {}, sid);
    await send("Log.enable", {}, sid);
    const ev = async expr => {
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
      const res = r.result && r.result.result;
      return res ? res.value : undefined;
    };
    const go = async url => {
      await send("Page.navigate", { url: url }, sid);
      for (let i = 0; i < 30; i++) { await sleep(200); if (await ev("document.readyState") === "complete") break; }
      await sleep(250);
    };

    await go(base + "/login");
    chk("匿名可打开登录页（两表单：登录 + 注册）", await ev("document.querySelectorAll('form').length") === 2);
    chk("默认停在登录表单（注册表单隐藏）", await ev("document.getElementById('regPane').className.indexOf('hide')>=0"));
    chk("★ 登录页真的加载了事件委托层（window.EVDelegate 在场）", await ev("typeof window.EVDelegate === 'object' && !!window.EVDelegate"));
    await ev("document.getElementById('tabReg').click(); 1");
    await sleep(200);
    chk("★ 点「注册」标签页真的切过去了（data-act 委托生效）",
      await ev("document.getElementById('regPane').className.indexOf('hide')<0 && document.getElementById('tabReg').getAttribute('aria-selected')==='true'"));
    await ev("var a=document.getElementById('regPass'),b=document.getElementById('regPass2');a.value='Abc12345';b.value='Abc12345';a.dispatchEvent(new Event('input'));1");
    chk("注册页即时提示：两次一致 ✓", /一致/.test(String(await ev("document.getElementById('pwhint2').textContent"))));
    /* 口令强度提示现在来自 pw_policy.js（登录页与看板共用一份）：弱口令要给出**原因** */
    await ev("var a=document.getElementById('regPass');a.value='12345678';a.dispatchEvent(new Event('input'));1");
    chk("★ 登录页口令提示走 pw_policy.js（弱口令给出具体原因）",
      /太常见/.test(String(await ev("document.getElementById('pwhint').textContent"))),
      String(await ev("document.getElementById('pwhint').textContent")));
    await ev("document.getElementById('regPwBtn').click(); 1");
    chk("「显示密码」按钮把口令框切成 text（委托参数切片正确）", await ev("document.getElementById('regPass').type") === "text");
    chk("前端 nextUrl 在浏览器里也拒绝协议相对 URL",
      await ev("(function(){ var u = location.search; try { history.replaceState(null,'','/login?next=//127.0.0.1:9/x'); } catch(e){} var r = nextUrl(); history.replaceState(null,'','/login'+u); return r; })()") === "/storage_dashboard.html");
    /* CSP 违规只统计"登录页阶段"：后面会进看板，看板在临时数据目录下缺数据文件，
     * 可能报别的资源错误，与本页是否还有内联 on* 或内联 script 无关。 */
    chk("登录页无 CSP 违规（内联 on* / 内联 script 都是 0）", secLogs.length === 0,
      secLogs.length ? JSON.stringify(secLogs[0]).slice(0, 160) : "0 条 security 日志");

    /* 真的点「登录」按钮：原生 submit 必须把会话带上并跳看板。
     * 顺手连点两次：第一次之后按钮就该禁用且 `busy` 为真（防重复提交 ⇒ 不重复建会话）。 */
    await ev("document.getElementById('tabLogin').click(); 1");
    await sleep(150);
    await ev("document.getElementById('loginName').value='admin';document.getElementById('loginPass').value='admin';1");
    const gate = await ev("(function(){ var b=document.getElementById('loginBtn'); b.click(); var d1=b.disabled; b.click(); return d1 && b.disabled && busy === true; })()");
    chk("提交中闸门：点一次后按钮禁用且 busy=true（连点不会发第二个请求）", gate === true);
    let landed = "";
    for (let i = 0; i < 25; i++) { await sleep(300); landed = String(await ev("location.pathname") || ""); if (landed.indexOf("storage_dashboard") >= 0) break; }
    chk("★ 点「登录」按钮真的提交并进入看板（Enter 之外的路也通）", landed.indexOf("storage_dashboard") >= 0, landed || "未跳转");

    /* 开放重定向：清掉会话，用 ?next=//127.0.0.1:9/x 登录，必须落回看板而不是那个外站端口 */
    await send("Network.clearBrowserCookies", {}, sid);
    await go(base + "/login?next=//127.0.0.1:9/x");
    await ev("document.getElementById('loginName').value='admin';document.getElementById('loginPass').value='admin';document.getElementById('loginBtn').click();1");
    let path2 = "", host = "";
    for (let i = 0; i < 25; i++) {
      await sleep(300);
      path2 = String(await ev("location.pathname") || "");
      host = String(await ev("location.host") || "");
      if (path2 === "/storage_dashboard.html") break;
    }
    chk("★ ?next=//127.0.0.1:9 被拒：登录后回到本站看板（既没跳外站，也没卡在登录页）",
      path2 === "/storage_dashboard.html" && host === "127.0.0.1:" + bport, path2 + " @" + host);
    chk("登录页阶段无 CSP 违规（内联 on* / 内联 script 都是 0）", secLogs.length === 0,
      secLogs.length ? JSON.stringify(secLogs[0]).slice(0, 160) : "0 条 security 日志");

    /* ---- 登录设备（改密弹窗里的会话台账）：真的点开、真看到两台、真一键踢掉 ---- */
    await post0(base + "/api/auth/login", { name: "admin", pass: "admin" });   // 造"另一台设备"的会话
    await ev("window.confirm = function(){ return true; }; 1");               // headless 里别弹原生确认框
    await ev("document.querySelector('[data-act=\"openPassModal\"]').click(); 1");
    await sleep(700);
    const devA = String(await ev("(document.getElementById('sessBox')||{}).textContent || ''"));
    /* 数量不定（同一个临时数据目录里，前面的用例给 admin 留下了若干会话），
     * 所以判据用"恰好 1 台当前设备 + 其余每台都有单台踢按钮"，不写死总数。 */
    const nA = (devA.match(/登录设备（(\d+)）/) || [])[1];
    chk("★ 改密弹窗里能看到「登录设备」列表（恰好 1 台当前设备，其余可单台踢）",
      !!nA && Number(nA) >= 2 && (devA.match(/当前设备/g) || []).length === 1 &&
      (devA.match(/退出该设备/g) || []).length === Number(nA) - 1,
      "共 " + nA + " 台：" + devA.replace(/\s+/g, " ").slice(0, 90));
    await ev("document.querySelector('[data-act=\"revokeOthers\"]').click(); 1");
    await sleep(900);
    const devB = String(await ev("(document.getElementById('sessBox')||{}).textContent || ''"));
    chk("★ 点「退出其它所有设备」真的生效（列表回到 1 台，当前设备保住）",
      /登录设备（1）/.test(devB) && /当前设备/.test(devB), devB.replace(/\s+/g, " ").slice(0, 90));
    chk("设备列表在本轮仍无 CSP 违规", secLogs.length === 0,
      secLogs.length ? JSON.stringify(secLogs[0]).slice(0, 160) : "0 条 security 日志");

    /* ---- 口令策略在看板侧也生效（pw_policy.js 共用）：即时给原因、**不发请求** ---- */
    await ev("window.__passCalls = 0; var _f = window.fetch; window.fetch = function (u, o) { if (String(u).indexOf('/api/auth/pass') >= 0) window.__passCalls++; return _f.apply(this, arguments); }; 1");
    await ev("document.getElementById('pwOld').value='whatever'; document.getElementById('pwNew').value='12345678'; document.getElementById('pwNew2').value='12345678'; document.querySelector('[data-act=\"doChangePass\"]').click(); 1");
    await sleep(400);
    const pwMsg = String(await ev("(document.getElementById('pwMsg')||{}).textContent || ''"));
    const pwCalls = await ev("window.__passCalls");
    chk("★ 看板改密即时拦弱口令（共用 pw_policy.js，且未发 /api/auth/pass 请求）",
      /太常见/.test(pwMsg) && pwCalls === 0, "提示=" + pwMsg + " ｜ 请求数=" + pwCalls);
  } finally {
    kill();
  }
}

/* 浏览器检查里探测服务是否起来用的小工具（不带 XFF，走真实 socket） */
function req0(url) {
  return new Promise((resolve, reject) => {
    http.get(url, s => { let d = ""; s.on("data", c => d += c); s.on("end", () => resolve({ code: s.statusCode, body: d })); }).on("error", reject);
  });
}
/* 对**被浏览器访问的那个服务**发一次 JSON POST（用来造"另一台设备"的会话） */
function post0(url, obj) {
  return new Promise((resolve, reject) => {
    const d = Buffer.from(JSON.stringify(obj), "utf8");
    const r = http.request(url, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": d.length } }, s => {
      let b = ""; s.on("data", c => b += c); s.on("end", () => resolve({ code: s.statusCode, body: b }));
    });
    r.on("error", reject); r.end(d);
  });
}
