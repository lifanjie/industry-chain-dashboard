#!/usr/bin/env node
/* =============================================================================
 * test_positions_panel.js — 持仓管理与止损监控面板（模型 / 分桶排序 / 渲染 / 只读边界）
 *
 * 覆盖本轮 IA/UI 重构新增的四件事（**零网络、零生成数据依赖**）：
 *   ① `public/js/positions_panel.js` 的纯模型：报价取值、汇总口径（与旧实现逐字段一致）、
 *      风险分桶、排序稳定性、KPI；
 *   ② 行集合必须带**原始下标**（排序/筛选后 posSaveField/posDel 仍指向同一行 —— 用显示下标会删错/改错）；
 *   ③ 桌面渲染：只读态 0 个行内输入、默认只有 1 张表、空态/tab/筛选/编辑态；
 *   ④ 手机只读渲染：没有行内输入、没有宽表、明确指向桌面编辑。
 *
 * 判据：`node test/test_positions_panel.js`（<1s）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "..");
const PUB = rel => path.join(DIR, "public", "js", rel);

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const section = t => console.log("\n=== " + t + " ===");

const P = require(PUB("positions_panel.js"));
const SRC = fs.readFileSync(PUB("positions_panel.js"), "utf8");

/* ---------- 夹具：两行（与 test_dashboard §5 同款，便于与既有口径对拍） ---------- */
const QMAP = { "300058": { f2: 12.79, f3: -0.7 }, "600667": { f2: 14.0, f3: 1.2 }, "000001": { f2: 10, f3: 0 } };
const TWO = [
  { code: "300058", name: "蓝色光标", cost: 13.875, shares: 4396, stop: 12.5, target: null, buyDate: "2026-09-01", note: "x" },
  { code: "600667", name: "太极实业", cost: 13.2, shares: 1000, stop: 40 }
];

/* ================= 1. 报价与单只明细 ================= */
section("1. 报价取值与单只明细");
chk("有效报价取 f2", P.quoteOf(QMAP, "300058") === 12.79);
chk("0 价不算报价（不拿 0 当价格算盈亏）", P.quoteOf({ X: { f2: 0 } }, "X") === null);
chk("缺失代码 → null", P.quoteOf(QMAP, "999999") === null);
chk("qmap 为空对象也不抛错", P.quoteOf({}, "300058") === null && P.quoteOf(null, "300058") === null);
const d1 = P.detail(TWO[0], QMAP);
chk("成本 = 成本价 × 股数", Math.abs(d1.cost - 13.875 * 4396) < 1, d1.cost.toFixed(0));
chk("盈亏 = 市值 − 成本", Math.abs(d1.pnl - (12.79 * 4396 - 13.875 * 4396)) < 1, d1.pnl.toFixed(0));
chk("距止损 = 现价 / 止损 − 1", Math.abs(d1.stopGap - (12.79 / 12.5 - 1) * 100) < 0.01, d1.stopGap.toFixed(2) + "%");
chk("当日盈亏按涨跌幅反算", Math.abs(d1.dayPnl - (12.79 - 12.79 / (1 - 0.7 / 100)) * 4396) < 1);
const dNo = P.detail({ code: "999999", cost: 10, shares: 100, stop: 9 }, QMAP);
chk("无报价：市值/盈亏/距止损全部 null（不发明数字）",
  dNo.mv === null && dNo.pnl === null && dNo.stopGap === null, JSON.stringify(dNo));

/* ================= 2. 汇总口径（与旧 posSummary 逐字段一致） ================= */
section("2. 汇总口径");
const sum = P.summary(TWO, QMAP);
chk("旧字段一个不少（n/cost/mv/pnl/pnlPct/dayPnl/miss/stopRisk）",
  ["n", "cost", "mv", "pnl", "pnlPct", "dayPnl", "miss", "stopRisk"].every(k => sum[k] !== undefined));
chk("行数 = 2", sum.n === 2, String(sum.n));
chk("总成本 = 两行成本之和", Math.abs(sum.cost - (13.875 * 4396 + 13.2 * 1000)) < 1);
chk("总市值 = 两行市值之和", Math.abs(sum.mv - (12.79 * 4396 + 14.0 * 1000)) < 1);
chk("总盈亏 = 市值 − 成本", Math.abs(sum.pnl - (sum.mv - sum.cost)) < 1);
chk("★ 止损预警计数 = 1（600667 现价 14 ≤ 止损 40）", sum.stopRisk === 1, "stopRisk=" + sum.stopRisk);
chk("盈亏% = 盈亏 / 成本", Math.abs(sum.pnlPct - sum.pnl / sum.cost * 100) < 1e-9);
chk("未设止损计数", P.summary([{ code: "600667", cost: 1, shares: 1 }], QMAP).noStop === 1);
chk("无报价计数", P.summary([{ code: "999999", cost: 1, shares: 1 }], QMAP).noQuote === 1);
chk("缺成本/股数计入 miss 且不参与汇总",
  (() => { const s = P.summary([{ code: "600667", cost: null, shares: null }], QMAP); return s.miss === 1 && s.cost === 0; })());
/* 「接近」= 距止损 2%（既有阈值 3%），与"已跌破"分开计数 */
const NEAR = [{ code: "000001", cost: 9, shares: 1000, stop: 10 / 1.02 }];   // 现价 10 / 止损 9.80 ⇒ +2%
const sNear = P.summary(NEAR, QMAP);
chk("★ 距止损 2% 计入 nearStop 而不是 stopRisk", sNear.nearStop === 1 && sNear.stopRisk === 0, "near=" + sNear.nearStop);
chk("距止损 4% 不计入 nearStop（同一条规则的反面）",
  P.summary([{ code: "000001", cost: 9, shares: 1000, stop: 10 / 1.04 }], QMAP).nearStop === 0);
chk("无参调用读全局 positions（测试/页面两用）", (() => { global.positions = TWO; const s = P.summary(); delete global.positions; return s.n === 2; })());

/* ================= 3. 风险分桶与排序 ================= */
section("3. 风险分桶与排序（原始下标不丢）");
const mkRow = (code, price, stop, chg) => ({ i: 0, p: { code, cost: 10, shares: 100, stop }, d: { price, stopGap: stop > 0 && price != null ? (price / stop - 1) * 100 : null, pnlPct: chg }, bucket: 0 });
function bucketOf(price, stop) {
  const d = { price: price, stopGap: (price != null && stop > 0) ? (price / stop - 1) * 100 : null };
  return P.bucket({ code: "X", stop: stop }, d);
}
chk("已跌破 → 0", bucketOf(9, 10) === 0);
chk("接近(<3%) → 1", bucketOf(10, 9.8) === 1);
chk("未设止损 → 2（不需要价格就能确定）", bucketOf(10, null) === 2 && bucketOf(null, null) === 2);
chk("正常 → 3", bucketOf(10, 9) === 3);
chk("有止损但无报价 → 4", bucketOf(null, 9) === 4);

/* 打乱录入顺序：900001 正常 / 900002 已跌破 / 900003 未设 / 900004 接近 */
const MIX = [
  { code: "900001", name: "正常", cost: 10, shares: 100, stop: 9 },
  { code: "900002", name: "跌破", cost: 10, shares: 100, stop: 12 },
  { code: "900003", name: "未设", cost: 10, shares: 100, stop: null },
  { code: "900004", name: "接近", cost: 10, shares: 100, stop: 10 / 1.02 }
];
const MIXQ = { "900001": { f2: 10 }, "900002": { f2: 9 }, "900003": { f2: 10 }, "900004": { f2: 10 } };
const M = P.rows(MIX, MIXQ);
const byRisk = P.sort(M.rows, "risk");
chk("风险优先：跌破 → 接近 → 未设 → 正常", byRisk.map(r => r.bucket).join(",") === "0,1,2,3", byRisk.map(r => r.bucket).join(","));
chk("★ 排序后仍带原始下标（行对象 i 指向原数组）",
  byRisk.map(r => r.i).join(",") === "1,3,2,0", byRisk.map(r => r.i).join(","));
chk("风险优先是稳定排序（同桶按距止损升序）", (() => {
  const rows = P.rows([{ code: "A", cost: 1, shares: 1, stop: 9 }, { code: "B", cost: 1, shares: 1, stop: 9.5 }], { A: { f2: 10 }, B: { f2: 10 } }).rows;
  const s = P.sort(rows, "risk");
  return s[0].p.code === "B";   // B 距止损 5.3% < A 11.1%
})());
chk("按盈亏% 降序、缺值最后", (() => {
  const rows = [
    { i: 0, p: { code: "A" }, d: { pnlPct: null } },
    { i: 1, p: { code: "B" }, d: { pnlPct: 5 } },
    { i: 2, p: { code: "C" }, d: { pnlPct: -2 } }
  ];
  return P.sort(rows, "pnl").map(x => x.p.code).join(",") === "B,C,A";
})());
chk("非法排序键退回风险优先（不抛错）", P.sort(M.rows, "nope").map(r => r.bucket).join(",") === "0,1,2,3");

/* ================= 4. KPI ================= */
section("4. KPI（跌破/接近/未设/集中度/距止损空间）");
const K = P.kpis(M.rows);
chk("跌破 1 / 接近 1 / 未设 1", K.broken === 1 && K.near === 1 && K.noStop === 1, JSON.stringify({ b: K.broken, n: K.near, s: K.noStop }));
chk("risk = 跌破 + 接近", K.risk === K.broken + K.near);
chk("最大单票集中度 ≤ 100%", K.maxWeight != null && K.maxWeight <= 100.01, String(K.maxWeight));
chk("★ 距止损空间 > 0（只统计已设且未跌破的行）", K.roomAmt > 0, K.roomAmt.toFixed(0) + " 元");
chk("加权距止损 = 正数（未跌破行）", K.roomPct != null && K.roomPct > 0, String(K.roomPct));
chk("全部跌破时距止损空间 = 0（同一条规则的反面）",
  P.kpis(P.rows([{ code: "A", cost: 10, shares: 100, stop: 20 }], { A: { f2: 9 } }).rows).roomAmt === 0);
chk("KPI 只吃未筛选的全量行（传筛选后的行会少报 —— 调用方必须传全量）",
  P.kpis(P.rows(MIX, MIXQ).rows).risk === 2);

/* ================= 5. 筛选与计数 ================= */
section("5. 筛选与计数");
const C = P.filterCounts(M.rows, null);
chk("计数：全部 4 / 风险 2 / 未设 1 / 有信号 0", C.all === 4 && C.risk === 2 && C.nostop === 1 && C.sig === 0, JSON.stringify(C));
chk("筛选 risk 后 2 行且下标仍是原始值",
  P.filter(M.rows, "risk", null).map(r => r.i).join(",") === "1,3");
chk("未知筛选键退回全部（不把表筛成空）", P.filter(M.rows, "nope", null).length === 4);
chk("有信号筛选：sigOf 返回空数组 ⇒ 0 行",
  P.filter(M.rows, "sig", () => []).length === 0 && P.filter(M.rows, "sig", c => (c === "900001" ? [{ key: "flowIn" }] : [])).length === 1);

/* ================= 6. 桌面渲染（只读态） ================= */
section("6. 桌面渲染：只读态");
P.resetUi();
const V = {
  positions: TWO, qmap: QMAP, analyze: null, cfg: null, triggers: null, sigOf: () => [],
  coverage: { live: 3, full: 2200, fullTs: "2026-11-13T07:06:51Z", noQuote: 0, err: "" },
  save: { ok: true, at: null, dirty: false, busy: false }
};
const H = P.html(V);
chk("★ 只读态没有行内保存输入（data-act=posSaveField 出现 0 次）", (H.match(/data-act="posSaveField"/g) || []).length === 0);
chk("默认只有 1 张表（详情未展开时没有候选表）", (H.match(/<table/g) || []).length === 1, (H.match(/<table/g) || []).length + " 张");
chk("表头 11 列（只读口径）", (H.match(/<th>/g) || []).length === 11, (H.match(/<th>/g) || []).length + " 列");
chk("风险卡在顶部且带「接近」「未设止损」两处计数", /风险（点击筛选）/.test(H) && /接近/.test(H) && /未设止损 <b/.test(H));
chk("tab 两个：持仓台账 / 止损监控", /持仓台账/.test(H) && /止损监控/.test(H));
chk("排序下拉默认「风险优先」", /<option value="risk" selected>风险优先<\/option>/.test(H));
chk("报价覆盖写进元信息条（实时/全库/无报价）", /实时 <b>3<\/b> 只/.test(H) && /全库快照 <b>2200<\/b> 只/.test(H) && /无报价 <b>0<\/b> 只/.test(H));
chk("全库快照不可用必须说出来（不把部分覆盖当全量）", (() => {
  const h = P.html(Object.assign({}, V, { coverage: { live: 3, full: 0, noQuote: 2, err: "market_latest.json 未生成" } }));
  return /全库快照不可用/.test(h) && /未生成/.test(h);
})());
chk("未设止损行显示「未设」而不是空白", P.html({ positions: [{ code: "900003", name: "x", cost: 10, shares: 100, stop: null }], qmap: { "900003": { f2: 10 } } }).indexOf("未设") >= 0);
chk("跌破行有风险徽章与「已跌破」字样", /posbadge bad">已跌破/.test(P.html({ positions: [{ code: "900002", name: "跌破", cost: 10, shares: 100, stop: 12 }], qmap: { "900002": { f2: 9 } } })));
chk("无报价行标「无报价」", /posbadge na">无报价/.test(P.html({ positions: [{ code: "999999", name: "无价", cost: 10, shares: 100, stop: 9 }], qmap: {} })));
chk("空持仓给出引导（不是一张空表）", (() => { const h = P.html({ positions: [] }); return /还没有持仓记录/.test(h) && /未设止损/.test(h) && !/<table/.test(h); })());
chk("★ 空态也有「＋ 添加」入口（0 条时台账 tab 不渲染，漏了它就没法录第一条）",
  /id="posAddCode"/.test(P.html({ positions: [] })) && /＋ 添加/.test(P.html({ positions: [] })));

/* ================= 7. 编辑态与详情 ================= */
section("7. 编辑态 / 详情块 / 页脚口径");
P.act.toggleEdit();
const HE = P.html(V);
chk("★ 编辑态出现 6 个输入/行（成本/股数/止损/目标/买入日/备注）",
  (HE.match(/data-act="posSaveField"/g) || []).length === 12, (HE.match(/data-act="posSaveField"/g) || []).length + " 个");
chk("★ 目标价输入仍接到 posSaveField 且带 target 字段（既有静态断言的语义）",
  /data-act="posSaveField" data-arg="\[0,&quot;target&quot;/.test(HE));
chk("编辑态表头 14 列", (HE.match(/<th>/g) || []).length === 14);
chk("编辑态出现删除按钮（带原始下标）", /data-act="posDel" data-arg="\[1\]"/.test(HE));
P.act.toggleEdit();
chk("切回只读后保存输入消失", (P.html(V).match(/data-act="posSaveField"/g) || []).length === 0);
const DB = P.detailBlock(null);
chk("详情块在无页面数据时也写清「决策视图」与原因（不抛错）", /决策视图/.test(DB) && /需要页面数据/.test(DB));
const AN = [{
  p: TWO[0], d: d1, chain: { label: "存储", segName: "接口", note: "测试理由", d1: 1, d5: 2, d20: 3, flow: 1.2, quad: "强势", quadCls: "up" },
  mySignals: [], posPct: 30, dayShareAbs: 10, target: 15, targetGap: 2, targetAmt: 100, stopAmt: -20,
  warn: [{ level: "warn", txt: "未设止损价：该股不会进入「跌破止损」预警" }], flags: [], cand: { items: [] }, suggestion: "对比换股"
}];
const HD = P.detailBlock(AN[0]);
chk("详情块保留「入选理由 / 同链候选 / 距止损 / 距目标」四类信息",
  /入选理由/.test(HD) && /同链候选/.test(HD) && /距止损/.test(HD) && /距目标位/.test(HD));
chk("详情块候选表用 fitbl（不继承主表 1420px 最小宽）", /class="postbl fitbl"/.test(HD));
chk("详情块转义用户备注（XSS 面）", P.detailBlock(Object.assign({}, AN[0], { p: Object.assign({}, TWO[0], { note: "<img onerror=x>" }) })).indexOf("<img onerror") < 0);
chk("页脚口径：台账编号与「不是看跌信号」都在，且没有硬编码 5.42", (() => {
  const h = P.html(V);
  const i = h.indexOf("筹码获利盘提示");
  const seg = i >= 0 ? h.slice(i, i + 500) : "";
  return /L26/.test(seg) && /不是看跌信号/.test(h) && !/5\.42/.test(seg);
})());

/* ================= 8. 止损监控 tab ================= */
section("8. 止损监控 tab");
P.resetUi();
P.act.setTab("stop");
const CFG = { on: true, scope: "watch", chgUp: 5, chgDown: 5, vol: 2.5, flow: 1, ma20: true, surge: true, cost: 5, stop: true, notify: false };
const HS = P.html(Object.assign({}, V, {
  cfg: CFG,
  triggers: { items: [{ code: "600667", name: "太极实业", rule: "stop", level: "down", label: "跌破止损", msg: "⚠️ 跌破止损 40" }], all: 1 }
}));
chk("规则现状写的是 aaCfg 的值（开关 / 阈值 / 范围）", /跌破止损<\/th><td>开/.test(HS) && /±5%/.test(HS) && /当前产业链自选/.test(HS));
chk("触发清单按规则显示（止损 + 说明）", /跌破止损/.test(HS) && /⚠️ 跌破止损 40/.test(HS));
chk("★ 写明「页面预警条按扫描范围，本页持仓风险不受范围限制」", /持仓不在当前链时/.test(HS) && /不受该范围限制/.test(HS));
chk("带「去预警设置」「去推送」两个入口", /去预警设置/.test(HS) && /去推送/.test(HS));
chk("空态列出可区分的原因（全未设止损 / 规则关闭）", (() => {
  const h = P.html(Object.assign({}, V, { cfg: Object.assign({}, CFG, { stop: false }), triggers: { items: [], all: 0 },
    positions: [{ code: "900003", cost: 10, shares: 100, stop: null }], qmap: { "900003": { f2: 10 } } }));
  return /跌破止损」规则已关闭/.test(h) && /所有持仓都没有设止损价/.test(h);
})());
chk("总开关关闭时不假装评估过", /A股预警总开关已关闭/.test(P.html(Object.assign({}, V, { cfg: Object.assign({}, CFG, { on: false }), triggers: { items: [], all: 0 } }))));
P.resetUi();

/* ================= 9. 手机只读 ================= */
section("9. 手机只读渲染");
const HM = P.mobileHtml({ positions: TWO, qmap: QMAP, coverage: { live: 3, full: 2200, noQuote: 0 } });
chk("★ 手机没有任何行内保存输入", (HM.match(/data-act="posSaveField"/g) || []).length === 0);
chk("★ 手机不渲染宽表（全用卡片行）", !/<table/.test(HM));
chk("手机写明「编辑请到桌面」", /编辑成本\/股数\/止损价请到桌面端/.test(HM));
chk("手机风险清单按危险度排序（跌破在前）", (() => {
  const h = P.mobileHtml({ positions: MIX, qmap: MIXQ });
  const iBad = h.indexOf("跌破"), iNormal = h.indexOf(">正常<");
  return iBad > 0 && iNormal > 0 && iBad < iNormal;
})());
chk("手机空持仓给出原因与去向", /还没有持仓记录/.test(P.mobileHtml({ positions: [] })));

/* ================= 10. 保存状态文案 ================= */
section("10. 保存状态文案（不再静默失败）");
chk("保存中", /保存中/.test(P.saveText({ busy: true })));
chk("★ 写失败说「仅存本地」并给重试", /仅存本地/.test(P.saveText({ dirty: true })) && /posRetrySave/.test(P.saveText({ dirty: true })));
chk("保存成功带时间", /已保存/.test(P.saveText({ dirty: false, at: Date.now() })));
chk("无改动时的默认文案", /自动保存/.test(P.saveText({ dirty: false, at: null })));

/* ================= 11. 负向 / 单一阈值 ================= */
section("11. 负向输入与单一阈值定义");
chk("positions 非数组 → 不抛错且 n=0", P.summary("oops", QMAP).n === 0 && P.rows(null, null).rows.length === 0);
chk("缺 name 用代码兜底", /900003/.test(P.html({ positions: [{ code: "900003", cost: 10, shares: 100 }], qmap: { "900003": { f2: 10 } } })));
chk("stop=0 / 负数按未设止损处理", P.bucket({ code: "X", stop: 0 }, { price: 10, stopGap: null }) === 2 && P.bucket({ code: "X", stop: -3 }, { price: 10, stopGap: null }) === 2);
chk("★ 「接近」阈值只有一处定义（3%）", P.NEAR_PCT === 3 && (SRC.match(/^const POS_NEAR_PCT = /gm) || []).length === 1);
chk("★ 3% 没有被散落成字面量（文件里不出现 `stopGap < 3` 这类写法）", !/stopGap\s*<\s*3\b/.test(SRC));
/* 决策数据（链强弱/同链候选）必须吃**合并后的报价**，否则持仓在别的链时「主力净流入」恒为 —、
 * 候选的今日/20 日也全是 —（2026-11-14 修）。这条钉住调用点，防止以后有人改回只读 state.map。 */
const POSJS = fs.readFileSync(path.join(DIR, "public", "js", "positions.js"), "utf8");
/* 桌面**首屏**必须取持仓：旧实现只在 `setPreset`（切链）时调用 `loadPositions()` ⇒
 * 全新浏览器打开看板时「💼 持仓」是空的（2026-11-14 临时数据根 e2e 实测：服务端 3 条、页面 0 条）。 */
const DASHJS = fs.readFileSync(path.join(DIR, "public", "js", "dashboard_app.js"), "utf8");
chk("★ 桌面首屏就加载持仓（不是只在切链时取）", /\nloadPositions\(\);/.test(DASHJS));
chk("★ 决策数据用合并报价：链强弱 groupStats 收 map、候选收 qmap、20 日回退本地日线",
  /groupStats\(rows, \{ state: \{ map: qmap \|\| state\.map \} \}\)/.test(POSJS) &&
  /posChainOf\(p\.code, qmap\)/.test(POSJS) && /posCandidatesOf\(p\.code, 6, qmap\)/.test(POSJS) &&
  /barsCloses\(s\.code\)/.test(POSJS) && /retN\(cl, 20\)/.test(POSJS));

/* ================= 12. 字段清洗（0=未填 / 负数拒绝 / 日期校验） ================= */
section("12. 字段清洗 posCleanField（提交前唯一收口）");
const CF = P.cleanField;
chk("cost 0 → null（与页脚「0 或留空表示未填」一致）", CF("cost", "0", {}).v === null);
chk("shares 空串 → null", CF("shares", "", {}).v === null);
chk("cost 负数 → err 且保持旧值", (() => { const r = CF("cost", "-5", { cost: 13.8 }); return !!r.err && r.v === 13.8; })());
chk("stop 负数 → err", !!CF("stop", "-1", {}).err);
chk("target 负数 → err", !!CF("target", "-0.5", {}).err);
chk("shares 负数 → err", !!CF("shares", "-100", {}).err);
chk("有效值按 3 位小数取整（与服务端 cleanOne 同口径）", CF("cost", "12.3456", {}).v === 12.346);
chk("stop 0 → null（未设）", CF("stop", "0", {}).v === null);
chk("非数字 → null（不报错）", CF("cost", "abc", {}).v === null);
chk("note 透传字符串", CF("note", "x<y", {}).v === "x<y");
chk("buyDate 走页面 normDate：20260915 → 2026-09-15", (() => {
  global.normDate = v => { const s = String(v).replace(/[^\d]/g, ""); return s.length === 8 ? s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) : s; };
  const r = CF("buyDate", "20260915", {}); delete global.normDate; return r.v === "2026-09-15" && !r.err;
})());
chk("buyDate 无 normDate 时也认标准格式（兜底路径）", CF("buyDate", "2026-09-15", {}).v === "2026-09-15");
chk("buyDate 非法月：2026-13-45 → err", !!CF("buyDate", "2026-13-45", {}).err);
chk("buyDate 非法日：2026-02-30 → err", !!CF("buyDate", "2026-02-30", {}).err);
chk("buyDate 空 → 空串（允许清空）", CF("buyDate", "", {}).v === "");

/* ================= 13. 删行后的详情选中修正 ================= */
section("13. 删行后详情选中修正（原始下标，不串位）");
chk("删选中行 → 收起", (() => { P.resetUi(); P.act.sel(1); P.act.adjustSel(1); return P.ui().sel === -1; })());
chk("删选中行之前 → 前移一位", (() => { P.resetUi(); P.act.sel(2); P.act.adjustSel(0); return P.ui().sel === 1; })());
chk("删选中行之后 → 不动", (() => { P.resetUi(); P.act.sel(1); P.act.adjustSel(2); return P.ui().sel === 1; })());
chk("无选中 → 不动", (() => { P.resetUi(); P.act.adjustSel(0); return P.ui().sel === -1; })());

/* ================= 14. 原位刷新的片段与全量渲染单一来源 ================= */
section("14. KPI/行单元格/详情拆分：刷新片段与全量渲染同源");
const MM = P.rows(MIX, MIXQ);
const KK = P.kpis(MM.rows);
const PP = P.kpiParts(KK, MM.sum);
chk("kpiParts 10 个键齐全", ["riskV", "riskM", "mvV", "mvM", "pnlV", "pnlM", "dayV", "dayM", "roomV", "roomM"].every(k => PP[k] != null));
const HH = P.html(Object.assign({}, V, { positions: MIX, qmap: MIXQ }));
chk("全量渲染包含全部 KPI 片段（单一来源，刷新不会漂）", Object.keys(PP).every(k => HH.indexOf(PP[k]) >= 0));
chk("风险卡带 toggle 参数（再点一次回全部）", /data-arg="\[&quot;risk&quot;,1\]"/.test(HH));
chk("派生列带 data-cell 钩子（id/mv/pnl/gap/stop）", ["id", "mv", "pnl", "gap", "stop"].every(c => HH.indexOf('data-cell="' + c + '"') >= 0));
chk("tab 带 data-tab、芯片带 data-filter（刷新只换内部）", /data-tab="hold"/.test(HH) && /data-tab="stop"/.test(HH) && /data-filter="risk"/.test(HH));
chk("行单元格构建器与 posRowHtml 输出一致", (() => {
  const R1 = P.rows([MIX[0]], MIXQ).rows[0];
  const h = P.html(Object.assign({}, V, { positions: [MIX[0]], qmap: MIXQ }));
  return h.indexOf(P.cellMv(R1)) >= 0 && h.indexOf(P.cellPnl(R1)) >= 0 && h.indexOf(P.cellGap(R1)) >= 0 && h.indexOf(P.cellId(R1, String)) >= 0;
})());
chk("详情拆分：top 无候选表、cand 有候选表（刷新只换 top，不碰可点击行）", (() => {
  const top = P.detailTop(AN[0], String), cand = P.detailCand(AN[0], String);
  return top.indexOf("<table") < 0 && cand.indexOf("<table") >= 0 && /入选理由/.test(top) && /同链候选/.test(cand);
})());
chk("posDetailBlock 拆分后仍含 top 全文与 data-pd 钩子", (() => {
  const h = P.detailBlock(AN[0]);
  return h.indexOf(P.detailTop(AN[0], String)) >= 0 && /data-pd="top"/.test(h);
})());

/* ================= 15. 编辑输入接线（事件守卫 / 稳定 id / Enter / 长度上限） ================= */
section("15. 编辑输入接线：委托层四事件派发下的守卫与焦点锚点");
P.resetUi(); P.act.toggleEdit();
const HE2 = P.html(V);
chk("每个保存输入带 @event 槽位（处理函数据此分清 change/input）", (HE2.match(/&quot;@event&quot;/g) || []).length >= 12);
chk("每个保存输入带 data-key=Enter（键盘提交）", (HE2.match(/data-key="Enter"/g) || []).length >= 12);
chk("稳定 id posf_<行>_<字段>（重绘后焦点恢复的锚点）", /id="posf_0_cost"/.test(HE2) && /id="posf_1_note"/.test(HE2));
chk("note maxlength=60（与服务端截断同口径，不再静默丢字）", /maxlength="60"/.test(HE2));
chk("buyDate maxlength=10", /maxlength="10"/.test(HE2));
chk("aria-label 带股票名+字段", /aria-label="蓝色光标 成本价"/.test(HE2));
chk("添加框也带 @event（posAdd 守卫的输入）", /id="posAddCode"[^>]*@event/.test(HE2));
chk("★ posSaveField 只认 change/Enter（静态守卫，防回退到每键重建）", /ev\.type !== "change" && !\(ev\.type === "keydown" && ev\.key === "Enter"\)/.test(POSJS));
chk("★ posAdd 只认按钮点击/Enter（静态守卫，防首字符弹 alert）", /ev\.target\.tagName === "BUTTON"/.test(POSJS));
chk("posDel 修正详情选中", /PosPanel\.act\.adjustSel\(idx\)/.test(POSJS));
chk("posClearAll 重置选中", /PosPanel\.ui\(\)\.sel = -1/.test(POSJS));
chk("renderPosModal 带焦点保护", /PosPanel\.captureFocus\(box\)/.test(POSJS) && /PosPanel\.restoreFocus\(box, fc\)/.test(POSJS));
chk("添加后进入编辑态且筛选回全部（新行可见可填）", /U\.edit = true; U\.filter = "all"/.test(POSJS));
chk("提交走原位刷新而非全量重建", /PosPanel\.refreshDerived\(/.test(POSJS) && !/renderPosModal\(\);\s*\n\s*posPersistWithState/.test(POSJS.split("function posSaveField")[1].split("function ")[0]));
P.act.toggleEdit();

/* ================= 16. 危险操作闸门 / 交互守卫 / 手机口径 / 刷新边界 ================= */
section("16. 清空闸门 / 值未变不重绘 / 手机报价口径 / 刷新边界");
chk("清空只在编辑态出现（危险操作有闸门）", (() => {
  P.resetUi();
  const ro = P.html(V); P.act.toggleEdit(); const ed = P.html(V); P.act.toggleEdit();
  return ro.indexOf("posClearAll") < 0 && ed.indexOf("posClearAll") >= 0;
})());
chk("风险卡 toggle：再点一次回全部（芯片仍是绝对赋值）", (() => {
  P.resetUi(); P.act.setFilter("risk"); P.act.setFilter("risk", 1);
  const a = P.ui().filter === "all"; P.act.setFilter("risk"); P.act.setFilter("risk");
  return a && P.ui().filter === "risk";
})());
chk("排序/切 tab 值未变不重绘（静态守卫：下拉不再被 click 关掉）", /POS_UI\.sort === s\) return/.test(SRC) && /POS_UI\.tab === v\) return/.test(SRC));
chk("refreshDerived 无 DOM（Node 离线）返回 false", P.refreshDerived({ positions: TWO, qmap: QMAP }) === false);
chk("liveN 只数有效报价（空壳 f2:null 不算实时）", P.liveN({ A: { f2: 12 }, B: { f2: null }, C: {} }) === 1);
chk("手机抽屉实时计数走 liveN（与桌面同口径）", /live: posLiveN\(/.test(SRC));
chk("止损 tab 桥接句：风险卡不受预警开关影响", (() => {
  P.resetUi(); P.act.setTab("stop");
  const h = P.html(Object.assign({}, V, { cfg: CFG, triggers: { items: [], all: 0 } }));
  P.resetUi(); return /不受预警开关影响/.test(h);
})());
chk("页脚写明编辑期间行序/筛选冻结", /编辑期间行序与筛选成员暂不重算/.test(P.html(V)));

console.log("\n========================================================");
if (fail) { console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项"); process.exit(1); }
console.log("✓ 全部通过（" + pass + " 项）");
