#!/usr/bin/env node
/* =============================================================================
 * test_us_data.js — **美股雷达 / 供应链分层 / 量比接线 / 消息面源** 的结构不变量（离线、零网络）
 *
 * 为什么单开一套：这四件事**横跨** `data/us_data.js`、`data/presets.js`、`public/js/*`、`src/fetch/news_feed.js`，
 *   不属于任何单个渲染套件；而 `test_dashboard.js` / `test_presets_integrity.js` / `test_news_feed.js`
 *   都贴着**长度棘轮**（各只剩 ≤5 行余量）—— 往那儿塞必然要抬棘轮，那就等于把"热点文件只许拆分"这条规矩关掉。
 *
 * 它守什么（**2026-10-08 用户点名的五项**里与本套件相关的四项）：
 *   ① 美股分类：AI/半导体拆成精准子类（ai_chip/foundry/semi/eda/optical/ai_server/quantum/ai_sw/security）；医药四层子分组；
 *      观察表里每只非指数标的必须在 `US_MAP` 或 `US_SELF_ANCHOR` 里**二选一**（不许两处都没有）；
 *   ② 供应链分层：每条链的**每个 segOrder 段**都要在 `SEG_TIER` 里有条目（null = 有意不分层，与"漏登记"分得开）；
 *   ③ 量比与「个人习惯」复合排序：列的接线、唯一实现、复合键真的按名次合成；
 *   ④ 消息面多源交叉：三源（金十/财联社/东财7×24）+ 相关性打分 + 跨源命中。
 *   ⚠ 带负向用例（§6）：把靶子改坏，同一条判据必须报负 —— 否则只是"登记了一遍现状"。
 *
 * 判据：`node test/test_us_data.js`（< 1s，零联网、零生成数据依赖）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const DIR = path.resolve(__dirname, "..");
const PUB = rel => path.join(DIR, "public", rel);

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
function load(file, tail) {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(fs.readFileSync(file, "utf8") + "\n" + tail, sb);
  return sb.__R;
}
console.log("=== 美股雷达 / 供应链分层 / 量比接线 / 消息面源（只读，零联网）===\n");

/* ---------- 夹具：两个数据文件 + 两个前端文件 ---------- */
const U = load(path.join(DIR, "data", "us_data.js"),
  "this.__R={G:US_GROUPS,D:US_DEFAULT,M:US_MAP,A:US_ALERT_DEFAULT,SUB:US_SUB,SA:US_SELF_ANCHOR};");
const P = load(path.join(DIR, "data", "presets.js"),
  "this.__R={P:PRESETS,T:SEG_TIER,L:TIER_LABEL,tierOf:tierOf,tierOfStock:tierOfStock};");
const SR = require(PUB("js/sort_registry.js"));
const RT = fs.readFileSync(PUB("js/render_table.js"), "utf8");
const DASH = fs.readFileSync(PUB("js/dashboard_app.js"), "utf8");
const MOB = fs.readFileSync(PUB("js/mobile_app.js"), "utf8");
const UIC = fs.readFileSync(PUB("js/ui_core.js"), "utf8");
const NF = require(path.join(DIR, "src", "fetch", "news_feed.js"));

/* ---------- ① 美股分类 ---------- */
console.log("① 美股分类：AI 硬件/软件拆分 + 医药四层");
(function () {
  const gs = new Set(U.G.map(x => x.g));
  const dupG = U.G.map(x => x.g).filter((g, i, a) => a.indexOf(g) !== i);
  chk("① `US_GROUPS` 组名唯一、无空标签，观察表每只的 `g` 都在组表里",
    dupG.length === 0 && U.G.every(x => x.g && x.icon && x.l) && U.D.every(x => gs.has(x.g)),
    U.G.length + " 组 / " + U.D.length + " 只（" + U.G.map(x => x.g).join(",") + "）");
  const byG = g => U.D.filter(x => x.g === g);
  const G = { chip: byG("ai_chip"), foundry: byG("foundry"), semi: byG("semi"), eda: byG("eda"), opt: byG("optical"), srv: byG("ai_server"), q: byG("quantum"), sw: byG("ai_sw"), sec: byG("security") };
  chk("①b AI/半导体已拆成**精准子类**（芯片/代工/设备/EDA/光互联/服务器/量子/软件/网安），每组 ≥2，旧 `aihw`/`ai` 已去掉",
    Object.keys(G).every(k => G[k].length >= 2) && !gs.has("ai") && !gs.has("aihw") && G.sw.length >= 15 && G.sec.length >= 10,
    Object.keys(G).map(k => k + ":" + G[k].length).join(" · ") + " / 旧 aihw=" + (gs.has("aihw") ? "**还在**" : "已去掉"));
  const SEC = ["usPANW", "usCRWD", "usFTNT", "usZS", "usS", "usOKTA", "usCYBR", "usCHKP", "usTENB", "usQLYS", "usNET"];
  const secBad = SEC.filter(c => !G.sec.some(x => x.c === c) || !U.M[c]);
  chk("①c **网络安全 11 只**（含 Cloudflare）已从 AI软件拆出、全在 `security` 组且有 A 股联动映射",
    secBad.length === 0, SEC.length + " 只：" + (secBad.join(",") || "全在 + 全有映射 ✓"));
  const sub = (U.SUB && U.SUB.sub || []).filter(x => x.group === "drug")[0];
  const subs = ((sub && sub.items) || []).map(x => x.s);
  const drug = U.D.filter(x => x.g === "drug");
  chk("①d 医药按**四层**分层（板块情绪 / BD 交易 / 中概 ADR·港股 / 国际生科），每只都落在已声明的段里、且没有空段",
    ["mood", "bd", "cn", "bio"].every(k => subs.indexOf(k) >= 0) && drug.length >= 20 &&
    drug.every(x => subs.indexOf(x.sub) >= 0) && subs.every(k => drug.some(x => x.sub === k)),
    drug.length + " 只 / 段 " + subs.join("→"));
  chk("①e 用户点名的**情绪锚**（XBI/IBB）与 **BD 交易对方**（NVO/AZN/NVS/MRK）都在观察表内",
    ["usXBI", "usIBB", "usNVO", "usAZN", "usNVS", "usMRK"].every(c => U.D.some(x => x.c === c)),
    "XBI/IBB 在 mood、" + drug.filter(x => x.sub === "bd").length + " 只 BD 对手");
  chk("①f 中概创新药 ADR 至少含 **百济 / 传奇**（美股 ADR）；★ 2026-11-06 用户点名「隔夜美股只保留美股」⇒ 观察表里**一个 hk 都不许有**",
    ["usBGNE", "usLEGN"].every(c => U.D.some(x => x.c === c)) && !U.D.some(x => /^hk/i.test(x.c)),
    "cn 段 " + drug.filter(x => x.sub === "cn").length + " 只 · hk 命中 " + U.D.filter(x => /^hk/i.test(x.c)).length);
  const solarD = U.D.filter(x => x.g === "solar"), batD = U.D.filter(x => x.g === "bat");
  chk("①f2 **光伏 / 电池两组**各 ≥5 只、每只都有映射或锚，且三只板块 ETF 只作情绪锚（不编个股映射）—— ★ 2026-11-06 用户点名新增",
    solarD.length >= 5 && batD.length >= 5 && solarD.concat(batD).every(x => U.M[x.c] || U.SA[x.c]) &&
    ["usTAN", "usICLN", "usLIT"].every(c => !!U.SA[c] && !U.M[c]),
    "光伏 " + solarD.length + " 只 / 电池 " + batD.length + " 只 / ETF 锚 " + ["usTAN", "usICLN", "usLIT"].filter(c => U.SA[c]).length);
  /* 锚表：非指数标的必须在 US_MAP 或 US_SELF_ANCHOR 里二选一，且锚必须写清理由 */
  const noMap = U.D.filter(x => x.g !== "idx" && !U.M[x.c] && !U.SA[x.c]);
  chk("①g 每只非指数标的都在 `US_MAP` 或 `US_SELF_ANCHOR` 里二选一（两处都没有 ⇒ 加了票却没人知道它影响谁）",
    noMap.length === 0, noMap.map(x => x.c + " " + x.l).join(" ｜ ") || "0 只无归属");
  const thin = Object.keys(U.SA).filter(c => !U.D.some(x => x.c === c) || String(U.SA[c] || "").length < 10);
  chk("①h 情绪锚表自洽：每条都能解析到观察表里的一只，且**写了理由**（≥10 字，不是空字符串占位）",
    thin.length === 0, Object.keys(U.SA).length + " 条锚：" + (thin.join(",") || "全部可解析且有理由 ✓"));
  /* ①i `p` 是"点美股 → 跳到哪条产业链"的键：写错不报错，只是那个按钮跳到一条不存在的链（静默失效） */
  const pk = new Set(Object.keys(P.P)), badP = Object.keys(U.M).filter(k => !pk.has(U.M[k].p));
  const badItem = Object.keys(U.M).filter(k => (U.M[k].items || []).some(it => !Array.isArray(it) || (it.length !== 3 && it.length !== 4) || !/^\d{6}$/.test(it[0]) || (it[2] !== 1 && it[2] !== 2) || (it.length === 4 && typeof it[3] !== "string")));
  chk("①i 每条 `US_MAP.p` 都是真实存在的产业链预设键，且 items 全是 `[6位代码, 理由, 强度1|2(, 链键)]`",
    badP.length === 0 && badItem.length === 0,
    "用到 " + [...new Set(Object.keys(U.M).map(k => U.M[k].p))].sort().join("/") + " · 坏键 " + (badP.join(",") || "无") + " · 坏条目 " + (badItem.join(",") || "无"));
})();

/* ---------- ② 供应链分层 ---------- */
console.log("\n② 供应链分层（上游/中游/下游）—— 每段都要有登记");
(function () {
  const T = P.T, chains = Object.keys(P.P);
  const OKV = ["up", "mid", "down", null];
  const badVal = [], missingSeg = [], extraSeg = [];
  chains.forEach(k => {
    const so = P.P[k].segOrder || [];
    const m = T[k];
    if (!m) { missingSeg.push(k + "(整链未登记)"); return; }
    so.forEach(s => { if (!Object.prototype.hasOwnProperty.call(m, s)) missingSeg.push(k + "/" + s); });
    Object.keys(m).forEach(s => { if (so.indexOf(s) < 0) extraSeg.push(k + "/" + s); if (OKV.indexOf(m[s]) < 0) badVal.push(k + "/" + s + "=" + m[s]); });
  });
  chk("② 每条链的**每个 segOrder 段**都在 `SEG_TIER` 里有条目（`null` = 有意不分层，与「漏登记」分得开）",
    missingSeg.length === 0, chains.length + " 条链 / " + missingSeg.slice(0, 4).join("、") || "0 段未登记");
  chk("②b `SEG_TIER` 里没有**多出来的段**（段名打错 = 那条映射永远不会命中，静默失效）",
    extraSeg.length === 0, extraSeg.slice(0, 4).join("、") || "0 个多余段");
  chk("②c 分层取值只有 4 种（up/mid/down/null），`TIER_LABEL` 给出三档中文",
    badVal.length === 0 && P.L.up === "上游" && P.L.mid === "中游" && P.L.down === "下游",
    badVal.slice(0, 3).join("、") || "取值全合法");
  chk("②d 分层查询是唯一实现且语义正确（未知链/未知段 ⇒ null，不是猜一个中游）",
    P.tierOf("storage", "封测/接口") === "mid" && P.tierOf("storage", "不存在的段") === null &&
    P.tierOf("不存在的链", "封测/接口") === null && P.tierOf("broker", "头部券商") === null &&
    P.tierOfStock("storage", "600667") === "mid",
    "storage/封测/接口=mid · 未知段=null · broker 整链=null · 600667=mid");
  /* 三档都要**真的有人**，否则"分层"是空话 */
  const cnt = { up: 0, mid: 0, down: 0 };
  chains.forEach(k => (P.P[k].stocks || []).forEach(s => { const v = P.tierOf(k, s.seg); if (v) cnt[v]++; }));
  chk("②e 三档都有实际标的（上游/中游/下游各 ≥100 只 —— 防「分了层但某一档空着」）",
    cnt.up >= 100 && cnt.mid >= 100 && cnt.down >= 100, "上游 " + cnt.up + " / 中游 " + cnt.mid + " / 下游 " + cnt.down);
  chk("②f 看板两页都**接了**分层（芯片上标徽章），且都能拿到 `tierOf`（否则标出来的是 undefined）",
    /tierOf\(state\.preset, seg\)/.test(RT) && /tierOf\(state\.preset, seg\)/.test(MOB) &&
    /tier-\$\{lv\}|tier-' \+ lv/.test(RT) && /tier-' \+ lv/.test(MOB),
    "桌面=" + /tierOf\(state\.preset, seg\)/.test(RT) + " · 手机=" + /tierOf\(state\.preset, seg\)/.test(MOB));
})();

/* ---------- ③ 量比 + 个人习惯复合排序 ---------- */
console.log("\n③ 量比列 + 「个人习惯：量比+股性+近一年涨停」复合排序");
(function () {
  const keys = SR.options().map(o => o.v);
  chk("③ 排序键「量比」与「个人习惯」都在注册表里（下拉/表头/高亮都由这一份生成）",
    keys.indexOf("volD") >= 0 && keys.indexOf("volA") >= 0 && keys.indexOf("pickqD") >= 0,
    "共 " + keys.length + " 个键");
  /* ⚠ 判据必须**先剥注释**再数函数声明：`render_table.js` 里有一句注释提到 `volRatioOf`（说明它从哪儿来），
   *   不剥注释会把"说明"当成"第二份实现"（本仓 lint ⑤ 与 N248 都踩过同一个坑）。 */
  const stripC = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  chk("③b 主表有「量比」列；`ui_core.volRatioOf` 是**唯一那份 `function volRatioOf`**（剥注释后数），手机页用**自己那份等价实现**（`volRatioM`，见 ③c2 的对拍）",
    /\{ k: "volRatio", l: "量比"/.test(DASH) && /case "volRatio"/.test(RT) &&
    /function volRatioOf/.test(stripC(UIC)) && /volRatioM\(/.test(stripC(MOB)) &&
    stripC(RT).split("function volRatioOf").length - 1 === 0 && stripC(MOB).split("function volRatioOf").length - 1 === 0,
    "列在 dashboard_app · 表头在 render_table · 唯一实现在 ui_core · 手机用 volRatioM（手机页不加载 ui_core，已对拍）");
  /* 量比算得对不对（三条边界：序列含当日 / 实时是新一根 / 只给价不给量） */
  const sb = {}; vm.createContext(sb);
  vm.runInContext(UIC + "\n; this.__R={volRatioOf:volRatioOf,volUpToDate:volUpToDate};", sb);
  const V = sb.__R;
  const bars = { "600000": { c: [10, 11, 12, 13, 14, 15, 16], v: [100, 100, 100, 100, 100, 100, 600], ld: "2026-10-08" } };
  chk("③c 量比口径：序列已含当日 ⇒ 用末根除以前 5 根均量（600/100=6，**不许**把今天算进均量 ⇒ 那时恒≈1）",
    V.volRatioOf(bars, null, "600000", null, null) === 6, "得到 " + V.volRatioOf(bars, null, "600000", null, null));
  chk("③d 量比口径：实时报价是新的一根 ⇒ 用实时量 ÷（含今天的前 5 根）（300/200=1.5，均量里必须有今天）",
    V.volRatioOf(bars, null, "600000", 16.5, 300) === 1.5, "得到 " + V.volRatioOf(bars, null, "600000", 16.5, 300));
  chk("③e 判不了就返回 null（样本不足 / 无数据）—— 不许拿 0 或 1 冒充",
    V.volRatioOf(bars, null, "999999", 16.5, 300) === null &&
    V.volRatioOf({ "600000": { c: [1, 2], v: [1, 2] } }, null, "600000", null, null) === null,
    "缺数据=null ✓");
  /* ★ 2026-10-08（本轮抓到的真 BUG 的守卫）：手机页**不加载 `ui_core.js`** ⇒ 它自带 `volRatioM`。
   *   两份实现必须**逐值等价**（否则同一只票在两端显示不同的量比）。用同一批边界输入对拍：
   *   已含当日 / 实时新一根 / 只给价 / 只给量 / 空数据 / 样本不足 / 实时量与末根同价。 */
  const MOB_SRC = fs.readFileSync(path.join(DIR, "public", "js", "mobile_app.js"), "utf8");
  const sb2 = {}; vm.createContext(sb2);
  let hasM = true, mobFn = null;
  try { vm.runInContext(UIC + "\n" + MOB_SRC.slice(MOB_SRC.indexOf("function volRatioM"), MOB_SRC.indexOf("function buildRows")) + "\n; this.__M={volRatioM:volRatioM};", sb2); mobFn = sb2.__M.volRatioM; }
  catch (e) { hasM = false; }
  const casesX = [
    [bars, null, "600000", null, null], [bars, null, "600000", 16.5, 300], [bars, null, "600000", 16.5, null],
    [bars, null, "600000", 16, 300], [bars, null, "999999", 16.5, 300], [{ "600000": { c: [1, 2], v: [1, 2] } }, null, "600000", null, null],
    [{ "600000": { c: [1, 2, 3, 4, 5, 6, 7], v: [0, 0, 0, 100, 100, 100, 300], ld: "2026-10-08" } }, null, "600000", 9.9, 300]
  ];
  const mism = casesX.filter(c => V.volRatioOf.apply(null, c) !== (hasM ? mobFn.apply(null, c) : null));
  chk("③c2 ★ 手机页那份 `volRatioM` 与 `ui_core.volRatioOf` **逐值等价**（7 组边界输入；手机页不加载 ui_core ⇒ 这是两份实现，必须对拍）",
    hasM && mism.length === 0, hasM ? ("7 组：" + (mism.length ? JSON.stringify(mism.map(c => V.volRatioOf.apply(null, c))) + " vs " + JSON.stringify(mism.map(c => mobFn.apply(null, c))) : "全一致 ✓")) : "**取不到手机页那份实现**（函数名/位置变了？）");
  /* 复合键：造 4 只票，量比/股性/涨停次数互有高低 ⇒ 名次合成必须严格按三档都强的排前面 */
  const rows = [
    { st: { code: "a", name: "a" }, volRatio: 1.0, charMain: 10, luYear: 0 },
    { st: { code: "b", name: "b" }, volRatio: 3.0, charMain: 50, luYear: 5 },
    { st: { code: "c", name: "c" }, volRatio: 2.0, charMain: 30, luYear: 2 },
    { st: { code: "d", name: "d" }, volRatio: null, charMain: null, luYear: null }
  ];
  const sorted = SR.sortRows(rows.slice(), "pickqD", { platform: "desk" });
  chk("③f 复合排序：三项都强的排最前、缺项的沉底，且合成分写回行上（`pickScore` 0~100）",
    sorted.map(r => r.st.code).join("") === "bcad" && sorted.every(r => r.pickScore >= 0 && r.pickScore <= 100),
    "序=" + sorted.map(r => r.st.code).join("→") + " · b=" + sorted[1].pickScore + " d=" + sorted[3].pickScore);
  chk("③g 缺项**不许**当成 0 参与而把缺项排到中间（`null` 行合成分必须是 0 且排在最后）",
    sorted[3].st.code === "d" && sorted[3].pickScore === 0, "d=" + sorted[3].pickScore);
  chk("③h 用户要看的三个原始数在主表 tooltip 里都报出来（不只给一个合成分）",
    /个人习惯三项/.test(RT) && /股性/.test(RT) && /近一年涨停/.test(RT), "tooltip 含三项分写");
  /* ★ 2026-10-09 真缺陷的守卫：某列**只有一只票有数据**时，它的百分位必须是**中位 0.5**、不是满分 1。
   *   原写法把"全场唯一一个有近一年涨停次数的票"当成该项 100 分 —— 实测"涨停 1 次"的独苗与"涨停 40 次"
   *   的票在该项**不可分**（都是满分），而"三项齐全但涨停 0 次"的票在该项是 0 分。 */
  const solo = [
    { st: { code: "x", name: "x" }, volRatio: 5, charMain: 20 },
    { st: { code: "y", name: "y" }, volRatio: 5, charMain: 20, luYear: 1 }
  ];
  const so = SR.sortRows(solo.slice(), "pickqD", { platform: "desk" });
  /* y = (1 + 1 + 0.5)/3 = 83.3；修前 y = (1 + 1 + 1)/3 = 100 分 */
  chk("③i ★ 单值列的百分位取**中位**（唯一一个有涨停次数的票拿 83.3，不是 100）—— 否则「涨停 1 次」与「40 次」在该项同分",
    Math.abs(so[0].pickScore - 83.333) < 0.01, "y=" + so[0].pickScore.toFixed(2) + "  x=" + so[1].pickScore.toFixed(2));
})();

/* ---------- ④ 消息面：多源交叉 + 相关性排序 ---------- */
console.log("\n④ 消息面数据源：三源 + 多源交叉 + 相关性排序");
(async function () {
  chk("④ 三源都在（金十 / 财联社 / 东财7×24），且都是可关的通道",
    [NF.SOURCE_JIN10, NF.SOURCE_CLS, NF.SOURCE_EM].every(s => typeof s === "string" && s) &&
    /NEWS_FEED_CLS_OFF/.test(fs.readFileSync(path.join(DIR, "src", "fetch", "news_feed.js"), "utf8")) &&
    /NEWS_FEED_EM_OFF/.test(fs.readFileSync(path.join(DIR, "src", "fetch", "news_feed.js"), "utf8")),
    [NF.SOURCE_JIN10, NF.SOURCE_CLS, NF.SOURCE_EM].join(" / "));
  chk("④b 东财 7×24 的解析走**剥前缀 + JSON**（不是正则抓字段），形状不认识时返回空数组而不是抛",
    NF.parseEm('var ajaxResult={"LivesList":[{"id":9,"title":"T","showtime":"2026-10-08 20:00:00","url_unique":"u"}]};').length === 1 &&
    NF.parseEm("not json at all").length === 0 && NF.parseEm("").length === 0,
    "正常 1 条 / 坏输入 0 条且不抛");
  chk("④c 解析出的条目形状与另两源**逐字段同构**（归一化只在来源适配里做，下游只认一种形状）",
    (function () {
      const [e] = NF.parseEm('var x={"LivesList":[{"id":1,"title":"t","digest":"d","showtime":"2026-10-08 09:00:00","url_unique":"u"}]};');
      return e && e.source === NF.SOURCE_EM && /^\d{4}-\d{2}-\d{2}$/.test(e.date) && /\+08:00$/.test(e.ts) && e.url === "u" && !e.important;
    })(), "date/ts/url/important 齐");
  /* 相关性排序：同一天同一只票、两个独立来源 ⇒ 交叉命中 +1，分必须比单源高 */
  const idx = NF.loadIndex(path.join(DIR, "data"));
  const day = new Date().toISOString().slice(0, 10);
  const mk = (id, src, hh, title) => ({ id: id, source: src, date: day, ts: day + "T" + hh + ":00:00+08:00", title: title, content: "", important: false, url: "u" });
  const entries = [
    mk("A", NF.SOURCE_JIN10, "10:00", "北方华创：拟回购 10 亿元"),
    mk("B", NF.SOURCE_EM, "10:05", "北方华创公告：回购股份用于股权激励"),
    mk("C", NF.SOURCE_EM, "09:00", "某地发布暴雨黄色预警")
  ];
  const dg = NF.digest(entries, idx, {});
  const rk = NF.rankOf(dg.items, entries);
  chk("④d 跨源交叉是**按池内标的**算的（同一天、两个源都说到同一只票 ⇒ cross=1；只共享链不算）",
    rk.report.length === 2 && rk.report.every(x => x.cross === 1),
    "命中 " + dg.items.length + " 条 / 无关 " + dg.skipped.length + " 条 / cross=" + rk.report.map(x => x.cross).join(","));
  chk("④e 相关性排序把「点到了具体标的」的排在前面，且无关条目进 skipped（不冒充成某只票的消息）",
    rk.items.length === 2 && rk.items.every(x => x.score > 0) && rk.report.every(x => x.score >= 6),
    "分数 " + rk.report.map(x => x.score).join("/") + " · skipped=" + dg.skipped.length);
  chk("④f 打分的唯一实现在 `news_feed`（`scoreOf`/`crossOf`/`rankOf` 都导出；别处不许再写第二份「相关性」）",
    typeof NF.scoreOf === "function" && typeof NF.crossOf === "function" && typeof NF.rankOf === "function" &&
    /只用来决定\*\*列表先后\*\*/.test(fs.readFileSync(path.join(DIR, "src", "fetch", "news_feed.js"), "utf8")),
    "三个函数都导出 + 写明它不做买卖判断");
  chk("④g `refresh` 的台账里留了排序的**可核账**（ranked / topScore / crossN），看板与环路才看得见排序依据",
    /ranked: rk\.report\.slice/.test(fs.readFileSync(path.join(DIR, "src", "fetch", "news_feed.js"), "utf8")) &&
    /crossN: rk\.report\.filter/.test(fs.readFileSync(path.join(DIR, "src", "fetch", "news_feed.js"), "utf8")),
    "ranked / topScore / crossN 都落台账");

  /* ---------- ⑤ 负向：把靶子改坏，同一条判据必须报负 ---------- */
  console.log("\n⑤ 负向用例（判据不许空转）");
  (function () {
    /* 分层：抹掉一个段 ⇒ ② 的"每段都要有登记"必须认出来 */
    const broken = Object.assign({}, P.T, { storage: Object.assign({}, P.T.storage) });
    delete broken.storage["封测/接口"];
    const miss = [];
    Object.keys(P.P).forEach(k => {
      const m = broken[k]; if (!m) { miss.push(k); return; }
      (P.P[k].segOrder || []).forEach(s => { if (!Object.prototype.hasOwnProperty.call(m, s)) miss.push(k + "/" + s); });
    });
    chk("⑤a 抹掉 `SEG_TIER.storage.封测/接口` ⇒ 同一判据判负（认得出）", miss.indexOf("storage/封测/接口") >= 0, "抹掉后报 " + miss.length + " 处");
    /* 锚表：抹掉一条**只在 US_MAP 里**的映射 ⇒ ①g 必须认出来
     *   （⚠ 不能拿 usXBI 当靶子 —— 它同时在 US_SELF_ANCHOR 里，抹掉映射仍然有归属，那才叫"两处都没有"的反面） */
    const m2 = Object.assign({}, U.M); delete m2.usTXN;
    const noMap2 = U.D.filter(x => x.g !== "idx" && !m2[x.c] && !U.SA[x.c]);
    chk("⑤b 抹掉 `US_MAP.usTXN`（它不在锚表里）⇒ ①g 判负", noMap2.some(x => x.c === "usTXN"), "判负 " + noMap2.length + " 只");
    /* 复合排序：三项直接相加（量纲不同）会得出**不同**的名次 ⇒ 说明"名次合成"不是装饰 */
    const rows2 = [
      { st: { code: "x" }, volRatio: 1, charMain: 100, luYear: 0 },
      { st: { code: "y" }, volRatio: 5, charMain: 60, luYear: 8 }
    ];
    const naive = rows2.slice().sort((a, b) => (b.volRatio + b.charMain + b.luYear) - (a.volRatio + a.charMain + a.luYear))[0].st.code;
    const ranked = SR.sortRows(rows2.slice(), "pickqD", { platform: "desk" })[0].st.code;
    chk("⑤c 复合键**不是**把三个量纲不同的数直接相加（直接相加会选出 x，名次合成选出 y）⇒ 口径真的在起作用",
      naive === "x" && ranked === "y", "直接相加=" + naive + " / 名次合成=" + ranked);
    /* 量比：把"今天"算进均量 ⇒ 数值与正确口径**不同**，判据必须分得开 */
    const sb2 = {}; vm.createContext(sb2);
    vm.runInContext(UIC + "\n; this.__R={volRatioOf:volRatioOf};", sb2);
    const bars3 = { "600000": { c: [1, 2, 3, 4, 5, 6, 7], v: [100, 100, 100, 100, 100, 100, 600], ld: "2026-10-08" } };
    const wrong = 600 / ([100, 100, 100, 100, 100, 600].reduce((a, x) => a + x, 0) / 6);   /* 错误口径：今天也算进均量 */
    const right = sb2.__R.volRatioOf(bars3, null, "600000", null, null);
    chk("⑤d 「把今天算进均量」这个错口径算出 " + wrong.toFixed(2) + "，正确口径是 " + right + " ⇒ 两者不等，判据认得出",
      right === 6 && Math.abs(wrong - right) > 1, "错误=" + wrong.toFixed(2) + " vs 正确=" + right);
  })();

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）"));
  process.exit(fail ? 1 : 0);
})();
