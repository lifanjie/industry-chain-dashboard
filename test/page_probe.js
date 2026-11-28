#!/usr/bin/env node
/* =============================================================================
 * test/page_probe.js — **任一页面**的浏览器级体检（可复用的探针）
 *
 * 为什么有它（2026-10-04）：两个浏览器套件（`test_render_diff` / `test_split_modules`）
 *   都**只测桌面页**（`storage_dashboard.html`）。**手机页（`mobile.html`）从未在浏览器里被验过**
 *   —— 它有自己的模块（`mobile_app.js` / `mobile_boot`）、自己的壳、自己的 SW 缓存键，
 *   却只被静态断言扫过。这类"另一个入口"最容易长期带着坏点（同族教训见 roadmap §六百二十八 的 favicon）。
 *
 * 用法：node test/page_probe.js [--port=8008] [--page=mobile] [--json]
 *   页面别名：desk（默认）/ mobile / auth / lhb / limitup / us
 * 判据（只读，不改任何文件）：
 *   ① 页面**真的到达**（不是被重定向到 /login）；
 *   ② 控制台无 error 级消息、无同源 4xx/5xx（过滤口径与 `test/_page_errs.js` **同一实现**）；
 *   ③ 无破图（`img.complete && naturalWidth === 0`）；
 *   ④ 报告关键 DOM 计数（如手机页的行数 / 信号条 / 健康盒），供人对照。
 * 退出码：0 = 全过 · 1 = 有条目不合格 · 2 = 环境不满足（Chrome / 服务 / 登录）。
 * ==========================================================================*/
"use strict";
const { spawn } = require("child_process");
const http = require("http"), path = require("path"), fs = require("fs"), os = require("os");
const DIR = path.resolve(__dirname, "..");
const PAGES = { desk: "storage_dashboard.html", mobile: "mobile.html", auth: "auth.html", lhb: "lhb.html", limitup: "limitup.html", auction: "auction.html", us: "us.html", news: "news.html", picks: "picks.html" };
const args = process.argv.slice(2);
const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
const PORT = parseInt(opt("port", "8008"), 10);
const PAGE = PAGES[opt("page", "desk")] || PAGES.desk;
const JSONOUT = args.indexOf("--json") >= 0;
/* `--eval='<js>'`：只读求值一格，打印结果（例：`--page=desk --eval='JSON.stringify({vis:visibleStocks().length})'`）；
 *   ★ 2026-11-12 起支持异步 IIFE（能等弹窗加载完再量）；同步写法逐字不变、不点击、不改状态、异常打印 `ERR:`。 */
const EVAL = (() => { const a = args.find(x => x.indexOf("--eval=") === 0); return a ? a.slice(7) : null; })();
/* ★ 2026-10-04：现有浏览器验证**全部在 1920×1080 桌面视口**下跑
 *   （`test_render_diff.js` 写死 `Emulation.setDeviceMetricsOverride 1920x1080`）⇒
 *   **手机视口从未被验证过**，而 `mobile.css` 的媒体查询正是它存在的理由。
 *   `--mobile` 用 iPhone 一类的常见尺寸（390×844 / DPR 3 / 移动 UA）跑同一套体检。 */
const MOBILE_VP = args.indexOf("--mobile") >= 0;
const VP_W = parseInt(opt("width", MOBILE_VP ? "390" : "1920"), 10);   /* `--width=N` 单独指定视口宽（配合 --mobile 或独立用） */
const UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const CDP_PORT = 9341 + (process.pid % 200);
const CHROME = process.env.CHROME_PATH || ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"].find(p => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } });
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const getJSON = (u) => new Promise((res, rej) => http.get(u, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { res(null); } }); }).on("error", rej));
const postJSON = (o, b) => new Promise((res, rej) => { const rq = http.request(o, r => { let d = ""; r.on("data", c => d += c); r.on("end", () => res({ code: r.statusCode, headers: r.headers })); }); rq.on("error", rej); rq.write(b); rq.end(); });

(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge（可用 CHROME_PATH 指定）"); process.exit(2); }
  /* ★ 2026-10-09：**优先复用已有会话，不再每次探针都新登录一条**。实测反复跑本探针把 `data/sessions.json`
   *   顶到每账号上限 20 条（其中 **18 条 UA 为空** = 全是探针、只有 2 条是真浏览器），而到上限就踢**最久未用**的
   *   （`auth_sessions.js` 的 MAX_SESSIONS）⇒ 探针跑得越勤，真人越容易被挤掉线。跟环路的 `--health-session=auto`
   *   同一口径：读同一个数据根的会话表、取未过期且最近用过的那条。`DSH_PROBE_LOGIN=1` 走登录（验登录链路用）。 */
  let cookie = null;
  if (process.env.DSH_PROBE_LOGIN !== "1") {
    try {
      const S = JSON.parse(fs.readFileSync(path.join(DIR, "data", "sessions.json"), "utf8")).sessions || {};
      const best = Object.keys(S).filter(k => S[k] && (S[k].exp == null || S[k].exp > Date.now())).sort((a, b) => (S[b].seen || 0) - (S[a].seen || 0))[0];
      if (best) { cookie = "dsh_sid=" + best; console.log("复用已有会话（" + (S[best].name || "?") + "）—— 不为观测新登录一条"); }
    } catch (e) { /* 读不到就退回登录 */ }
  }
  if (!cookie) {
    const body = JSON.stringify({ name: "admin", pass: "admin123" });
    const lg = await postJSON({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST",
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } }, body).catch(() => ({ code: 0 }));
    if (lg.code !== 200) { console.error("登录失败 " + lg.code + "（服务在 " + PORT + " 上吗？）"); process.exit(2); }
    cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];
  }

  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP_PORT,
    "--user-data-dir=" + path.join(os.tmpdir(), "dsh-probe-" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON("http://127.0.0.1:" + CDP_PORT + "/json/version"); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  if (!ver) { console.error("CDP 没起来"); try { chrome.kill(); } catch (e) { } process.exit(2); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map(), logs = [];
  ws.onmessage = e => {
    let m; try { m = JSON.parse(e.data); } catch (x) { return; }
    if (m.method === "Log.entryAdded" && m.params && m.params.entry) logs.push(m.params.entry);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  };
  const send = (me, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: me, params: p, sessionId: s } : { id: i, method: me, params: p })); });
  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid);
  await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
  /* ⚠ 登录页必须**匿名**取（带会话访问会被服务端重定向到看板 —— `test_render_diff` 里记过这个坑）；
   *   `--anon` 就是给这种"要看不登录时的样子"用的：设完 cookie 再删掉。 */
  if (args.indexOf("--anon") >= 0) await send("Network.deleteCookies", { name: cookie.split("=")[0], domain: "127.0.0.1", path: "/" }, sid);
  /* ★ 2026-10-04 修正（第一版有 bug）：**无条件**下发视口 —— 原来只在 `--mobile` 或 `--width=` 时才下发，
   *   于是**默认路径根本没设视口**、读到的是 headless Chrome 的默认窗口（实测 **764×485**），
   *   报告里却写着"桌面默认" ⇒ **探针在骗人**。两个套件都写死 1920×1080 ⇒ 探针默认也必须是 1920×1080。 */
  await send("Emulation.setDeviceMetricsOverride", { width: VP_W, height: MOBILE_VP ? 844 : 1080, deviceScaleFactor: MOBILE_VP ? 3 : 1, mobile: MOBILE_VP }, sid);
  if (MOBILE_VP) {
    await send("Emulation.setUserAgentOverride", { userAgent: UA }, sid);
    await send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 }, sid);
  }
  /* `--path=/picks?focus=short`：验证深链（缺省 = 页面本身）。只影响导航 URL，不改任何判据。 */
  const NAVPATH = opt("path", "/" + PAGE);
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + NAVPATH }, sid);
  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) { await sleep(300); ready = await send("Runtime.evaluate", { expression: "document.readyState === 'complete'", returnByValue: true }, sid).then(r => r.result && r.result.result && r.result.result.value === true); }
  await sleep(3500);   /* 留给首屏数据渲染 */
  const ev = async (x) => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); return r.result && r.result.result ? r.result.result.value : undefined; };
  /* ★ 2026-10-08：健康横幅是**异步**来的，而 `sleep(3500)` 是猜的 —— 实测手机页 3.5s 后仍是空串，
   *   那条读数于是分不清"没渲染"（真缺陷）与"还没回来"（探针太早）。⇒ 先等它非空（最多 8s）。 */
  const waitHealth = async () => { const t0 = Date.now(); for (let i = 0; i < 40; i++) { const t = await ev("(function(){var b=document.getElementById('healthBox');return b?(b.textContent||'').trim():null;})()"); if (t) return Date.now() - t0; await sleep(200); } return Date.now() - t0; };
  const hwMs = await waitHealth();
  const landed = await ev("location.pathname");
  /* 四页都要"先等首屏内容真的出来"再读 —— 否则 3.5s 的固定等待会把"还在取数"误报成 0 行：
   *   desk：行 `[data-code]`（行情直连东财失败时会走 /api/ulist 兜底，实测最慢 ~8s）
   *   us  ：`#usGroups .row`（/api/us 走服务端抓取）
   *   lhb / limitup：各自第一张表的第一行
   * ⚠ 这里只**等并如实报等了多久**，不把 0 行判成失败（空自选/周末无数据都是合法状态）。 */
  const waitSel = PAGE === "lhb.html" ? "#lhbTbl tbody tr"
    : PAGE === "limitup.html" ? "#ztTbl tbody tr"
      : PAGE === "us.html" ? "#usChains .crow[data-chain], #usGroups .row"
        : PAGE === "news.html" ? "#newsRoot .possum .poscard"
          : PAGE === "picks.html" ? "#picksView .pkwrap"
            : PAGE === "storage_dashboard.html" ? "[data-code]"
              : null;
  let waitMs = 0;
  if (waitSel) {
    const t0 = Date.now();
    for (let i = 0; i < 60; i++) {
      if (await ev("document.querySelectorAll('" + waitSel + "').length")) break;
      await sleep(250);
    }
    waitMs = Date.now() - t0;
  }
  const dom = await require("./_page_probe_dom.js").readDom(ev, { PAGE: PAGE, hwMs: hwMs, waitMs: waitMs });
  const errs = require("./_page_errs.js").browserErrors(logs, PORT);
  /* ★ 2026-11-12：`--eval` 支持 await（async IIFE + `await (表达式)`）—— 打开弹窗后等包加载再量几何；同步写法行为不变。 */
  const evalOut = EVAL ? await ev("(async()=>{try{return String(await (" + EVAL + "));}catch(e){return 'ERR:'+e.message;}})()") : null;

  const bad = [];
  const landRe = PAGE === "auth.html" ? /\/(auth|login)/ : PAGE === "lhb.html" ? /\/lhb(\.html)?$/ : PAGE === "limitup.html" ? /\/limitup(\.html)?$/ : PAGE === "auction.html" ? /\/auction(\.html)?$/ : PAGE === "us.html" ? /\/us(\.html)?$/ : PAGE === "news.html" ? /\/news(\.html)?$/ : PAGE === "picks.html" ? /\/picks(\.html)?$/ : /\/(storage_dashboard|mobile)\.html$|\/$/;
  if (!landRe.test(landed)) bad.push("页面落点不对：期望 " + PAGE + " 一侧，实际 " + landed + (PAGE === "auth.html" ? "（带会话访问会被重定向到看板 ⇒ 登录页请加 --anon）" : "（会话没带进去？）"));
  if (errs.length) bad.push("控制台 error：" + errs.slice(0, 3).join(" ｜ "));
  if (dom.brokenImgs) bad.push("破图 " + dom.brokenImgs + " 张");
  /* ★ 2026-10-04：**探针自检** —— 本探针已经 8 次"自己给错读数"（最近一次：默认视口压根没下发，
   *   读到 headless 的 764×485 却标着"桌面默认"）。所以先把"我量到的确实是请求的那个东西"钉住：
   *   ① 视口宽必须等于请求的 `--width`/默认值；② 报告必须能自证它是哪一档视口。
   *   任何一条不成立 ⇒ 这份读数**不可用**，按"不合格"报错（退出码 1），而不是当成结论。
   *   判别力实测（2026-10-04）：把下发宽改成 `VP_W - 7` ⇒ 自检判负、退出码 1（打印"请求 1920 ｜ 实测 1913"）。 */
  const vw = (() => { try { return JSON.parse(dom.layout).w; } catch (e) { return null; } })();
  if (vw !== VP_W) bad.push("★ 探针自检失败：请求视口宽 " + VP_W + "，实测 " + vw + " ⇒ **本份读数不可用**");
  const out = { page: PAGE, landed: landed, requestedViewport: VP_W, measuredViewport: vw, mobile: MOBILE_VP, dom: dom, consoleErrors: errs.length, bad: bad };
  if (JSONOUT) { console.log(JSON.stringify(out, null, 1)); }
  else {
    console.log("页面 = " + PAGE + " ｜ 落点 = " + landed + " ｜ 标题 = " + dom.title);
    console.log("视口自检：请求 " + VP_W + " ｜ 实测 " + vw + (vw === VP_W ? " ✓" : " ✗ **读数不可用**"));
    console.log("DOM：行 " + dom.rows + " · 列表项 " + dom.listItems + " · 信号条 " + dom.sigBar + " · 健康盒 " + dom.healthBox +
      " · 排序下拉 " + dom.sortSel + " · 链下拉 " + dom.presetSel + " · 破图 " + dom.brokenImgs +
      (waitSel ? " ｜ 首屏内容等到 " + dom.firstRowWaitMs + "ms" : ""));
    console.log("数据状态：数据日 " + JSON.stringify(dom.dayBadge) + " ｜ 更新 " + JSON.stringify(dom.asOfText) +
      " ｜ 错误盒 " + (dom.errText ? JSON.stringify(dom.errText) : "空（页面没报错）"));
    if (PAGE === "us.html") console.log("美股页读数：指数卡 " + dom.usIndices + " · 链行 " + dom.usChainRows + " · 行业行 " + dom.usGroupRows + " · 计数 " + JSON.stringify(dom.usCount) + " · 质量条 " + JSON.stringify(dom.usQuality));
    if (evalOut != null) console.log("EVAL = " + evalOut);
    console.log("控制台 error = " + errs.length + "（共 " + logs.length + " 条日志）" + (errs.length ? "：" + errs.slice(0, 3).join(" ｜ ") : ""));
    console.log("健康盒 = " + JSON.stringify(dom.healthText) + "（等 " + dom.healthWaitedMs + "ms）｜ 两端判定 = " + dom.healthCmp);
    if (dom.lhb) console.log("龙虎榜页读数 = " + dom.lhb);
    if (dom.sigBarText) console.log("信号条 = " + JSON.stringify(dom.sigBarText));
    console.log("大盘状态灯 = " + JSON.stringify(dom.mktText));
    console.log("视口/布局 = " + dom.layout + " ｜ 横向：" + dom.scrollMetrics + (MOBILE_VP ? "（**移动语境**：移动 UA + DPR3 + 触控）" : "（**桌面语境**：桌面 UA + mobile:false）"));
    console.log(bad.length ? "✗ 不合格：" + bad.join("；") : "✓ 通过");
  }
  ws.close(); try { chrome.kill(); } catch (e) { }
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error("探针失败：" + String(e && e.message || e).slice(0, 160)); process.exit(2); });
