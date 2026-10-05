/* =============================================================================
 * test_chip_shape.js — 筹码形态（P0 峰位 / P1 形态判读 / P3 预注册复核）的守卫
 *
 * 为什么单开一套件：这一层跨了**三个面**（内核判据 / 数据包载荷 / 预注册登记与复核入口），
 *   而 `test_cyq.js` 已经很长（长度棘轮）。本套件只盯"这三面彼此对得上、且没有偷偷越界"：
 *     ① `analyzePeaks` 是**纯函数**（不就地改输入、同输入同输出）；
 *     ② 数据包里的形态与阈值**可逐只复算**（生成器标定的 denseMax == 独立算出的中位数）；
 *     ③ 预注册登记 `picks_chip_shape.js` → 复核入口 `cyq_shape_eval.js` 的 flag **必须对得上**
 *        （对不上就是"登记了但复核不了"，那等于没登记）；
 *     ④ **不越界**：没有任何生产路径 require 这份登记（与 gate_candidates 同一处置）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.dirname(__dirname);
const DATA = require(path.join(ROOT, "data_root.js")).DATA;

let pass = 0, fail = 0;
const fails = [];
function chk(label, ok, note) {
  if (ok) { pass++; console.log("  ✓ " + label + (note ? " ｜ " + note : "")); }
  else { fail++; fails.push(label); console.log("  ✗ " + label + (note ? " ｜ " + note : "")); }
}
const section = t => console.log("\n=== " + t + " ===");
const P = (...a) => path.join(ROOT, ...a);
const read = p => fs.readFileSync(p, "utf8");

const Cyq = require(P("src", "core", "cyq_core.js"));
const REG = require(P("src", "core", "picks_chip_shape.js"));

/* ================= 1. 判据是纯函数 ================= */
section("1. analyzePeaks 是纯函数（不就地改输入、同输入同输出）");
{
  const arr = [2, 5, 20, 60, 99, 60, 20, 5, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2];
  const before = JSON.stringify(arr);
  const a = Cyq.analyzePeaks(arr), b = Cyq.analyzePeaks(arr);
  chk("同输入两次调用逐字节相同", JSON.stringify(a) === JSON.stringify(b));
  chk("★ 输入数组未被就地修改", JSON.stringify(arr) === before);
  chk("返回对象只在顶层（没有把内部数组挂到输入上）", arr.p === undefined && arr.peaks === undefined);
  chk("medianSpread 不改输入且对空数组给默认值",
    (() => { const x = [0.3, 0.1, 0.2]; const s = JSON.stringify(x); const m = Cyq.medianSpread(x);
      return JSON.stringify(x) === s && m === 0.2 && Cyq.medianSpread([]) === Cyq.DENSE_MAX; })());
  chk("denseMax 可注入（同一份数组换个阈值就换结论）",
    Cyq.analyzePeaks(arr, { denseMax: 0.5 }).dense === true && Cyq.analyzePeaks(arr, { denseMax: 0.001 }).dense === false,
    "默认阈值 " + Cyq.DENSE_MAX + " 下 spread=" + Cyq.analyzePeaks(arr).spread);
}

/* ================= 2. 数据包：形态与阈值可逐只复算 ================= */
section("2. 数据包（cyq_hist.js）：形态可复算 + 阈值就是实测中位数");
{
  const hp = P("data", "cyq_hist.js");
  const D_OK = fs.existsSync(hp);
  const ND = "判不了：cyq_hist.js 未生成（node src/fetch/cyq_fetch.js）";
  const H = D_OK ? require(hp) : null;
  const HIST = (H && H.CYQ_HIST) || {}, HM = (H && H.CYQ_HIST_META) || {};
  const codes = Object.keys(HIST);
  chk("数据包可读且带 meta", D_OK ? codes.length > 0 && !!HM.algo : true, D_OK ? codes.length + " 只 · algo " + HM.algo : ND);
  chk("★ meta 里带 denseMax（阈值可追溯，不是隐藏常数）", D_OK ? typeof HM.denseMax === "number" && HM.denseMax > 0 : true,
    D_OK ? "denseMax=" + HM.denseMax : ND);
  /* ★ 生成器标定的阈值 == 用数据包里的 r **独立**算出的中位数 */
  const spreads = [];
  const badShape = [];
  let cnt = { single: 0, double: 0, multi: 0 };
  codes.forEach(c => {
    const x = HIST[c];
    if (!x || !x.p || !x.p.shape) { badShape.push(c); return; }
    cnt[x.p.shape] = (cnt[x.p.shape] || 0) + 1;
    if (typeof x.p.spread === "number") spreads.push(x.p.spread);
  });
  chk("每只都带形态 p（缺一只就说明生成器有分支没走）", D_OK ? badShape.length === 0 : true,
    D_OK ? (badShape.slice(0, 4).join(",") || codes.length + " 只全有") : ND);
  chk("★ 三种形态都出现（判据没退化成恒定答案）", D_OK ? (cnt.single > 0 && cnt.double > 0 && cnt.multi > 0) : true,
    D_OK ? JSON.stringify(cnt) : ND);
  chk("★ denseMax == 实测 spread 的中位数（标定过程可独立复算）",
    D_OK ? Cyq.medianSpread(spreads) === HM.denseMax : true,
    D_OK ? "中位数 " + Cyq.medianSpread(spreads) + " vs meta " + HM.denseMax + "（n " + spreads.length + "）" : ND);
  /* ★ 逐只复算：拿 r + meta 的阈值喂回内核，结论必须与数据包逐字段一致 */
  let mismatch = 0, firstBad = "";
  codes.forEach(c => {
    const x = HIST[c];
    if (!x || !Array.isArray(x.p) && !x.p) return;
    const r = String(x.r).split(",").map(Number);
    const rec = Cyq.analyzePeaks(r, { denseMax: HM.denseMax });
    if (JSON.stringify(rec) !== JSON.stringify(x.p)) { mismatch++; if (!firstBad) firstBad = c; }
  });
  chk("★ 每只都能用（r + meta 阈值）逐字段复算出 p（数据包不是「生成时另算了一套」）",
    D_OK ? mismatch === 0 : true, D_OK ? (mismatch ? mismatch + " 只不一致（如 " + firstBad + "）" : codes.length + " 只全部一致") : ND);
  /* 密集/发散两边都要有 —— 一边倒说明阈值没意义 */
  const dN = codes.filter(c => HIST[c].p && HIST[c].p.dense).length;
  chk("★ 密集/发散两边都不是空集（阈值真的在切分，而不是全落一边）",
    D_OK ? dN > codes.length * 0.1 && dN < codes.length * 0.9 : true,
    D_OK ? "密集 " + dN + " / 发散 " + (codes.length - dN) + "（共 " + codes.length + "）" : ND);
}

/* ================= 2b. 形态**进快照包**（2026-10-05：主表/链级榜/手机卡片一列） ================= */
section("2b. 快照包 cyq_data.js 的形态字段（主表/链级榜/手机卡片的数据源）");
{
  const sp = P("data", "cyq_data.js"), hp = P("data", "cyq_hist.js");
  const S_OK = fs.existsSync(sp), H_OK = fs.existsSync(hp);
  const ND = "判不了：cyq_data.js / cyq_hist.js 未生成";
  const S = S_OK ? require(sp) : null, H = H_OK ? require(hp) : null;
  const CYQ = (S && S.CYQ) || {}, CH = (S && S.CYQ_CHAINS) || {}, HIST = (H && H.CYQ_HIST) || {};
  const codes = Object.keys(CYQ);
  const noShape = codes.filter(c => !CYQ[c].shape);
  chk("★ 每只都有 shape（缺了就是主表那列全是 —）", S_OK ? noShape.length === 0 : true,
    S_OK ? (noShape.slice(0, 4).join(",") || codes.length + " 只全有") : ND);
  const badVal = codes.filter(c => CYQ[c].shape && !/^(single|double|multi)$/.test(CYQ[c].shape));
  chk("shape 取值只有 single/double/multi", S_OK ? badVal.length === 0 : true, badVal.slice(0, 4).join(",") || "合法");
  const badDense = codes.filter(c => CYQ[c].dense !== 0 && CYQ[c].dense !== 1);
  chk("dense 是 0/1（不是 true/false 混着写）", S_OK ? badDense.length === 0 : true, badDense.slice(0, 4).join(",") || "合法");
  chk("★ pks 是「价格,价格」且非空（最高峰价位随列显示）", S_OK ? codes.every(c => typeof CYQ[c].pks === "string" && /^[\d.]+(,[\d.]+){0,2}$/.test(CYQ[c].pks)) : true,
    S_OK ? (codes.filter(c => !/^[\d.]+(,[\d.]+){0,2}$/.test(String(CYQ[c].pks))).slice(0, 3).join(",") || "全部合法") : ND);
  /* ★ 与直方图那一侧逐只一致（同一次运行的两个出口 —— 这是这一层最容易漂的地方） */
  let bad = 0, n = 0;
  if (S_OK && H_OK) codes.forEach(c => {
    const h = HIST[c];
    if (!h || !h.p) return;
    n++;
    if (h.p.shape !== CYQ[c].shape || !!h.p.dense !== !!CYQ[c].dense) bad++;
  });
  chk("★ 快照 shape/dense == 直方图 p.shape/p.dense（逐只）", (S_OK && H_OK) ? (n > 700 && bad === 0) : true,
    (S_OK && H_OK) ? "比对 " + n + " 只，不一致 " + bad : ND);
  /* 链级 shape 计数：和必须等于该链有形态的标的数，且六类只数与逐只统计一致 */
  const chKeys = Object.keys(CH);
  const chBad = chKeys.filter(k => !CH[k].shape);
  chk("★ 33 条链都带 shape 计数", S_OK ? chBad.length === 0 : true, chBad.slice(0, 3).join(",") || chKeys.length + " 条全有");
  const sumBad = chKeys.filter(k => {
    const sc = CH[k].shape || {};
    const sum = (sc.single || 0) + (sc.double || 0) + (sc.multi || 0);
    return sum !== (CH[k].n || 0);
  });
  chk("★ 链内三类之和 = 该链有筹码的只数（不重不漏）", S_OK ? sumBad.length === 0 : true,
    S_OK ? (sumBad.slice(0, 3).join(",") || "全部自洽") : ND);
  /* 六分类键：桌面文案表 vs 手机文案表必须一一对应（两边各写一份，键名漂了就会显示 "—"） */
  const desk = read(P("public", "js", "cyq_view.js"));
  const mob = read(P("public", "js", "mobile_app.js"));
  const keysOf = src => (src.match(/([a-z]+_(?:dense|loose))\s*:/g) || []).map(x => x.replace(/\s*:.*$/, "").trim()).sort();
  const dk = keysOf((desk.match(/const SHAPE_KEYS = \{([\s\S]*?)\};/) || [, ""])[1]);
  const mk = keysOf((mob.match(/const SHAPE_TXT_M = \{([\s\S]*?)\};/) || [, ""])[1]);
  chk("★ 桌面 SHAPE_KEYS 与手机 SHAPE_TXT_M 的六个键一一对应", dk.length === 6 && JSON.stringify(dk) === JSON.stringify(mk),
    "桌面 " + dk.join("/") + " ｜ 手机 " + mk.join("/"));
}

/* ================= 2c. 接线（主表列 / 排序 / 芯片 / 手机卡片） ================= */
section("2c. 形态的界面接线（列 / 排序 / 筛选芯片 / 手机卡片）");
{
  const dash = read(P("public", "js", "dashboard_app.js"));
  const rt = read(P("public", "js", "render_table.js"));
  const sv = read(P("public", "js", "signals_view.js"));
  const cv = read(P("public", "js", "cyq_view.js"));
  const sr = read(P("public", "js", "sort_registry.js"));
  const mb = read(P("public", "js", "mobile_app.js"));
  chk("★ 主表有「筹码形态」列（BASE_COLS）", /\{ k: "cyqShape", l: "筹码形态"/.test(dash));
  chk("★ cellHtml 有 cyqShape 分支（走 cyqShapeCell）", /case "cyqShape": return \(typeof cyqShapeCell === "function"\)/.test(rt));
  chk("★ buildRows 输出 cyqShape / cyqShapeR / cyqPk（供筛选与排序）",
    /cyqShape: cq && cq\.shape/.test(rt) && /cyqShapeR:/.test(rt) && /cyqPk:/.test(rt));
  chk("★ 手机端行字段同源（cyqShape / cyqShapeR）", /cyqShape: cq && cq\.shape/.test(mb) && /cyqShapeR:/.test(mb));
  chk("手机卡片渲染形态项（shapeTxtM）", /shapeTxtM\(r\.cyqShape\)/.test(mb) && /const SHAPE_TXT_M/.test(mb));
  chk("★ 排序注册表有 cyqshape 一项，且列指向 cyqShape（表头点得到）",
    /\{ base: "cyqshape", g: "筹码", col: "cyqShape", f: "cyqShapeR"/.test(sr));
  chk("★ 筛选芯片：形态键进 sigPass（与右侧标志同一类，不依赖信号引擎）",
    /shapeKeys\(\) && shapeKeys\(\)\[sigOnly\]/.test(sv) && /function shapeKeys\(\)/.test(sv));
  chk("★ 条件下拉：形态组由 SHAPE_KEYS 生成、且填充**幂等**（靠 DOM 判断，不靠一次性标记）",
    /optgroup label="筹码形态"/.test(sv) && /querySelector\('optgroup\[label="筹码形态"\]'\)/.test(sv));
  chk("★ 空表要说清原因：形态 0 只的成因是「数据包没到」而不是「今天没有」",
    /筹码数据包（cyq_data\.js）还没加载/.test(sv));
  chk("筹码包到位后要重填条件下拉（cyqRepaint → resetCondSelect）",
    /function resetCondSelect\(\)/.test(sv) && /resetCondSelect\(\)/.test(cv));
  chk("★ 链级榜有形态列（cyqChainTable 的「多N 双N 单N」）", /多.*双.*单/.test(cv) && /g\.shape/.test(cv));
  chk("cyq_view 导出 cyqShapeCell / SHAPE_KEYS（render_table 靠它渲染）",
    /cyqShapeCell: cyqShapeCell/.test(cv) && /SHAPE_KEYS: SHAPE_KEYS/.test(cv));
}

/* ================= 3. 长历史：峰位序列（P0）与快照自洽 ================= */
section("3. 长历史 pk 与快照自洽（P0 的载荷真的对得上）");
{
  const lp = P("data", "cyq_bars_long.js"), sp = P("data", "cyq_data.js");
  const L_OK = fs.existsSync(lp), S_OK = fs.existsSync(sp);
  const ND = "判不了：cyq_bars_long.js / cyq_data.js 未生成";
  const L = L_OK ? require(lp) : null, S = S_OK ? require(sp) : null;
  const SER = (L && L.CYQ_BARS_LONG) || {}, LM = (L && L.CYQ_BARS_META_LONG) || {};
  const CYQ = (S && S.CYQ) || {};
  const codes = Object.keys(SER);
  chk("长历史带 pk 数组且长度 = 日历长度", L_OK ? codes.every(c => Array.isArray(SER[c].pk) && SER[c].pk.length === LM.days) : true,
    L_OK ? codes.length + " 只 · " + LM.days + " 天" : ND);
  let bad = [], n = 0;
  if (L_OK && S_OK) codes.forEach(c => {
    const q = SER[c], s = CYQ[c];
    if (!q || !s || q.pk[LM.days - 1] == null || s.pk == null) return;
    n++;
    if (Math.abs(q.pk[LM.days - 1] / 100 - s.pk) > 0.011) bad.push(c);
  });
  chk("★ 长历史末日 pk = 快照 pk（同一算法两条出口对得上）", (L_OK && S_OK) ? (n > 700 && bad.length === 0) : true,
    (L_OK && S_OK) ? "比对 " + n + " 只，不一致 " + bad.length : ND);
}

/* ================= 4. 预注册登记 ↔ 复核入口（flag 必须对得上） ================= */
section("4. 预注册登记与复核入口的一致性");
{
  const cands = REG.CHIP_SHAPE_CANDIDATES;
  chk("登记了候选（≥3 条：发散 / 峰位上移 / 收敛）", cands.length >= 3, cands.map(c => c.key).join(", "));
  const need = ["key", "label", "flag", "frozenAt", "horizon", "frozenReads", "criteria", "status", "why", "verify"];
  const missing = [];
  cands.forEach(c => need.forEach(k => { if (c[k] == null) missing.push(c.key + "." + k); }));
  chk("★ 每条候选都带齐登记字段（key/label/flag/frozenAt/frozenReads/criteria/status/why/verify）",
    missing.length === 0, missing.slice(0, 5).join(",") || "齐全");
  chk("冻结日 = 一个真实日期且与登记常量一致", /^\d{4}-\d{2}-\d{2}$/.test(REG.FROZEN_AT) && cands.every(c => c.frozenAt === REG.FROZEN_AT), REG.FROZEN_AT);
  chk("方向 sign 只许 ±1（先验方向不许事后改）", cands.every(c => c.dir === 1 || c.dir === -1));
  chk("★ 复核入口是**唯一实现**（verify 指向 tools/cyq_shape_eval.js，不另起一份统计）",
    /tools\/cyq_shape_eval\.js/.test(REG.VERIFY) && fs.existsSync(P("tools", "cyq_shape_eval.js")));
  chk("判据文案与阈值常量一致（非重叠 |t| ≥ " + REG.MIN_TINDEP + " · 窗口 ≥ " + REG.MIN_WINDOWS + "）",
    REG.CRITERIA.indexOf("≥ " + REG.MIN_TINDEP) >= 0 && REG.CRITERIA.indexOf("≥ " + REG.MIN_WINDOWS) >= 0);
  chk("criteriaOf 从 CFG.PROMOTION 取阈值（不另写一份）",
    (() => { const CFG = require(P("src", "core", "picks_cfg.js")).CFG; const c = REG.criteriaOf(CFG);
      return c.train.indexOf(String(CFG.PROMOTION.minTIndep)) >= 0 && c.holdout.indexOf(String(CFG.PROMOTION.minWindows)) >= 0; })());

  /* ★★ 命门：登记的 flag 必须真的在统计实现的 BUCKETS 里 —— 否则复核永远查不到这一档 */
  const mig = read(P("tools", "cyq_peak_migrate.js"));
  const flagBad = cands.filter(c => mig.indexOf('"' + c.flag + '"') < 0);
  chk("★★ 每条登记的 flag 都在 cyq_peak_migrate.js 的 BUCKETS 里（漂开 = 登记了却复核不了）",
    flagBad.length === 0, flagBad.map(c => c.key + "/" + c.flag).join(",") || cands.map(c => c.flag).join(", "));
}

/* ================= 5. 复核入口真的能跑（真 spawn，只看结构不看结论） ================= */
section("5. 复核入口 cyq_shape_eval.js（真 spawn，--days=60 限窗控时）");
{
  /* 为什么用 --days=60：`run()` 是 O(天数 × 期限 × 全池) 的，全量约 13s；套件里只验**结构**
   *   （切片生效 / 每条候选都有读数 / 判据字段齐全），不验结论 —— 结论由人工跑全量看。 */
  let j = null, err = "";
  try {
    const out = execFileSync(process.execPath,
      ["--max-old-space-size=4096", P("tools", "cyq_shape_eval.js"), "--json", "--days", "60"],
      { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });
    j = JSON.parse(out);
  } catch (e) { err = (e && e.message) || String(e); }
  chk("复核入口可跑且 --json 可解析", !!j, err || "");
  if (j) {
    chk("★ --from 切片真的生效（frozen.from = 冻结日）", j.frozenAt && j.newSample && j.newSample.from === j.frozenAt,
      j.newSample ? "from=" + j.newSample.from : "缺 newSample");
    chk("★ 每条候选都有判定（没有「查不到这一档」的错误）", (j.errors || []).length === 0,
      (j.errors || []).join(" ｜ ") || (j.results || []).length + " 条全部有判定");
    chk("判据随登记一起下发（人看面与机器面同一份）", !!j.criteria && !!j.criteria.train && !!j.criteria.holdout);
    chk("每条结果都带 verdict / enough / trainOk / holdOk 四个字段",
      (j.results || []).every(r => r.verdict != null && r.enough != null && r.trainOk != null && r.holdOk != null));
    /* 样本不足时必须**如实说"待样本"并且不许判通过**（这是最容易作弊的一格） */
    const short = (j.results || []).filter(r => r.enough === false);
    chk("★ 纯新样本不足时：一律判「待样本」且 holdOk=false（不许拿同段留出冒充新样本）",
      short.length === 0 || short.every(r => /待样本/.test(r.verdict) && r.holdOk === false),
      short.length ? short.length + " 条样本不足 · 判定 " + short.map(r => r.verdict).join(" / ") : "本机新样本已够（另有判据）");
    const ws = j.newSample && j.newSample.windowShortfall;
    chk("还差多少窗口是**算出来的**（不是写死的文案）", ws == null || ws >= 0, "还差 " + ws + " 个交易日");
  }
}

/* ================= 6. 不越界：登记模块不许有生产路径 ================= */
section("6. 不越界（登记与测量层不许进决策层）");
{
  const SRC = ["core", "fetch", "server", "shared"].map(d => P("src", d));
  const hits = [];
  const walk = dir => {
    fs.readdirSync(dir, { withFileTypes: true }).forEach(e => {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) return walk(p);
      if (!/\.js$/.test(e.name)) return;
      if (e.name === "picks_chip_shape.js") return;          /* 自己不算消费方 */
      const t = read(p);
      if (/picks_chip_shape/.test(t)) hits.push(path.relative(ROOT, p));
    });
  };
  SRC.forEach(walk);
  chk("★ src/ 里没有任何模块 require 这份登记（只作登记与复核靶子）", hits.length === 0, hits.join(", ") || "0 个文件引用");
  /* 形态/峰位也不许进记分卡（`picks_chip_shape.js` 自己会提到这些符号 —— 它是登记，不是消费方） */
  const scoreFiles = fs.readdirSync(P("src", "core")).filter(f => /^picks_.*\.js$/.test(f) && f !== "picks_chip_shape.js");
  const scoreHit = scoreFiles.filter(f => /analyzePeaks|\.pk\b|div_fast|conv_fast/.test(read(P("src", "core", f))));
  chk("★ picks_* 模块里不出现形态判读/峰位的符号（排序不含筹码形态）",
    scoreHit.length === 0, scoreHit.join(", ") || "0 个文件");
  const testSelf = read(P("test", "test_chip_shape.js"));
  chk("本套件自己提到该模块（防止「守卫写在别处、这里空转」）", /picks_chip_shape/.test(testSelf));
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项\n失败项：\n" + fails.map(f => "   · " + f).join("\n")
  : "✓ 通过 " + pass + " 项（全部通过）"));
process.exit(fail ? 1 : 0);
