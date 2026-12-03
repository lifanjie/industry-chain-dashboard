#!/usr/bin/env node
/* =============================================================================
 * test_signals_panel.js — 今日信号面板（模型 / 全库行情合并 / 紧凑接口 / 指标门）
 *
 * 覆盖三件本轮新增的东西（都零网络、零生成数据依赖）：
 *   ① `public/js/signals_panel.js` 的纯模型：分组覆盖、去重、按类型口径排序、
 *      搜索、CSV 转义、手机清单；
 *   ② `public/js/signals_data.js`：接口行 → state.map 同形、实时覆盖全库；
 *   ③ `src/server/snapshot_api.js`：只发行情、跳过无价行、空态不抛；
 *   ④ `src/core/signals_core.js` 的 `withMetrics` 门：打开才带 `m`，
 *      默认关闭 ⇒ `/api/ai/signals` 载荷不变（这是本轮"不改 API 载荷"的断言）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const DIR = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const section = t => console.log("\n=== " + t + " ===");

const S = require(path.join(DIR, "src", "core", "signals_core.js"));
global.Signals = S;                       /* 浏览器里是 window.Signals；Node 测试用 global */
const P = require(path.join(DIR, "public", "js", "signals_panel.js"));
const D = require(path.join(DIR, "public", "js", "signals_data.js"));
const SA = require(path.join(DIR, "src", "server", "snapshot_api.js"));

/* ---------- 合成信号索引 ---------- */
const mk = (key, code, m) => ({
  code: code, name: "N" + code, chg: code === "F" ? -1.5 : 1.2, price: 10, mainFlow: code === "F" ? -2e8 : 1e8,
  signals: [{ key: key, label: S.TYPES[key].label, level: S.TYPES[key].level, msg: key + "@" + code, tip: "t", m: m || null }]
});
/* 真实 evalAll 的形状：同一只票在 byType 各数组里是**同一个 item 对象**（signals 含全部命中类）；
 * 这里必须照这个形状造，否则测不到"跨类命中 / 去重"。 */
const A = {
  code: "A", name: "NA", chg: 1.2, price: 10, mainFlow: 1e8,
  signals: [
    { key: "flowIn", label: S.TYPES.flowIn.label, level: "up", msg: "flowIn@A", tip: "t", m: { days: 3, amount: 1e8, per: 3.3e7 } },
    { key: "lsPool", label: S.TYPES.lsPool.label, level: "flat", msg: "pool", tip: "t", m: { dev60: -12, pos: 8 } }
  ]
};
const IDX = {
  count: 6, days: { hist: 3, complete: 3, flowDays: 3 },
  byType: {
    flowIn: { items: [A] },
    volBreak: { items: [mk("volBreak", "B", { x: 2.2 })] },
    lsPool: { items: [A, mk("lsPool", "C", { dev60: -20, pos: 10 }), mk("lsPool", "D", { dev60: -5, pos: 30 })] },
    qMom: { items: [mk("qMom", "E", { grade: "A", chg20: 3 })] },
    flowOut: { items: [mk("flowOut", "F", { days: 4, amount: -3e8 })] }
  }
};

section("1. 分组与计数（唯一分组表覆盖 ORDER）");
chk("三组覆盖 Signals.ORDER 全部类型且无重复", (() => {
  const seen = {};
  let dup = false;
  P.GROUPS.forEach(g => g.types.forEach(k => { if (seen[k]) dup = true; seen[k] = 1; }));
  return !dup && S.ORDER.every(k => seen[k]);
})(), P.GROUPS.map(g => g.key + ":" + g.types.join(",")).join(" | "));
const c0 = P.counts(IDX);
chk("组计数去重：候选 2 / 风险 1 / 观察·标签 4 / 全库 6", c0.opp === 2 && c0.risk === 1 && c0.watch === 4 && c0.all === 6,
  JSON.stringify(c0));

section("2. 行模型：去重 / 跨类命中 / 排序 / 搜索 / 筛选");
const opp = P.modelRows(IDX, { view: "opp" });
chk("候选默认不含低位观察/质量动量", opp.rows.every(r => r.hits.every(s => ["flowIn", "lsTurn", "volBreak"].indexOf(s.key) >= 0)) && opp.total === 2, opp.rows.map(r => r.code).join(","));
const all = P.modelRows(IDX, { view: "all" });
chk("全部视图按 code 去重（A 只出现一次，且带 flowIn + lsPool 两枚标签）", (() => {
  const a = all.rows.filter(r => r.code === "A");
  return a.length === 1 && a[0].hits.length === 2;
})(), "all=" + all.total);
const watch = P.modelRows(IDX, { view: "watch" });
chk("观察池按距 MA60 由深到浅（C -20% → A -12% → D -5%）", watch.rows.map(r => r.code).join(",") === "C,A,D,E", watch.rows.map(r => r.code + ":" + (r.primary.m || {}).dev60).join(" "));
const risk = P.modelRows(IDX, { view: "risk" });
chk("风险组按连续天数排序且有行", risk.total === 1 && risk.rows[0].code === "F", risk.total + " 只");
const typed = P.modelRows(IDX, { view: "all", type: "lsPool" });
chk("类型筛选只留含该类型的行", typed.total === 3 && typed.rows.every(r => r.hits.some(s => s.key === "lsPool")), typed.rows.map(r => r.code).join(","));
const searched = P.modelRows(IDX, { view: "all", q: "b" });
chk("搜索按代码/名称命中（大小写不敏感）", searched.total === 1 && searched.rows[0].code === "B", searched.total + " 只");
const lim = P.modelRows(IDX, { view: "all", limit: 2 });
chk("分页只截返回行、total 仍是全量", lim.rows.length === 2 && lim.total === 6, lim.rows.length + "/" + lim.total);

section("3. CSV / 手机清单 / 静态接线");
const csv = P.csvOf([Object.assign({}, all.rows[0], { name: 'A,"B"' })], { date: "2026-11-10" });
chk("CSV 对逗号/引号转义（双引号包裹 + 引号翻倍）", csv.indexOf('"A,""B"""') >= 0 && csv.split("\n").length === 2, csv.split("\n")[1].slice(0, 40));
const mh = P.mobileHtml(IDX);
chk("手机清单含三组标题与计数", /候选/.test(mh) && /风险/.test(mh) && /观察·标签/.test(mh) && /候选 <b>2<\/b>/.test(mh), mh.length + " 字符");
chk("手机清单没有内联 on*=", !/\son[a-z]+\s*=/.test(mh));
const panelSrc = fs.readFileSync(path.join(DIR, "public", "js", "signals_panel.js"), "utf8");
const viewSrc = fs.readFileSync(path.join(DIR, "public", "js", "signals_view.js"), "utf8");
chk("renderSignalModal 只在面板里定义（旧实现已迁走，避免重复定义）",
  /window\.renderSignalModal\s*=/.test(panelSrc) && !/function renderSignalModal/.test(viewSrc));
chk("桌面页与手机页都加载了 signals_data/signals_panel", (() => {
  const d = fs.readFileSync(path.join(DIR, "public", "storage_dashboard.html"), "utf8");
  const m = fs.readFileSync(path.join(DIR, "public", "mobile.html"), "utf8");
  return /signals_data\.js/.test(d) && /signals_panel\.js/.test(d) && /signals_data\.js/.test(m) && /signals_panel\.js/.test(m);
})());

section("4. 全库行情合并（SignalsData）");
const dm = D._toMap({ "300002": [8.32, 1.71, 413164, -22102355], "BAD": [0, 1, 2, 3], "NO": [null, 1, 2, 3] });
chk("接口行 → state.map 同形（f2/f3/f5/f62），无价行被跳过", dm["300002"].f2 === 8.32 && dm["300002"].f5 === 413164 && !dm.BAD && !dm.NO, Object.keys(dm).join(","));
const merged = D._merge({ A: { f2: 1 }, B: { f2: 2 } }, { B: { f2: 9 }, C: { f2: 3 } });
chk("实时报价覆盖全库快照（live 优先），其余保留", merged.A.f2 === 1 && merged.B.f2 === 9 && merged.C.f2 === 3, JSON.stringify(merged));
const merged2 = D._merge({ B: { f2: 2, f5: 100, f62: 500 } }, { B: { f2: 9, f5: null } });
chk("合并是**字段级**的：实时报价缺 f5/f62（腾讯回退）时保留全库快照的量和主力资金", merged2.B.f2 === 9 && merged2.B.f5 === 100 && merged2.B.f62 === 500, JSON.stringify(merged2.B));
chk("coverage 初始为 0 且可 reset（不会假装全库已就绪）", D.coverage().n === 0 && (D.reset(), D.coverage().n === 0));

section("5. /api/snapshot 紧凑接口（纯函数）");
const cp = SA.compact({ date: "2026-11-10", ts: "T", pool: 3, stocks: {
  "300002": { price: 8.32, chg: 1.71, vol: 413164, mainFlow: -22102355, name: "x" },
  "SUSP": { price: 0, chg: 0, vol: 0, mainFlow: null },
  "NULLP": { price: null, chg: 1, vol: 1, mainFlow: 1 }
} });
chk("只收 price>0 的行，四列顺序固定", cp.ok === true && cp.count === 1 && cp.rows["300002"][0] === 8.32 && cp.rows["300002"][3] === -22102355 && !cp.rows.SUSP && !cp.rows.NULLP,
  JSON.stringify(cp.rows));
chk("空/坏数据不抛（ok:false 由 read 负责）", (() => { const x = SA.compact(null); return x.ok === true && x.count === 0; })());
chk("紧凑行**末尾**带 mainPct（index 13，append-only：前 13 位顺序不变）", cp.rows["300002"].length === 14 && cp.rows["300002"][13] === null);
const _f = require("fs"), _o = require("os"), _t = _f.mkdtempSync(_o.tmpdir() + "/sapi-"); _f.writeFileSync(_t + "/market_latest.json", JSON.stringify({ stocks: { "000001": { price: 10, mainFlow: -5e6, mainPct: -2.5, amount: 2e8 }, "000002": { price: 9, mainFlow: 1e7, mainPct: null, amount: 5e8 }, "000003": { price: 8, mainFlow: 1e7, mainPct: 3, amount: 5e8, mainFlowCarriedFrom: "20261202" } } }));
const _fo = SA.flowOf(_t, ["000001", "000002", "000003"]); _f.rmSync(_t, { recursive: true, force: true });
chk("flowOf **必须带 f184**（原实现只回 f62 ⇒ 付费链路主力占比整列空白）；pct 缺失且成交额>0 ⇒ 派生 净额÷成交额", _fo["000001"].f184 === -2.5 && _fo["000002"].f184 === 2, JSON.stringify(_fo));
chk("flowOf 跳过 carriedFrom 行（旧值不许当今日）", !_fo["000003"]);

section("6. withMetrics 门：默认关闭 ⇒ API 载荷不变");
const bars = { c: [], v: [] };
for (let i = 0; i < 70; i++) bars.c.push(10 + i * 0.1);
for (let i = 0; i < 21; i++) bars.v.push(1000 + i);
const hist = [
  { date: "20260101", partial: false, byCode: { X: { mainFlow: 1e8 } } },
  { date: "20260102", partial: false, byCode: { X: { mainFlow: 2e8 } } },
  { date: "20260103", partial: false, byCode: { X: { mainFlow: 3e8 } } }
];
const ctxBase = {
  map: { X: { f2: bars.c[bars.c.length - 1], f3: 1, f5: 1500, f62: 1e8 } },
  bars: { X: bars }, meta: { last: "20260103", today: "20260103" }, hist: hist,
  grades: { X: "A" }, trendOf: () => ({ chg20: 5 }), cfg: null
};
const on = S.evalCode("X", {}, Object.assign({}, ctxBase, { withMetrics: true }));
const off = S.evalCode("X", {}, ctxBase);
chk("withMetrics=true 时信号带结构化读数 m", on.length > 0 && on.every(s => s.m && typeof s.m === "object"), on.map(s => s.key + ":" + JSON.stringify(s.m)).join(" "));
chk("默认（false）时**没有** m 键 —— /api/ai/signals 载荷不变", off.length > 0 && off.every(s => !Object.prototype.hasOwnProperty.call(s, "m")), off.map(s => s.key).join(","));

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：分组/模型/CSV/手机/合并/接口/指标门）"));
process.exit(fail ? 1 : 0);
