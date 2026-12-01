/* =============================================================================
 * test_ashare_quote.js — 付费 `/v1/quote` 批量取数的离线契约（P1）
 *
 * 钉死四件事（都是实测踩过的）：
 *   ① **分块是正确性要求**：975 只一次塞进去**只回 966 只**（静默丢 9）⇒ 必须分块 + 断言到齐
 *   ② **丢了要单只重试**，仍丢则**如实报 `lost`**（绝不假装齐全）
 *   ③ **单位**：`volume` 是股 ⇒ /100 手；`amount` 是元 ⇒ 与 `f6` 同口径直接用
 *   ④ **行形状**与 `/api/ulist` 契约一致（走 `ulist_row` 唯一实现），资金流**留空**等东财/新浪补
 * 全程注入假 `fetchQuote`，零网络。
 * ==========================================================================*/
"use strict";

const path = require("path");
const DIR = path.join(__dirname, "..");
const P = (...a) => path.join(DIR, ...a);

const AQ = require(P("src", "fetch", "ashare_quote.js"));
const ROW = require(P("src", "shared", "ulist_row.js"));

let pass = 0, fail = 0;
function section(t) { console.log("\n=== " + t + " ==="); }
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}

/** 造一只的 30 行（降序，[0] 最新）—— 与上游形状一致 */
function barsOf(sym, last, prev, o) {
  const x = o || {};
  const out = [];
  out.push({ symbol: sym, date: x.date || "2026-10-08", open: String(x.open || last), last: String(last), high: String(x.high || last), low: String(x.low || last), volume: String(x.volume == null ? 1060200 : x.volume), amount: String(x.amount == null ? 1793610494 : x.amount), turnover: String(x.turnover == null ? 5.07 : x.turnover) });
  for (let i = 1; i < 30; i++) {
    out.push({ symbol: sym, date: "2026-09-" + String(30 - i).padStart(2, "0"), open: "1", last: String(prev != null ? prev : last), high: "1", low: "1", volume: "1", amount: "1", turnover: "0" });
  }
  return out;
}

(async () => {

  /* ==================================================================== */
  section("1. 纯函数：分块 / 归组 / 单位换算");
  {
    chk("★ 默认块大小 = 300（实测 300 一只不丢、975 一次丢 9）", AQ.DEFAULT_CHUNK === 300);
    chk("★ 块大小有封顶（手滑设 9999 也不许超过 MAX_CHUNK）", AQ.chunkSizeOf({ ASHARE_QUOTE_CHUNK: "9999" }) === AQ.MAX_CHUNK);
    chk("非法块大小退回默认", AQ.chunkSizeOf({ ASHARE_QUOTE_CHUNK: "abc" }) === 300 && AQ.chunkSizeOf({}) === 300);

    chk("975 只按 300 分块 ⇒ 4 块（300/300/300/75）",
      JSON.stringify(AQ.chunksOf(Array(975).fill("600000"), 300).map(c => c.length)) === "[300,300,300,75]");

    const g = AQ.groupBySymbol([
      { symbol: "sh600000", date: "2026-09-30", last: "9" },
      { symbol: "sh600000", date: "2026-10-08", last: "10" },
      { symbol: "sz000001", date: "2026-10-08", last: "11" }
    ]);
    chk("★ 归组并按日期**降序**（首行=最新）—— 依赖上游顺序会静默取错最新",
      g["sh600000"].length === 2 && g["sh600000"][0].date === "2026-10-08");

    const r = AQ.toRow("600667", barsOf("sh600667", 16.55, 17.29, { open: 17.28, high: 17.5, low: 16.41 }));
    chk("★ volume 是**股** ⇒ f5 是**手**（/100）", r.f5 === 10602, "f5=" + r.f5);
    chk("★ amount 是**元** ⇒ f6 直接用（不换算）", r.f6 === 1793610494, "f6=" + r.f6);
    chk("现价/open/high/low 就位", r.f2 === 16.55 && r.f17 === 17.28 && r.f15 === 17.5 && r.f16 === 16.41);
    chk("★ 昨收取序列第二根、涨跌额与涨跌幅自算",
      r.f18 === 17.29 && Math.abs(r.f4 - (16.55 - 17.29)) < 1e-9 && Math.abs(r.f3 - (-4.28)) < 0.01,
      "f18=" + r.f18 + " f4=" + r.f4 + " f3=" + (r.f3 == null ? null : r.f3.toFixed(2)));
    chk("f12 是 6 位代码、turnover 就位", r.f12 === "600667" && r.f8 === 5.07);
    chk("★ 资金流一律**留空**（付费 quote 没有 ⇒ 等东财/新浪那条路补）", r.f62 === null && r.f184 === null && r.f66 === null && r.flowSrc === null);
    chk("options 里的 pe/mcap 能补上", AQ.toRow("600667", barsOf("sh600667", 1, 1), { pe: 54.85, mcapYi: 346.15 }).f9 === 54.85);
    chk("没有 bars ⇒ null（不编造行）", AQ.toRow("600667", [], {}) === null);
  }

  /* ==================================================================== */
  section("2. 端到端：分块拉全 + 到齐");
  {
    const codes = Array.from({ length: 750 }, (_, i) => String(600000 + i));
    const chunkSeen = [];
    let calls = 0;
    const r = await AQ.fetchRows({
      codes: codes, chunk: 300,
      fetchQuote: (csv) => {
        calls++;
        const syms = csv.split(",");
        chunkSeen.push(syms.length);
        return Promise.resolve({ ok: true, state: "ok", data: syms.flatMap(s => barsOf(s, 10, 9)) });
      },
      log: () => { }
    });
    chk("★ 750 只按 300 分块 ⇒ 3 次调用（不是 1 次整池）", calls === 3 && JSON.stringify(chunkSeen) === "[300,300,150]", "calls=" + calls + " " + JSON.stringify(chunkSeen));
    chk("★ 全部到齐 ⇒ ok:true、lost 空", r.ok === true && r.lost.length === 0 && Object.keys(r.rows).length === 750);
    chk("行数正确（每只一行）", Object.keys(r.rows).length === 750);
    chk("行是 /api/ulist 契约形状（有 f2/f12）", r.rows["600000"] && r.rows["600000"].f2 === 10 && r.rows["600000"].f12 === "600000");
  }

  /* ==================================================================== */
  section("3. ★ 丢数与到齐（复现 975→966 的真实形态）");
  {
    const codes = Array.from({ length: 975 }, (_, i) => String(600000 + i));
    /* 假上游：**每次请求都丢最后 1 只**（连单只重试也丢）⇒ 复现"块内掉数据"且重试救不回 */
    const lossy = (csv) => {
      const syms = csv.split(",");
      const keep = syms.slice(0, syms.length - 1);
      return Promise.resolve({ ok: true, state: "ok", data: keep.flatMap(s => barsOf(s, 10, 9)) });
    };

    /* 3a. 真实调用路径：975 只，块大小默认（会被封顶到 400）⇒ 自动分 3 块 */
    const chunked = await AQ.fetchRows({ codes: codes, chunk: 975, retryLost: false, fetchQuote: lossy, log: () => { } });
    chk("★ 块大小被**封顶**（975 不许整池一次塞）⇒ 自动分成 3 块", chunked.calls === 3, "calls=" + chunked.calls);
    chk("★ 每块丢 1 只 ⇒ 共丢 3 只，且**全部被点名**", chunked.lost.length === 3, "lost=" + chunked.lost.join(","));
    chk("★ 丢数时 ok:false（**不许当成功**）", chunked.ok === false);
    chk("拿到的那些照常出行（不许整批作废）", Object.keys(chunked.rows).length === 972, String(Object.keys(chunked.rows).length));
    chk("reason 说清丢了几只", /3 只/.test(String(chunked.reason)), String(chunked.reason));

    /* 3b. 同一份假上游、但用**小到能装下**的块 + 关重试 ⇒ 证明"分块/块大小决定丢多少" */
    const small = await AQ.fetchRows({ codes: codes.slice(0, 50), chunk: 50, retryLost: false, fetchQuote: lossy, log: () => { } });
    chk("★ 50 只装一块 ⇒ 只丢 1 只（块越大丢越多，这就是必须分块的原因）", small.lost.length === 1, "lost=" + small.lost.length);

    /* 3c. 默认**开重试**时，单只请求能救回（假上游单只也丢 ⇒ 救不回，如实报） */
    const noRetry = await AQ.fetchRows({ codes: codes.slice(0, 5), chunk: 5, fetchQuote: lossy, log: () => { } });
    chk("★ 单只重试也救不回时，如实报 lost（不假装齐全）", noRetry.ok === false && noRetry.lost.length === 1);
  }

  /* ==================================================================== */
  section("4. ★ 丢了要单只重试");
  {
    const codes = ["600000", "600001", "600002"];
    const asked = [];
    const r = await AQ.fetchRows({
      codes: codes, chunk: 2,               /* 第一块 2 只，第二块 1 只 */
      fetchQuote: (csv) => {
        asked.push(csv);
        const syms = csv.split(",");
        /* 第一次请求整块时故意只回第一只（模拟块内掉数据）；单只请求则正常 */
        const keep = syms.length > 1 ? [syms[0]] : syms;
        return Promise.resolve({ ok: true, state: "ok", data: keep.flatMap(s => barsOf(s, 10, 9)) });
      },
      log: () => { }
    });
    chk("★ 块内丢的那只**被单只重试**（请求里出现了单独代码）",
      asked.some(c => c.indexOf(",") < 0 && (c.endsWith("600001") || c.endsWith("600002"))), JSON.stringify(asked));
    chk("★ 重试后到齐 ⇒ ok:true", r.ok === true && r.lost.length === 0, "lost=" + JSON.stringify(r.lost));
    chk("三只都出行了", Object.keys(r.rows).length === 3);
  }

  /* ==================================================================== */
  section("5. 退化输入与注入面");
  {
    chk("★ 没注入 fetchQuote ⇒ 明确失败（本模块不自己联网）",
      (await AQ.fetchRows({ codes: ["600000"] })).ok === false);
    const e = await AQ.fetchRows({ codes: ["600000"] });
    chk("没注入时 lost 如实列出（不是空）", e.lost.length === 1);
    chk("空代码 ⇒ ok、0 次调用", (await AQ.fetchRows({ codes: [], fetchQuote: () => { throw new Error("不该被调用"); } })).ok === true);
    chk("非 6 位代码被剔除（不许拿垃圾去请求）",
      (await AQ.fetchRows({ codes: ["abc", "12", "6000000"], fetchQuote: () => Promise.resolve({ ok: true, data: [] }) })).calls === 0);

    /* 上游失败/形状不认识的形态 */
    const bad = await AQ.fetchRows({ codes: ["600000"], chunk: 1, fetchQuote: () => Promise.resolve({ ok: false, state: "limited" }), log: () => { } });
    chk("★ 上游 ok:false ⇒ 不当成功、且 lost 点名", bad.ok === false && bad.lost.length === 1 && bad.calls >= 1);
    const weird = await AQ.fetchRows({ codes: ["600000"], chunk: 1, fetchQuote: () => Promise.resolve({ ok: true, data: [{ nope: 1 }] }), log: () => { } });
    chk("★ 返回形状不认识 ⇒ 如实失败（不猜字段）", weird.ok === false && weird.lost.length === 1);
    const str = await AQ.fetchRows({ codes: ["600000"], chunk: 1, fetchQuote: () => Promise.resolve({ ok: true, data: "一串文本" }), log: () => { } });
    chk("返回是字符串 ⇒ 如实失败", str.ok === false);
  }

  /* ==================================================================== */
  section("6. 接线：适配器真的有 quote 端点");
  {
    const fs = require("fs");
    const src = fs.readFileSync(P("src", "fetch", "ashare_source.js"), "utf8");
    chk("★ 适配器 ENDPOINTS 里有 quote（否则这条路根本发不出请求）", /quote:\s*\{\s*path:\s*"\/v1\/quote"/.test(src));
    chk("★ api.quote 包装在（支持逗号多只）", /quote:\s*\(codes,\s*opts\)\s*=>\s*call\("quote",\s*\[codes\]/.test(src));
    chk("★ 行组装走唯一实现 ulist_row（不许第二份）",
      /require\("\.\.\/shared\/ulist_row\.js"\)/.test(fs.readFileSync(P("src", "fetch", "ashare_quote.js"), "utf8")) &&
      /* P2 起 `ulist_fallback` 改了 `const ROW = require(...)` + `ROW.makeDiffEntry`（两条口径共用），两种写法都接受 */
      /require\("\.\.\/shared\/ulist_row\.js"\)/.test(fs.readFileSync(P("src", "server", "ulist_fallback.js"), "utf8")) &&
      /ROW\.makeDiffEntry|require\("\.\.\/shared\/ulist_row\.js"\)\.makeDiffEntry/.test(fs.readFileSync(P("src", "server", "ulist_fallback.js"), "utf8")));
    chk("ulist_row 的两个入口都在（makeDiffEntry 给腾讯那条路、rowOf 给付费这条路）",
      typeof ROW.makeDiffEntry === "function" && typeof ROW.rowOf === "function");
  }
  /* ★ 2026-12-01：`paid_quote_src`（snapshot-batch 主源）的形状转换 —— 每只 2 行（现价+昨收）与单位换算 */
  const PQS = require(P("src", "server", "paid_quote_src.js"));
  const sq = PQS.toQuoteRows({ data: [{ code: "sh600000", ok: true, data: { code: "sh600000", time: "2026-12-01 15:00:00", price: "7.6", prev_close: "7.5", volume: "1000", amount: "7600", pe_ttm: "22.5", total_market_cap: "100" } }] });
  chk("paid_quote_src：每只 2 行、手→股、万元→元、pe_ttm 带出", sq.length === 2 && sq[0].volume === 100000 && sq[0].amount === 76000000 && sq[1].last === "7.5" && sq[0].pe === "22.5");

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("FATAL", e); process.exit(1); });
