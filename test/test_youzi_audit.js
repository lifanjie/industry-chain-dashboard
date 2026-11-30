#!/usr/bin/env node
/* =============================================================================
 * test_youzi_audit.js — 游资覆盖率审计工具的离线守卫（2026-11-30 新增）
 *
 * 覆盖：
 *   ① 机构口径（机构专用/股通/自然人/投资者…）**不进分母**；
 *   ② 覆盖率按 A/B 与 C 分层统计，A/B+C 可相加；
 *   ③ 未标注 Top：只列**没有标签**的营业部、按金额降序、截断生效；
 *   ④ 空样本不产生 NaN / 假 0%；
 *   ⑤ 只读守卫：工具源码里**没有**写名单/写文件的调用（它只报，不改动作）。
 *
 * 零网络（只测纯函数与源码）。判据：node test/test_youzi_audit.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const A = require(path.join(ROOT, "tools", "youzi_seats_audit.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
const AB = { cats: ["youzi"], alias: "章盟主", conf: "A" };
const B = { cats: ["quant"], alias: null, conf: "B" };
const C = { cats: ["quant"], alias: null, conf: "C" };
const row = (name, buy, sell, tag) => ({ name: name, buy: buy, sell: sell, youzi: tag || null });

console.log("=== 1. 机构口径不进分母 ===");
{
  const agg = A.aggOf([
    row("机构专用", 1e10, 0, null), row("深股通专用", 9e9, 0, null), row("沪股通专用", 8e9, 0, null),
    row("自然人", 7e9, 0, null), row("中小投资者", 6e9, 0, null), row("其他", 1e9, 0, null),
    row("甲证券股份有限公司上海江苏路证券营业部", 1e8, 2e7, AB)
  ]);
  chk("① 6 条机构/通道/自然人被排除，只剩 1 家营业部；金额 = 买+卖 = 1.2 亿",
    agg.size === 1 && agg.get("甲证券股份有限公司上海江苏路证券营业部").buy === 1e8 &&
    A.isInst("机构专用") && A.isInst("深股通专用") && A.isInst("QFII") && !A.isInst("甲证券股份有限公司上海江苏路证券营业部"),
    "size=" + agg.size);
}

console.log("\n=== 2. 分层覆盖率 ===");
{
  const agg = A.aggOf([
    row("甲", 1e8, 0, AB), row("乙", 5e7, 0, B), row("丙", 3e7, 0, C), row("丁", 2e7, 0, null)
  ]);
  const c = A.coverageOf(agg);
  chk("① A/B 行 2 / 金额 1.5 亿；C 行 1 / 0.3 亿；未标注 1 家",
    c.rows === 4 && c.abRows === 2 && c.abAmt === 1.5e8 && c.cRows === 1 && c.cAmt === 3e7 && c.seats === 4,
    JSON.stringify(c));
  chk("② 负向：把 C 也算进 A/B 会得到 4 行 —— 分层的意义就在这里（A/B 只认 A/B）", c.abRows !== 4 && c.cRows === 1);
  const empty = A.coverageOf(new Map());
  chk("③ 空样本：全 0、无 NaN（页面/JSON 不会出现 NaN）",
    empty.rows === 0 && empty.amt === 0 && Number.isFinite(empty.abAmt) && Number.isFinite(empty.cAmt));
}

console.log("\n=== 3. 未标注 Top ===");
{
  const agg = A.aggOf([
    row("大未标注", 9e7, 0, null), row("中未标注", 5e7, 0, null), row("已标注", 9e8, 0, AB), row("机构专用", 9e10, 0, null)
  ]);
  const top = A.topUnlabeled(agg, 1);
  chk("① 只列未标注、按金额降序、top 截断生效（已标注/机构都不在）",
    top.length === 1 && top[0].name === "大未标注" && top[0].amount === 9e7 && top[0].yi === 0.9,
    JSON.stringify(top));
  const all = A.topUnlabeled(agg, 10);
  chk("② 负向：top=10 时能看到第二名（证明 ① 的截断不是恒为 1 条）",
    all.length === 2 && all[1].name === "中未标注");
  chk("③ 每条只有 name/rows/amount/yi（不夹带标签、不做建议）",
    Object.keys(all[0]).sort().join(",") === "amount,name,rows,yi");
}

console.log("\n=== 4. 只读守卫 + 样本闸门 ===");
{
  const src = fs.readFileSync(path.join(ROOT, "tools", "youzi_seats_audit.js"), "utf8");
  chk("① 工具不写任何文件（只读：没有 writeFileSync / 不调 buildModuleText）",
    src.indexOf("writeFileSync") < 0 && src.indexOf("buildModuleText") < 0 && src.indexOf("--apply") < 0);
  chk("② 样本闸门常量在：天数 <5 或行数 <1000 ⇒ 只报「样本不足」（exit 2）",
    A.MIN_DAYS === 5 && A.MIN_ROWS === 1000 && /样本不足/.test(src) && /process\.exit\(2\)/.test(src));
  chk("③ 负向：把 MIN_ROWS 当成 0 就失去护栏 —— 断言它确实 > 0", A.MIN_ROWS > 0 && A.MIN_DAYS > 0);
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
