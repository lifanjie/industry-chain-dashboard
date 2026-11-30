#!/usr/bin/env node
/* =============================================================================
 * test_lhb_youzi.js — `/api/lhb` 同日游资聚合的离线守卫（2026-11-30 新增）
 *
 * 覆盖：
 *   ① `build(summary)`：A/B 进 seats、C-低进 lowConf、byCode 只保留有标签的票；
 *   ② `attach`：滞后/未发布 ⇒ ok:false + 原因（不抛）；同日 ⇒ 写进 payload.lhb.youzi；
 *   ③ 超时 ⇒ ok:false「统计中」，**不抛**（底层 Promise 继续跑，下一次命中缓存）；
 *   ④ 失败 ⇒ ok:false 带原因；
 *   ⑤ 体积：60 只票 + 40 个席位级别下序列化 < 40 KB（gzip 后约 1/8）。
 *
 * 零网络（summary 注入）。判据：node test/test_lhb_youzi.js
 * ==========================================================================*/
"use strict";
const path = require("path");
const Y = require(path.resolve(__dirname, "..", "src", "server", "lhb_youzi.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}

const TAG_AB = { cats: ["youzi"], alias: "章盟主", conf: "A", tag: "章盟主" };
const TAG_C = { cats: ["quant"], alias: null, conf: "C", tag: "量化基金" };
const row = (name, buy, tag) => ({ name: name, buy: buy, sell: 0, youzi: tag });
function summaryFixture(nStocks) {
  const byCode = {};
  for (let i = 0; i < nStocks; i++) {
    const code = String(600000 + i);
    /* 只有第一只票有 A/B 席位；其余只有未标注席位 ⇒ byCode 里不该出现 */
    const buy = i === 0 ? [row("国泰海通证券股份有限公司上海长宁区江苏路证券营业部", 1e8, TAG_AB), row("某某证券股份有限公司某路证券营业部", 2e7, null)]
      : [row("某某证券股份有限公司某路证券营业部", 2e7, null)];
    byCode[code] = { groups: [{ buy: buy, sell: [] }] };
  }
  if (byCode["600001"]) byCode["600001"].groups.push({ buy: [row("低置信席位", 3e7, TAG_C)], sell: [] });
  return { ok: true, day: "2026-11-30", cached: false, partial: false, stocks: nStocks, rows: nStocks * 4,
    ab: [{ name: "国泰海通证券股份有限公司上海长宁区江苏路证券营业部", alias: "章盟主", cats: ["youzi"], conf: null,
      buy: 1e8, sell: 0, net: 1e8, n: 1, codes: ["600000"] }],
    low: [{ name: "低置信席位", alias: null, cats: ["quant"], conf: "C", buy: 3e7, sell: 0, net: 3e7, n: 1, codes: ["600001"] }],
    byCode: byCode };
}

(async () => {
  console.log("=== 1. build 形状 ===");
  {
    const b = Y.build(summaryFixture(3));
    chk("① A/B 进 seats（aN=1）、C-低进 lowConf（cN=1）、字段齐全",
      b.ok && b.aN === 1 && b.cN === 1 && b.seats[0].alias === "章盟主" && b.lowConf[0].conf === "C" &&
      b.seats[0].codes[0] === "600000" && b.lowConf[0].buy === 3e7, JSON.stringify({ aN: b.aN, cN: b.cN }));
    chk("② byCode 只保留**有标签**的票（600000 有章盟主；其余票只有未标注席位 ⇒ 不进）",
      !!b.byCode["600000"] && b.byCode["600000"].aN === 1 && b.byCode["600000"].topAlias === "章盟主" &&
      !b.byCode["600002"], Object.keys(b.byCode).join(","));
    chk("③ 未标注席位不产生 aN/cN（600001 只有 C，故 aN=0/cN=1）",
      b.byCode["600001"] && b.byCode["600001"].aN === 0 && b.byCode["600001"].cN === 1);
    chk("④ 体积：60 只票时序列化 < 40 KB（gzip 后约 1/8）",
      Buffer.byteLength(JSON.stringify(Y.build(summaryFixture(60)))) < 40 * 1024,
      (Buffer.byteLength(JSON.stringify(Y.build(summaryFixture(60)))) / 1024).toFixed(1) + " KB");
  }

  console.log("\n=== 2. attach：状态分支 ===");
  {
    const p0 = { lhb: { day: "2026-11-27", sameDay: false, rows: [] } };
    const r0 = await Y.attach(p0, { summary: () => Promise.reject(new Error("不该被调用")) });
    chk("① 榜单滞后 ⇒ ok:false + 原因，且**不调** summary（不拿昨天的榜单算今天的游资）",
      r0 && r0.ok === false && /滞后/.test(r0.why) && p0.lhb.youzi === r0);
    const p1 = { lhb: { day: null, sameDay: false, rows: [] } };
    const r1 = await Y.attach(p1, { summary: () => Promise.reject(new Error("不该被调用")) });
    chk("② 未发布 ⇒ ok:false + 原因", r1 && r1.ok === false && /未发布/.test(r1.why));

    const p2 = { lhb: { day: "2026-11-30", sameDay: true, count: 3, rows: [] } };
    const r2 = await Y.attach(p2, { summary: () => Promise.resolve(summaryFixture(2)) });
    chk("③ 同日 ⇒ 写进 payload.lhb.youzi（ok/aN/seats/byCode 都在）",
      r2 && r2.ok === true && p2.lhb.youzi === r2 && r2.aN === 1 && !!r2.byCode["600000"]);

    const p3 = { lhb: { day: "2026-11-30", sameDay: true, rows: [] } };
    const r3 = await Y.attach(p3, { summary: () => Promise.resolve({ ok: false, error: "批量取数失败" }) });
    chk("④ 失败 ⇒ ok:false 带原因（页面显示原因，不空白）",
      r3 && r3.ok === false && /批量取数失败/.test(r3.why));

    const p4 = { lhb: { day: "2026-11-30", sameDay: true, rows: [] } };
    const r4 = await Y.attach(p4, { timeoutMs: 30, summary: () => new Promise(() => { }) });
    chk("⑤ 超时 ⇒ ok:false「统计中」且**不抛**（底层还在跑，下一次刷新可见）",
      r4 && r4.ok === false && /统计中/.test(r4.why));
    chk("⑥ 没有 lhb 字段 ⇒ 返回 null（不抛）", (await Y.attach({}, {})) === null && (await Y.attach(null, {})) === null);
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log("✗ 套件异常：" + (e && e.message || e)); process.exit(1); });
