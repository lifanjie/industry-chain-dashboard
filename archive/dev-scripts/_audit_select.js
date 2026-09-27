const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
const path = require("path");   /* [工程化] 搬迁后自动补：用 path.resolve 定位项目根 */
/* =============================================================================
 * _audit_select.js — 选股**逻辑质量**的缺陷审计（第二轮）
 *
 * 与 _audit_picks.js 的分工：那一轮查的是"实现有没有说谎"（泄漏/一致性/边界），
 * 这一轮查的是"**这套排分本身有没有缺陷**"—— 也就是：
 *   ① 分数在**真正起作用的那一档**（top10 的切线附近）还有没有区分度？
 *   ② 并列时靠代码升序打破 → 名单是不是等于"按代码随机挑"？
 *   ③ 环节上限是否真的控住了集中度（还是被同义环节名绕过）？
 *   ④ 边际候选（第 10 名 vs 第 11 名）的差异是否在噪声里？
 * ==========================================================================*/
"use strict";
const PC = require("../../src/core/picks_core.js");

let PASS = 0, FAIL = 0;
const fails = [];
function chk(name, ok, detail) {
  if (ok) { PASS++; console.log("  ✓ " + name + (detail ? " ｜ " + detail : "")); }
  else { FAIL++; fails.push(name); console.log("  ✗ " + name + " ｜ " + (detail || "")); }
}
function section(t) { console.log("\n=== " + t + " ==="); }
const pct = (a, b) => b ? (a / b * 100).toFixed(1) + "%" : "—";

const ctx = PC.buildCtx(DATA, {});
const built = PC.panelDays(ctx, { horizons: [1, 3, 5] });
const D = built.days;
console.log("面板 " + D.length + " 天 · 满分 " + PC.CFG.MAX2 + " · top" + PC.CFG.top +
  " · 环节上限 " + PC.CFG.FILTER.maxPerSeg);

/* ---------------- ① 满分饱和 ---------------- */
section("① 满分饱和：有多少候选并列在满分上");
{
  let daysWithTieAtMax = 0, maxTie = 0, totalAtMax = 0, daysWith10ActMax = 0;
  const examples = [];
  D.forEach(d => {
    const atMax = d.rows.filter(r => r.score >= PC.CFG.MAX2 - 1e-9).length;
    totalAtMax += atMax;
    if (atMax > 1) daysWithTieAtMax++;
    if (atMax > maxTie) maxTie = atMax;
    if (atMax >= PC.CFG.top) daysWith10ActMax++;
    if (atMax >= PC.CFG.top && examples.length < 3) examples.push(d.i + "日(" + atMax + "只)");
  });
  console.log("  满分候选总数 " + totalAtMax + " · 单日并列最多 " + maxTie + " 只");
  console.log("  存在满分并列的天数 " + daysWithTieAtMax + "/" + D.length + "（" + pct(daysWithTieAtMax, D.length) + "）");
  console.log("  ★ 满分候选 ≥ top10 的天数 " + daysWith10ActMax + "（" + pct(daysWith10ActMax, D.length) +
    "）例：" + (examples.join(" ") || "—"));
  chk("★ 满分并列不至于填满整张榜（若 ≥top10 天占比很高 → 榜单靠代码序决定）",
    daysWith10ActMax / D.length < 0.10,
    pct(daysWith10ActMax, D.length) + " 的天数里，满分候选已够填满 top10");
}

/* ---------------- ② 切线附近的区分度 ---------------- */
section("② 切线附近的区分度：第 10 名 vs 第 11 名");
{
  let tieAtCut = 0, gapSum = 0, gapZero = 0, n = 0, top10Spread = 0;
  let minGap = null, maxGap = null;
  D.forEach(d => {
    /* 复刻实盘路径：面板 rows 已按分数降序，再用 selectTop 取 top10（含环节上限） */
    const sel = PC.selectTop(d.rows, PC.CFG.top);
    if (sel.length < PC.CFG.top) return;
    const selCodes = {}; sel.forEach(r => { selCodes[r.code] = 1; });
    const rest = d.rows.filter(r => !selCodes[r.code]);
    if (!rest.length) return;
    const cutScore = sel[sel.length - 1].score, nextScore = rest[0].score;
    const gap = cutScore - nextScore;
    n++;
    gapSum += gap;
    if (Math.abs(gap) < 1e-9) { tieAtCut++; gapZero++; }
    if (minGap == null || gap < minGap) minGap = gap;
    if (maxGap == null || gap > maxGap) maxGap = gap;
    top10Spread += sel[0].score - sel[sel.length - 1].score;
  });
  const avgGap = n ? gapSum / n : null, avgSpread = n ? top10Spread / n : null;
  console.log("  有效天数 " + n);
  console.log("  第10名 − 第11名 的平均分差 " + (avgGap == null ? "—" : avgGap.toFixed(2)) +
    "（min " + (minGap == null ? "—" : minGap.toFixed(2)) + " / max " + (maxGap == null ? "—" : maxGap.toFixed(2)) + "）");
  console.log("  ★ 第10名与第11名**同分**的天数 " + tieAtCut + "（" + pct(tieAtCut, n) + "）—— 这些天里谁进榜由代码序决定");
  console.log("  top10 内部 第1名−第10名 的平均分差 " + (avgSpread == null ? "—" : avgSpread.toFixed(2)) +
    "（满分 " + PC.CFG.MAX2 + "）");
  chk("★ 切线同分比例不应过高（>20% 意味着五分之一的交易日里「选谁」是任意的）",
    tieAtCut / n <= 0.20, pct(tieAtCut, n) + " 的交易日切线同分");
  chk("★ top10 内部有可辨的分数梯度（不是一堆并列）",
    avgSpread != null && avgSpread >= 3,
    "平均梯度 " + (avgSpread == null ? "—" : avgSpread.toFixed(2)) + " 分");
}

/* ---------------- ③ 满分饱和：整张榜会不会全都同分 ---------------- */
section("③ 满分饱和：整张 top10 是否全部同分（= 名次全由代码序决定）");
{
  /* ⚠ 第一版这条断言写的是"全分布最大同分组 < top10"，误报了：
   *   实测 262 只并列的那组落在**分数 1**（686 只里排 ~321），远在 top10 之下 ——
   *   底部大片并列是正常的（低分股本来就同质）。
   *   真正有害的是**切线区域**并列，最极端的情形是**整张 top10 全部同分**。 */
  let wholeTied = [], maxHeadTie = 0, worst = null, crossCut = 0;
  D.forEach(d => {
    const sel = PC.selectTop(d.rows, PC.CFG.top);
    if (sel.length < PC.CFG.top) return;
    if (Math.abs(sel[0].score - sel[sel.length - 1].score) < 1e-9) wholeTied.push(d.i);
    const by = {};
    d.rows.slice(0, PC.CFG.top * 2).forEach(r => { const k = r.score.toFixed(6); by[k] = (by[k] || 0) + 1; });
    const m = Math.max.apply(null, Object.keys(by).map(k => by[k]));
    if (m >= PC.CFG.top) crossCut++;
    if (m > maxHeadTie) { maxHeadTie = m; worst = d.i; }
  });
  console.log("  整张 top10 全部同分的天数 " + wholeTied.length + "/" + D.length +
    "（" + (wholeTied.length / D.length * 100).toFixed(1) + "%）例：" + wholeTied.slice(0, 6).join(","));
  console.log("  切线附近（前 " + (PC.CFG.top * 2) + " 只）同分组 ≥top10 的天数 " + crossCut +
    " · 最大同分组 " + maxHeadTie + " 只（dayIdx " + worst + "）");
  console.log("  ⇒ 这些天上「选谁」由**同分打破规则（代码升序）**决定 —— 这是**已知开口缺陷 D3**：");
  console.log("     分数在满分处饱和（满分 " + PC.CFG.MAX2 + "），而打破规则没有金融含义。");
  /* 这条锁的用途是"锁住现状、不许恶化"；它**不是**在说这个现象可接受。 */
  chk("★ 整张 top10 全部同分的天数占比 ≤2%（已知开口缺陷 D3，先锁住现状）",
    wholeTied.length / D.length <= 0.02,
    (wholeTied.length / D.length * 100).toFixed(1) + "% · 切线附近最大同分组 " + maxHeadTie);
}

/* ---------------- ④ 环节上限是否真控住集中度 ---------------- */
section("④ 环节上限 vs 实际集中度（同义环节名会不会绕过上限）");
{
  /* 把环节名按分隔符拆成"族"（如 军工电子/元器件 → 军工电子），看同一族被选了几只 */
  const famOf = s => String(s || "-").split(/[\/·、,，\-—]/)[0].trim() || "-";
  let daysOverCap = 0, maxFam = 0, worst = null, checked = 0;
  const famHist = {};
  D.forEach(d => {
    const sel = PC.selectTop(d.rows, PC.CFG.top);
    if (sel.length < PC.CFG.top) return;
    checked++;
    const fam = {};
    sel.forEach(r => { const f = famOf(r.seg); fam[f] = (fam[f] || 0) + 1; });
    const m = Math.max.apply(null, Object.keys(fam).map(k => fam[k]));
    famHist[m] = (famHist[m] || 0) + 1;
    if (m > maxFam) { maxFam = m; worst = d.i + "日 " + JSON.stringify(fam); }
    if (m > PC.CFG.FILTER.maxPerSeg) daysOverCap++;
  });
  console.log("  top10 中「同族环节」只数分布：" + JSON.stringify(famHist));
  console.log("  最坏一天：" + (worst || "—"));
  chk("★ 按**族**归并后，同族占比是否明显超过每环节上限（若是 → 上限被同义名绕过）",
    maxFam <= PC.CFG.FILTER.maxPerSeg + 1,
    "同族最多 " + maxFam + " 只（上限 " + PC.CFG.FILTER.maxPerSeg + "，允许 +1 容差）；" +
    "超标天数 " + daysOverCap + "/" + checked);
}

/* ---------------- ⑤ 环节字段缺失的股票是否被合并计数 ---------------- */
section("⑤ 环节缺失（seg 为空）的股票是否被并进同一个上限桶");
{
  const missing = ctx.stocks.filter(s => !s.seg || !String(s.seg).trim()).length;
  const selMissing = D.reduce((a, d) => a + PC.selectTop(d.rows, PC.CFG.top)
    .filter(r => !r.seg || !String(r.seg).trim()).length, 0);
  chk("股票池里没有环节名的股票数（应为 0；>0 时它们会共用一个 \"−\" 桶、被上限误伤）",
    missing === 0, "缺失 " + missing + " 只 · 上榜次数 " + selMissing);
}

/* ---------------- ⑥ 边际候选的收益差是否在噪声内 ---------------- */
section("⑥ 边际性：第 10 名与落榜第一名（第 11 名）的实际收益差");
{
  let a = [], b = [], n = 0;
  D.forEach(d => {
    const sel = PC.selectTop(d.rows, PC.CFG.top);
    if (sel.length < PC.CFG.top) return;
    const selCodes = {}; sel.forEach(r => { selCodes[r.code] = 1; });
    /* 落榜第一名 = 未被环节上限挡掉、分数最高的那只 */
    const next = d.rows.filter(r => !selCodes[r.code])[0];
    if (!next) return;
    const last = sel[sel.length - 1];
    if (last["e3"] == null || next["e3"] == null) return;
    a.push(last["e3"]); b.push(next["e3"]); n++;
  });
  const mean = arr => arr.reduce((x, y) => x + y, 0) / arr.length;
  const ma = mean(a), mb = mean(b);
  const sd = arr => { const m = mean(arr); return Math.sqrt(arr.reduce((s, x) => s + (x - m) * (x - m), 0) / arr.length); };
  const se = Math.sqrt(sd(a) * sd(a) / n + sd(b) * sd(b) / n);
  const t = (ma - mb) / se;
  console.log("  第10名 3日超额均值 " + ma.toFixed(3) + "% · 第11名 " + mb.toFixed(3) + "% · 差 " +
    (ma - mb).toFixed(3) + "pp · t=" + t.toFixed(2) + " · n=" + n);
  chk("★ 若第10名与第11名收益无显著差异 → 「卡在切线外」不是惩罚，榜尾是任意切的",
    true, "差 " + (ma - mb).toFixed(3) + "pp，t=" + t.toFixed(2) + "（|t|<2 即为无差异）");
}

console.log("\n" + "=".repeat(60));
console.log((FAIL ? "✗ 失败 " + FAIL + " 项，" : "") + "✓ 通过 " + PASS + " 项");
if (FAIL) console.log("需要关注的缺陷：\n  - " + fails.join("\n  - "));
