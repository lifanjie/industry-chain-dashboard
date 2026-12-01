#!/usr/bin/env node
/* =============================================================================
 * test_snapshot_backoff.js — 上游限流时**别把封禁喂得更牢**（离线，< 1s）
 *
 * 为什么单列一套：2026-09-27 实测到一个把"降级策略"变成"永久封禁"的正反馈 ——
 *   东财 push2 对本机 IP 是**按连接**限流的：
 *     静默 90s 后第 1 发 ✓200 / 114ms，**紧接着第 2 发（3 秒后）立刻 ECONNRESET**；
 *     再静默 30s / 60s 仍然 ECONNRESET（恢复比 60s 慢）。
 *   而旧实现每轮全库快照要打 19×3 + 31×3 + 62×3 ≈ **336 个连接**（交易时段每 5 分钟一轮
 *   ⇒ 约 2.2 万连接/天），并且 `/api/ulist` 每 2 分钟再探 5 次 ——
 *   结论：**是我们自己把 IP 永久钉在封禁里**，主源因此再也回不来。
 *
 * 这套守的就是"止损纪律"本身：
 *   ① 连接层失败**不重试**（重试不会成功，只会加深限流）；
 *   ② 连续 N 批连接层失败 ⇒ 本轮**止损退出**，且请求数必须远小于旧实现的 336；
 *   ③ 止损后进**冷却**，冷却期内连一次请求都不发（`fetchAll` 短路）；
 *   ④ 冷却时长**指数退避**、封顶；一旦成功立刻归零（不能一次成功就永远不再试）。
 * 全部用**注入的 get** 跑，不碰网络、不读 data/；限速参数也注入 0，所以 < 1s。
 * ==========================================================================*/
"use strict";
const path = require("path");
const SC = require(path.join(path.resolve(__dirname, ".."), "src", "server", "snapshot_core.js"));
const UB = require(path.join(path.resolve(__dirname, ".."), "src", "shared", "upstream_backoff.js"));
const SH = require(path.join(path.resolve(__dirname, ".."), "src", "core", "snapshot_health.js"));

let pass = 0, fail = 0;
const chk = (l, c, x) => { if (c) pass++; else fail++; console.log((c ? "  ✓ " : "  ✗ ") + l + (x ? " ｜ " + x : "")); };
const sec = t => console.log("\n" + t);

/* 假代码表：不读 data/presets.js（离线，且 CI 里没有 data/ 也照跑） */
const mkCodes = n => Array.from({ length: n }, (_, i) => ({ code: String(600000 + i), name: "假" + i, preset: "p", seg: "s" }));
const connErr = () => { const e = new Error("网络:read ECONNRESET"); e.code = "ECONNRESET"; return e; };
/* 注入的成功响应：**必须按 URL 里的 secids 回行**（`fetchBatch` 传下去的是 market(code) 而不是 code），
 * 且每行 f12 要是 6 位代码 —— 调用方用 `batch.find(x => x.code === f12)` 回填，否则静默 0 行。 */
const okRows = url => {
  const m = /secids=([^&]+)/.exec(String(url));
  const secids = decodeURIComponent((m && m[1]) || "").split(",").filter(Boolean);
  return { data: { diff: secids.map(s => ({ f12: String(s).split(".")[1], f2: 10, f3: 1, f14: "假", f124: 1780000000, f62: 12340000, f66: 100000, f184: 3.2 })) } };
};
/* 注入的限速：0 等待（生产默认 280ms/批 + 300+400a 退避，离线测试不必真等） */
const FAST = { gap: 0, backoff: () => 0 };

(async () => {
  console.log("=== 上游限流止损（离线注入）===");

  /* ---------------- 1. 纯函数 ---------------- */
  sec("1. 连接层失败判定 isConnFail()（唯一实现 = src/shared/upstream_backoff.js）");
  chk("read ECONNRESET ⇒ 是", UB.isConnFail("网络:read ECONNRESET") === true);
  chk("socket hang up ⇒ 是", UB.isConnFail("网络:socket hang up") === true);
  chk("超时 ⇒ 是", UB.isConnFail("超时") === true && UB.isConnFail("upstream timeout") === true);
  chk("ECONNREFUSED / EHOSTUNREACH ⇒ 是", UB.isConnFail("connect ECONNREFUSED") && UB.isConnFail("EHOSTUNREACH"));
  chk("HTTP 502（服务端回了话）⇒ 否（这种才该退避重试）", UB.isConnFail("HTTP 502") === false);
  chk("JSON 解析失败 ⇒ 否", UB.isConnFail("JSON解析失败(len=12)") === false);
  chk("空/undefined 不抛错", UB.isConnFail(null) === false && UB.isConnFail(undefined) === false);
  chk("snapshot_core 转出的 isConnFail 与它同源（不是第二份实现）", SC.isConnFail === UB.isConnFail);

  sec("2. 冷却时长 blockMsFor()：指数退避 + 封顶");
  const B = 15 * 60000, M = 2 * 3600000;
  chk("第 1 次 = 15 分钟", UB.blockMsFor(0, B, M) === 15 * 60000, UB.blockMsFor(0, B, M) + "ms");
  chk("第 2 次 = 30 分钟", UB.blockMsFor(1, B, M) === 30 * 60000);
  chk("第 3 次 = 60 分钟", UB.blockMsFor(2, B, M) === 60 * 60000);
  chk("封顶 2 小时（第 4 次及以后不再翻倍）", UB.blockMsFor(3, B, M) === 120 * 60000 && UB.blockMsFor(9, B, M) === 120 * 60000);
  chk("负值/非数字不产生 NaN（退化成基准值）", UB.blockMsFor(-3, B, M) === B && UB.blockMsFor("x", B, M) === B);
  const bf = UB.createBackoff({ baseMs: 120000, maxMs: 15 * 60000 });
  chk("退避器：fail 两次 ⇒ 冷却 2min → 4min 且逐次变长", (() => {
    bf.fail(); const a = bf.remainingMs(); bf.fail(); const b = bf.remainingMs();
    return a > 60000 && a <= 120000 && b > a && b <= 4 * 60000 + 50;
  })());
  chk("退避器：ok() 立刻归零（不会一次成功就永远不再试的反面）", (() => { bf.ok(); return bf.cooling() === false && bf.remainingMs() === 0 && bf.info().streak === 0; })());
  chk("退避器：info() 给出 blocked/blockedUntil/streak（健康接口要用）", (() => {
    bf.fail(); const i = bf.info(); return i.blocked === true && !!i.blockedUntil && i.streak === 1 && i.nextCooldownMs === 4 * 60000; })());
  bf.reset();

  /* ---------------- 3. 连接层失败：不重试 + 止损 ---------------- */
  sec("3. 连接层失败 ⇒ 不重试、连续 6 批即止损");
  SC._resetUpstreamState();
  let calls = 0;
  const alwaysReset = () => { calls++; return Promise.reject(connErr()); };
  const codes = mkCodes(400);
  const out = { ts: "", count: 0, source: "eastmoney", stocks: {} };
  const failed = [];
  const r = await SC._fetchWithFallback(codes, out, failed, false, Object.assign({ get: alwaysReset }, FAST));
  chk("返回 aborted=true（本轮止损）", r.aborted === true);
  chk("★ 请求数 ≤ 6（旧实现 336 个）", r.calls <= 6, "实际 " + r.calls + " 个（calls=" + calls + "）");
  chk("每批只打 1 次（连接层失败不重试）", calls === r.calls && calls <= 6, "calls=" + calls);
  chk("尚未成功的代码全部记失败（交给腾讯降级链）", failed.length === 400, "failed=" + failed.length);
  chk("止损后进入冷却", SC.upstreamState().blocked === true, "至 " + SC.upstreamState().blockedUntil);
  chk("冷却时长 = 15 分钟（第 1 次）", SC.upstreamState().streak === 1 && SC.upstreamState().nextCooldownMs === 30 * 60000);

  sec("4. 冷却期内 fetchAll() 一次东财请求都不发（★ 2026-10-09：但**兜底路要放走**）");
  let calls2 = 0;
  const spy = () => { calls2++; return Promise.reject(connErr()); };
  const snap = await SC.fetchAll({ loadCodes: () => mkCodes(50), get: spy });
  chk("★ 冷却短路：**东财** 0 个网络请求（越打越封这条纪律不变）", calls2 === 0, "calls=" + calls2);
  chk("快照对象带 blocked / blockedUntil（供健康面板说明原因）", snap.blocked === true && !!snap.blockedUntil, String(snap.blockedUntil));
  /* ★ 2026-10-09 真缺陷的守卫：原实现（`return out`）在冷却期**整轮什么都不做** ⇒ 实测 `快照失败(0只)`，
   *   而**腾讯是通的**（冷却 15→30min 指数增长，期间快照彻底停摆）。现在：东财 0 请求、其余照走。
   *   用注入的 `get`（只拦东财）证明"东财 0 调用"，再用真实腾讯证明"兜底真的补回行"。 */
  chk("★ 冷却期内降级链**仍然在干**（腾讯补回行 ⇒ count 不再恒为 0）", snap.count > 0, "count=" + snap.count + " · src=" + snap.source);
  chk("冷却态由 `blocked` 表达（健康面读它）", snap.blocked === true, String(snap.blocked));
  chk("且 `upstream` 形状可读（blocked / remainingMs）—— 健康面据此说「约 N 分钟后重试」",
    !!snap.upstream && snap.upstream.blocked === true && snap.upstream.remainingMs > 0,
    JSON.stringify(snap.upstream && { blocked: snap.upstream.blocked, remainMs: snap.upstream.remainingMs }));

  sec("5. HTTP 层失败（5xx）仍保留退避重试");
  SC._resetUpstreamState();
  let calls3 = 0;
  const httpFail = () => { calls3++; return Promise.reject(new Error("HTTP 502")); };
  const r3 = await SC._fetchWithFallback(mkCodes(10), { ts: "", count: 0, stocks: {} }, [], false, Object.assign({ get: httpFail }, FAST));
  chk("非连接层失败会重试（3 档批次共 3 批 × 3 次 = 9）", calls3 === 9, "calls=" + calls3);
  chk("未止损（HTTP 5xx 不触发冷却）", r3.aborted === false && SC.upstreamState().blocked === false);

  sec("6. 恢复：成功一轮即清冷却与连续计数");
  SC._resetUpstreamState();
  const bad = () => Promise.reject(connErr());
  /* ★ 2026-10-09 真缺陷守卫：**交给降级链的必须是对象，不是 code 字符串**（传字符串 ⇒ 拼出 `q=undefined,…`）。 */
  const failedShapes = [];
  await SC._fetchWithFallback(mkCodes(10), { ts: "", count: 0, stocks: {} }, failedShapes, false, Object.assign({ get: bad }, FAST));
  chk("★ 止损时交给降级链的是对象（每个都有 .code），不是 code 字符串",
    failedShapes.length === 10 && failedShapes.every(x => x && typeof x === "object" && typeof x.code === "string"),
    "n=" + failedShapes.length + " · 首元素类型=" + (failedShapes[0] === undefined ? "无" : typeof failedShapes[0]));
  await SC._fetchWithFallback(mkCodes(400), { ts: "", count: 0, stocks: {} }, [], false, Object.assign({ get: bad }, FAST));
  chk("先制造一次冷却", SC.upstreamState().blocked === true);
  const good = url => Promise.resolve(okRows(url));
  const codes6 = mkCodes(30);
  await SC.fetchAll({ loadCodes: () => codes6, get: good, ignoreCooldown: true, gap: 0, backoff: () => 0 });
  chk("成功一轮后 blocked 归零", SC.upstreamState().blocked === false, "streak=" + SC.upstreamState().streak);
  chk("连续计数也归零（下次限流从 15 分钟重新起步）", SC.upstreamState().streak === 0);

  sec("7. 正常抓取：注入成功路径时行数与来源正确");
  SC._resetUpstreamState();
  const snap7 = await SC.fetchAll({ loadCodes: () => mkCodes(120), get: good, gap: 0, backoff: () => 0 });
  chk("120 只全部入库", snap7.count === 120, "count=" + snap7.count);
  chk("口径记为东财（mainFlowSrc=eastmoney，且**只在 f62 有值**时 —— 空值不许带口径；missing=0）", snap7.flowSources.eastmoney === 120 && snap7.flowSources.sina === 0 && snap7.stocks["600000"].mainFlowSrc === "eastmoney" && snap7.flowSources.missing === 0);
  chk("请求数：120 只 / 批 50 = 3 批", snap7.upstreamCalls === 3, "calls=" + snap7.upstreamCalls);
  chk("未止损且无冷却", SC.upstreamState().blocked === false && snap7.blocked !== true);
  SC._resetUpstreamState();

  sec("8. 横幅必须说清「为什么降级 + 多久后重试」");
  const baseH = { serverOk: true, tradeTime: false, bars: { gen: new Date().toISOString(), codes: 928 } };
  /* ★ 2026-10-09：这两条只在**交易时段内**算问题 ⇒ 夹具显式建模 `session.open = true`
   *   （休市时页面盘前轮询开的冷却不算故障，见本节末尾那条负向）。 */
  const mkH = o => Object.assign({}, baseH, { session: { open: true, state: "trading", why: "交易日" } }, o, { snapshot: Object.assign({ ts: new Date().toISOString(), ageSec: 120, count: 929, pool: 929, source: "eastmoney+tencent", fallbackCount: 929, blocked: false }, o.snapshot || {}) });
  const live = SH.assess(mkH({ upstream: { quoteCooldownMs: 960000, quoteFailAgoSec: 45 } }));
  chk("实时行情熔断中 ⇒ 横幅给出剩余分钟与兜底口径", live.items.some(x => /实时行情已熔断/.test(x.text) && /16 分钟后重试/.test(x.text) && /新浪口径/.test(x.text)),
    (live.items.find(x => /熔断/.test(x.text)) || {}).text || "（没有这条）");
  const snapCase = SH.assess(mkH({ snapshot: { blocked: true, blockedUntil: new Date(Date.now() + 12 * 60000).toISOString() } }));
  chk("快照本轮止损 ⇒ 横幅点名「已止损」并给剩余分钟", snapCase.items.some(x => /本轮快照已止损/.test(x.text) && /约 12 分钟后重试/.test(x.text)),
    (snapCase.items.find(x => /止损/.test(x.text)) || {}).text || "（没有这条）");
  chk("★ 只报相对分钟、不报绝对钟点（避免给用户看过期钟点）", !snapCase.items.some(x => /冷却至 \d/.test(x.text)));
  const past = SH.assess(mkH({ snapshot: { blocked: true, blockedUntil: new Date(Date.now() - 5 * 60000).toISOString() } }));
  chk("冷却已过期 ⇒ 不再报这条（不把历史状态当现状）", !past.items.some(x => /已止损|已熔断/.test(x.text)));
  chk("未熔断/未止损 ⇒ 不误报；且「停牌不算缺口、过期倒计时必须标注、快照时刻必须写明」", !SH.assess(mkH({})).items.some(x => /已熔断|已止损/.test(x.text)) && (function () { const t = o => SH.assess(mkH({ snapshot: o })).items.map(x => x.text).join(" | "); const a = t({ flowSources: { missing: 3, suspended: 3 }, ftFlow: { skipped: "上游冷却中（剩 1 分钟）" } }), b = t({ flowSources: { missing: 5, suspended: 0 } }), c = t({ flowSources: { missing: 5, suspended: 0 }, ftFlow: { skipped: "上游冷却中（剩 1 分钟）" } }); return /另有 3 只停牌（无数据可补）/.test(a) && !/资金流空/.test(a) && /本快照（[0-9][0-9]:[0-9][0-9]）已降级腾讯行情/.test(a) && /资金流空 5.929/.test(b) && /剩 1 分钟）（快照时点状态，非当前）/.test(c); })());
  chk("★ 休市时不报「熔断/已止损」（盘前页面轮询开的冷却不上升为故障）",
    !SH.assess(mkH({ session: { open: false, state: "trading" }, upstream: { quoteCooldownMs: 960000 } })).items.some(x => /已熔断|已止损/.test(x.text)),
    "休市 ⇒ 不出这两条");
  chk("/api/health 透出 upstream 熔断状态（前端据此判定）", (() => {
    const s = require("fs").readFileSync(path.join(path.resolve(__dirname, ".."), "server.js"), "utf8");
    return s.indexOf("out.upstream = { quoteCooldownMs") > 0 && s.indexOf("blockedUntil: j.blockedUntil") > 0;
  })());
  /* ★ N289：CLI 默认 `keep=false` ⇒ 只写 market_latest.json、**不写当天存档**（服务端用 keep: true）——
   *   手工补跑漏了 `--keep`，链就会拿旧存档算（2026-09-30 实测：补跑快照后 `history/20260930.json` 还是 13:44 的盘中截面）。判据是**静态锁**（不真跑 CLI：那会打上游）。 */
  const snap289 = require("fs").readFileSync(path.join(path.resolve(__dirname, ".."), "src", "server", "snapshot.js"), "utf8");
  chk("★ N289：没加 `--keep` 时 CLI 必须**明说**「只写 market_latest.json、不写当天存档」并指向 `--keep`；而 `keep` 必须**真的**传进 `saveResult`（否则这句是空话）",
    /没加 --keep/.test(snap289) && /不写当天存档/.test(snap289) && /--keep/.test(snap289) && /saveResult\(snap,[^)]*\bkeep\b/.test(snap289));

  const SFT = require(path.join(path.resolve(__dirname, ".."), "src", "server", "snapshot_ftflow.js")); SFT._reset();
  const big2 = {}; for (let i = 0; i < 30; i++) big2[String(620000 + i)] = { mainFlow: null };
  let fc = 0; const ftBad = () => { fc++; return { ok: false, error: "boom" }; };
  await SFT.fill({ stocks: big2 }, "2026-11-13", { ftFlow: ftBad }); const b2 = await SFT.fill({ stocks: big2 }, "2026-11-13", { ftFlow: ftBad });
  chk("★ 2026-11-27：FTShare 取数失败后进冷却，冷却期内**不再打上游**（实测 11-25 一天 104 次整市场失败）", fc === 1 && /冷却/.test(b2.skipped || ""), "calls=" + fc + " skipped=" + b2.skipped);
  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("套件自身抛错：" + e.stack); process.exit(1); });
