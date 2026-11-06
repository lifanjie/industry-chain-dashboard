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
 *   页面别名：desk（默认）/ mobile / auth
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
const PAGES = { desk: "storage_dashboard.html", mobile: "mobile.html", auth: "auth.html", lhb: "lhb.html", limitup: "limitup.html" };
const args = process.argv.slice(2);
const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
const PORT = parseInt(opt("port", "8008"), 10);
const PAGE = PAGES[opt("page", "desk")] || PAGES.desk;
const JSONOUT = args.indexOf("--json") >= 0;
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
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/" + PAGE }, sid);
  let ready = false;
  for (let i = 0; i < 40 && !ready; i++) { await sleep(300); ready = await send("Runtime.evaluate", { expression: "document.readyState === 'complete'", returnByValue: true }, sid).then(r => r.result && r.result.result && r.result.result.value === true); }
  await sleep(3500);   /* 留给首屏数据渲染 */
  const ev = async (x) => { const r = await send("Runtime.evaluate", { expression: x, returnByValue: true, awaitPromise: true }, sid); return r.result && r.result.result ? r.result.result.value : undefined; };
  /* ★ 2026-10-08：健康横幅是**异步**来的，而 `sleep(3500)` 是猜的 —— 实测手机页 3.5s 后仍是空串，
   *   那条读数于是分不清"没渲染"（真缺陷）与"还没回来"（探针太早）。⇒ 先等它非空（最多 8s）。 */
  const waitHealth = async () => { const t0 = Date.now(); for (let i = 0; i < 40; i++) { const t = await ev("(function(){var b=document.getElementById('healthBox');return b?(b.textContent||'').trim():null;})()"); if (t) return Date.now() - t0; await sleep(200); } return Date.now() - t0; };
  const hwMs = await waitHealth();
  const landed = await ev("location.pathname");
  /* /lhb、/limitup 自己取数较慢：先等各自第一张表出第一行（≤10s） */
  const waitSel = PAGE === "lhb.html" ? "#lhbTbl tbody tr" : PAGE === "limitup.html" ? "#ztTbl tbody tr" : null;
  const lhbWaitMs = waitSel ? await (async () => { const t0 = Date.now(); for (let i = 0; i < 40; i++) { if (await ev("document.querySelectorAll('" + waitSel + "').length")) return Date.now() - t0; await sleep(250); } return Date.now() - t0; })() : 0;
  const dom = {
    rows: await ev("document.querySelectorAll('[data-code]').length"),
    listItems: await ev("document.querySelectorAll('#list > *').length"),
    sigBar: await ev("!!document.getElementById('sigBarM')"),
    healthBox: await ev("document.querySelectorAll('#healthBox').length"),
    sortSel: await ev("!!document.getElementById('sortSel')"),
    presetSel: await ev("!!document.getElementById('presetSel')"),
    brokenImgs: await ev("Array.from(document.images).filter(i => i.complete && i.naturalWidth === 0).length"),
    title: await ev("document.title"),
    /* 龙虎榜 / 涨停板页的实读计数（不在自己页面的块会是 0） */
    lhb: (PAGE === "lhb.html" || PAGE === "limitup.html") ? await ev(`JSON.stringify({zt:document.querySelectorAll('#ztTbl tbody tr').length,zb:document.querySelectorAll('#zbTbl tbody tr').length,lhb:document.querySelectorAll('#lhbTbl tbody tr').length,series:document.querySelectorAll('#seriesTbl tbody tr').length,badges:document.querySelectorAll('.tag.multi, .tag.lhb, .tag.zt, .tag.zb').length,kpi:['kZt','kZb','kSeal','kProm','kMax','kLhb'].map(i=>i+'='+((document.getElementById(i)||{}).textContent||'')).join(' ')})`) : null,
    /* ★ 2026-10-04：健康判定是**两端各自重算**的（`SnapHealth.assess(h)`）⇒ 顺手抓一次载荷、
     *   核对"浏览器端算出来的"与服务端**下发**的 `level` 是否一致，并看健康盒文案里
     *   有没有"模块未加载"那句兜底（静默降级）。⚠ 只**报告**，不当失败判据
     *   （手机若为精简页、不加载 SnapHealth，是合法的）。 */
    healthText: await ev("(function(){var b=document.getElementById('healthBox');return b?(b.textContent||'').replace(/\\s+/g,' ').trim().slice(0,60):'';})()"),
    /* ★ 2026-10-08：健康横幅**等了多久才非空**（见上面 `waitHealth`）—— 把"确实是空的"与"探针读早了"分开。 */
    healthWaitedMs: hwMs,
    /* 信号条文本（仅手机页有 `#sigBarM`）—— 2026-10-04 改过它的提示措辞，这里让它**可验证** */
    sigBarText: await ev("(function(){var b=document.getElementById('sigBarM');return b?(b.textContent||'').replace(/\\s+/g,' ').trim().slice(0,80):'';})()"),
    /* ★ 2026-10-04：大盘状态灯（休市/开市）与"下一个交易日" —— 用户直接读的两处文案，
     *   判定权在服务端 `trading_days.sessionOf()`（经 `/api/health` 的 `session`）。
     *   这里读出**页面实际显示的字**，供与日历对拍（节假日最容易错）。 */
    session: await ev("(function(){try{var h=window.__lastHealth;return '';}catch(e){return '';}})()"),
    /* 大盘状态灯：桌面与手机**同一个 id**（`#mktTxt`，见两个页面的标记） */
    mktText: await ev("(function(){var e=document.getElementById('mktTxt');return e?(e.textContent||'').replace(/\\s+/g,' ').trim().slice(0,70):'(无 #mktTxt)';})()"),
    /* ★ 布局类读数（2026-10-04）：`innerWidth` 与"是否有横向溢出"—— 后者是**手机视口才会暴露**的
     *   那类 CSS 问题（桌面 1920 宽下永远不出现）。`overflow` > 0 通常意味着某元素撑破了视口。 */
    layout: await ev("JSON.stringify({w: innerWidth, h: innerHeight, doc: document.documentElement.scrollWidth, overflow: document.documentElement.scrollWidth - innerWidth})"),
    /* ★ 2026-10-04（第 3 版，**这版可靠**）：判"用户能不能真的横向滚"。
     *   踩过的两个坑：
     *     ① 看 `scrollWidth` / 列"比视口宽的元素" ⇒ 桌面页 320px 下有 **2370 个**元素比视口宽，
     *        绝大多数在 `#chips`（`overflow-x:auto`）里被裁剪、**不**让页面出滚动条；
     *     ② 看 `scrollTo(99999)` 后的 `scrollX` ⇒ 给根元素加 `overflow-x:hidden` 之后**它仍非零**
     *        （偏移设得上、只是没有可见内容跟着动）⇒ **分不清"真能滚"与"被裁剪"**。
     *   ⇒ 终版用**决定性**的量法：把 `scrollLeft` 设到极大，看**可见元素的 `getBoundingClientRect().left`
     *     有没有真的变**。变了 = 有可滚内容（用户能平移）；纹丝不动 = 偏移是空的。
     *   ⚠ **判据还取决于是"桌面语境"还是"移动语境"**（2026-10-04 实测，桌面页 @320px）：
     *     桌面 UA ⇒ `userCanPan:true`（真的平移）；移动 UA ⇒ 同样有 20px 溢出但 `userCanPan:false`
     *     （被裁剪、不平移）。⇒ 用本读数时必须**连语境一起说**，否则同一个数字可以得出相反结论。 */
    scrollMetrics: await ev(`(function(){
      try {
        var de = document.documentElement, b = document.body;
        var probes = [document.querySelector('header'), document.querySelector('.wrap'), document.querySelector('.tablebox')].filter(Boolean);
        var before = probes.map(function (e) { return Math.round(e.getBoundingClientRect().left); });
        de.scrollLeft = 99999; b.scrollLeft = 99999;
        var after = probes.map(function (e) { return Math.round(e.getBoundingClientRect().left); });
        var moved = before.some(function (v, i) { return v !== after[i]; });
        var out = { hasOverflow: de.scrollWidth > de.clientWidth, delta: de.scrollWidth - de.clientWidth,
          forcedScrollX: window.scrollX, userCanPan: moved };
        de.scrollLeft = 0; b.scrollLeft = 0;
        return JSON.stringify(out);
      } catch (e) { return JSON.stringify({ err: e.message }); }
    })()`),
    healthCmp: await ev(`(async function(){
      try {
        if (!window.SnapHealth || !SnapHealth.assess) return '无 SnapHealth';
        /* 两页的加载函数名不同：桌面 loadHealth、手机 loadHealthM（同源逻辑、不同入口） */
        var fn = (typeof loadHealth === 'function') ? 'loadHealth' : (typeof loadHealthM === 'function' ? 'loadHealthM' : null);
        if (!fn) return '找不到健康加载函数';
        var ren = (typeof renderHealth === 'function') ? 'renderHealth' : (typeof renderHealthM === 'function' ? 'renderHealthM' : null);
        if (!ren) return '找不到健康渲染函数';
        var orig = window[ren], cap = null;
        window[ren] = function (h) { cap = h; return orig.apply(this, arguments); };
        await window[fn]();
        window[ren] = orig;
        if (!cap) return '没抓到载荷';
        var mine = SnapHealth.assess(cap).level;
        return JSON.stringify({ server: cap.level, browser: mine, same: cap.level === mine });
      } catch (e) { return 'ERR:' + e.message; }
    })()`),
  };
  const errs = require("./_page_errs.js").browserErrors(logs, PORT);

  const bad = [];
  const landRe = PAGE === "auth.html" ? /\/(auth|login)/ : PAGE === "lhb.html" ? /\/lhb(\.html)?$/ : PAGE === "limitup.html" ? /\/limitup(\.html)?$/ : /\/(storage_dashboard|mobile)\.html$|\/$/;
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
      " · 排序下拉 " + dom.sortSel + " · 链下拉 " + dom.presetSel + " · 破图 " + dom.brokenImgs);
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
