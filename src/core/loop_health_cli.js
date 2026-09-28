/* =============================================================================
 * loop_health_cli.js — CLI 侧取 `/api/health` 的**那一整套**：凭据 → 换会话 → 取 → 重试 → 过期再换一次 → 落日志。
 *
 * 为什么单列（2026-09-28，N115）：这段原住在 `scripts/loop.js` 的 `main()` 里（约 80 行），而那个文件已经
 *   **806 行**、越过 `AGENTS.md` 记的 800 那条线。按本仓纪律（热点文件只许拆分）把它整块搬出来，
 *   **只搬不改**：判据、重试次数、日志文案与 `onFail` 语义一字未动。
 *
 * 它管的三件事（都是"取不到要有交代"的账）：
 *   ① **凭据**：`--health-cookie` / `--health-session=<会话表>`（N114，读未过期的那个）/
 *      `--health-user`+`--health-pass`（循环自己 POST /api/auth/login 换会话）；密码与 cookie **都不进日志**。
 *   ② **重试**：**连接层**一次性失败重试一次（实测数据动作跑完 25–36s 后第一次连接会 ECONNRESET，400ms 后同一
 *      cookie 立刻 200）；HTTP 状态码与"形状不像健康面"**不重试** —— 那是服务器给出的判断。
 *   ③ **换会话**：只在「本来带着会话、却被 401 拒了」时换一次并重取（口令错会连试两次 ⇒ 服务端按 IP 计失败
 *      次数、5 次锁 5 分钟 —— 这是测试 N19 抓到的真缺陷）。
 *
 * ★ N115：**同一个解析结果贯穿取数与探活** —— 没给 `--health-url` 时，只在**人已给出凭据**（说明就是在跟这台
 *   门户打交道）才用 `PORT`/默认 8008，于是只给 `--health-session` 就能自动点亮；没人配过就不替人假设那里该有服务。
 * ==========================================================================*/
"use strict";

/** 一次 POST JSON（登录用）。`{code, json, cookie}` 或 `{error}` —— **失败不抛**，交给调用方如实报。 */
function postJson(url, body) {
  return new Promise((resolve) => {
    let lib = null;
    try { lib = /^https:/.test(url) ? require("https") : require("http"); } catch (e) { resolve({ error: "取不到 http 模块" }); return; }
    const u = new URL(url), data = Buffer.from(JSON.stringify(body), "utf8");
    let req = null;
    try {
      req = lib.request({ hostname: u.hostname, port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search, method: "POST", timeout: 8000,
        headers: { "Content-Type": "application/json", "Content-Length": data.length } }, (res) => {
        let b = ""; res.setEncoding("utf8");
        res.on("data", (d) => { b += d; });
        res.on("end", () => {
          let j = null; try { j = JSON.parse(b); } catch (e) { j = null; }
          resolve({ code: res.statusCode, json: j, cookie: ((res.headers["set-cookie"] || [])[0] || "").split(";")[0] });
        });
      });
    } catch (e) { resolve({ error: String(e.message || e) }); return; }
    req.on("timeout", () => { try { req.destroy(); } catch (e) { /* 已关 */ } resolve({ error: "登录请求超时" }); });
    req.on("error", (e) => resolve({ error: "登录请求失败：" + String(e.message || e) }));
    req.write(data); req.end();
  });
}

/**
 * 建一套健康面取数件。全部状态（cookie / 已试过登录 / 重试额度 / 失败原因 / 登录备注）都在闭包里。
 * @param {{healthUrl?, healthCookie?, healthSession?, healthUser?, healthPass?, port?, observer?, log?}} o
 * @returns {{hUrl:string|null, fetchHealth:(()=>Promise<object|null>)|null, healthFail:()=>string|null, loginNote:()=>string}}
 */
function create(o) {
  const cfg = o || {}, log = cfg.log || (() => { });
  const loginUrl = (() => { try { return new URL(cfg.healthUrl).origin + "/api/auth/login"; } catch (e) { return null; } })();
  /* ★ N128：`--health-session=auto` ⇒ 本机门户自己的会话表（`<数据根>/sessions.json`）。
   *   用户 2026-09-28 拍板：**默认仍不看凭据文件**，只有显式写 `=auto` 才翻译成那个路径。 */
  const sessionIsAuto = String(cfg.healthSession || "").toLowerCase() === "auto";
  const sessionPath = require("./loop_health.js").resolveSessionFile(cfg.healthSession, { dataDir: cfg.dataDir });
  let cookie = cfg.healthCookie || null, loginTried = false, note = "", relogin = 1, fail = null, sessionUsed = null;
  /* 用账号换一次会话。⚠ **失败不重试**（按 IP 计失败次数，重试会把运维自己锁在门外）；密码与 cookie 都不进日志。 */
  const ensureCookie = async () => {
    if (cookie) return cookie;
    if (loginTried || !loginUrl || !cfg.healthUser || !cfg.healthPass) return null;
    loginTried = true;
    const r = await postJson(loginUrl, { name: cfg.healthUser, pass: cfg.healthPass });
    if (r.cookie && /^dsh_sid=/.test(r.cookie)) { note = "凭据登录成功（会话已换到；密码与 cookie 都不打印）"; cookie = r.cookie; }
    else note = "凭据登录失败：" + (r.error || ("HTTP " + r.code + " " + ((r.json && r.json.error) || "")));
    return cookie;
  };
  /* ★ N115：同一个解析结果贯穿取数与探活（此前只有 `--health-url` 才去取 ⇒ 给了凭据却不取，等于白给）。 */
  const hUrl = cfg.healthUrl || ((cfg.healthCookie || cfg.healthSession || cfg.healthUser) ? "http://127.0.0.1:" + (cfg.port || "8008") + "/api/health" : null);
  const observer = cfg.observer || require("./loop_observe.js");
  const onFail = (why) => { fail = why; };
  const fetchOnce = () => observer.fetchHealth(hUrl, { timeoutMs: 8000, cookie: cookie, sessionFile: sessionPath, onFail: onFail,
    onSession: (x) => { sessionUsed = x; } });   /* ★ N128：读到了哪一条会话（只有**账号名**，cookie 永不进日志） */
  /* ⚠ 只重试**连接层**（实测 ECONNRESET 一次性）：HTTP 状态码与"形状不像健康面"是服务器给的判断，不重试。 */
  const fetchOnceRetry = async () => {
    let h = await fetchOnce();                 /* ⚠ 必须调**原始**那个：调自己会无限递归 */
    if (!h && /连接失败/.test(fail || "")) { await new Promise(r => setTimeout(r, 600)); h = await fetchOnce(); }
    return h;
  };
  const fetchHealth = hUrl ? async () => {
    fail = null;
    await ensureCookie();
    const used = cookie;                      /* 本次是否**带着会话**去取（决定要不要换会话重试） */
    let h = await fetchOnceRetry();
    if (!h && used && /HTTP 401/.test(fail || "") && relogin > 0 && cfg.healthUser && cfg.healthPass) {
      relogin--; cookie = null; loginTried = false;             /* 会话过期 ⇒ 换一次并重取 */
      if (await ensureCookie()) { fail = null; h = await fetchOnceRetry(); }
    }
    return h;
  } : null;
  /* 取一次并**把结果与"为什么没取到"讲清楚**（`--json` 下不打印进度，故 `quiet` 时才静默）。返回可核事实，不判定数据健康。 */
  const run = async () => {
    if (!fetchHealth) return { hUrl: hUrl, health: null, fail: null, note: note, printed: false, session: null };
    const h = await fetchHealth();
    /* ★ N128：`=auto` 时把**用到了什么**如实说出来（会话表路径 + 账号名；cookie 永不打印）——
     *   「读到什么、何时取不到都如实报」是用户拍板那个开关时点名的要求。 */
    const sessText = sessionIsAuto
      ? (sessionUsed ? "　｜ 本机会话表（`--health-session=auto`）：" + sessionPath + " ⇒ 用 **" + sessionUsed.name + "** 的未过期会话"
        : "　｜ 本机会话表（`--health-session=auto`）：" + (sessionPath || "（解析不出数据根）") + " ⇒ " + (fail ? "**没取到可用会话**（见上）" : "没用到会话"))
      : "";
    if (!cfg.quiet) log("健康观测：" + (h ? (h.level || "?") + " · " + h.headline
      : "取不到（" + hUrl + (fail ? "：" + fail : "") +
        (fail && !cookie ? " —— /api/health 需要登录凭据：给 --health-cookie，或账号 --health-user/--health-pass（环境变量 DSH_HEALTH_*），本机门户也可 `--health-session=auto`（自动用 <数据根>/sessions.json 里未过期的会话）或 `--health-session=<路径>`" : "") + "）") +
      sessText + (note ? "　｜ " + note : ""));
    return { hUrl: hUrl, health: h, fail: fail, note: note, printed: true, session: sessionUsed };
  };
  return { hUrl: hUrl, fetchHealth: fetchHealth, run: run, healthFail: () => fail, loginNote: () => note, ensureCookie: ensureCookie };
}

module.exports = { create, postJson };
