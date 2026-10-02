/* =============================================================================
 * loop_health.js — 环路取 **`GET /api/health`** 的那一半（唯一观测输入之一），以及"本机现成会话"的取用。
 *
 * 为什么单列（2026-09-28，N114）：这段原住在 `loop_observe.js`，而那个文件贴死长度棘轮（基线 236）
 *   ⇒ 本次新增 45 行必然判违例。按本仓纪律拆出（同一纪律已拆过 `loop_obs_facts` / `loop_manual` / `loop_brief`），
 *   **只搬不改**：`fetchHealth()` 的对外形状与既有 `onFail(why)` 行为一字未动，`loop_observe` 再导出它 ⇒ 调用点零改动。
 *
 * 纪律（照抄 `loop_observe` 的老规矩，一条都不放松）：
 *   · 取不到一律返回 **null**，绝不编一个默认等级出来（宁可记「未观测」，也不让循环基于假想的"正常"做决定）。
 *   · 只认 **2xx 且形状像健康面**（有 `level` 字符串）的响应：匿名 401 的 `{"error":"unauthorized"}`
 *     曾因为"JSON 能解析"被当成健康面（实测打印「健康观测：? · undefined」）⇒ 健康规则永不触发，比"未观测"更坏。
 *
 * ★ N114 加的**第四种给凭据的方式**（`--health-session`）：从本机门户自己的会话表
 *   （`<数据根>/sessions.json`）里挑一个**未过期**的会话。起因是实测缺口：门户**在跑**（8008 监听中）、
 *   匿名拿到 **HTTP 401**，而诊断那句写的是「服务没在跑**或**没给凭据」—— 把两种完全不同的处境混成一句；
 *   带上本机现成会话再取一次，读到的是 **level=error**（东财限流降级腾讯、当轮抓取 0 只、作战单落后 2 天…）
 *   —— 这些真事实**此前一次都没进过环路**，因为没人手工贴 cookie。
 *   ⚠ 三条硬纪律：① **显式**才读（绝不默认翻凭据文件）② 只回未过期的，读不到就如实说"哪一步没成"，
 *   绝不拿过期会话去试（服务端按 IP 计失败次数，5 次锁 5 分钟）③ `cookie` 是**密钥** ⇒ 调用方只许拿它发请求，
 *   **永远不许**打进日志/证据包（与 `DSH_HEALTH_*` 同一条纪律）。
 * ==========================================================================*/
"use strict";

/**
 * 从**本机门户自己的**会话表里取一个现成会话 ⇒ 拼成 `dsh_sid=…`。
 * @returns {{cookie: string|null, why: string, name?: string}} 取不到时 `cookie:null` + `why`（给调用方如实印）
 */
function sessionFromFile(fp, deps) {
  const fsx = (deps && deps.fs) || require("fs");
  let j = null;
  try { j = JSON.parse(fsx.readFileSync(fp, "utf8")); } catch (e) { return { cookie: null, why: "读不到/解析不了会话表：" + fp }; }
  const all = (j && j.sessions) || {};
  const now = (deps && deps.now) || Date.now();
  let best = null;
  Object.keys(all).forEach(k => {
    const v = all[k] || {};
    if (!k || !isFinite(Number(v.exp)) || Number(v.exp) <= now) return;   /* 过期/坏条目 ⇒ 不用（别拿它去喂 IP 锁定计数） */
    if (!best || Number(v.exp) > Number(best.exp)) best = { sid: k, exp: Number(v.exp), name: v.name || "?" };
  });
  if (!best) return { cookie: null, why: "会话表里没有**未过期**的会话" };
  return { cookie: "dsh_sid=" + best.sid, why: "", name: String(best.name) };
}

/**
 * ★ N128：把 `--health-session` 的取值解析成**会话表路径**（用户 2026-09-28 拍板：加这个显式开关）。
 *   `"auto"` ⇒ `<数据根>/sessions.json`（本机门户自己的会话表）；其它值**原样**当路径（含空 ⇒ `null`）。
 *   ⚠ 纪律不变：**显式**才读 —— 本函数只是把 `auto` 这个显式取值翻译成路径，
 *   不在这里读文件、也绝不"默认就去翻凭据"（调用方没给 `--health-session` 时它根本不被调用）。
 */
function resolveSessionFile(spec, deps) {
  const o = deps || {};
  if (spec == null || spec === "") return null;
  if (String(spec).toLowerCase() !== "auto") return String(spec);
  const p = o.path || require("path");
  const dir = o.dataDir || (() => { try { return require("../../data_root.js").DATA; } catch (e) { return null; } })();
  if (!dir) return null;
  return p.join(String(dir), "sessions.json");
}

/**
 * 取一次 `/api/health`。`deps`：`{ timeoutMs, cookie, sessionFile, onFail(why), httpGet, fs, now }`。
 */
function fetchHealth(url, deps) {
  const o = deps || {};
  if (o.httpGet) return Promise.resolve(o.httpGet(url));
  const fail = (why) => { if (o.onFail) o.onFail(why); return null; };
  /* cookie 用来过登录守卫（CLI：--health-cookie / DSH_HEALTH_COOKIE / --health-session）。 */
  let cookie = o.cookie || null;
  if (!cookie && o.sessionFile) {
    const s = sessionFromFile(o.sessionFile, o);
    if (s.cookie) { cookie = s.cookie; if (o.onSession) o.onSession({ file: o.sessionFile, name: s.name }); }   /* ★ N128：读到什么如实报（cookie 不报） */
    else if (o.onFail) o.onFail(s.why);          /* 会话表里没有可用的 ⇒ 如实说是**哪一步**没成，别混进"服务没在跑" */
  }
  const hdr = cookie ? { headers: { Cookie: cookie } } : {};
  return new Promise((resolve) => {
    let lib = null;
    try { lib = /^https:/.test(url) ? require("https") : require("http"); }
    catch (e) { resolve(fail("取不到 http 模块")); return; }
    let req = null;
    try {
      req = lib.get(url, Object.assign({ timeout: o.timeoutMs || 8000 }, hdr), (res) => {
        let b = "";
        res.setEncoding("utf8");
        res.on("data", (d) => { b += d; });
        res.on("end", () => {
          if (res.statusCode < 200 || res.statusCode > 299) return resolve(fail("HTTP " + res.statusCode));
          let j = null; try { j = JSON.parse(b); } catch (e) { j = null; }
          resolve(j && typeof j.level === "string" ? j : fail("响应不是健康面（缺 level）"));
        });
      });
    } catch (e) { resolve(fail("请求失败")); return; }
    req.on("timeout", () => { try { req.destroy(); } catch (e) { /* 已关 */ } resolve(fail("超时")); });
    req.on("error", () => resolve(fail("连接失败")));
  });
}

/**
 * ★ N115：**只探"那儿有没有人在听"**（TCP 连接，不取任何数据、不带凭据）——
 *   用来把「门户挂了」与「门户好好的、只是我们没凭据/没给 URL」分开。
 *
 * 为什么值得一次连接：实测 2026-09-28 的那句诊断写的是「服务没在跑**或**没给凭据」，
 *   而当时门户明明在 8008 上监听（`Get-NetTCPConnection` 见 LISTENING）、匿名取到的是 401
 *   ⇒ 运维花时间排查的是"门户是不是挂了"，而真相是"门好着，缺一张会话"。两件事读起来一样，
 *   处理起来完全不同。
 * ⚠ 纪律：**不判定数据健康**（那是 `snapshot_health` 的唯一活）—— 这里只说"通不通"；
 *   拿不到结论（地址非本机/解析不了/超时）一律 `listening:null`（**判不了就说判不了**，绝不猜）。
 * @returns {Promise<{listening: boolean|null, host: string|null, port: number|null, why: string}>}
 */
function probeHealth(url, deps) {
  const o = deps || {};
  let u = null;
  try { u = new URL(url); } catch (e) { return Promise.resolve({ listening: null, host: null, port: null, why: "地址解析不了：" + url }); }
  if (u.protocol !== "http:" && u.protocol !== "https:") return Promise.resolve({ listening: null, host: u.hostname, port: null, why: "不是 http(s)： " + u.protocol });
  /* ⚠ 只探**本机**：往远端主机发连接探测是多余的外部副作用（且可能被当成扫描）—— 那就"判不了"。 */
  if (!/^(127\.0\.0\.1|localhost|\[::1\]|::1)$/.test(u.hostname)) return Promise.resolve({ listening: null, host: u.hostname, port: null, why: "非本机地址 ⇒ 不探（免得对外发连接）" });
  if (o.connect) return Promise.resolve(o.connect(u));
  const port = Number(u.port || (u.protocol === "https:" ? 443 : 80));
  const host = u.hostname === "localhost" ? "127.0.0.1" : u.hostname;
  return new Promise((resolve) => {
    let lib = null;
    try { lib = require("net"); } catch (e) { resolve({ listening: null, host: host, port: port, why: "取不到 net 模块" }); return; }
    let done = false; const fin = (v) => { if (!done) { done = true; resolve(v); } };
    let sock = null;
    try {
      sock = lib.connect({ host: host, port: port });
      sock.setTimeout(o.timeoutMs || 800);
      sock.on("connect", () => { try { sock.destroy(); } catch (e) { /* 已关 */ } fin({ listening: true, host: host, port: port, why: "" }); });
      sock.on("timeout", () => { try { sock.destroy(); } catch (e) { /* 已关 */ } fin({ listening: null, host: host, port: port, why: "超时（" + (o.timeoutMs || 800) + "ms 内没连上）" }); });
      sock.on("error", (e) => fin({ listening: false, host: host, port: port, why: String((e && e.code) || (e && e.message) || e) }));
    } catch (e) { fin({ listening: null, host: host, port: port, why: "发起连接失败" }); }
  });
}

/* ★ N115：「那儿有没有人在听」的**唯一文案源**（`loop_diag` 的 `health.unobserved` 标题与证据共用）。
 *   为什么值得一次 TCP 探活：**门户通的**（探到监听、只是没给凭据）与**门户不通**（真没在跑）读起来一样、
 *   处理起来完全不同 —— 实测旧文案让人去查「门户是不是挂了」，真相是门好着、缺一张会话。判不了就记判不了。
 *   `fix` 为真时另起一句给点亮方式（N32）：账号 / 现成 cookie / 本机最省事的 `--health-session`。见 AGENTS.md §0c */
const HEAL = " ⇒ 给 `DSH_HEALTH_USER`/`DSH_HEALTH_PASS` 或 `DSH_HEALTH_COOKIE='dsh_sid=…'`（本机门户最省事：`--health-session=<数据根>/sessions.json`），命令行走 `--health-url`。见 AGENTS.md §0c";
/** `fix`：`"long"` = 证据那面（详细）；`"short"` = 标题那面（一句）；两面的**建议都必须与状态相符**。
 *  ★ N215：旧实现在"证据"那面**先印一遍短文再拼 HEAL** ⇒ 同一段建议印两遍；而若只留 HEAL，
 *  "门户不在监听"那种处境会被建议去给凭据（**建议与状态不符**）⇒ 现在按状态各写一对文案。 */
function healthProbeText(obs, fix) {
  const p = obs && obs.healthProbe, who = p && p.listening !== null ? p.host + ":" + p.port : null;
  const long = fix === "long", short = fix === "short";
  const out = (state, longTail, shortTail) => state + (long ? longTail : (short ? shortTail : ""));
  if (p && p.listening === true) return out("**门户在 " + who + " 上是通的**，只是没给凭据",
    HEAL, " ⇒ 给 `DSH_HEALTH_USER`/`DSH_HEALTH_PASS` 或 `--health-session` 即可（`--health-url` 指到它）");
  if (p && p.listening === false) return out("**门户不在 " + who + " 上监听**（" + p.why + "）",
    " ⇒ **先起服务**（这时候给凭据没用）：把它起起来、`--health-url` 指到正确地址；起好后再按需给凭据（`DSH_HEALTH_USER`/`--health-session`）",
    " ⇒ 先把它起起来（`--health-url` 指到正确的地址）");
  /* ★ N377：**服务自报的 pid 已经不在了** ⇒ 这条事实本身就把"门户挂了 / 缺凭据"回答掉了（不必再探）。
   *   ⚠ 只断言观测到的事实（`server_started.json` 里那个 pid 已不在）+ 一句留出口的推断（也可用 `--health-url` 指别处）。 */
  const sv = (obs && obs.server) || {};
  if (sv.started && sv.alive === false) return out("**门户没在跑**（`server_started.json` 记的 pid " + (sv.pid || "?") + " 已不在）",
    " ⇒ **先起服务**（这时候给凭据没用）；⚠ 若它其实换过端口/数据根在跑，用 `--health-url` 指过去",
    " ⇒ 先把它起起来");
  return out("服务没在跑**或**没给凭据（" + ((p && p.why) || "本轮没探") + "）",
    " ⇒ **判不了是哪一种**：先确认门户在不在监听（`--health-url` 指到它），再按下条给凭据" + HEAL,
    " ⇒ 给 `DSH_HEALTH_USER`/`DSH_HEALTH_PASS`，或给 --health-url 即可点亮");
}

/* ★ N377：没给 `--health-url` 时，用**服务进程自己写下**的端口去探（= **证据**，不是"默认 8008"那种假设）。
 *  动机（2026-10-03 量了真台账 63 轮）：健康面**只有 30/63 轮被观测到**，而 `health.unobserved` 是整张诊断表里
 *  **唯一**一句「判不了是哪一种」——运维读到「服务没在跑**或**没给凭据」，可这两种处境处理起来完全不同。
 *  而这个数观测面**早就有**：`obs.server.port`（来自 `<数据根>/server_started.json`，`server.js` 启动时自己写的），
 *  此前**一个消费者都没有**（`grep '\bport\b' src/core/loop_*.js` 只命中观测与投影两处）。
 *  ⚠ 三条纪律：① 只在**服务自报的 pid 还活着**（`alive===true`）时用它的端口 —— pid 已不在就不替人假设
 *   那个端口上有人（照旧不探；但下面 `healthProbeText` 会用"pid 已不在"这条事实把话说清）；
 *  ② 只探**本机回环**（`probeHealth` 自己就会拒绝非本机地址 —— 不对外发连接）；③ 只探**通不通**，不带凭据、
 *   不取数据、**不判定数据健康**（判定权仍在 `snapshot_health`）。读不到/不是数字 ⇒ `null`（判不了就不探）。 */
function probeUrlFromState(obs) {
  const s = (obs && obs.server) || {};
  if (!s.started || s.alive !== true) return null;
  const port = Number(s.port);
  if (!isFinite(port) || port <= 0 || port >= 65536) return null;
  return "http://127.0.0.1:" + port + "/api/health";
}

/** 探活并**贴进观测**（`obs.healthProbe`）。取不到健康面时才有意义 —— 已经有健康面就不必探。
 *  `healthUrl` 没给 ⇒ 退回 ★ N377 那条**证据路**（服务自报端口，且 pid 活着）；两条都没有 ⇒ 不探
 *  （如实记 `null` = 判不了，绝不猜）。在 `loop_core` 里就是一行。 */
async function probeIfUnobserved(obs, healthUrl, probe) {
  const url = healthUrl || probeUrlFromState(obs);
  obs.healthProbe = (!obs.health && url && probe) ? await probe(url) : null;
  return obs.healthProbe;
}

module.exports = { fetchHealth, sessionFromFile, resolveSessionFile, probeHealth, probeIfUnobserved, probeUrlFromState, healthProbeText };
