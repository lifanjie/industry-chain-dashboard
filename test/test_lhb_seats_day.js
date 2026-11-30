#!/usr/bin/env node
/* =============================================================================
 * test_lhb_seats_day.js — 「按日批量席位」的离线守卫（2026-11-30 新增）
 *
 * 覆盖（零网络：getJson 全注入；缓存写在系统临时目录）：
 *   ① URL：报表名只来自 `lhb_seats.REPORTS`、带日期过滤与翻页、**不带** SECURITY_CODE；
 *   ② 分组：同一份夹具下，按日批量与逐股 `groupSeats` 结果同形（不另写一份口径）；
 *   ③ 翻页：`result.pages=2` 时真的取第 2 页并合并；
 *   ④ 缓存：第二次不再打上游；未定版 + 10 分钟内不重取；跨过 10 分钟才重取（day_cache 判据）；
 *   ⑤ 未发布（<18:05）且无缓存 ⇒ pending，且**一个请求都不发**；
 *   ⑥ 单侧翻页失败 ⇒ partial，已取到的行保留；
 *   ⑦ `bySeatOf`：每只票只取第一组（不同原因的金额不许相加）；C-低不进 A/B 排序；
 *   ⑧ `groupFor` 对外形状与 `/api/lhb/seats` 同键（groups/empty/source/youzi）。
 *
 * 判据：node test/test_lhb_seats_day.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const SD = require(path.join(ROOT, "src", "fetch", "lhb_seats_day.js"));
const Seats = require(path.join(ROOT, "src", "fetch", "lhb_seats.js"));
const P = SD._pure;

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-seatsday-"));

/* ---------------- 夹具 ---------------- */
const ZM = "国泰海通证券股份有限公司上海长宁区江苏路证券营业部";     /* A/B：章盟主 */
const WPN = "华鑫证券有限责任公司上海宛平南路证券营业部";             /* A/B：炒股养家 */
const PLAIN = "某某证券股份有限公司某路证券营业部";                   /* 未命中（不标） */
const R = (stock, seat, seatCode, buy, sell, reason, trade) => ({
  SECURITY_CODE: stock, OPERATEDEPT_NAME: seat, OPERATEDEPT_CODE: seatCode,
  BUY: buy, SELL: sell, NET: (buy || 0) - (sell || 0), EXPLANATION: reason, TRADE_ID: trade
});
const BUY1 = [
  R("600000", ZM, "S1", 1.2e8, null, "原因A", "A"),
  R("600000", PLAIN, "S2", 5e7, null, "原因A", "A"),
  R("600000", WPN, "S3", 3e7, null, "原因B", "B"),
  R("300001", PLAIN, "S2", 2e7, null, "原因A", "A")
];
const BUY2 = [R("600000", WPN, "S3", 8e7, null, "原因A", "A")];
const SELL1 = [
  R("600000", ZM, "S1", null, 2e7, "原因A", "A"),
  R("600000", PLAIN, "S2", null, 1e7, "原因A", "A")
];

/** 假 getJson：按 reportName/pageNumber 回夹具；`plan` 可把某页设成 Error，`sellPages` 可造多页。 */
function makeGetJson(plan) {
  const calls = [];
  const getJson = (url) => {
    calls.push(url);
    const side = /DETAILSBUY/.test(url) ? "buy" : "sell";
    const pg = Number((url.match(/pageNumber=(\d+)/) || [])[1] || 1);
    const key = side + ":" + pg;
    if (plan && plan[key] instanceof Error) return Promise.reject(plan[key]);
    if (side === "buy") return Promise.resolve({ result: { pages: 2, data: pg === 1 ? BUY1 : BUY2 } });
    return Promise.resolve({ result: { pages: (plan && plan.sellPages) || 1, data: pg === 1 ? SELL1 : [] } });
  };
  return { getJson, calls };
}

async function main() {
  console.log("=== 1. URL / 分组 ===");
  {
    const u1 = P.urlOfDay("2026-11-27", "buy", 1), u2 = P.urlOfDay("2026-11-27", "sell", 3);
    chk("① URL：报表名来自 lhb_seats.REPORTS、带 TRADE_DATE 与 pageNumber、**不带** SECURITY_CODE",
      u1.indexOf(Seats.REPORTS.buy) >= 0 && u2.indexOf(Seats.REPORTS.sell) >= 0 &&
      decodeURIComponent(u1).indexOf("(TRADE_DATE='2026-11-27')") >= 0 && u2.indexOf("pageNumber=3") >= 0 &&
      u1.indexOf("SECURITY_CODE") < 0 && u1.indexOf("pageSize=500") >= 0, u1.slice(0, 90));
    const g = P.groupsByCode(Seats._pure.parseSeats({ result: { data: BUY1 } }), Seats._pure.parseSeats({ result: { data: SELL1 } }));
    const per = Seats._pure.groupSeats(Seats._pure.parseSeats({ result: { data: BUY1.filter(x => x.SECURITY_CODE === "600000") } }),
      Seats._pure.parseSeats({ result: { data: SELL1 } }));
    chk("② 按日分组与逐股 groupSeats 同形：600000 两组（原因A/B），A 组买 2 席（ZM/PLAIN）",
      g["600000"] && g["600000"].groups.length === 2 && g["600000"].groups[0].buy.length === per[0].buy.length &&
      g["600000"].groups[0].buy[0].name === ZM && g["300001"] && g["300001"].groups.length === 1,
      JSON.stringify(Object.keys(g)) + " groups=" + (g["600000"] ? g["600000"].groups.length : "?"));
    chk("③ 负向：没有 SECURITY_CODE 的行不进任何分组（不许按**席位代码**凑一只票）",
      Object.keys(P.groupsByCode([{ name: ZM, code: "S1", buy: 1 }], [])).length === 0);
  }

  console.log("\n=== 2. load：翻页 / 缓存 ===");
  {
    const day = "2026-11-20", now = Date.parse("2026-11-20T19:00:00+08:00");
    const { getJson, calls } = makeGetJson();
    const r1 = await SD.load(day, { getJson, dir: TMP, now });
    chk("① 第 1 页 pages=2 ⇒ 真的取了第 2 页并合并（买 2 页 + 卖 1 页 = 3 个请求）",
      r1.ok && calls.length === 3 && calls.some(u => u.indexOf("pageNumber=2") >= 0) && r1.buy === 5 && r1.sell === 2,
      "calls=" + calls.length + " buy=" + r1.buy + " sell=" + r1.sell);
    chk("② 缓存已落盘且形状正确（含 stock / 不含 youzi 标签）",
      fs.existsSync(SD.fileOf("20261120", TMP)) &&
      (() => { const j = JSON.parse(fs.readFileSync(SD.fileOf("20261120", TMP), "utf8"));
        return j.day === "20261120" && j.buy.length === 5 && j.buy[0].stock === "600000" && j.buy[0].youzi === undefined; })());
    const c2 = makeGetJson();
    const r2 = await SD.load(day, { getJson: c2.getJson, dir: TMP, now: now + 60000 });
    chk("③ 第二次（1 分钟后）命中缓存 ⇒ 0 个上游请求、cached=true", r2.ok && r2.cached && c2.calls.length === 0);
    chk("④ 缓存复用了**当前名单**打标签（章盟主仍在）",
      r2.buyRows.some(x => x.name === ZM && x.youzi && x.youzi.alias === "章盟主"));
  }

  console.log("\n=== 3. 时点与失败 ===");
  {
    const pendDay = "2026-11-24", t1000 = Date.parse("2026-11-24T10:00:00+08:00");
    const c = makeGetJson();
    const r = await SD.load(pendDay, { getJson: c.getJson, dir: TMP, now: t1000 });
    chk("① 未到 18:05 且无缓存 ⇒ pending，且**一个请求都不发**（不打注定空的上游）",
      r.ok === false && r.pending === true && c.calls.length === 0, JSON.stringify({ ok: r.ok, pending: r.pending, calls: c.calls.length }));

    /* 预置一份「17:00 写入」的缓存：10 分钟内算刚取过；跨过 10 分钟必须重取 */
    const staleDay = "2026-11-25";
    fs.writeFileSync(SD.fileOf("20261125", TMP), JSON.stringify({ schema: 1, day: "20261125",
      fetchedAt: "2026-11-25T09:00:00.000Z", source: "eastmoney-bulk", buy: [], sell: [], partial: false }), "utf8");
    const cA = makeGetJson();
    const rA = await SD.load(staleDay, { getJson: cA.getJson, dir: TMP, now: Date.parse("2026-11-25T17:05:00+08:00") });
    chk("② 未定版但 10 分钟内取过 ⇒ 用缓存（0 请求）", rA.ok && cA.calls.length === 0);
    const cB = makeGetJson();
    const rB = await SD.load(staleDay, { getJson: cB.getJson, dir: TMP, now: Date.parse("2026-11-25T17:20:00+08:00") });
    chk("③ 跨过 10 分钟且未定版 ⇒ 重取（判据来自 day_cache，不另写一份）", rB.ok && cB.calls.length === 3);

    const partDay = "2026-11-26";
    const cp = makeGetJson({ sellPages: 2, "sell:2": new Error("boom") });
    const rp = await SD.load(partDay, { getJson: cp.getJson, dir: TMP, now: Date.parse("2026-11-26T19:00:00+08:00") });
    chk("④ 单侧翻页失败 ⇒ partial=true，且已取到的行保留（ok 仍为 true）",
      rp.ok === true && rp.partial === true && rp.sell === 2, JSON.stringify({ ok: rp.ok, partial: rp.partial, sell: rp.sell }));
  }

  console.log("\n=== 4. groupFor 对外形状 ===");
  {
    const day = "2026-11-19", now = Date.parse("2026-11-19T19:00:00+08:00");
    const { getJson } = makeGetJson();
    const g = await SD.groupFor(day, "600000", { getJson, dir: TMP, now });
    chk("① 与 /api/lhb/seats 同键：ok/day/code/groups/empty/source；组内买/卖各 ≤5",
      g.ok === true && g.day === "2026-11-19" && g.code === "600000" && Array.isArray(g.groups) &&
      g.groups.length === 2 && g.groups[0].buy.length <= 5 && g.source === "eastmoney-bulk" && g.empty === false,
      JSON.stringify({ groups: g.groups.length, src: g.source }));
    chk("② 带游资汇总 youzi（aN/cN/buyAB/topAlias；A 组里章盟主买入 1.2 亿）",
      g.youzi && g.youzi.aN >= 1 && g.youzi.topAlias === "章盟主" && g.youzi.buyAB >= 1.2e8,
      JSON.stringify(g.youzi));
    const miss = await SD.groupFor(day, "000002", { getJson, dir: TMP, now });
    chk("③ 该股不在榜 ⇒ ok:true + empty（不是 error）", miss.ok === true && miss.empty === true && miss.groups.length === 0);
    const bad = await SD.groupFor("2026-1-6", "600000", { getJson, dir: TMP, now });
    chk("④ 坏参数 ⇒ ok:false（路由层 400 的判据不变）", bad.ok === false && /参数非法/.test(bad.error));
    const badDay = await SD.load("2026-1-6", { getJson, dir: TMP, now });
    chk("⑤ 日期非法（不足 8 位）⇒ load 立刻 ok:false（不打上游）", badDay.ok === false && /day 非法/.test(badDay.error));
  }

  console.log("\n=== 5. bySeatOf：不同原因不相加 / C 不进 A/B ===");
  {
    const tagZM = Seats._pure.tagOf(ZM), tagPlain = Seats._pure.tagOf(PLAIN);
    const C = { cats: ["quant"], alias: null, conf: "C", tag: "量化基金" };
    const byCode = {
      "600000": { groups: [
        { buy: [{ name: ZM, buy: 1.0e8, sell: null, youzi: tagZM }, { name: PLAIN, buy: 2e7, youzi: tagPlain }],
          sell: [{ name: ZM, sell: 1e7, youzi: tagZM }] },
        { buy: [{ name: ZM, buy: 9e7, youzi: tagZM }], sell: [] }          /* 另一条原因：不许加进上面 */
      ] },
      "300001": { groups: [{ buy: [{ name: WPN, buy: 5e7, youzi: Seats._pure.tagOf(WPN) }], sell: [] }] },
      "000002": { groups: [{ buy: [{ name: "低置信席位", buy: 3e7, youzi: C }], sell: [] }] }
    };
    const s = P.bySeatOf(byCode);
    const zm = s.all.filter(x => x.name === ZM)[0];
    chk("① 每只票只取第一组：章盟主买入 = 1.0 亿（不是 1.9 亿）、净额 = 1.0−0.1 亿",
      zm && zm.buy === 1.0e8 && zm.net === 9e7, JSON.stringify(zm && { buy: zm.buy, net: zm.net }));
    chk("② A/B 排序只含名单命中（章盟主、炒股养家），未命中不出现",
      s.ab.map(x => x.name).sort().join("|") === [ZM, WPN].sort().join("|"), s.ab.map(x => x.alias || x.name).join(","));
    chk("③ C-低只在 lowConf 里、不入 ab；且 isAB 对 C 为假",
      s.low.length === 1 && s.ab.every(x => x.name !== "低置信席位") && P.isAB(C) === false && P.isAB(tagZM) === true);
  }

  console.log("\n=== 6. 负向：坏缓存不采信 ===");
  {
    const d8 = "20261118";
    chk("① 缺 buy/sell 数组 或 day 不符 ⇒ usableCache=false（宁可重取，不拿坏档当缓存）",
      P.usableCache({ day: d8, fetchedAt: new Date().toISOString(), buy: [], sell: [] }, d8, Date.now()) === true &&
      P.usableCache({ day: d8, fetchedAt: new Date().toISOString() }, d8, Date.now()) === false &&
      P.usableCache({ day: "20260101", fetchedAt: new Date().toISOString(), buy: [], sell: [] }, d8, Date.now()) === false);
    chk("② 负向：把 day 改成别的日期，① 的第一条立刻为假（判据有牙）",
      P.usableCache({ day: "20261117", fetchedAt: new Date().toISOString(), buy: [], sell: [] }, d8, Date.now()) === false);
  }
}

main().catch(e => { console.log("✗ 套件异常：" + (e && e.message || e)); fail++; }).then(() => {
  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) { }
  process.exit(fail ? 1 : 0);
});
