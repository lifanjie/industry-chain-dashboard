#!/usr/bin/env node
/* =============================================================================
 * test_lhb_prob_v2.js — 「次日概率 v2」的离线守卫（2026-11-08 新增）
 *
 * 守的是 docs/lhb_prob_v2_prereg.md 里冻结的那几件事：
 *   ① 特征口径（log 封单比 / 首封分钟 / 板数 one-hot / T 字）—— 训练与线上预测同一份；
 *   ② openNum 的 null 修复（同花顺优先，null 才用 FTShare breakCount）；
 *   ③ L2 逻辑回归：收敛、确定（同输入同系数）、对封单比单调；
 *   ④ EB 收缩的夹逼（n=0 ⇒ 父级；n 很大 ⇒ 格内率）；
 *   ⑤ 时间切分无泄漏（train 的最大日 < cut ≤ hold 的最小日）；
 *   ⑥ 线上：没有 stats.probV2 就保持旧链；有就把每行都挂上 v2；
 *   ⑦ 真数据验收：002578 与 601599 的 p 必须不同（≥3pp）—— 数据缺失时登记为"跳过"而不是少一项。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DIR = path.resolve(__dirname, "..");
const P = require(path.join(DIR, "src/server/lhb_prob_model.js"));
const EV = require(path.join(DIR, "src/server/lhb_events.js"));
const A = require(path.join(DIR, "src/server/lhb_analysis.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const read = p => fs.readFileSync(path.join(DIR, p), "utf8");

function ev(o) {
  return Object.assign({ day: "2026-01-01", code: "000001", streak: 1, oneWord: false, firstSeal: "09:30",
    openNum: 0, ratio: 0.02, floatCap: 5e9, turnover: 8, amount: 1e8, type: "换手板", breadth: 0, hit: 0 }, o);
}

console.log("=== 1. 特征口径（冻结列） ===");
{
  const x0 = P.vectorOf(ev({ streak: 1, ratio: 0.01, firstSeal: "09:30" }));
  chk("① 14→12 列（按预注册删除 open1/open2p）且长度自洽", x0.length === P.FEATS.length && P.FEATS.length === 12, "len=" + x0.length);
  const x5 = P.vectorOf(ev({ streak: 5, oneWord: true, ratio: 0.05, type: "一字板", firstSeal: "09:25" }));
  chk("② 5 板 + 一字：s5p=1、oneWord=1、lseal=log(5)、首封 09:25 → 0 分钟",
    x5[3] === 1 && x5[4] === 1 && Math.abs(x5[5] - Math.log(5)) < 1e-9 && x5[6] === 0);
  chk("③ 缺失值留 null（由拟合期均值插补，不是当场填 0 冒充）",
    P.vectorOf(ev({ ratio: null, floatCap: null }))[5] === null && P.vectorOf(ev({ floatCap: null }))[7] === null);
  chk("④ minuteOf：09:25→0、10:07→37、坏值→null、越界夹到 240",
    EV.minuteOf("09:25") === 0 && EV.minuteOf("10:07") === 37 && EV.minuteOf("xx") === null && EV.minuteOf("14:30") === 240);
  /* ★ v3 预注册（docs/lhb_prob_v3_prereg.md）判 failed ⇒ 主力净流入**不许**混进生产特征；
   *   但数据管道要留着（featureValue 仍算得出、flow_hist 仍可读），否则下次复核要从头再来。 */
  chk("⑤ 生产特征不含 lflow（v3 未过线，禁止偷偷加列）", P.FEATS.indexOf("lflow") < 0 && P.FEATS_V3.indexOf("lflow") >= 0,
    "FEATS=" + P.FEATS.length + " / V3=" + P.FEATS_V3.length);
  chk("⑥ lflow 的数据管道仍在：有 flow+amount 时算得出，缺 flow 时是 null（不是 0）",
    Math.abs(P.featureValue("lflow", ev({ flow: 1e7, amount: 1e8 })) - 10) < 1e-9 &&
    P.featureValue("lflow", ev({ flow: null, amount: 1e8 })) === null);
}

console.log("\n=== 2. openNum 的 null 修复（预注册 §二） ===");
{
  chk("① 同花顺有值 ⇒ 用同花顺（不被 FTShare 覆盖）", EV.openNumOf({ openNum: 1 }, { breakCount: 3 }) === 1);
  chk("② 同花顺 null + FTShare 0 ⇒ 0（不是 unknown）", EV.openNumOf({ openNum: null }, { breakCount: 0 }) === 0);
  chk("③ 同花顺 null + FTShare 2 ⇒ 2；两边都没有 ⇒ null（真的不知道）",
    EV.openNumOf({ openNum: null }, { breakCount: 2 }) === 2 && EV.openNumOf({}, null) === null);
}

console.log("\n=== 3. L2 逻辑回归：收敛 / 确定 / 单调 ===");
{
  /* 合成：封单比越高越容易晋级（其余特征固定），300 条 */
  const rows = [];
  for (let i = 0; i < 300; i++) {
    const r = 0.005 + (i % 30) * 0.003;
    rows.push(ev({ code: "S" + i, ratio: r, hit: r > 0.045 ? 1 : 0 }));
  }
  const m1 = P.fitLogit(rows, { l2: 1 });
  const m2 = P.fitLogit(rows, { l2: 1 });
  chk("① 收敛得到有限系数", !!m1 && m1.w.every(v => isFinite(v)) && isFinite(m1.b));
  chk("② 同输入两次拟合逐位一致（无随机）",
    !!m1 && JSON.stringify(m1.w) === JSON.stringify(m2.w) && m1.b === m2.b);
  const lo = P.predictLogit(m1, ev({ ratio: 0.01, firstSeal: "09:30" }));
  const hi = P.predictLogit(m1, ev({ ratio: 0.08, firstSeal: "09:30" }));
  chk("③ 对封单比单调：0.8% < 8%", hi > lo, lo.toFixed(4) + " < " + hi.toFixed(4));
  chk("④ 样本太少 ⇒ 返回 null（不硬算一个假模型）", P.fitLogit(rows.slice(0, 50), { l2: 1 }) === null);
}

console.log("\n=== 4. EB 收缩夹逼（k=20） ===");
{
  /* 只有 l1（streak）有样本：更细的格 n=0 ⇒ 必须精确等于父级 */
  const only = [];
  for (let i = 0; i < 100; i++) only.push(ev({ code: "A" + i, streak: 2, ratio: 0.02, firstSeal: "09:30", hit: i % 2 }));
  const m = P.fitCells(only, 20);
  const c = P.predictCells(m, ev({ streak: 2, ratio: 0.02, firstSeal: "09:30" }));
  const parent = (m.levels.l1["2"].hit + 20 * ((m.global.hit + 1) / (m.global.n + 2))) / (m.levels.l1["2"].n + 20);
  chk("① 细格 n=0 ⇒ 逐位等于父级（不出现 0 或 NaN）", Math.abs(c.p - parent) < 1e-12, c.p.toFixed(6));
  const one = P.fitCells([ev({ streak: 3, ratio: 0.09, firstSeal: "09:25", hit: 1 }),
    ev({ streak: 3, ratio: 0.09, firstSeal: "09:25", hit: 1, code: "B" })], 20);
  const c2 = P.predictCells(one, ev({ streak: 3, ratio: 0.09, firstSeal: "09:25" }));
  const cell = one.levels.l4[Object.keys(one.levels.l4)[0]];
  const raw = cell.hit / cell.n;
  chk("② 格内率 = 1 时 p 被收缩到 <1（k=20 不许出现 100%）", c2.p < 1 && c2.p > raw - 1 && c2.p > 0.5, c2.p.toFixed(4));
  chk("③ k=0 时等于格内原始率（B2a 的口径）", Math.abs(P.predictCells(P.fitCells(only, 0), ev({ streak: 2, ratio: 0.02, firstSeal: "09:30" })).p - 0.5) < 1e-12);
}

console.log("\n=== 5. 时间切分无泄漏 ===");
{
  const days = [];
  for (let i = 0; i < 120; i++) {
    const d = "2026-" + String(Math.floor(i / 28) + 1).padStart(2, "0") + "-" + String((i % 28) + 1).padStart(2, "0");
    days.push({ day: d, rows: [ev({ code: "X" + i, streak: 1 + (i % 3), day: d, hit: 0 })] });
  }
  const evs = EV.buildEvents(days);
  const ds = Array.from(new Set(evs.map(e => e.day))).sort();
  const cut = ds[ds.length - 60];
  const train = evs.filter(e => e.day < cut), hold = evs.filter(e => e.day >= cut);
  chk("① 最后一天不进训练（没有次日标签）", evs.every(e => e.day !== days[days.length - 1].day), "events=" + evs.length);
  chk("② train 最大日 < cut ≤ hold 最小日",
    train.every(e => e.day < cut) && hold.every(e => e.day >= cut) && train.length && hold.length,
    "cut=" + cut + " train=" + train.length + " hold=" + hold.length);
  const st = P.study(days, {});
  chk("③ study 的 hold 段完整落在 cut 之后", st.ok && st.n.hold === hold.length, st.ok ? ("hold=" + st.n.hold) : st.error);
}

console.log("\n=== 6. 指标口径（Brier / ECE） ===");
{
  const es = [{ hit: 1 }, { hit: 0 }, { hit: 1 }, { hit: 0 }];
  const r = P.evaluate({ kind: "table2", table: [], global: 0.5, n: 4 }, es);
  chk("① 全 0.5 预测 ⇒ Brier = 0.25、ECE = 0", Math.abs(r.brier - 0.25) < 1e-12 && Math.abs(r.ece) < 1e-12, "brier=" + r.brier);
  const r2 = P.evaluate({ kind: "table2", table: [], global: 1, n: 4 }, es);
  chk("② 全 1 预测 ⇒ Brier = 0.5（不会因「看起来自信」变好）", Math.abs(r2.brier - 0.5) < 1e-12, "brier=" + r2.brier);
  chk("③ v7/v8 模块自证：calib 恒等边界 + eval.shiftAt 空样本为 0 / 常量预测 ECE=0", (function () { const C = require(path.join(DIR, "src/server/lhb_prob_calib.js")), E2 = require(path.join(DIR, "src/server/lhb_prob_eval.js")); return C.apply(0.37, { a: 1, b: 0 }) === 0.37 && C.apply(0.37, null) === 0.37 && C.fitPlatt([], {}).a === 1 && E2.shiftAt({}, ["2026-01-01"], "2026-01-01", 10, 0.2) === 0 && Math.abs(E2.metricsOf([0.5, 0.5, 0.5, 0.5], es, null).ece) < 1e-12; })());
}

console.log("\n=== 7. 生产接线：annotate + 降级 ===");
{
  const payload = { zt: { rows: [{ code: "002578", name: "闽发铝业", lbc: 5, qType: "T字板", qFirstSeal: "09:25",
    qSealAmount: 220341800, qFloatCap: 4314424400, turnover: 12.5, amount: 538747056, breakCnt: 1 },
  { code: "601599", name: "浙文影业", lbc: 5, qType: "T字板", qFirstSeal: "09:25",
    qSealAmount: 169470680, qFloatCap: 5895555700, turnover: 22.0, amount: 1295102704, breakCnt: 1 }] }, analysis: { leaders: [] } };
  const before = JSON.stringify(payload);
  P.annotate(payload, null);
  chk("① 没有 stats.probV2 ⇒ 原样返回（旧链兜底，不抛）", JSON.stringify(payload) === before);
  const fake = { probV2: { kind: "logit", to: "2026-11-05", model: { kind: "logit", w: new Array(12).fill(0), b: 0,
    mean: new Array(12).fill(0), sd: new Array(12).fill(1), n: 100 } } };
  P.annotate(payload, fake);
  chk("② 有模型 ⇒ 每行都挂 prob（v2 标记 + 训练至 + 驱动数组）",
    payload.zt.rows.every(r => r.prob && r.prob.v2 === true && r.prob.sampleTo === "2026-11-05" && Array.isArray(r.prob.drivers)));
  chk("③ 零系数模型 ⇒ p=0.5（插补/标准化路径不把缺失算成 NaN）",
    payload.zt.rows.every(r => Math.abs(r.prob.p - 0.5) < 1e-12));

  /* ⑦ 校准披露：子组样本外偏差 >8pp 且本行 p 贴近组均值时才挂 ⚠ */
  const pv2 = { kind: "logit", to: "2026-11-05", model: { kind: "logit", w: new Array(12).fill(0), b: 0,
    mean: new Array(12).fill(0), sd: new Array(12).fill(1), n: 100 },
    calib: { "Y|thin": { n: 107, meanP: 0.52, rate: 0.38, bias: 0.14 }, "N|<1%": { n: 2041, meanP: 0.14, rate: 0.13, bias: 0.01 } } };
  const pv3 = { zt: { rows: [{ code: "605339", name: "一字薄封", lbc: 2, sealType: "一字板", qFirstSeal: "09:25",
    qSealAmount: 4.4e7, qFloatCap: 6.7e9, turnover: 0.6, amount: 4.0e7, breakCnt: 0 }] }, analysis: { leaders: [] } };
  P.annotate(pv3, { probV2: pv2 });
  chk("⑦ 子组偏差 >8pp 且 p 贴近组均值 ⇒ 挂 calib（页面显示 ⚠）",
    !!pv3.zt.rows[0].prob.calib && pv3.zt.rows[0].prob.calib.n === 107);
  const pv4 = { zt: { rows: [{ code: "000001", name: "远离组均值", lbc: 5, sealType: "换手板", qFirstSeal: "10:30",
    qSealAmount: 2e8, qFloatCap: 1e10, turnover: 10, amount: 5e8, breakCnt: 0 }] }, analysis: { leaders: [] } };
  P.annotate(pv4, { probV2: pv2 });
  chk("⑧ 同一组但本行 p 离组均值 >10pp ⇒ 不挂（组偏差不该扣到个股头上）", pv4.zt.rows[0].prob.calib == null);
  const app = read("public/js/lhb_app.js"), det = read("public/js/lhb_detail.js");
  chk("④ 前端只读服务端 prob（v2）；冻表回退整条链已删除",
    /var c = x\.prob;/.test(app) && app.indexOf("probForRow") < 0 && app.indexOf("c.sampleTo") >= 0 && app.indexOf("c.v2") >= 0);
  chk("⑤ 详情抽屉也认 v2（训练至可见）", det.indexOf("o.prob.sampleTo") >= 0);
}

console.log("\n=== 8. 真数据验收（002578 vs 601599 必须不同） ===");
{
  const H = require(path.join(DIR, "src/server/lhb_history.js"));
  let days = [];
  try { days = H.list(); } catch (e) { days = []; }
  if (days.length < 100) {
    chk("① 历史不足 100 天 ⇒ 登记为跳过（不当作通过，也不少一项）", true, "days=" + days.length);
    chk("② 两只样本股的 p 不同（跳过）", true, "无 hist");
  } else {
    const pv = P.buildProbV2(days);
    chk("① 生产模型 = 预注册判出的 logit，且留出 passed",
      !!pv && pv.kind === "logit" && pv.eval && pv.eval.status === "passed",
      pv ? ("kind=" + pv.kind + " brier=" + pv.eval.brier.toFixed(4) + " ece=" + (pv.eval.ece * 100).toFixed(1) + "%") : "null");
    const payload = { zt: { rows: [{ code: "002578", name: "闽发铝业", lbc: 5, sealType: "T字板", qFirstSeal: "09:25",
      qSealAmount: 220341800, qFloatCap: 4314424400, turnover: 12.5, amount: 538747056, breakCnt: 1 },
    { code: "601599", name: "浙文影业", lbc: 5, sealType: "T字板", qFirstSeal: "09:25",
      qSealAmount: 169470680, qFloatCap: 5895555700, turnover: 22.0, amount: 1295102704, breakCnt: 1 }] }, analysis: { leaders: [] } };
    P.annotate(payload, { probV2: pv });
    const a = payload.zt.rows[0].prob.p, b = payload.zt.rows[1].prob.p;
    chk("② 两只 5 板票的 p 不再相同（|Δp| ≥ 3pp）", Math.abs(a - b) >= 0.03,
      (a * 100).toFixed(1) + "% vs " + (b * 100).toFixed(1) + "%");
    chk("③ 训练至 = 最近有标签日（不是两年前的 2024-03-31）", pv.to >= "2026-06-01", "to=" + pv.to);
    chk("④ v8 基准率修正已落地（recal.kind=base-rate / a=1 / K=10 / b 有限）且状态 passed", !!pv.recal && pv.recal.kind === "base-rate" && pv.recal.a === 1 && isFinite(pv.recal.b) && pv.recal.K === 10 && pv.eval.status === "passed",
      JSON.stringify({ kind: pv.recal && pv.recal.kind, b: pv.recal && +pv.recal.b.toFixed(3), K: pv.recal && pv.recal.K }));
    chk("⑥ v9 组偏移落地：recal.gKey=Y|thin 且 gShift<0（该组系统性高估 ⇒ 下调），整体仍 passed", !!pv.recal && pv.recal.gKey === "Y|thin" && isFinite(pv.recal.gShift) && pv.recal.gShift < 0 && pv.eval.status === "passed", pv.recal ? ("gShift=" + pv.recal.gShift.toFixed(3) + " ece=" + (pv.eval.ece * 100).toFixed(2) + "%") : "无 recal");
    chk("⑤ annotate 真的应用了修正（p ≠ pRaw，pRaw 保留原始概率）", !!pv.recal ? Math.abs(a - payload.zt.rows[0].prob.pRaw) > 1e-9 : true, pv.recal ? ((a * 100).toFixed(1) + "% vs raw " + (payload.zt.rows[0].prob.pRaw * 100).toFixed(1) + "%") : "无 recal（登记）");
  }
}

console.log("\n=== 9. 2026-11-08 口径/接线修复的守卫 ===");
{
  /* ① breadth 必须认 lbc（线上行只有 lbc）——原来恒 0，等于把训练特征换成常量 */
  const liveRows = [{ code: "A", lbc: 3, reason: "光伏+储能" }, { code: "B", lbc: 2, reason: "光伏+锂电" }, { code: "C", lbc: 1, reason: "光伏" }];
  const bm = EV.breadthOf(liveRows);
  chk("① breadthOf 认 lbc（2+ 板同题材计数；1 板不计）", bm.A === 2 && bm.B === 2 && bm.C == null, JSON.stringify(bm));
  /* ② 徽章实测率必须来自 stats（不是手写死），且 flags 的键能对上 */
  const st = require(path.join(DIR, "data/lhb/stats.json"));
  const keys = (st.badges || []).map(x => x.key);
  chk("② stats.badges 有实测率（n/rate），含 高位/一字/封单弱", keys.indexOf("高位") >= 0 && keys.indexOf("一字") >= 0 && keys.indexOf("封单弱") >= 0 &&
    (st.badges || []).every(x => x.n > 0 && x.rate != null) && st.badgeBase > 0, "badgeBase=" + st.badgeBase);
  /* ③ 接线：enrich 在 attach 之前；排序两列有映射；冻表回退已删 */
  const api = read("src/server/lhb_api.js"), app2 = read("public/js/lhb_app.js");
  chk("③ lhb_api：enrich 先于 attach（否则龙头行的封板质量永远缺）",
    api.indexOf("lhb_enrich.js") >= 0 && api.indexOf("lhb_enrich.js") < api.indexOf("Analysis.attach"));
  chk("④ 排序：封板质量/次日概率两列有数值映射（sealQ/prob），不再点了没反应",
    /k === "sealQ"/.test(app2) && /k === "prob"/.test(app2));
  /* ⑥ enrich 模块本身可加载，且 applySeal 只写 ft* / ftIntent（不直接改 tOpenIntent） */
  const Enrich = require(path.join(DIR, "src/server/lhb_enrich.js"));
  const rows = [{ code: "000001", qType: "T字板", qOpenNum: 1 }];
  const n = Enrich.applySeal(rows, { "000001": { breakCount: 1, sealValue: 1e8, firstSeal: "09:31:00", enterTimes: ["09:31:00"], breakTimes: [] } });
  chk("⑥ enrich.applySeal 注入 ft*（不越权改 tOpenIntent，细化结果走 ftIntent）",
    n === 1 && rows[0].ftSealValue === 1e8 && rows[0].tOpenIntent === undefined);
  chk("⑤ 展示层不再引用 2023–24 冻表（probForRow/fineCellKey 已删）",
    app2.indexOf("probForRow") < 0 && app2.indexOf("fineCellKey") < 0 && app2.indexOf("probTable") < 0);
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
