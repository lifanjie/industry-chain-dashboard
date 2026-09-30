/* 一次性探针（N300，用完即删）：**多账号下持仓本地缓存串账**。
 * 生产上有 2 个账号（admin / liwei），服务端持仓**按账号隔离**，而客户端的本地缓存键
 * `dsh_positions` 是**全局一个**（没走 dashboard_boot.js 的 `ukey()` 账号命名空间）。
 * 复现：同一个浏览器里，admin 有 A/B 两条持仓，liwei 一条都没有（或只有 C）⇒
 *   ① 登 admin 打开看板 → 本地缓存被 admin 那份占住；
 *   ② 登 liwei 打开看板（账号 B）→ 本地缓存仍是 admin 那份 ⇒ `positions.length` 不为 0
 *      （服务端明明是 0 条）⇒ 用户会看到**别人的持仓**，而且 `persistPositions()` 会把它们
 *      **写进 liwei 的账号分区**；
 *   ③ 反向：liwei 那份一旦被 admin 的覆盖，用户的 liwei 缓存副本就没了。
 * 服务端用临时数据根起真 server.js（AUTH 开着，两个账号各自登录）。不碰 data/。
 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const ROOT = "D:/dsh";
const PORT = 8935, CDP_PORT = 8795;
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-posns-"));
const sleep = ms => new Promise(r => setTimeout(r, ms));
let server = null, chrome = null;

function httpReq(o, b) {
  return new Promise((res, rej) => {
    const r = http.request(o, rr => { let s = ""; rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: s })); });
    r.on("error", rej); if (b) r.write(b); r.end();
  });
}
const jpost = (p, obj, cookie) => httpReq({ host: "127.0.0.1", port: PORT, path: p, method: "POST",
  headers: Object.assign({ "Content-Type": "application/json", "Content-Length": Buffer.byteLength(JSON.stringify(obj)) }, cookie ? { Cookie: cookie } : {}) }, JSON.stringify(obj));
const jget = (p, cookie) => httpReq({ host: "127.0.0.1", port: PORT, path: p, headers: cookie ? { Cookie: cookie } : {} });
const getJSON = u => new Promise((res, rej) => {
  http.get(u, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej);
});
async function startServer() {
  const s = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT, env: Object.assign({}, process.env, { DSH_DATA_DIR: DIR, PORT: String(PORT) }),
    stdio: ["ignore", "pipe", "pipe"]
  });
  let log = ""; s.stdout.on("data", c => log += c); s.stderr.on("data", c => log += c);
  for (let i = 0; i < 80; i++) { await sleep(250); try { if ((await httpReq({ host: "127.0.0.1", port: PORT, path: "/auth.html" })).code > 0) return s; } catch (e) { } }
  throw new Error("服务没起来：" + log.slice(-500));
}
let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) { pass++; console.log("  ✓ " + l + (x ? " ｜ " + x : "")); } else { fail++; console.log("  ✗ " + l + (x ? " ｜ " + x : "")); } };

const A = [{ code: "603893", name: "甲-瑞芯微", cost: 1, shares: 100, stop: null, buyDate: "", note: "admin 的" }];
const B = [{ code: "300058", name: "乙-蓝色光标", cost: 2, shares: 200, stop: null, buyDate: "", note: "liwei 的" }];

(async () => {
  server = await startServer();
  /* 两个账号各自登录（第一个注册的账号口径见 auth_core：admin/admin，其余要注册） */
  const login = async (name, pass) => {
    const r = await jpost("/api/auth/login", { name: name, pass: pass });
    return { code: r.code, cookie: ((r.headers["set-cookie"] || [])[0] || "").split(";")[0], body: r.body };
  };
  let la = await login("admin", "admin");
  if (la.code === 200) console.log("  · admin 登录成功（默认口令）");
  let lb = await login("liwei", "liwei1234");
  if (lb.code !== 200) { lb = await jpost("/api/auth/register", { name: "liwei", pass: "liwei1234" }); lb = { code: lb.code, cookie: ((lb.headers["set-cookie"] || [])[0] || "").split(";")[0] }; console.log("  · liwei 注册 → " + lb.code); }
  chk("两个账号都拿到会话", la.code === 200 && lb.code === 200);
  /* 服务端：admin 有 A，liwei 有 B */
  await jpost("/api/positions", { positions: A }, la.cookie);
  await jpost("/api/positions", { positions: B }, lb.cookie);
  const ga = JSON.parse((await jget("/api/positions", la.cookie)).body), gb = JSON.parse((await jget("/api/positions", lb.cookie)).body);
  chk("服务端按账号隔离（admin=A / liwei=B）", ga.positions[0].code === "603893" && gb.positions[0].code === "300058");
  /* 换一个空账号视角：再注册一个 c 账号，它服务端是 0 条 */
  let lc = await jpost("/api/auth/register", { name: "chen", pass: "chen12345" });
  const cCookie = ((lc.headers["set-cookie"] || [])[0] || "").split(";")[0];
  chk("第三个账号 chen 服务端 0 条", JSON.parse((await jget("/api/positions", cCookie)).body).positions.length === 0);

  /* 浏览器：以 admin 打开看板（本地缓存被 admin 那份占住），再切成 chen（服务端 0 条） */
  const CHROME = process.env.CHROME_PATH || [
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
  ].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "cdpns" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON(`http://127.0.0.1:${CDP_PORT}/json/version`); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });
  const ev = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 240));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  const openAs = async (cookie) => {
    const t = await send("Target.createTarget", { url: "about:blank" });
    const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
    sid = at.result.sessionId;
    await send("Network.enable", {}, sid);
    const [n, v] = [cookie.split("=")[0], cookie.split("=").slice(1).join("=")];
    await send("Network.setCookie", { name: n, value: v, domain: "127.0.0.1", path: "/" }, sid);
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/storage_dashboard.html" }, sid);
    await sleep(3000);
    return sid;
  };
  let sid = null;
  await openAs(la.cookie);
  const asAdmin = JSON.parse(await ev("(async()=>{ await loadPositions(); return JSON.stringify({n:positions.length, code:positions[0]&&positions[0].code, cache:(LS.getItem('dsh_positions')||'')}); })()"));
  chk("admin 视角：拿到自己的 1 条（603893）", asAdmin.n === 1 && asAdmin.code === "603893", JSON.stringify(asAdmin).slice(0, 90));
  const cacheA = await ev("(function(){var s=[];for(var i=0;i<localStorage.length;i++){var k=localStorage.key(i); if(k.indexOf('positions')>=0) s.push(k);} return JSON.stringify(s);})()");
  chk("记账：本地与持仓有关的键清单（admin 之后）", true, cacheA);

  await openAs(cCookie);
  const asChen = JSON.parse(await ev("(async()=>{ await loadPositions(); return JSON.stringify({n:positions.length, codes:positions.map(p=>p.code), dirty:posDirty, cache:(LS.getItem('dsh_positions')||'')}); })()"));
  chk("chen 的服务端是 0 条（现场）", true, "服务端已验 0 条");
  chk("★【缺陷判据】chen 视角**不许**看到 admin 的持仓 ⇒ 期望 positions.length === 0",
    asChen.n === 0, "实测 n=" + asChen.n + " codes=" + JSON.stringify(asChen.codes) + " dirty=" + asChen.dirty);
  const before = asChen.n;
  /* 推回去会发生什么：chen 一编辑就会把 admin 那份写进 chen 的账号分区 */
  if (asChen.n > 0) {
    await ev("(async()=>{ await persistPositions(); })()");
    const gChen = JSON.parse((await jget("/api/positions", cCookie)).body);
    chk("★【缺陷后果】chen 的账号分区被写成 admin 的持仓",
      gChen.positions.length > 0 && gChen.positions[0].code === "603893", "GET=" + JSON.stringify(gChen.positions.map(p => p.code)));
  } else {
    chk("★【缺陷后果】不适用（没串账）", true, "n=0");
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("探针异常：" + (e && e.stack)); process.exit(2); }).finally(() => {
  try { server && server.kill(); } catch (e) { }
  try { chrome && chrome.kill(); } catch (e) { }
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch (e) { }
});
