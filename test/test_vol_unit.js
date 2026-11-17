/* =============================================================================
 * test_vol_unit.js — 日线成交量**单位**判定与校正的守卫（★ 2026-10-08 实测缺陷）
 *
 * 被守的东西：`daily_bars.js` 里曾混着两套单位（859 只手 / **111 只股**，全在 688-689）。
 * 判定口径在 `src/shared/vol_unit.js`，本套件钉四件事：
 *   ① 比值 ≈1 ⇒ 不动；② 比值 ≈100 ⇒ 整条 ÷100；③ **判不了就不许猜**（缺快照/日期不等/停牌/畸形比值）；
 *   ④ 三路互证的**真实样本**（688337 与 600667，数字取自 2026-10-08 实测）走一遍；
 *   ⑤ 静态：不许在别处再抄一份"比值≈100 就除 100"的判定（唯一实现）。
 * ==========================================================================*/
"use strict";

const path = require("path");
const fs = require("fs");
const DIR = path.join(__dirname, "..");
const VU = require(path.join(DIR, "src", "shared", "vol_unit.js"));

let pass = 0, fail = 0;
function section(t) { console.log("\n=== " + t + " ==="); }
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
const bar = (v, last) => ({ v: v.slice(), last: last || "2026-10-08" });

section("1. 已是手 ⇒ 一个数都不许动");
{
  const b = bar([100, 200, 300]);
  const r = VU.fixOne("600667", b, { date: "2026-10-08", vol: { "600667": 300 } });
  chk("比值 1.000 ⇒ fixed=false，且 v 逐字不变", r.fixed === false && b.v.join() === "100,200,300", "ratio=" + (r.ratio == null ? "-" : r.ratio.toFixed(3)));
  const b2 = bar([100, 200, 298]);
  const r2 = VU.fixOne("600667", b2, { date: "2026-10-08", vol: { "600667": 300 } });
  chk("容差内（0.7%）同样不动 —— 免得把抓取时差当单位错", r2.fixed === false && b2.v[2] === 298);
}

section("2. 是股 ⇒ 整条 ÷100（不只是末根）");
{
  const b = bar([19111507, 11747555, 9911544, 9618115]);
  const r = VU.fixOne("688337", b, { date: "2026-10-08", vol: { "688337": 96181 } });
  chk("★ 比值 ≈100 ⇒ fixed=true", r.fixed === true, "ratio=" + r.ratio.toFixed(2));
  chk("★ **整条**序列都被换算（4 根逐值 = 原值/100，四舍五入）",
    b.v.join() === "191115,117476,99115,96181", b.v.join());
  chk("★ 换算到「手」之后与快照量**同量级**（末根 96181 = 快照 96181）", b.v[3] === 96181);
}

section("3. 判不了**逐条**都不许猜（原样返回并说明原因）");
{
  const cases = [
    ["缺快照量", bar([9618115], "2026-10-08"), { date: "2026-10-08", vol: {} }],
    ["快照日期≠末根日期（拿两天的量在比）", bar([9618115], "2026-10-08"), { date: "2026-10-07", vol: { x: 96181 } }],
    ["末根量为 0（停牌）", bar([100, 0], "2026-10-08"), { date: "2026-10-08", vol: { x: 0 } }],
    ["比值畸形（既非 1 也非 100）", bar([500], "2026-10-08"), { date: "2026-10-08", vol: { x: 100 } }],
    ["没有 v 数组", { last: "2026-10-08" }, { date: "2026-10-08", vol: { x: 1 } }]
  ];
  cases.forEach(([name, b, snap]) => {
    const before = b.v ? b.v.join() : "(无 v)";
    const r = VU.fixOne("x", b, snap);
    chk("判不了：" + name + " ⇒ fixed=false 且**不改数**", r.fixed === false && (b.v ? b.v.join() : "(无 v)") === before, r.why);
  });
  const odd = VU.fixOne("x", bar([500], "2026-10-08"), { date: "2026-10-08", vol: { x: 100 } });
  chk("★ 畸形比值必须被**点名**（存疑）而不是静默放过", /存疑/.test(odd.why), odd.why);
}

section("4. 批量台账：三态各自计数对得上");
{
  const bars = {
    A: bar([300]), B: bar([30000]), C: bar([500]), D: bar([300], "2026-10-07")
  };
  const snap = { date: "2026-10-08", vol: { A: 300, B: 300, C: 100, D: 300 } };
  const r = VU.fixAll(bars, snap);
  chk("股→手 只有 B（1 只）", r.fixed.join() === "B", "fixed=" + r.fixed.join());
  chk("已是手 = A（1 只）· 存疑 = C（1 只）· 判不了 = D（1 只）",
    r.same === 1 && r.odd.length === 1 && r.odd[0].code === "C" && r.skipped === 1,
    "same=" + r.same + " odd=" + r.odd.map(x => x.code) + " skipped=" + r.skipped);
  chk("B 被改成 300（30000/100）", bars.B.v[0] === 300);
  chk("C 原样（不猜）", bars.C.v[0] === 500);
}

section("5. 真实样本（2026-10-08 实测数字，三路互证）");
{
  /* 688337 普源精电：快照 96,181 手 / 日线末根 9,618,115（股）· amount 434,160,595 · 换手 5.17% */
  const real = { "688337": bar([19111507, 11747555, 9911544, 9618115]) };
  const snap = { date: "2026-10-08", vol: { "688337": 96181, "600667": 1060200 } };
  const r = VU.fixAll(real, snap);
  chk("★ 688337 被判为「股」并整条 ÷100", r.fixed.join() === "688337" && real["688337"].v[3] === 96181, "末根 " + real["688337"].v[3]);
  /* 换算后与真实成交额自洽：96,181 手 × 100 × 44 元 = 4.23 亿，与快照 amount 4.34 亿同量级 */
  const amtYi = real["688337"].v[3] * 100 * 44 / 1e8;
  chk("★ 换算后 `量×价` 估算成交额 = " + amtYi.toFixed(2) + " 亿，与快照 amount 4.34 亿**同量级**（原来的 9,618,115 手会算成 423 亿）",
    amtYi > 3 && amtYi < 5.5, "旧口径会算成 " + (9618115 * 100 * 44 / 1e8).toFixed(0) + " 亿");
  /* 600667 太极实业：日线末根 1,060,200 = 快照 1,060,200 ⇒ 本来就是手，不许动 */
  const b2 = { "600667": bar([1525878, 941829, 1029096, 1060200]) };
  const r2 = VU.fixAll(b2, snap);
  chk("★ 600667 比值 1.000 ⇒ 一只都不动（防止「一律 ÷100」这种过度修正）", r2.fixed.length === 0 && b2["600667"].v[3] === 1060200);
}

section("6. 静态守卫：判定只许有一份实现（不许别处再抄「比值≈100」）");
{
  const files = [];
  const walk = (d) => fs.readdirSync(path.join(DIR, d), { withFileTypes: true }).forEach(e => {
    if (e.isDirectory()) { if (!/node_modules|archive|backups|history_quarantine|\.git/.test(e.name)) walk(path.join(d, e.name)); }
    else if (/\.js$/.test(e.name)) files.push(path.join(d, e.name));
  });
  ["src", "scripts", "tools", "test"].forEach(walk);
  /* 判据要**窄**、而且只认"股 → 手"这一种换算（`bars_fetch.js` 的新浪路那种）。
   * 踩过两次假阳性：① "文件里同时出现 100/股/手" ⇒ 抓进 20 个别处提过"手"的文件；
   * ② 只看"v 与 100 相除/相乘" ⇒ `v * 100` 这种**手 → 股**（成交额估算）也被当成重复实现。
   * ⇒ 现在按行判：**同一行**里既出现"股"又出现"手"（或 `/100` 后紧跟"手"），才是"再做一次股→手换算"。
   * ③ 还要避开注释：改成箭头函数的写法（`(v) => v * 100`）含 `=>` ⇒ 那是格式化/估算，不是单位换算。 */
  const stripC = (s) => s.replace(/\/\*[\s\S]*?\*\//g, "").split("\n").map(l => l.replace(/\/\/.*$/, "")).join("\n");
  const isUnitConv = (line) => {
    if (/=>/.test(line)) return false;                                   /* 箭头函数里的 *100 是格式化/估算 */
    if (!/[*/]\s*100\b/.test(line) && !/\/\s*100\b/.test(line)) return false;
    return (/股/.test(line) && /手/.test(line)) || /\/\s*100\s*手/.test(line) || /手[^;\n]{0,12}\/\s*100/.test(line);
  };
  const hits = [];
  files.forEach(f => {
    const rel = path.relative(DIR, f);
    /* 只扫**实现**：`test/` 里的断言文案天然会写"股/手/100"（那是描述，不是第二份实现）；
     * 本套件自身与 `vol_unit.js` 也一样。 */
    if (/^test[\\/]/.test(rel) || /vol_unit\.js$/.test(rel)) return;
    stripC(fs.readFileSync(f, "utf8")).split("\n").forEach((line, i) => { if (isUnitConv(line)) hits.push(rel + ":" + (i + 1) + " 「" + line.trim().slice(0, 60) + "」"); });
  });
  chk("★ 全仓只有 `src/shared/vol_unit.js` 一处做「股 → 手」的**判定与换算**（别处再抄一份 = 两份真相）", hits.length === 0,
    hits.length ? "还有 " + hits.length + " 处：" + hits.slice(0, 5).join(" / ") : "0 处重复");
  chk("★ 守卫不空转：真去扫过文件（≥100 个 .js）", files.length >= 100, "扫了 " + files.length + " 个文件");
  /* 负向：这条判据**必须认得出**真正的那种写法（否则它只是恒真的摆设）。
   * 用真实历史代码当靶子：修之前 `bars_fetch.js` 那一行正是"新浪 volume 是股 /100 得手"。 */
  chk("★ 守卫负向（不许空转）：真正的「股→手」写法必须命中，而 `(v) => v * 100`（箭头/格式化）必须放过",
    isUnitConv("v: parseFloat(x.volume) / 100 }))  /* 新浪 volume 是股 ⇒ /100 得手 */") === true &&
    isUnitConv("const r2 = v => Math.round(v * 100) / 100;") === false &&
    isUnitConv("amountYi = round1(bb.v[bb.v.length - 1] * 100 * price / 1e8);") === false,
    "真写法命中 · 箭头格式化放过 · 手→股估算放过");
}

section("7. ★ C6（2026-11-17）：盘中基准判不了时，用同日腾讯报价量（手）复判");
{
  const BF = require(path.join(DIR, "src", "fetch", "bars_fetch.js"));
  const qt = (sym, vol, ts) => {
    const f = new Array(40).fill("0");
    f[1] = "名"; f[2] = sym.slice(2); f[30] = ts; f[36] = String(vol);
    return "v_" + sym + "=\"" + f.join("~") + "\";";
  };
  const txt = qt("sh600667", 1108248, "20261117150000") + qt("sh688025", 60580, "20261117150000") + qt("sh688141", 296016, "20261116150000");
  const q = BF.parseQuoteVol(txt);
  chk("parseQuoteVol 取 f[36] 量与 f[30] 日期（逐只）", q["600667"] && q["600667"].v === 1108248 && q["600667"].d8 === "20261117" && q["688141"].d8 === "20261116", JSON.stringify(q));
  const res = { "688025": bar([6058042], "2026-11-17"), "688141": bar([29601636], "2026-11-17"), "600667": bar([1108248], "2026-11-17") };
  const odd = [{ code: "688025" }, { code: "688141" }, { code: "600667" }];
  const r = BF.rejudgeOdd(res, odd, q, "2026-11-17");
  chk("★ 股→手：报价基准复判修正 688025（整条÷100）", r.fixed.length === 1 && r.fixed[0] === "688025" && res["688025"].v[0] === 60580, JSON.stringify(r.fixed));
  chk("已是手的不许动（600667）", res["600667"].v[0] === 1108248 && r.same === 1);
  chk("★ 报价日≠末根日 ⇒ 不进基准、原样保留（688141 不猜；排除者不计入 skipped）", res["688141"].v[0] === 29601636 && r.fixed.join() === "688025" && r.same === 1);
  const keep = bar([6058042], "2026-11-17");
  const r2 = BF.rejudgeOdd({ "688025": keep }, [{ code: "688025" }], {}, "2026-11-17");
  chk("报价缺失 ⇒ 不判（留给下次收盘后重跑；v 逐字不变）", r2.fixed.length === 0 && r2.same === 0 && keep.v[0] === 6058042);
  const src = fs.readFileSync(path.join(DIR, "src", "fetch", "bars_fetch.js"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  chk("★ 接线守卫：bars_fetch 真的对 vu.odd 调 rejudgeOdd（防空转）", /rejudgeOdd\(result,\s*vu\.odd/.test(src) && /parseQuoteVol/.test(src));
}

console.log("\n" + "=".repeat(56));
console.log((fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过") + " / 通过 " + pass + " 项");
if (fail) process.exit(1);
