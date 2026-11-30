/* =============================================================================
 * test_ulist_fallback.js — `/api/ulist` 降级路径（含付费资金流**只补缺口**）的离线契约
 *
 * 从 `server.js` 搬出 `ulistFallback`（2026-10-08）+ 接上付费第二兜底源之后补的守卫。
 * 全程**注入假 fetchUrl / 假 sinaRows / 假 fetchFund**，零网络。
 *
 * 重点钉死的四件事：
 *   ① `flowSrc` 逐行诚实：新浪那份标 sina、**付费补的那份必须标 ashareapi**（两者口径差约 2%）
 *   ② **只补缺口**：新浪回了的不许再问付费；新浪没回的才补；上限那一层另测
 *   ③ 付费那层**任何失败都不许影响**已拿到的报价与新浪结果（降级链是一层套一层）
 *   ④ `secids` 退化输入不许打挂进程（历史上 `split(".")[1]` 是 undefined ⇒ 抛错打挂，实测复现过）
 * ==========================================================================*/
"use strict";

const path = require("path");
const DIR = path.join(__dirname, "..");
const P = (...a) => path.join(DIR, ...a);

const UF = require(P("src", "server", "ulist_fallback.js"));
const MO = require(P("src", "shared", "market_of.js"));

let pass = 0, fail = 0;
function section(t) { console.log("\n=== " + t + " ==="); }
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
/* 假响应对象：把 writeHead/end 收集起来，断言状态码与报文 */
function fakeRes() {
  const r = { code: null, body: null, heads: null };
  r.writeHead = (c, h) => { r.code = c; r.heads = h || null; };
  r.end = (b) => { r.body = b; };
  const json = () => { try { return JSON.parse(r.body); } catch (e) { return null; } };
  return { r, json: json };
}
const ok = (extra) => Object.assign({ status: 200, buf: Buffer.from(extra || "", "latin1") });

(async () => {

  /* ==================================================================== */
  section("1. 市场前缀唯一实现（market_of）");
  {
    chk("★ 6 开头 ⇒ sh", MO.prefixOf("600667") === "sh");
    chk("0/3 开头 ⇒ sz", MO.prefixOf("000001") === "sz" && MO.prefixOf("300750") === "sz");
    chk("★ 北交所 4/8/920 ⇒ bj", MO.prefixOf("430047") === "bj" && MO.prefixOf("830799") === "bj" && MO.prefixOf("920047") === "bj");
    chk("symbolOf = 前缀 + 原码", MO.symbolOf("600667") === "sh600667" && MO.symbolOf("920047") === "bj920047");
    chk("空/undefined 不抛（退回 sz）", MO.prefixOf(null) === "sz" && MO.prefixOf(undefined) === "sz");

    /* ★ 本仓踩过的真缺陷：`history_backfill.js` 那两处漏了北证 ⇒ 把北交所当深市取数。
     *   守卫：全仓**不许**再出现内联的 `startsWith("6") ? "sh" : "sz"` 这种少一档的写法。 */
    const fsx = require("fs");
    const guarded = ["server.js", "src/server/snapshot_core.js", "src/server/history_backfill.js",
      "src/fetch/bars_fetch.js", "src/fetch/cyq_fetch.js", "src/fetch/character_fetch.js"];
    const inline = guarded.filter(f => /const mktOf = c =>/.test(fsx.readFileSync(P(f), "utf8")));
    chk("★ 六个调用点都不再内联 mktOf（全部走唯一实现）", inline.length === 0, inline.join(", ") || "0 处内联");
    const short = guarded.filter(f => /(startsWith\("6"\)|\[0\]\s*===\s*"6")\s*\?\s*"sh"\s*:\s*"sz"/.test(fsx.readFileSync(P(f), "utf8")));
    chk("★ 全仓无「漏北证」的两档写法（history_backfill 就是被它害的）", short.length === 0, short.join(", ") || "0 处");
  }

  /* ==================================================================== */
  section("2. 纯函数：secids / 腾讯报价 / diff 条目");
  {
    chk("secids 正常解析", JSON.stringify(UF.codesOf("1.600000,0.000001")) === '["600000","000001"]');
    chk("★ 没点号的 secids 被剔除（历史事故：undefined 抛错打挂进程）", JSON.stringify(UF.codesOf("123456")) === "[]");
    chk("非 6 位数字被剔除", JSON.stringify(UF.codesOf("1.60000,1.abc,1.6000000")) === "[]");
    chk("空串/空值 ⇒ 空数组", UF.codesOf("").length === 0 && UF.codesOf(null).length === 0);

    const q = UF.parseTencentQuotes('v_sh600000="1~浦发银行~9.9~";v_sz000001="1~平安银行~11.1~";');
    chk("腾讯报价解析出两只", Object.keys(q).length === 2 && q["600000"][1] === "浦发银行");
    chk("乱码/空正文 ⇒ 空表不抛", Object.keys(UF.parseTencentQuotes("garbage")).length === 0 && Object.keys(UF.parseTencentQuotes(null)).length === 0);

    const f = ["", "", "", "9.90", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "0.5", "9.80", "9.70", "", "", "1234", "5678", "1.2", "1.3", "", "", "", "", "12.5", "13.5"];
    const e = UF.makeDiffEntry("600000", f, -100, 5, -50);
    chk("有报价 ⇒ 带出 f2/f12/f62", e.f2 === 9.9 && e.f12 === "600000" && e.f62 === -100);
    chk("★ 默认来源标 sina", e.flowSrc === "sina");
    chk("★ 显式传 ashareapi 时必须改标（否则与新浪口径混列）", UF.makeDiffEntry("600000", f, -100, null, null, "ashareapi").flowSrc === "ashareapi");
    chk("没有 f62 ⇒ flowSrc 为 null（不给来源硬说）", UF.makeDiffEntry("600000", f, null, null, null).flowSrc === null);
    chk("没有报价 ⇒ 只有 f12（不编造行情）", JSON.stringify(UF.makeDiffEntry("600000", null, 1, 2, 3)) === '{"f12":"600000"}');
  }

  /* ==================================================================== */
  section("3. 端到端：新浪有值 ⇒ 走新浪，且**不问付费**");
  {
    /* ⚠ 夹具必须给够字段：真实腾讯报价 `f2` 取的是 **f[3]**（现价）——只写 3 段会取到空串 ⇒ f2=null */
    const tq = (nm, px) => "v_sh600000=\"" + ["1", nm, "600000", px, "0", "0", "0"].join("~") + "~\"";
    const ten = tq("浦发", "9.90") + tq("平安", "11.10").replace("sh600000", "sz000001");
    let askedFund = 0;
    const { r, json } = fakeRes();
    await new Promise(done => {
      UF.serve(r, "1.600000,0.000001", {
        fetchUrl: () => Promise.resolve(ok(ten)),
        sinaRows: () => Promise.resolve([{ netamount: "-100", ratioamount: "0.05", r0_net: "-50" }]),
        ashareFundFetch: () => { askedFund++; return Promise.resolve({ ok: true, data: { main_net: "1" } }); },
        log: () => { }
      });
      setTimeout(done, 60);
    });
    const j = json();
    chk("HTTP 200 且 rc=0", r.code === 200 && j && j.rc === 0);
    chk("两行都回来了", j && j.data.total === 2 && j.data.diff.length === 2);
    chk("★ 新浪有值 ⇒ 逐行 flowSrc=sina", j.data.diff.every(x => x.flowSrc === "sina"), JSON.stringify(j.data.diff.map(x => x.flowSrc)));
    chk("★ 没有缺口 ⇒ **一次付费请求都不发**（只补缺口）", askedFund === 0, "askedFund=" + askedFund);
  }

  /* ==================================================================== */
  section("4. ★ 只补缺口：新浪没回的那只才问付费，并改标 ashareapi");
  {
    const ten = 'v_sh600000="' + ["1", "浦发", "600000", "9.90", "0", "0", "0"].join("~") + '~";'
      + 'v_sz000001="' + ["1", "平安", "000001", "11.10", "0", "0", "0"].join("~") + '~";';
    const asked = [];
    const { r, json } = fakeRes();
    await new Promise(done => {
      UF.serve(r, "1.600000,0.000001", {
        fetchUrl: () => Promise.resolve(ok(ten)),
        /* 600000 有值，000001 空 ⇒ 缺口只有 000001 */
        sinaRows: (sym) => Promise.resolve(/600000$/.test(sym) ? [{ netamount: "-100", ratioamount: "0.05", r0_net: "-50" }] : []),
        ashareFundFetch: (sym) => { asked.push(sym); return Promise.resolve({ ok: true, data: { main_net: "-241308597", main_rank: "5507", date: "2026-10-08" } }); },
        log: () => { }
      });
      setTimeout(done, 60);
    });
    const j = json(), by = {};
    (j.data.diff || []).forEach(x => by[x.f12] = x);
    chk("★ 只对新浪空的那只发请求（1 次）", asked.length === 1 && asked[0] === "sz000001", JSON.stringify(asked));
    chk("★ 补到的行标 ashareapi", by["000001"] && by["000001"].flowSrc === "ashareapi", by["000001"] && by["000001"].flowSrc);
    chk("★ 新浪那行仍标 sina（不被动过）", by["600000"] && by["600000"].flowSrc === "sina");
    chk("★★ 付费值原样落 f62（元口径，不换算）", by["000001"] && by["000001"].f62 === -241308597, String(by["000001"] && by["000001"].f62));
    chk("★ 付费不给的 f184/f66 留 null（不冒充）", by["000001"] && by["000001"].f184 === null && by["000001"].f66 === null);
    chk("报价仍在（补资金流不动行情）", by["000001"] && by["000001"].f2 === 11.1);
  }

  /* ==================================================================== */
  section("5. 降级链的每一层失败都不许打挂外层");
  {
    /** 跑一次并等它写完 */
    const run = (dep, secids, ms) => new Promise(done => {
      const { r, json } = fakeRes();
      UF.serve(r, secids || "1.600000", dep);
      setTimeout(() => done({ r, json: json() }), ms == null ? 60 : ms);
    });

    /* ⚠ 这一格故意给**匹配不上的报价正文**：此时 `makeDiffEntry` 走 `if (!f)` 分支，只回 `{f12}`。
     *   ⇒ 它证明的是"新浪整条抛错不会把请求变成 502"，**不是** flowSrc 的值（那种行本来没有行情/口径可言）。 */
    const a = await run({ fetchUrl: () => Promise.resolve(ok("x")), sinaRows: () => Promise.reject(new Error("sina down")) });
    chk("★ 新浪整条抛错 ⇒ 仍回 200、且该行**没有资金流口径**（不 502）", a.r.code === 200 && a.json.data.diff[0].f12 === "600000" && a.json.data.diff[0].f62 == null && (a.json.data.diff[0].flowSrc == null), "code=" + a.r.code + " flowSrc=" + String(a.json.data.diff[0].flowSrc));

    let fundCalls = 0;
    const b = await run({
      fetchUrl: () => Promise.resolve(ok('v_sh600000="1~x~9.9~";')),
      sinaRows: () => Promise.resolve([]),
      ashareFundFetch: () => { fundCalls++; return Promise.reject(new Error("paid down")); }
    });
    chk("★ 付费那层抛错 ⇒ 仍回 200、新浪结果保留", b.r.code === 200 && fundCalls === 1, "code=" + b.r.code + " calls=" + fundCalls);

    const c = await run({ fetchUrl: () => Promise.resolve({ status: 500, buf: Buffer.from("") }), sinaRows: () => Promise.resolve([]) });
    chk("腾讯报价非 200 ⇒ 502 + 原因（这一层是硬失败）", c.r.code === 502 && /tencent quote fail 500/.test(String(c.json && c.json.error)), String(c.json && c.json.error));

    const d = await run({ fetchUrl: () => Promise.reject(new Error("net")), sinaRows: () => Promise.resolve([]) });
    chk("腾讯报价抛错 ⇒ 502", d.r.code === 502);

    const e = await run({ fetchUrl: () => Promise.resolve(ok("")), sinaRows: () => Promise.resolve([]) }, "123456");
    chk("★ secids 全部不合法 ⇒ 400（不许算成 0 只成功）", e.r.code === 400 && /bad secids/.test(String(e.json && e.json.error)), "code=" + e.r.code);

    const f2 = await run({}, "1.600000");
    chk("★ 没注入依赖 ⇒ 500 明说（本模块自己不发请求）", f2.r.code === 500 && /注入/.test(String(f2.json && f2.json.error)));

    /* ASHARE_FLOW_OFF=1 时整体跳过付费层（运维开关） */
    const oldOff = process.env.ASHARE_FLOW_OFF;
    process.env.ASHARE_FLOW_OFF = "1";
    let offCalls = 0;
    const g = await run({
      fetchUrl: () => Promise.resolve(ok('v_sh600000="1~x~9.9~";')),
      sinaRows: () => Promise.resolve([]),
      ashareFundFetch: () => { offCalls++; return Promise.resolve({ ok: true, data: { main_net: "1" } }); }
    });
    if (oldOff === undefined) delete process.env.ASHARE_FLOW_OFF; else process.env.ASHARE_FLOW_OFF = oldOff;
    chk("★ ASHARE_FLOW_OFF=1 ⇒ 跳过付费层（运维开关真的生效）", offCalls === 0 && g.r.code === 200, "offCalls=" + offCalls);
  }

  /* ==================================================================== */
  section("6. 接线守卫：server.js 真的走这条唯一实现");
  {
    const fsx = require("fs");
    const srv = fsx.readFileSync(P("server.js"), "utf8");
    chk("server.js require 了 ulist_fallback", /require\("\.\/src\/server\/ulist_fallback\.js"\)/.test(srv));
    chk("★ server.js 的 ulistFallback 已改为薄调用（不再内联实现）", /ULIST_FALLBACK\.serve\(res,\s*secids/.test(srv) && !/const qmap = \{\}/.test(srv));
    chk("★ 付费取数口是惰性的（顶层不硬依赖可选 SDK）", /function ashareFundFetch\(\)/.test(srv) && /A\.available\(\)\.ok/.test(srv));
    chk("server.js 的市场前缀也走唯一实现", /require\("\.\/src\/shared\/market_of\.js"\)\.prefixOf/.test(srv));
  }

  section("7. ★ 2026-12-01：付费缺的 f9/f20/f21 —— 东财同响应优先、快照兜底、不覆盖已有值");
  { const QM = require(P("src", "server", "quote_meta.js")), rows = { a: { f9: null, f20: null, f21: null }, b: { f9: 7, f20: null, f21: null } }, meta = { pe: { a: 11, b: 99 }, mcap: { a: 1e9, b: 2e9 }, fcap: { a: 9e8 } }; const r1 = QM.blend(rows, ["a", "b"], { a: { f9: 22, f20: 3e9, f21: 2e9 } }, null), r2 = QM.blend(rows, ["a", "b"], {}, meta);
    chk("东财优先 + 已有值不覆盖", r1.src === "eastmoney" && rows.a.f9 === 22 && rows.b.f9 === 7 && r1.pe === 2 && r1.mcap === 1);
    chk("快照兜底（东财没给 ⇒ meta，src=snapshot）；两源都无 ⇒ null 且留空", r2.src === "snapshot" && rows.b.f20 === 2e9 && rows.a.f21 === 2e9 && QM.blend({ z: { f9: null } }, ["z"], {}, { pe: {} }).src === null); }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
