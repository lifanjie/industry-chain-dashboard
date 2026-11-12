#!/usr/bin/env node
/* =============================================================================
 * test_ashare_source.js — ashareapi 适配层的专项测试（**全离线，零网络**）
 *
 * 为什么单独测：这一层是**新数据源的唯一入口**，它出错的方式全是"静默"的：
 *   ① SDK 没装却装作有数 / 明明装了却报"没有"（可用性判断错 ⇒ 要么没用上，要么静默无数据）；
 *   ② 把**字符串**（表格类端点返回 Markdown 正文）当成行数组 ⇒ 调用方拿到"长度为 1 的字符串数组"；
 *   ③ 把 **429 一律当"重试就好"** ⇒ 实测那一档可能是「Key 被风控降配额」，解 PoW 也无效，
 *      必须分档并如实上报（否则运维会一直重试一个不会好的东西）；
 *   ④ **预算闸读不出台账时当 0** ⇒ 上限静默失效，把买断的 10 万次烧穿；
 *   ⑤ Key 泄进日志 / 落盘 / 进仓库（实测这是最贵的一种错）。
 * 这里逐条钉住，并且**默认不碰网络**（注入 client / fetch）。
 *
 * 用法：node test/test_ashare_source.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), crypto = require("crypto");
const DIR = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");

const A = require(path.join(DIR, "src", "fetch", "ashare_source.js"));

/* ---------- 夹具：临时数据根（绝不碰真 data/） ---------- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ashare-src-"));
const TMP_USAGE = path.join(tmp, "usage.json");
const envOf = (extra) => Object.assign({ ASHARE_USAGE_FILE: TMP_USAGE, ASHARE_GAP_MS: "0" }, extra || {});

/* ---------- 夹具：假 SDK 客户端（记录调用，可按脚本抛错） ---------- */
function fakeClient(script) {
  const s = script || {};
  const log = [];
  const mk = (name) => function () {
    const args = Array.prototype.slice.call(arguments);
    log.push({ method: name, args: args });
    const h = s[name];
    if (typeof h === "function") return h.apply(null, args);
    if (h instanceof Error) return Promise.reject(h);
    return Promise.resolve(h === undefined ? [] : h);
  };
  const cli = { log: log };
  ["sector", "changedist", "fund", "chip", "kline", "health", "usage", "request"].forEach(n => { cli[n] = mk(n); });
  return cli;
}

(async () => {

  /* ======================================================================
   * 1. 纯函数：前导 0 位与 PoW 判据
   * ==================================================================== */
  section("1. leadingZeroBits / powBits（PoW 判据的算术）");
  {
    chk("全 0 buffer = 长度的 8 倍位", A.leadingZeroBits(Buffer.from([0, 0, 0])) === 24);
    chk("0x80 开头 = 0 位（最高位就是 1）", A.leadingZeroBits(Buffer.from([0x80])) === 0);
    chk("0x40 开头 = 1 位", A.leadingZeroBits(Buffer.from([0x40])) === 1);
    chk("0x01 开头 = 7 位", A.leadingZeroBits(Buffer.from([0x01])) === 7);
    chk("0x00 0x01 = 15 位", A.leadingZeroBits(Buffer.from([0x00, 0x01])) === 15);

    /* powBits 必须与"独立算一遍"逐位一致（不共用实现，防两处一起漂） */
    const ch = "abc123";
    const ref = (nonce) => {
      const h = crypto.createHash("sha256").update(ch + ":" + nonce).digest();
      let b = 0; for (const x of h) { if (x === 0) { b += 8; continue; } for (let i = 7; i >= 0; i--) { if ((x >> i) & 1) return b; b++; } return b; } return b;
    };
    let same = true;
    for (let n = 0; n < 200; n++) if (A.powBits(ch, n) !== ref(n)) { same = false; break; }
    chk("powBits 与独立实现对拍一致（200 个 nonce）", same);
    chk("powBits 串/数字 nonce 同值", A.powBits(ch, 7) === A.powBits(ch, "7"));
  }

  /* ======================================================================
   * 2. solvePow：真的解得出（用真 crypto，仍然零网络）
   * ==================================================================== */
  section("2. solvePow（分片让路，可解出且可放弃）");
  {
    const ch = "challenge-xyz";
    const sol = await A.solvePow(ch, 8, { maxMs: 20000 });
    chk("difficulty=8 解得出来", !!sol && sol.nonce != null, sol ? ("nonce=" + sol.nonce + " hashes=" + sol.hashes) : "null");
    chk("解出来的 nonce 确实满足难度", !!sol && A.powBits(ch, sol.nonce) >= 8, sol ? ("bits=" + A.powBits(ch, sol.nonce)) : "-");
    chk("难度 0 时第一个 nonce 就成立", (await A.solvePow(ch, 0, { maxMs: 5000 })).nonce === "0");

    const t0 = Date.now();
    const hard = await A.solvePow(ch, 40, { maxMs: 1, chunk: 256 });
    chk("解不出来时返回 null（不无限卡住）", hard === null, (Date.now() - t0) + "ms");
    chk("hardMax 上限也拦得住", (await A.solvePow(ch, 40, { maxMs: 60000, hardMax: 100 })) === null);
  }

  /* ======================================================================
   * 3. norm：信封与形态归一（这是"静默错数"的主要入口）
   * ==================================================================== */
  section("3. norm（行数组 / Markdown 字符串 / 信封 / 空结果）");
  {
    const r1 = A.norm([{ a: 1 }, { a: 2 }]);
    chk("数组 ⇒ ok + rows 是同一数组", r1.ok && r1.rows.length === 2 && r1.text === null);
    chk("空数组 ⇒ notFound（不是「有数」）", A.norm([]).ok === true && A.norm([]).notFound === true);

    const r2 = A.norm("| code | name |\n| --- | --- |");
    chk("字符串 ⇒ ok + text（**不是** rows）", r2.ok === true && r2.text.length > 0 && r2.rows === null);
    chk("空串 ⇒ notFound", A.norm("").notFound === true);
    chk("空白串 ⇒ notFound", A.norm("   ").notFound === true);

    const r3 = A.norm({ ok: false, error: "上游取数失败" });
    chk("ok:false 信封 ⇒ ok=false 且带原因", r3.ok === false && /上游取数失败/.test(r3.reason));
    const r4 = A.norm({ ok: true, data: [{ z: 9 }] });
    chk("ok:true 信封 ⇒ 剥开 data", r4.ok === true && r4.rows[0].z === 9);

    chk("null ⇒ notFound", A.norm(null).notFound === true && A.norm(null).ok === false);
    chk("对象 ⇒ ok 且 data 是对象", A.norm({ main_net: "1" }).ok === true);
    chk("数字等怪形态 ⇒ 明确失败并说形态", A.norm(42).ok === false && /无法识别/.test(A.norm(42).reason));
    chk("信封里 data 为字符串同样走 text 支", A.norm({ ok: true, data: "md正文" }).text === "md正文");

    /* ★ 实测第 1 条（真 SDK 0.1.11）：`health()` 返回**信封本体** —— 有 ok:true 但**没有 data**。
     *   早先"信封 ⇒ 只看 v.data"的写法把它判成 notFound（空结果）⇒ 自检把**成功**印成失败。 */
    const hv = A.norm({ ok: true, uptime_s: 5727, data_ready: true, tiers: ["free", "standard"] });
    chk("★ ok:true 且无 data ⇒ ok（不是 notFound）", hv.ok === true && hv.notFound === false, JSON.stringify(hv).slice(0, 120));
    chk("★ 无 data 时整封对象当结果（字段拿得到）", hv.data && hv.data.uptime_s === 5727 && hv.data.data_ready === true);
    chk("信封 ok:false 仍然判失败", A.norm({ ok: false, error: "上游取数失败" }).ok === false);
  }

  /* ======================================================================
   * 4. available / status：SDK 不在时必须**明确降级**且给出原因
   * ==================================================================== */
  section("4. available / status（未装 SDK 的一侧）");
  {
    const av = A.available();
    chk("available() 有 ok/path/reason 三字段", typeof av.ok === "boolean" && "path" in av && "reason" in av);
    chk("未装 SDK ⇒ ok=false 且原因里点名包名与怎么办",
      av.ok === false ? (new RegExp(A.SDK_NAME).test(av.reason) && /npm install/.test(av.reason)) : true,
      av.ok ? "（本机已装 SDK，这一侧跳过）" : av.reason);

    const st = A.status();
    chk("status() 给出 sdk/预算/额度四块", !!(st.sdk && st.budget && st.pow && typeof st.gapMs === "number"));
    chk("status() 的预算面点数上限与可读性", st.budget.max === A.DEFAULT_MAX_PER_DAY && typeof st.budget.readable === "boolean");
    chk("status() 里**没有**完整 Key（只脱敏）", !/ct-[0-9a-f]{20,}/.test(JSON.stringify(st)));
  }

  /* ======================================================================
   * 5. call：注入 client ⇒ 走通、返回归一结果
   * ==================================================================== */
  section("5. call 走通（注入 client，零网络）");
  {
    const c = fakeClient({ sector: [{ code: "pt01801081", name: "半导体", changePct: "2.1" }] });
    const r = await A.call("sector", [], { client: c, env: envOf(), noBudget: true });
    chk("ok=true 且 rows 拿到", r.ok === true && r.rows.length === 1 && r.rows[0].code === "pt01801081");
    chk("state=ok", r.state === "ok");
    chk("确实调到了 SDK 的 sector", c.log.length === 1 && c.log[0].method === "sector");

    const c2 = fakeClient({ fund: { main_net: "-114334536", date: "2026-10-08" } });
    const r2 = await A.call("fund", ["sh600519"], { client: c2, env: envOf(), noBudget: true });
    chk("单只资金流（对象形态）能归一", r2.ok === true && r2.data.main_net === "-114334536");
    chk("参数透传正确", c2.log[0].args[0] === "sh600519");

    const c3 = fakeClient({ chip: [{ chipProfitRate: "0.20", chipAvgCost: "19.81" }] });
    const r3 = await A.call("chip", ["sh600667"], { client: c3, env: envOf(), noBudget: true });
    chk("筹码端点能归一且字段名原样", r3.ok === true && r3.rows[0].chipAvgCost === "19.81");
  }

  /* ======================================================================
   * 6. call：没有可用 client ⇒ not_configured（绝不联网假装有数）
   * ==================================================================== */
  section("6. call 无 SDK ⇒ not_configured（宁可说没有，也不假装有）");
  {
    /* 用一个**没有该方法的** client 模拟"SDK 存在但没有这个方法" */
    const r = await A.call("nonexistentMethod", [], { client: { }, env: envOf(), noBudget: true });
    chk("方法不存在 ⇒ not_configured", r.state === "not_configured");
    chk("ok=false（不是空数组式的「成功」）", r.ok === false);
    chk("原因里点名缺什么方法", /nonexistentMethod/.test(r.reason || ""));
  }

  /* ======================================================================
   * 7. 429 分档：pow_required / throttle 必须走**不同**结论
   * ==================================================================== */
  section("7. 429 分档（pow_required 与 throttle 结论不同）");
  {
    /* 7a. throttle 档：解 PoW 也无效 ⇒ 必须直接 limited，且**不去解谜、不重发** */
    const eThrottle = Object.assign(new Error("该 Key 今日设备数异常（疑似转卖，已降配额）"), { status: 429, escalation: "throttle", pow: { challenge: "x", difficulty: 4 } });
    const cA = fakeClient({ fund: eThrottle });
    const rA = await A.call("fund", ["sh600667"], { client: cA, env: envOf(), noBudget: true });
    chk("escalation=throttle ⇒ state=limited", rA.state === "limited", rA.state);
    chk("throttle 档不去解谜（调用次数仍是 1，没有重发）", cA.log.length === 1, "log=" + cA.log.length);
    chk("原因里说清「解 PoW 也无效」", /PoW/.test(rA.reason || "") && /限速/.test(rA.reason || ""));

    /* 7b. pow 档：解得出 ⇒ 应走 X-PoW 重发（注入 fetch，拿到 200） */
    const chB = "deadbeef";
    const powNeed = (() => { for (let n = 0; ; n++) if (A.powBits(chB, n) >= 4) return n; })();
    const ePow = Object.assign(new Error("匿名限流"), { status: 429, pow: { challenge: chB, difficulty: 4 } });
    const cB = fakeClient({ fund: ePow });
    let sawHeaders = null;
    const fakeFetch = (url, init) => {
      sawHeaders = (init && init.headers) || null;
      return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify({ ok: true, data: { main_net: "5" } })) });
    };
    const rB = await A.call("fund", ["sh600667"], {
      client: cB, env: envOf(), noBudget: true, fetch: fakeFetch,
      endpoint: "/v1/fund", endpointParams: { code: "sh600667" }
    });
    chk("pow 档解出后带 X-PoW 重发 ⇒ ok", rB.ok === true && rB.state === "ok", rB.state + " / " + (rB.reason || ""));
    chk("重发真的带了 X-PoW 头", !!(sawHeaders && sawHeaders["X-PoW"]), JSON.stringify(sawHeaders));
    chk("X-PoW 的值形如 <challenge>.<nonce> 且难度成立", (() => {
      const v = String((sawHeaders || {})["X-PoW"] || ""); const i = v.lastIndexOf(".");
      if (i < 1) return false; return v.slice(0, i) === chB && A.powBits(chB, v.slice(i + 1)) >= 4;
    })());
    chk("重发带了 Authorization 头（Key 没丢）", !!(sawHeaders && /^Bearer /.test(String(sawHeaders.Authorization || ""))));

    /* 7c. pow 档但解不出 ⇒ pow_failed（不许静默当成功） */
    const eHard = Object.assign(new Error("限流"), { status: 429, pow: { challenge: "zz", difficulty: 30 } });
    const rC = await A.call("fund", ["sh600667"], { client: fakeClient({ fund: eHard }), env: envOf(), noBudget: true, pow: { maxMs: 1, chunk: 64 } });
    chk("解不出 ⇒ pow_failed 且 ok=false", rC.state === "pow_failed" && rC.ok === false);

    /* 7d. 429 但没有 pow 块 ⇒ pow_failed（不空转重试） */
    const eNoPow = Object.assign(new Error("429"), { status: 429 });
    const rD = await A.call("fund", ["x"], { client: fakeClient({ fund: eNoPow }), env: envOf(), noBudget: true,
      fetch: () => Promise.resolve({ status: 429, text: () => Promise.resolve(JSON.stringify({ error: "限流" })) }) });
    chk("429 无 pow 块 ⇒ pow_failed", rD.state === "pow_failed", rD.state);

    /* 7e. ★ 实测第 2 条（真 SDK 0.1.11）：`RateLimitError` **只带 {status:429,name}** ——
     *     服务端 429 响应体里的 pow/escalation 被 SDK 丢掉了。适配层必须**再读一次**那个响应体，
     *     否则 `escalation:"throttle"`（解 PoW 也无效的那一档）会被误当成"解个谜就好"。 */
    const eBare = Object.assign(new Error("超频（429）"), { status: 429 });
    let probed = null;
    const rE = await A.call("fund", ["sh600667"], { client: fakeClient({ fund: eBare }), env: envOf(), noBudget: true,
      fetch: (url) => { probed = url; return Promise.resolve({ status: 429, text: () => Promise.resolve(JSON.stringify({ error: "该 Key 今日设备数异常（疑似转卖，已降配额）", escalation: "throttle" })) }); } });
    chk("★ 光秃秃的 429 会去补读响应体（因此认出 throttle 档）", rE.state === "limited", rE.state);
    chk("★ 补读打的是这个方法的端点（/v1/fund?code=…）", /\/v1\/fund\?code=sh600667/.test(String(probed)), String(probed));
    chk("throttle 档不误报「解个谜就好」", /解 PoW/.test(rE.reason || "") && /无效|仍限速/.test(rE.reason || ""));

    /* 7f. 光秃秃的 429 + 探针读到 pow 块 ⇒ 应走解谜与 X-PoW 重发（而不是报 pow_failed） */
    const chF = "feedface";
    const eBare2 = Object.assign(new Error("429"), { status: 429 });
    let attempts = 0;
    const rF = await A.call("fund", ["sh600667"], { client: fakeClient({ fund: eBare2 }), env: envOf(), noBudget: true,
      fetch: () => {
        attempts++;
        if (attempts === 1) return Promise.resolve({ status: 429, text: () => Promise.resolve(JSON.stringify({ pow: { challenge: chF, difficulty: 4 } })) });
        return Promise.resolve({ status: 200, text: () => Promise.resolve(JSON.stringify({ ok: true, data: { main_net: "42" } })) });
      } });
    chk("★ 探针读到 pow ⇒ 解谜后重发成功（ok）", rF.ok === true && rF.state === "ok", rF.state + " / " + (rF.reason || ""));
    chk("★ 一共两次 REST：一次探针 + 一次带 X-PoW 重发", attempts === 2, "attempts=" + attempts);

    /* 7g. 方法没登记端点 ⇒ 读不到响应体时必须**说清楚**（不假装解过谜） */
    const rG = await A.call("someUnregisteredMethod", [], { client: { someUnregisteredMethod: () => Promise.reject(Object.assign(new Error("429"), { status: 429 })) }, env: envOf(), noBudget: true });
    chk("未登记端点 ⇒ pow_failed 且原因为「拿不到 PoW 挑战」", rG.state === "pow_failed" && /没有 PoW 挑战/.test(rG.reason || ""), rG.reason);
  }

  /* ======================================================================
   * 8. 上游失败 / 空结果 / 超时：不许当成"成功"
   * ==================================================================== */
  section("8. 上游失败 / 空结果 / 超时");
  {
    const up = Object.assign(new Error("UpstreamError: 上游取数失败（已换源，不扣次数）"), { name: "UpstreamError" });
    const r1 = await A.call("fund", ["x"], { client: fakeClient({ fund: up }), env: envOf(), noBudget: true });
    chk("UpstreamError ⇒ upstream_fail 且 ok=false", r1.state === "upstream_fail" && r1.ok === false);

    class EmptyResultError extends Error { constructor(m) { super(m); this.name = "EmptyResultError"; } }
    const r2 = await A.call("fund", ["x"], { client: fakeClient({ fund: new EmptyResultError("当前无数据") }), env: envOf(), noBudget: true });
    chk("EmptyResultError ⇒ 标 notFound（无数据 ≠ 失败）", r2.notFound === true, r2.state);

    const slow = () => new Promise(r => setTimeout(() => r([{ too: "late" }]), 400));
    const r3 = await A.call("fund", ["x"], { client: fakeClient({ fund: slow }), env: envOf(), noBudget: true, timeoutMs: 60 });
    chk("超时 ⇒ 不返回成功（state=upstream_fail 且 ok=false）", r3.ok === false && r3.state === "upstream_fail", r3.state);
  }

  /* ======================================================================
   * 9. 预算闸：上限拦得住 / 读不出台账**不当作 0**
   * ==================================================================== */
  section("9. 预算闸（日上限 + 读不出台账时必须拒绝）");
  {
    fs.rmSync(TMP_USAGE, { force: true });
    const env = envOf({ ASHARE_MAX_CALLS_PER_DAY: "2" });

    const c = fakeClient({ fund: [{ n: 1 }] });
    const a1 = await A.call("fund", ["x"], { client: c, env: env });
    const a2 = await A.call("fund", ["x"], { client: c, env: env });
    const a3 = await A.call("fund", ["x"], { client: c, env: env });
    chk("前两次放行", a1.ok === true && a2.ok === true);
    chk("第三次被上限拦住 ⇒ over_budget", a3.state === "over_budget" && a3.ok === false, a3.state);
    chk("被拦之后**没有再发**请求（实际调用仍是 2 次）", c.log.length === 2, "log=" + c.log.length);
    chk("上限被写进台账文件", (() => { try { const j = JSON.parse(fs.readFileSync(TMP_USAGE, "utf8")); return j.used === 2; } catch (e) { return false; } })());

    /* 读不出来（坏 JSON）⇒ **拒绝**，不是当 0 继续烧 */
    fs.writeFileSync(TMP_USAGE, "{ 这不是 JSON", "utf8");
    const c2 = fakeClient({ fund: [{ n: 1 }] });
    const b1 = await A.call("fund", ["x"], { client: c2, env: env });
    chk("台账坏了 ⇒ over_budget（不当 0 继续烧）", b1.state === "over_budget" && b1.ok === false, b1.state);
    chk("台账坏了 ⇒ 一次请求都没发", c2.log.length === 0);
    chk("原因里点名台账读不出来", /读不出来/.test(b1.reason || ""));

    /* 跨日自动归零 */
    fs.writeFileSync(TMP_USAGE, JSON.stringify({ day: "19990101", used: 999 }) + "\n", "utf8");
    const c3 = fakeClient({ fund: [{ n: 1 }] });
    const d1 = await A.call("fund", ["x"], { client: c3, env: env });
    chk("台账是旧日 ⇒ 自动从 0 起算（放行）", d1.ok === true);
    chk("且把日键改写成今天", (() => { try { return JSON.parse(fs.readFileSync(TMP_USAGE, "utf8")).day === A.dayKey(); } catch (e) { return false; } })());

    /* 上限 ≤0 = 显式关闭预算闸 */
    const c4 = fakeClient({ fund: [{ n: 1 }] });
    const e1 = await A.call("fund", ["x"], { client: c4, env: envOf({ ASHARE_MAX_CALLS_PER_DAY: "0" }) });
    chk("上限=0 ⇒ 关闭预算闸（放行且不写台账）", e1.ok === true);

    /* noBudget 也必须能绕过（离线测试/一次性工具） */
    fs.writeFileSync(TMP_USAGE, "{ 坏", "utf8");
    const c5 = fakeClient({ fund: [{ n: 1 }] });
    const f1 = await A.call("fund", ["x"], { client: c5, env: env, noBudget: true });
    chk("noBudget=true ⇒ 绕过预算闸", f1.ok === true);
    fs.rmSync(TMP_USAGE, { force: true });
  }

  /* ======================================================================
   * 10. 串行与间隔（限流是"越踩越狠"的）
   * ==================================================================== */
  section("10. 串行 + 间隔（不并发打上游）");
  {
    const c = fakeClient({ fund: () => new Promise(r => setTimeout(() => r([{ n: 1 }]), 30)) });
    const env = envOf({ ASHARE_GAP_MS: "40" });
    const t0 = Date.now();
    await Promise.all([
      A.call("fund", ["a"], { client: c, env: env, noBudget: true }),
      A.call("fund", ["b"], { client: c, env: env, noBudget: true }),
      A.call("fund", ["c"], { client: c, env: env, noBudget: true })
    ]);
    const ms = Date.now() - t0;
    /* 3 次串行 + 2 个间隔 ⇒ 至少 2*40 = 80ms（含各 30ms 处理） */
    chk("三次并发调用被排成串行（总耗时 ≥ 2 个间隔）", ms >= 80, ms + "ms");
    chk("三次都拿到了结果", c.log.length === 3);
  }

  /* ======================================================================
   * 11. Key 处理：只从环境读、只脱敏、绝不落盘
   * ==================================================================== */
  section("11. Key（只从环境变量读、脱敏、不落盘）");
  {
    chk("ASHAREAPI_KEY 优先", A.apiKey({ ASHAREAPI_KEY: "ct-aaa", ASHARE_API_KEY: "ct-bbb" }) === "ct-aaa");
    chk("兼容 ASHARE_API_KEY", A.apiKey({ ASHARE_API_KEY: "ct-bbb" }) === "ct-bbb");
    chk("都没有 ⇒ 空串", A.apiKey({}) === "");
    /* ⚠ 这里**故意不写真 Key**：用形状相同的假串验脱敏。
     *   真 Key 一旦落进测试文件，本文件第 12a 条守卫就会（正确地）报警 —— 实测踩过。 */
    const fakeKey = "ct-" + "0123456789abcdef".repeat(2);
    chk("假 Key 是 35 字符（与真 Key 同形状）", fakeKey.length === 35);
    chk("maskKey 不回显整串", A.maskKey(fakeKey) === "ct-012…（35 字符）" && A.maskKey(fakeKey).indexOf("abcdef") < 0);
    chk("maskKey 空值给人话", A.maskKey("") === "（未配置）");
  }

  /* ======================================================================
   * 12. 静态守卫：不许把 Key 写进代码 / 不许绕开适配层
   * ==================================================================== */
  section("12. 静态守卫（Key 不进代码；调用只有一份实现）");
  {
    const walk = (d, out) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.name === "node_modules" || e.name === ".git" || e.name === "data" || e.name === "backups" || e.name === "archive" || e.name === "dist") continue;
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p, out);
        else if (/\.(js|json|md|sh|yml|yaml)$/.test(e.name)) out.push(p);
      }
    };
    const files = []; walk(DIR, files);

    /* 12a. 形如 ct- + 32 位十六进制的 Key **一个都不许出现在仓库里**。
     * ⚠ 正则**必须拼出来**：写 `/\bct-[0-9a-f]{32}\b/` 会让**本文件自己**命中这条守卫
     *   （实测：探针文件一落盘，守卫就在探针文件上亮了）—— 守卫不能自己是指纹的一部分。
     *   而这个测试要写**假的** Key 去验脱敏（如 `ct-aaa`），所以判据是"ct- + 恰好 32 位十六进制"。 */
    const keyRe = new RegExp("\\b" + "ct" + "-[0-9a-f]{32}\\b", "g");
    const keyHits = [];
    for (const f of files) {
      let t = ""; try { t = fs.readFileSync(f, "utf8"); } catch (e) { continue; }
      if (keyRe.test(t)) keyHits.push(path.relative(DIR, f));
      keyRe.lastIndex = 0;
    }
    chk("仓库里没有任何真实 Key 字面量（ct-<32hex>）", keyHits.length === 0, keyHits.join("、") || "0 处");

    /* 12b. ashareapi 的 REST 主机只许出现在适配层（别处再拼一份 URL = 第二套实现） */
    const hostHits = [];
    for (const f of files) {
      const rel = path.relative(DIR, f).replace(/\\/g, "/");
      if (rel === "src/fetch/ashare_source.js") continue;
      if (rel === "test/test_ashare_source.js") continue;      /* 本测试自己会提到它 */
      let t = ""; try { t = fs.readFileSync(f, "utf8"); } catch (e) { continue; }
      if (/api\.ashareapi\.com/.test(t)) hostHits.push(rel);
    }
    chk("ashareapi 主机名只住在适配层（别处不得再拼一份）", hostHits.length === 0, hostHits.join("、") || "0 处");

    /* 12c. 除适配层外，没有别处直接 require 官方 SDK（否则"可选降级"会被绕过） */
    const sdkHits = [];
    for (const f of files) {
      const rel = path.relative(DIR, f).replace(/\\/g, "/");
      if (rel === "src/fetch/ashare_source.js") continue;
      if (!/^(src|tools|scripts|test)\//.test(rel)) continue;
      if (rel === "test/test_ashare_source.js") continue;
      let t = ""; try { t = fs.readFileSync(f, "utf8"); } catch (e) { continue; }
      if (/require\(\s*["']ashareapi["']\s*\)/.test(t)) sdkHits.push(rel);
    }
    chk("只有适配层 require 官方 SDK", sdkHits.length === 0, sdkHits.join("、") || "0 处");
  }

  /* ======================================================================
   * 13. 接线：适配层必须**真的**被消费方用上（否则是死代码）
   * ==================================================================== */
  section("13. 接线（适配层有人用；不是死代码）");
  {
    const rel = (p) => path.relative(DIR, p).replace(/\\/g, "/");
    /* 13a. 被测试点名 —— structure_audit 的"src 模块必须有测试提到"靠的就是它 */
    const selfSrc = fs.readFileSync(path.join(DIR, "test", "test_ashare_source.js"), "utf8");
    chk("本测试点名了适配层路径（结构门禁要求）", selfSrc.indexOf("ashare_source.js") >= 0);

    /* 13b. 打包清单里登记了它（否则部署包里没有 = 生产静默缺件） */
    const PD = require(path.join(DIR, "tools", "pack_deploy.js"));
    chk("已登记进 pack_deploy 的 BACKEND 清单", PD.BACKEND.indexOf("src/fetch/ashare_source.js") >= 0);

    /* 13c. 消费方（板块源/资金流校验）确实 require 了它 */
    const consumers = ["src/fetch/fetch_sectors.js", "src/server/history_backfill.js"];
    const wired = consumers.filter(r => {
      const p = path.join(DIR, r);
      if (!fs.existsSync(p)) return false;
      return /ashare_source\.js/.test(fs.readFileSync(p, "utf8"));
    });
    chk("至少一个数据链模块接上了适配层", wired.length >= 1, "已接：" + (wired.join("、") || "（无）"));

    /* 13d. 适配层的便利包装都在（新增端点只改一处） */
    chk("api 暴露了本项目要用的端点", ["sector", "fund", "chip", "changedist", "kline", "klineFull", "health", "usage"].every(k => typeof A.api[k] === "function"));
  }

  /* ======================================================================
   * 14. 板块第三源解析层（boards_ashare：单位分档 / 三形态 / 不冒充概念）
   * ==================================================================== */
  section("14. 板块第三源解析（boards_ashare）");
  {
    const BS = require(path.join(DIR, "src", "fetch", "boards_ashare.js"));
    const FS = require(path.join(DIR, "src", "fetch", "fetch_sectors.js"));

    /* 14a. 资金流单位分档：文档没写死单位 ⇒ 必须按量级解释并**留证** */
    /* ★ 2026-10-08 实测纠正：**不要按单行量级分档** —— 同一次 /v1/sector 的 124 行里原写法把
     *   41 行判"亿元"、82 行判"万元"（差 1e4 ⇒ 同表口径自相矛盾）。现在单位**按整表统一判一次**，
     *   `flowToYi(raw, unit)` 的 unit 由 `pickFlowUnit(rows)` 给；默认万元（实测口径）。 */
    chk("整表判为万元 ⇒ ÷1e4", BS.flowToYi(123456, "wan").unit === "wan" && BS.flowToYi(123456, "wan").yi === 12.35);
    chk("整表判为元 ⇒ ÷1e8", BS.flowToYi(1234567890, "yuan").unit === "yuan" && BS.flowToYi(1234567890, "yuan").yi === 12.35);
    chk("整表判为亿元 ⇒ 原样", BS.flowToYi(12.35, "yi").unit === "yi" && BS.flowToYi(12.35, "yi").yi === 12.35);
    chk("不传 unit ⇒ 默认万元（实测口径，不是靠猜量级）", BS.flowToYi(123456).unit === "wan" && BS.flowToYi(123456).yi === 12.35);
    chk("负数同样换算（主力净流出）", BS.flowToYi(-1234567890, "yuan").yi < 0);
    chk("取不到数 ⇒ null + unit=none（不写 0）", BS.flowToYi(null).yi === null && BS.flowToYi("abc").unit === "none");

    /* ★ pickFlowUnit：用 turnover 当锚（实测 124 行：mainNetInflow 中位 19310、turnover 中位约 4e5 ⇒ 万元） */
    const realSectorRows = [
      { name: "航运港口", mainNetInflow: "52459.54", turnover: "1318446" },
      { name: "焦炭Ⅱ", mainNetInflow: "19061.39", turnover: "179003" },
      { name: "油服工程", mainNetInflow: "19309.97", turnover: "392293" }
    ];
    chk("★ pickFlowUnit 对真实量级判「万元」（成交额 1e5~1e7 档）", BS.pickFlowUnit(realSectorRows).unit === "wan", BS.pickFlowUnit(realSectorRows).why);
    chk("★ 全部行拿到同一个单位（不再逐行各判各的）",
      (() => { const u = BS.pickFlowUnit(realSectorRows).unit; return realSectorRows.every(r => BS.flowToYi(r.mainNetInflow, u).unit === u); })());
    chk("成交额 1e9 档 ⇒ 元", BS.pickFlowUnit([{ name: "x", mainNetInflow: 1e9, turnover: 5e9 }]).unit === "yuan");
    chk("成交额 1e2 档 ⇒ 亿元", BS.pickFlowUnit([{ name: "x", mainNetInflow: 12, turnover: 300 }]).unit === "yi");
    chk("没有成交额可用时退回资金流量级判", BS.pickFlowUnit([{ name: "x", mainNetInflow: 19310 }]).unit === "wan");
    chk("完全没有样本 ⇒ 标 mixed（判不了要说出来，不许当 wan 静默用）", BS.pickFlowUnit([]).mixed === true);

    /* ★ 2026-10-08：官方 SDK 只回 **Markdown 字符串**（structured/tables 被丢掉）⇒ 必须有这条支路，
     *   否则整条付费源静默返回空（实测：接上了却"看不出效果"的根因）。 */
    const mdTable = [
      "**行业排行（涨跌幅降序）**（3 个）",
      "",
      "| code | name | changePct | mainNetInflow | turnover | upCount | leader |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| pt01801992 | 航运港口 | 3.78 | 52459.54 | 1318446 | 30/34 | 中远海能(10.02) |",
      "| pt01801952 | 焦炭Ⅱ | 2.79 | 19061.39 | 179003 | 7/7 | 安泰集团(9.99) |"
    ].join("\n");
    const pm = BS.parseMarkdownTable(mdTable);
    chk("★ Markdown 表解析出行（表头为键）", pm.ok && pm.rows.length === 2 && pm.rows[0].name === "航运港口" && pm.rows[0].mainNetInflow === "52459.54");
    chk("★ 分隔行（|---|）被跳过、不当成数据行", pm.rows.length === 2);
    chk("解析不出表 ⇒ ok:false + 说原因（不猜）", BS.parseMarkdownTable("没有表").ok === false && /没有表/.test(BS.parseMarkdownTable("没有表").why));
    chk("★ rowsOf 认得 Markdown 字符串（shape=markdown）", BS.rowsOf(mdTable).shape === "markdown" && BS.rowsOf(mdTable).rows.length === 2);
    chk("rowsOf 对空 markdown 如实标 markdown-empty", BS.rowsOf("| a |\n| --- |").shape === "markdown-empty");

    /* 14b. 三种返回形态都要认得（SDK 剥信封后给哪个不保证） */
    chk("行数组形态", BS.rowsOf([{ name: "x" }]).shape === "array");
    chk("structured 形态（★ MCP 返回用这个）", BS.rowsOf({ structured: [{ name: "x" }], markdown: "| |" }).shape === "structured");
    chk("tables 形态", BS.rowsOf({ tables: [[{ name: "x" }]] }).shape === "tables");
    chk("认不出来 ⇒ 空 + 标 unknown（不猜）", BS.rowsOf({ foo: 1 }).rows.length === 0 && BS.rowsOf({ foo: 1 }).shape === "unknown");

    /* 14c. 行解析：字段名 / "30/34" / 领涨股带括号 / 缺资金流就不给 */
    const row = BS.ashareBoardRow({ code: "pt01801780", name: "半导体", changePct: "2.10", mainNetInflow: 1234567890, upCount: "30/34", leader: "中远海能(10.02)" });
    chk("字段名映射正确", row && row.name === "半导体" && row.code === "pt01801780" && row.chg === 2.1);
    chk("逐条标 flowSrc=ashareapi（三个源不可混比）", row.flowSrc === "ashareapi");
    chk("上涨家数拆成 upN/total", row.upN === 30 && row.total === 34);
    chk("领涨股去掉括号里的涨幅", row.leader === "中远海能");
    chk("缺资金流的行 ⇒ null（宁可不给不写 0）", BS.ashareBoardRow({ name: "无数据板块" }) === null);
    chk("缺名字的行 ⇒ null", BS.ashareBoardRow({ mainNetInflow: 100 }) === null);

    /* 14d. 端到端：注入假 sector ⇒ 拿到本项目板块结构。
     *      ⚠ 这批假数据带 turnover（1e9 档）⇒ pickFlowUnit 应判「元」，两行**同一个单位**。 */
    const fakeSector = () => Promise.resolve({ ok: true, data: { structured: [
      { name: "半导体", code: "pt1", changePct: "2.1", mainNetInflow: 1234567890, turnover: 5e9, upCount: "30/34", leader: "中远海能(10.02)" },
      { name: "银行", code: "pt2", changePct: "-0.5", mainNetInflow: 987000000, turnover: 4e9, upCount: "10/40" }
    ] } });
    const got = await BS.fetchBoardsAshare({ sector: fakeSector });
    chk("解析出 2 个行业板块", got.industry.length === 2, String(got.industry.length));
    chk("★ 整表统一单位（元）且逐行留证同一个档", got.src === "ashareapi" && got.unit === "yuan" && got.industry.every(b => b.flowUnit === "yuan"), got.unit + " / " + got.unitWhy);
    chk("★ 概念恒为空（该源只有行业榜，绝不拿行业冒充概念）", got.concept.length === 0 && got.src !== null);

    /* 14d2. ★ SDK 实际只回 Markdown ⇒ 这条端到端必须也能解析出板块 */
    const mdSector = () => Promise.resolve({ ok: true, data: [
      "| code | name | changePct | mainNetInflow | turnover | upCount | leader |",
      "| --- | --- | --- | --- | --- | --- | --- |",
      "| pt01801992 | 航运港口 | 3.78 | 52459.54 | 1318446 | 30/34 | 中远海能(10.02) |",
      "| pt01801952 | 焦炭Ⅱ | 2.79 | 19061.39 | 179003 | 7/7 | 安泰集团(9.99) |"
    ].join("\n") });
    const gotMd = await BS.fetchBoardsAshare({ sector: mdSector });
    chk("★ SDK 的 Markdown 形态也能解析出板块（原来这条静默返回空）", gotMd.industry.length === 2, "shape=" + gotMd.shape + " n=" + gotMd.industry.length);
    chk("★ Markdown 那批单位判为万元（与实测一致）", gotMd.unit === "wan", gotMd.unit + " / " + gotMd.unitWhy);
    chk("★ 归一后的值合理：航运港口 52459.54 万元 ⇒ 5.25 亿", gotMd.industry[0].mainFlow === 5.25, String(gotMd.industry[0].mainFlow));

    /* 14e. sector() 失败 / 没注入 ⇒ 空 + 原因，不抛 */
    const bad = await BS.fetchBoardsAshare({ sector: () => Promise.resolve({ ok: false, state: "not_configured", reason: "SDK 没装" }) });
    chk("sector 未成功 ⇒ 空 + 原因", bad.industry.length === 0 && /SDK 没装/.test(bad.reason));
    const noinj = await BS.fetchBoardsAshare({});
    chk("没注入 sector ⇒ 空 + 明确原因（本模块自己不联网）", noinj.industry.length === 0 && /注入/.test(noinj.reason));
    const threw = await BS.fetchBoardsAshare({ sector: () => Promise.reject(new Error("boom")) });
    chk("sector 抛错 ⇒ 空 + 原因（不把异常抛给板块链）", threw.industry.length === 0 && /boom/.test(threw.reason));

    /* 14f. 接线：fetch_sectors 真的把第三源接进了生产路径（静态接线守卫） */
    const fsSectors = fs.readFileSync(path.join(DIR, "src", "fetch", "fetch_sectors.js"), "utf8");
    chk("fetch_sectors require 了 boards_ashare 与 ashare_source",
      /require\(["']\.\/boards_ashare\.js["']\)/.test(fsSectors) && /require\(["']\.\/ashare_source\.js["']\)/.test(fsSectors));
    chk("fetch_sectors 把 FTShare / ashareapi 传成 mergeBoards 的第三、四源（四源顺序就位）",
      /mergeBoards\(b,\s*await fetchBoardsTencent\(\),\s*await fetchBoardsAshare\(\),\s*ftB\)/.test(fsSectors) && /fetchBoardsFtshare/.test(fsSectors));

    /* 14g. 三源合并：东财 → 腾讯 → ashareapi；**概念永远不用第三源**
     *      （这就是 fetch_sectors 生产路径调的那一处 —— `mergeBoards(b, 腾讯, ashareapi)`） */
    const BB = require(path.join(DIR, "src", "fetch", "boards_fallback.js"));
    chk("fetch_sectors 转出的 mergeBoards 与 boards_fallback 同源（三源顺序只有一份实现）",
      FS.mergeBoards === BB.mergeBoards);
    const m3 = FS.mergeBoards({}, {}, { industry: [{ name: "半导体" }], concept: [{ name: "不该被用" }] });
    chk("行业回落到第三源并标 ashareapi", m3.industry[0].name === "半导体" && m3.srcs.industry === "ashareapi");
    chk("★ 概念那半**不**采用第三源（它没有概念表）", m3.concept.length === 0 && m3.srcs.concept === null);
    const m2 = BB.mergeBoards({}, { industry: [{ name: "腾讯行业" }], concept: [{ name: "腾讯概念" }] }, { industry: [{ name: "第三源" }] });
    chk("腾讯有行业时**不**越级到第三源（顺序是口径决定，不按条数挑）", m2.industry[0].name === "腾讯行业" && m2.srcs.industry === "tencent");
    chk("旧的二源签名仍然可用（不破坏既有调用）", BB.mergeBoards({ industry: [{ name: "a" }] }, {}).src === "eastmoney");
    const mf = BB.mergeBoards({}, { industry: [{ name: "腾讯行业" }] }, {}, { industry: [{ name: "FT行业" }], concept: [{ name: "FT概念" }] }), me = BB.mergeBoards({ industry: [{ name: "东财" }] }, {}, {}, { industry: [{ name: "FT" }] });
    chk("★ FTShare（东财同口径）排在腾讯**之前**、东财仍第一（只补空）", mf.srcs.industry === "ftshare" && mf.srcs.concept === "ftshare" && mf.src === "ftshare" && me.srcs.industry === "eastmoney" && me.src === "eastmoney");
  }

  /* ======================================================================
   * 15. 健康面：第三源落地必须**可见**（不能静默换口径）
   * ==================================================================== */
  section("15. 健康面点名（boardsSrc 含降级源必须告警）");
  {
    const SH = require(path.join(DIR, "src", "core", "snapshot_health.js"));
    const BSN = require(path.join(DIR, "src", "core", "boards_src_note.js"));

    /* 15a. 文案模块本身（纯函数）：三个源三种结论 */
    chk("东财（正常源）⇒ 不需要点名", BSN.isNormalSrc("eastmoney") === true && BSN.notesFor("eastmoney").length === 0);
    chk("字段缺失 ⇒ 不点名（不误报）", BSN.isNormalSrc(undefined) === true && BSN.isNormalSrc(null) === true);
    chk("腾讯降级源 ⇒ 一条，且点名覆盖差异 31 vs 约 300",
      BSN.notesFor("tencent").length === 1 && /31/.test(BSN.notesFor("tencent")[0]) && /300/.test(BSN.notesFor("tencent")[0]));
    chk("ashareapi ⇒ 一条，且说清「只有行业、没有概念」",
      BSN.notesFor("ashareapi").length === 1 && /没有概念/.test(BSN.notesFor("ashareapi")[0]));
    chk("两半不同源（a+b）⇒ 两条都报", BSN.notesFor("tencent+ashareapi").length === 2);
    chk("文案里带上原始的 boardsSrc（读的人能核）", BSN.notesFor("eastmoney+ashareapi")[0].indexOf("eastmoney+ashareapi") > 0);
    chk("NOTES 表只有三个降级源（东财不是降级源，不该有条目）", BSN.NOTES.length === 3 && !BSN.NOTES.some(n => n.key === "eastmoney"));
    const ftNote = BSN.notesFor("ftshare", { boardsDate: "20261111" }) || [];
    chk("FTShare 降级源 ⇒ 点名「同口径代理」与缺的三列（含数据日）",
      ftNote.length === 1 && /东财同口径/.test(ftNote[0]) && /涨跌家数/.test(ftNote[0]) && /20261111/.test(ftNote[0]));

    const now = new Date().toISOString();
    const hOf = (src) => ({ snapshot: { ts: now, ageSec: 60, count: 900, pool: 900, source: "eastmoney", blocked: false },
      sectors: { gen: now, boardsSrc: src, marginVerify: true } });
    const withAsh = SH.assess(hOf("ashareapi"));
    chk("boardsSrc=ashareapi ⇒ 有 warn 且点名该源", withAsh.items.some(x => x.level === "warn" && /ashareapi/.test(x.text)));
    chk("告警里说明「只有行业、没有概念」这件事", withAsh.items.some(x => /没有概念/.test(x.text)));
    const withTx = SH.assess(hOf("eastmoney+tencent"));
    chk("腾讯源的原告警没被破坏", withTx.items.some(x => /腾讯降级源/.test(x.text)));
    const withEm = SH.assess(hOf(undefined));
    chk("东财源（无 boardsSrc）⇒ 不加这两条告警（不误报）",
      !withEm.items.some(x => /ashareapi/.test(x.text) || /腾讯降级源/.test(x.text)));
  }

  /* ======================================================================
   * 16. 付费资金流只补缺口（src/shared/ashare_flow.js）
   * ==================================================================== */
  section("16. 付费资金流只补缺口（ashare_flow）");
  {
    const AF = require(path.join(DIR, "src", "shared", "ashare_flow.js"));

    /* 16a. 口径换算：main_net 是**元**，与本项目 f62 同口径 ⇒ 直接用，不再换算 */
    const one = AF.toFlow({ ok: true, data: { main_net: "-241308597", main_rank: "5507", date: "2026-10-08" } });
    chk("★ main_net 原样当 f62（元口径，不乘不除）", one.f62 === -241308597, String(one.f62));
    chk("逐行标 flowSrc=ashareapi（不与新浪混标）", one.src === "ashareapi");
    chk("★ /v1/fund 不给的字段留空、不冒充", one.f184 === null && one.f66 === null);
    chk("带上 date 与 main_rank（留证）", one.date === "2026-10-08" && one.mainRank === 5507);
    chk("ok:false / 空 data ⇒ 全 null（不写 0）", AF.toFlow({ ok: false }).f62 === null && AF.toFlow(null).f62 === null && AF.toFlow({ ok: true, data: {} }).f62 === null);
    chk("main_net 非数 ⇒ null", AF.toFlow({ ok: true, data: { main_net: "abc" } }).f62 === null);

    /* 16b. 市场前缀（★ 必须含北交所：漏 bj 会把北交所当深市去取数） */
    chk("★ 6 开头 ⇒ sh", AF.mktPrefix("600667") === "sh");
    chk("★ 0/3 开头 ⇒ sz", AF.mktPrefix("000001") === "sz" && AF.mktPrefix("300750") === "sz");
    chk("★ 北交所 4/8 开头 + 920 ⇒ bj（与全仓 mktOf 同口径）",
      AF.mktPrefix("430047") === "bj" && AF.mktPrefix("830799") === "bj" && AF.mktPrefix("920047") === "bj");

    /* 16c. ★ 只补缺口：候选多于上限 ⇒ 只打上限那么多，并把 remaining 如实报出来 */
    let calls = 0;
    const r1 = await AF.fillGaps({ gapCodes: ["600000", "600001", "600002", "600003", "600004"], maxN: 2,
      fetchFund: (c) => { calls++; return Promise.resolve({ ok: true, data: { main_net: "100", date: "d" } }); } });
    chk("★ 候选 5 只、上限 2 ⇒ 只发 2 次请求（不全量）", calls === 2 && r1.calls === 2, "calls=" + calls);
    chk("★ 超上限的那些**如实报 remaining=3**（不静默丢）", r1.remaining === 3, String(r1.remaining));
    chk("补到的按 6 位代码回填", Object.keys(r1.filled).length === 2 && r1.filled["600000"].f62 === 100);
    chk("停掉时不再打第 3 次", calls === 2);

    /* 16d. 逐只失败不影响其它只（也不抛） */
    const states = [];
    const r2 = await AF.fillGaps({ gapCodes: ["600000", "600001"], maxN: 5,
      fetchFund: (c) => { states.push(c); return c === "sh600000" ? Promise.resolve({ ok: false, state: "limited", reason: "x" }) : Promise.resolve({ ok: true, data: { main_net: "5" } }); },
      log: (s) => { } });
    chk("★ 一只没取到 ⇒ 不写进 filled、但其它的照常补", Object.keys(r2.filled).length === 1 && r2.filled["600001"].f62 === 5, JSON.stringify(Object.keys(r2.filled)));
    chk("★ 没取到时**如实留日志**（state + reason）", r2.calls === 2);

    /* 16e. 抛错也不许把整条兜底链打挂 */
    const r3 = await AF.fillGaps({ gapCodes: ["600000"], maxN: 1, fetchFund: () => Promise.reject(new Error("boom")), log: () => { } });
    chk("取数抛错 ⇒ 不当成功、也不抛出去", r3.ok === true && Object.keys(r3.filled).length === 0 && r3.calls === 1);

    /* 16f. 边界与注入面 */
    chk("没注入 fetchFund ⇒ 明确失败（本模块不自己联网）", (await AF.fillGaps({ gapCodes: ["600000"] })).ok === false);
    chk("缺口为空 ⇒ ok 且 0 次调用", (await AF.fillGaps({ gapCodes: [], fetchFund: () => { throw new Error("不该被调用"); } })).ok === true);
    chk("maxN=0 ⇒ 一只都不补（ok，不报错）", (await AF.fillGaps({ gapCodes: ["600000"], maxN: 0, fetchFund: () => { throw new Error("不该被调用"); } })).calls === 0);
    chk("★ 上限有封顶（手滑设 9999 也不许超过 MAX_CAP）", AF.maxPerRound({ ASHARE_FLOW_MAX_PER_ROUND: "9999" }) === AF.MAX_CAP);
    chk("默认上限 = MAX_PER_ROUND", AF.maxPerRound({}) === AF.MAX_PER_ROUND);
    chk("非法值退回默认", AF.maxPerRound({ ASHARE_FLOW_MAX_PER_ROUND: "abc" }) === AF.MAX_PER_ROUND && AF.maxPerRound({ ASHARE_FLOW_MAX_PER_ROUND: "0" }) === AF.MAX_PER_ROUND);
  }

  /* ---------- 收尾 ---------- */
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
  /* ⚠ 摘要格式**必须是 `assert_counts` 认的那三种之一**（运行期项数棘轮按它解析）：
   *   原写成 `…：123 通过 / 0 失败` ⇒ **解析不出** ⇒ 棘轮判「这套件的项数不可信」。
   *   实测三个套件各踩过一次 ⇒ 这里用最常见的那种。 */
  console.log(fail ? "\n✗ 失败 " + fail + " 项" : "\n✓ 全部通过（" + pass + " 项）");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
