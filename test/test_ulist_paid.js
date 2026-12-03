/* =============================================================================
 * test_ulist_paid.js — `/api/ulist` 付费行情**主源**的离线契约（P2）
 *
 * 钉死四件事：
 *   ① **默认关**（`ASHARE_QUOTE_PRIMARY=1` 才开）—— 活行情路径的改动必须能秒切回去
 *   ② **切主源不许丢资金流** —— 付费 `/v1/quote` 没有 `f62`，所以必须同时拿东财那一份；
 *      东财没拿到时要**如实标注**降级（`data.flowSrc=null`），不许假装有
 *   ③ **付费失败绝不放大故障** —— 返回 false，调用方走既有腾讯/新浪链路
 *   ④ 带 TTL 缓存（默认 5 分钟，用户拍板）—— 客户端 15 秒轮询不烧配额
 * 全程注入假依赖，零网络。`ULIST_PAID` 绝不自己 require SDK（那条口径与 ashare_source 一致）。
 * ==========================================================================*/
"use strict";

const path = require("path");
const DIR = path.join(__dirname, "..");
const P = (...a) => path.join(DIR, ...a);

const UP = require(P("src", "server", "ulist_paid.js"));

let pass = 0, fail = 0;
function section(t) { console.log("\n=== " + t + " ==="); }
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
const fakeRes = () => {
  const r = { code: null, body: null, headersSent: false, writableEnded: false };
  r.writeHead = (c) => { r.code = c; r.headersSent = true; };
  r.end = (b) => { r.body = b; r.writableEnded = true; };
  r.json = () => JSON.parse(r.body || "{}");
  return r;
};
const paidRowsOf = (codes, opt) => {
  const o = opt || {}, out = {};
  codes.forEach(c => { out[c] = UP.rowOf({ code: c, price: o.price == null ? 10 : o.price, volumeHand: 100, amountYuan: 1e8, turnover: 1 }); });
  return out;
};
/** 假付费取数口：按"请求里有哪些代码"回一份 rowOf 形状 */
const fakePaid = (opt) => {
  const o = opt || {};
  let calls = 0;
  return {
    calls: () => calls,
    fn: (csv) => {
      calls++;
      if (o.fail) return Promise.resolve({ ok: false, state: "limited" });
      const syms = csv.split(",");
      const keep = o.drop ? syms.slice(0, Math.max(0, syms.length - o.drop)) : syms;
      const rows = [];
      keep.forEach(s => { for (let i = 0; i < 2; i++) rows.push({ symbol: s, date: i === 0 ? "2026-10-08" : "2026-09-30", open: "10", last: i === 0 ? String(o.price == null ? 10 : o.price) : "9", high: "10", low: "9", volume: "10000", amount: "100000000", turnover: "1" }); });
      return Promise.resolve({ ok: true, state: "ok", data: rows });
    }
  };
};

(async () => {

  /* ==================================================================== */
  section("1. 开关与 TTL（默认关；5 分钟）");
  {
    chk("★ 未设环境变量 ⇒ **默认关**（活行情路径不许被悄悄切走）", UP.enabled({}) === false && UP.enabled({ ASHARE_QUOTE_PRIMARY: "" }) === false);
    chk("★ 显式 =1 才开", UP.enabled({ ASHARE_QUOTE_PRIMARY: "1" }) === true);
    chk("别的值不算开（只认 '1'）", UP.enabled({ ASHARE_QUOTE_PRIMARY: "true" }) === false && UP.enabled({ ASHARE_QUOTE_PRIMARY: "yes" }) === false);
    chk("★ 默认 TTL = 5 分钟（用户拍板）", UP.ttlOf({}) === 5 * 60 * 1000 && UP.DEFAULT_TTL_MS === 300000);
    chk("TTL 可覆盖 / 坏值退回默认", UP.ttlOf({ ASHARE_QUOTE_TTL_MS: "1000" }) === 1000 && UP.ttlOf({ ASHARE_QUOTE_TTL_MS: "abc" }) === 300000);
  }

  /* ==================================================================== */
  section("2. 纯函数：东财 diff 索引 + 合并（资金流不许被行情盖掉）");
  {
    const idx = UP.indexByCode([{ f12: "600000", f62: -100 }, { f12: "000001", f62: 200 }, null, { f62: 1 }]);
    chk("★ 按 f12 建索引，**丢掉没有 f12 的**（不许拿垃圾建键）", Object.keys(idx).length === 2 && idx["600000"].f62 === -100);

    const paid = paidRowsOf(["600000", "000001"], { price: 16.55 });
    const flow = { "600000": { f62: -241308597, f184: -5.1, f66: -1e8, flowSrc: null } };
    const m = UP.mergePrices(paid, flow);
    chk("★ 行情用**付费**的（价 16.55）", m["600000"].f2 === 16.55 && m["000001"].f2 === 16.55);
    chk("★ 资金流用**东财**的（付费没有 f62）", m["600000"].f62 === -241308597 && m["600000"].f184 === -5.1 && m["600000"].f66 === -1e8);
    chk("缺资金流的那只 ⇒ f62 仍为 null（不编 0）", m["000001"].f62 == null);
    chk("东财那条路给的 f2 **不许**把付费行情盖回去", (() => {
      const mm = UP.mergePrices(paid, { "600000": { f2: 999, f62: 5 } });
      return mm["600000"].f2 === 16.55 && mm["600000"].f62 === 5;
    })());
    chk("flowRows 为空也不炸（整份 null/undefined 都行）", Object.keys(UP.mergePrices(paid, null)).length === 2 && Object.keys(UP.mergePrices(paid, {})).length === 2);
  }

  /* ==================================================================== */
  section("3. ★ 切主源：行情来自付费、资金流来自东财（**两边都在**）");
  {
    UP._resetCache();
    const fp = fakePaid({ price: 16.55 });
    const r = fakeRes();
    const ok = await UP.serve(r, "1.600000,0.000001", {
      fetchPaidQuote: fp.fn,
      fetchFlow: (sec, cb) => cb([{ f12: "600000", f62: -241308597, f184: -5.1, f66: -1e8 }, { f12: "000001", f62: 12345 }]),
      log: () => { }
    });
    const j = r.json();
    chk("★ 服务成功（返回 true）", ok === true && r.code === 200);
    chk("★ 行情是付费的（16.55）", j.data.diff.every(d => d.f2 === 16.55), "f2=" + j.data.diff.map(d => d.f2).join(","));
    chk("★ **资金流没丢**（东财 f62 在）", j.data.diff.find(d => d.f12 === "600000").f62 === -241308597 && j.data.diff.find(d => d.f12 === "000001").f62 === 12345);
    chk("★ 响应标了两种口径（priceSrc=ashareapi / flowSrc=eastmoney）", j.data.priceSrc === "ashareapi" && j.data.flowSrc === "eastmoney");
    chk("行数与请求一致（2 只）", j.data.diff.length === 2 && j.data.total === 2);
    chk("契约与东财那条路同形（rc/data/diff + f12/f2/f62）", j.rc === 0 && Array.isArray(j.data.diff) && j.data.diff[0].f12 === "600000");
    /* ★ 2026-12-01：缓存按**代码集**判命中（旧实现只看时间 ⇒ 请求 B 组会拿 A 组冒充；真机实测 2 只请求回 3 行） */
    UP._resetCache(); const fp2 = fakePaid({ price: 16.55 }), flow2 = (s, cb) => cb([]);
    await UP.serve(fakeRes(), "1.600000", { fetchPaidQuote: fp2.fn, fetchFlow: flow2, log: () => { } });
    const r2 = fakeRes(); await UP.serve(r2, "1.600001", { fetchPaidQuote: fp2.fn, fetchFlow: flow2, log: () => { } }); const j2 = r2.json();
    chk("★ 换一组代码 ⇒ 必须重取（cache.price=false）、只回请求的那只、付费被调 2 次", j2.data.cache.price === false && j2.data.diff.length === 1 && j2.data.diff[0].f12 === "600001" && fp2.calls() === 2, "diff=" + j2.data.diff.map(d => d.f12).join(",") + " calls=" + fp2.calls());
  }

  /* ==================================================================== */
  section("4. ★ 东财资金流没拿到 ⇒ 如实降级（不假装有）");
  {
    UP._resetCache();
    const r = fakeRes();
    const logs = [];
    const ok = await UP.serve(r, "1.600000", {
      fetchPaidQuote: fakePaid({ price: 16.55 }).fn,
      fetchFlow: (sec, cb) => cb(null),                 /* 东财失败 */
      log: s => logs.push(s)
    });
    const j = r.json();
    chk("行情仍给（付费那份是好的）", ok === true && j.data.diff[0].f2 === 16.55);
    chk("★ 资金流为 null（**不编 0、不假装**）", j.data.diff[0].f62 == null && j.data.diff[0].flowSrc == null);
    chk("★ 降级被**打印**出来（静默降级等于没有）", logs.some(s => /东财资金流缺/.test(s)), logs.join(" | ").slice(0, 120));
    chk("★ flowSrc 标 null（与 priceSrc 分开，人看面能分辨）", j.data.flowSrc === null && j.data.priceSrc === "ashareapi");
  }

  /* ==================================================================== */
  section("5. ★ 付费失败 ⇒ 返回 false，调用方走既有链路（不放大故障）");
  {
    UP._resetCache();
    const r = fakeRes();
    const ok = await UP.serve(r, "1.600000", { fetchPaidQuote: fakePaid({ fail: true }).fn, fetchFlow: (s, cb) => cb([]), log: () => { } });
    chk("★ ok:false ⇒ 返回 false 且**没写响应**", ok === false && r.headersSent === false && r.body === null);
    UP._resetCache();
    chk("没注入 fetchPaidQuote ⇒ 也是 false（本模块不自己联网）", (await UP.serve(fakeRes(), "1.600000", { fetchFlow: (s, cb) => cb([]) })) === false);
    UP._resetCache();
    chk("★ 付费**只回了一部分** ⇒ 不当主源（宁可整份退回，也不service半份）",
      (await UP.serve(fakeRes(), "1.600000,0.000001,1.600002", { fetchPaidQuote: fakePaid({ drop: 1 }).fn, fetchFlow: (s, cb) => cb([]), log: () => { } })) === false);
  }

  /* ==================================================================== */
  section("5b. ★ 东财挂 ⇒ 第三层新浪补回（实测本机东财限流，这层是必需的）");
  {
    UP._resetCache();
    const r = fakeRes();
    const logs = [];
    const asked = [];
    const ok = await UP.serve(r, "1.600000,0.000001", {
      fetchPaidQuote: fakePaid({ price: 16.55 }).fn,
      fetchFlow: (s, cb) => cb(null),                              /* 东财整条失败 */
      sinaRows: (sym) => { asked.push(sym); return Promise.resolve([{ netamount: "-1000", ratioamount: "0.05", r0_net: "-200" }]); },
      log: s => logs.push(s)
    });
    const j = r.json();
    chk("★ 行情仍是付费的", ok === true && j.data.diff.every(d => d.f2 === 16.55));
    chk("★ 资金流被新浪补回（f62=-1000）", j.data.diff.every(d => d.f62 === -1000), "f62=" + j.data.diff.map(d => d.f62).join(","));
    chk("★ ratioamount 0.05 ⇒ f184 = 5（%）—— 与既有降级链同一口径", j.data.diff[0].f184 === 5);
    chk("★ 逐行标 flowSrc=sina（不是假装东财）", j.data.diff.every(d => d.flowSrc === "sina"));
    chk("★ 按 symbol 问新浪（带市场前缀）", asked.length === 2 && asked.indexOf("sh600000") >= 0 && asked.indexOf("sz000001") >= 0, asked.join(","));
    chk("★ 新浪补回这件事被打印（静默降级等于没有）", logs.some(s => /新浪补回 2\/2/.test(s)), "logs=" + logs.length);
    chk("响应级 flowSrc 标 sina（东财那份没有、新浪补上了）", j.data.flowSrc === "sina" && j.data.priceSrc === "ashareapi");
    UP._resetCache();
  }
  {
    /* 东财只回一半 ⇒ 缺的那些才问新浪 */
    UP._resetCache();
    const r = fakeRes();
    const asked = [];
    await UP.serve(r, "1.600000,0.000001", {
      fetchPaidQuote: fakePaid({ price: 10 }).fn,
      fetchFlow: (s, cb) => cb([{ f12: "600000", f62: -241308597 }]),
      sinaRows: (sym) => { asked.push(sym); return Promise.resolve([{ netamount: "-7", ratioamount: "0.01", r0_net: "-1" }]); },
      log: () => { }
    });
    const j = r.json();
    chk("★ 东财给了的那只**不动**（f62 保持东财值）", j.data.diff.find(d => d.f12 === "600000").f62 === -241308597);
    chk("★ 只对缺的那只问新浪（1 次，不是 2 次）", asked.length === 1 && asked[0] === "sz000001", asked.join(","));
    chk("补的那只标 sina、东财那只不标", j.data.diff.find(d => d.f12 === "000001").flowSrc === "sina" && j.data.diff.find(d => d.f12 === "600000").flowSrc == null);
    UP._resetCache();
  }
  {
    /* 新浪也挂 ⇒ 如实留空 */
    UP._resetCache();
    const r = fakeRes();
    const ok = await UP.serve(r, "1.600000", {
      fetchPaidQuote: fakePaid({ price: 16.55 }).fn,
      fetchFlow: (s, cb) => cb(null),
      sinaRows: () => Promise.reject(new Error("sina down")),
      log: () => { }
    });
    const j = r.json();
    chk("★ 三层全挂 ⇒ 行情照给、资金流**如实留空**（不编 0、不抛）", ok === true && j.data.diff[0].f2 === 16.55 && j.data.diff[0].f62 == null && j.data.diff[0].flowSrc == null);
    UP._resetCache();
  }

  /* ==================================================================== */
  section("6. ★ TTL 缓存：15 秒轮询不烧配额");
  {
    UP._resetCache();
    const fp = fakePaid({ price: 10 });
    const dep = { fetchPaidQuote: fp.fn, fetchFlow: (s, cb) => cb([{ f12: "600000", f62: 1 }]), log: () => { } };
    const r1 = fakeRes(); await UP.serve(r1, "1.600000", dep);
    const afterFirst = fp.calls();
    const r2 = fakeRes(); await UP.serve(r2, "1.600000", dep);
    const r3 = fakeRes(); await UP.serve(r3, "1.600000", dep);
    chk("★ 首轮真取一次", afterFirst === 1, "calls=" + afterFirst);
    chk("★ 后续两轮**命中缓存、0 次付费调用**", fp.calls() === 1, "calls=" + fp.calls());
    chk("缓存轮的结果与首轮一致（不是空壳）", r3.json().data.diff[0].f2 === r1.json().data.diff[0].f2);
    /* force 绕过缓存 */
    const r4 = fakeRes(); await UP.serve(r4, "1.600000", Object.assign({ force: true }, dep));
    chk("force=true 能绕过缓存（运维/自检用）", fp.calls() === 2, "calls=" + fp.calls());
    UP._resetCache();
  }

  /* ==================================================================== */
  section("6b. ★ 资金流也要缓存（否则 15 秒轮询 = 每 15 秒打一次东财）");
  {
    UP._resetCache();
    let flowCalls = 0, sinaCalls = 0;
    const dep = {
      fetchPaidQuote: fakePaid({ price: 10 }).fn,
      fetchFlow: (s, cb) => { flowCalls++; cb([{ f12: "600000", f62: -1 }]); },
      sinaRows: () => { sinaCalls++; return Promise.resolve([{ netamount: "-7", ratioamount: "0.01", r0_net: "-1" }]); },
      log: () => { }
    };
    const r1 = fakeRes(); await UP.serve(r1, "1.600000", dep);
    const r2 = fakeRes(); await UP.serve(r2, "1.600000", dep);
    const r3 = fakeRes(); await UP.serve(r3, "1.600000", dep);
    chk("★ 东财资金流只真取一次（后续命中缓存）", flowCalls === 1, "flowCalls=" + flowCalls);
    chk("★ 资金流仍逐只在（缓存的那份照样合并进去）", r3.json().data.diff[0].f62 === -1);
    chk("★ 缓存轮**不去问新浪**（没缺口）", sinaCalls === 0, "sinaCalls=" + sinaCalls);
    chk("★ 响应如实报缓存命中（运维/配额归因用）", r1.json().data.cache.price === false && r3.json().data.cache.price === true && r3.json().data.cache.flow === true,
      JSON.stringify(r3.json().data.cache));
    UP._resetCache();
  }
  {
    /* 东财失败 ⇒ **不写 flow 缓存**，下一轮要再试东财（否则会被一次的失败锁 5 分钟） */
    UP._resetCache();
    let flowCalls = 0;
    const mk = () => ({ fetchPaidQuote: fakePaid({ price: 10 }).fn, fetchFlow: (s, cb) => { flowCalls++; cb(null); }, sinaRows: () => Promise.resolve([{ netamount: "-7", ratioamount: "0.01", r0_net: "-1" }]), log: () => { } });
    await UP.serve(fakeRes(), "1.600000", mk());
    await UP.serve(fakeRes(), "1.600000", mk());
    chk("★ 东财失败**不缓存** ⇒ 下一轮还会再试它（不会被一次失败锁死）", flowCalls === 2, "flowCalls=" + flowCalls);
    UP._resetCache();
  }

  /* ==================================================================== */
  section("7. 接线：server.js 与开关纪律");
  {
    const fs = require("fs");
    const sv = fs.readFileSync(P("server.js"), "utf8");
    const upSrc = fs.readFileSync(P("src", "server", "ulist_paid.js"), "utf8");
    chk("★ server.js 有付费主源分支（且判在既有降级分支**之前**）",
      /ULIST_PAID\.enabled\(\)\)\s*\{\s*ulistPaid\(res, secids[^;]*\); return; \}/.test(sv) &&   /* ★ 2026-12-03：允许第三个参数（竞价页 ttl 透传） */
      sv.indexOf("ULIST_PAID.enabled()") < sv.indexOf("ulistCooling()"));
    chk("★ 主源失败会落回既有链路（ulistFallback）", /ULIST_PAID\.serve\([\s\S]{0,1400}?if \(!served && !res\.headersSent\) ulistFallback\(res, secids\)/.test(sv));
    chk("★ 惰性取数口（顶层不许 require 可选 SDK，否则成硬依赖）",
      /function ashareQuoteFetch\(\)/.test(sv) && /ashare_source\.js"\)/.test(sv) && /A\.available\(\)\.ok/.test(sv));
    chk("★ 东财字段串**唯一一份**（不许主源再抄一遍）",
      (sv.match(/f2,f3,f4,f5,f6,f7,f8,f9,f12,f14,f15,f16,f17,f18,f20,f21,f25,f62,f66,f69,f72,f75,f78,f81,f84,f87,f184/g) || []).length === 1 &&
      /const fields = ULIST_EM_FIELDS;/.test(sv));
    chk("★ ulist_paid 自己不 require SDK（只 require 批量取数模块 + 行组装）",
      !/ashare_source/.test(upSrc) && /require\("\.\.\/fetch\/ashare_quote\.js"\)/.test(upSrc));
    chk("★ 降级路径注入 paidEnabled:false（不重复问一次付费）", /paidEnabled: false/.test(sv));
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
