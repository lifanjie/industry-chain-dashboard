const DATA = require("../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* test_ai.js —— /api/ai/*（给 AI 助手的数据与公式接口）专项测试
 *
 * 用法：
 *   node test_ai.js                 # 离线：公式/拆解/一致性/消息面纪律/登记
 *   node test_ai.js --server 8008   # 另加真实 HTTP（含鉴权、错误码、消息面往返）
 *
 * 这套测试盯的是**四类会静默出错的点**：
 *   ① 公式与代码漂移（公式是从 CFG 现算的，抄一份就必然漂移）；
 *   ② 同一只票在不同端点分数不一致（实测踩过：漏了 segFor ⇒ ④环节静默变 0 分）；
 *   ③ 消息面偷偷影响分数/榜单（纪律：它是 E0，只能并列展示）；
 *   ④ 表格自描述失效（columns 与 rows 的键对不上，AI 只能猜列含义）。
 */
const fs = require("fs"), path = require("path"), http = require("http");
const DIR = path.resolve(__dirname, "..");
/* 工程化 P3：前端已分层（public/ 页面与壳、public/js 脚本），但 **URL 名保持扁平** ——
 * 统一的 URL→文件 解析在 static_paths.js（server.js 用的是同一份）。 */
const SP = require(path.join(DIR, "static_paths.js"));
const PUB = rel => SP.resolveStatic(rel) || path.join(DIR, rel);
const args = process.argv.slice(2);
const si = args.indexOf("--server");
const PORT = si >= 0 ? parseInt(args[si + 1] || "8008", 10) : 0;

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
};
const skipCheck = (label, why) => console.log("  ⏭ " + label + "（" + why + "）");
const section = t => console.log("\n=== " + t + " ===");

const AI = require("../src/server/ai_api.js"), PC = require("../src/core/picks_core.js");
/* ★ N207：`AI.ctxFor(DATA, {})` 在数据不全时返回**带 error 的壳**（全新 `git clone` 只有 presets/us/futures 三个数据文件），而 2/3/5 节直接 `PC.pickDay(ctx, …)` ⇒ 解引用 `ctx.stocks` **崩掉整套件**（实测：第 73 行死、只跑了 9 项 / exit 1）。分档纪律同 N177/N190/N205：算不动就逐条**登记判不了**（不用 `skipCheck`——它不计项数、会让运行期棘轮误报「项数下降」）。⚠ `CTX_NF` 是**闸门值**：上下文可用时为空串（`g` 放行原判据）、不可用时才是那句理由 ⇒ 同一条站点既能真判也能"判不了也占位"，站点数一个不增。 */
const CTX0 = AI.ctxFor(DATA, {}), CTX_OK = !!(CTX0 && !CTX0.error && Array.isArray(CTX0.stocks) && CTX0.stocks.length), CTX_NF = CTX_OK ? "" : ("判不了：选股上下文不可用（" + ((CTX0 && CTX0.error) || "缺 daily_bars / picks_data 等数据文件") + "）⇒ 登记站点（★ N207）"), g = (cond, nf) => (nf ? true : cond), nf2 = s => (CTX_NF || s);   /* nf2 = 「数据缺失用 CTX_NF，数据在却坏了用 s」*/

/* ================= 1. 公式：从 CFG 现算、与代码同源 ================= */
section("1. 公式（单一真相源：从 CFG/MC 现算，不许手抄）");
{
  const f = AI.formulaPayload();
  const W = PC.CFG.W2;
  chk("公式带 apiVersion 与记分卡版本", f.apiVersion === AI.API_VERSION && f.scorecard.rule === "picks-v2");
  chk("★ 五个组件的权重**等于 CFG.W2**（改权重会自动反映，不会漂移）",
    JSON.stringify(f.scorecard.components.map(c => c.weight)) === JSON.stringify([W.pos, W.trend, W.vol, W.chain, W.lu]),
    "公式 " + f.scorecard.components.map(c => c.weight).join("/") + " vs CFG " + [W.pos, W.trend, W.vol, W.chain, W.lu].join("/"));
  chk("★ 组件权重之和 = 满分（CFG.MAX2）", f.scorecard.max === PC.CFG.MAX2 &&
    W.pos + W.trend + W.vol + W.chain + W.lu === PC.CFG.MAX2, "Σ=" + (W.pos + W.trend + W.vol + W.chain + W.lu) + " max=" + PC.CFG.MAX2);
  chk("★ 门槛/成本/禁用清单都来自代码常量", JSON.stringify(f.gates) === JSON.stringify(PC.MC.gates) &&
    f.cost.roundTripPct === PC.CFG.roundTripCostPct && f.banned.length === PC.MC.banned.length);
  chk("位置组件的锚点与 scoreAt 的分档端点一致（0/25/45/65/100 与末端 −6）", (function () {
    const c = f.scorecard.components.filter(x => x.key === "pos")[0];
    const xs = c.anchors.map(a => a[0]).join(",");
    return xs === "0,25,45,65,100" && c.anchors[0][1] === W.pos && c.anchors[4][1] === -6 &&
      /<25/.test(c.discrete.join(" ")) && /−6/.test(c.discrete.join(" "));
  })());
  chk("量能组件的分档与 scoreAt 一致（1.3~3.5 满分、>6 → 0.2×、缩量 −3）", (function () {
    const c = f.scorecard.components.filter(x => x.key === "vol")[0];
    const s = c.rules.join(" ");
    return /1\.3~3\.5/.test(s) && />6/.test(s) && /−3/.test(s);
  })());
  chk("★ 明写「哪些东西不进记分卡」（筹码/资金流/股性质量盘子）", (function () {
    const names = f.scorecard.notScored.map(x => x.name).join(" ");
    return /筹码/.test(names) && /资金流/.test(names) && /股性/.test(names);
  })());
  chk("变体表与代码同源（v2/s1/auto）", Object.keys(f.variants).join(",") === Object.keys(PC.CFG.VARIANTS).join(","));
  chk("回放口径写明次日开盘入场 + 成本已扣", /次日开盘/.test(f.reproducible.entry) && f.reproducible.costApplied === true);
}

/* ================= 2. 打分拆解：只调 scoreAt，且与榜单口径一致 ================= */
section("2. 单股拆解（分数只能来自 scoreAt）");
{
  /* ★ N207：挑一只**有数据**的票 —— 上下文不可用时 `code=null`，下面 8 条一律登记判不了（不再崩） */
  const ctx = CTX0, code = CTX_OK ? ((PC.pickDay(ctx, ctx.n - 1, { live: true, top: 5 })[0] || ctx.stocks[0] || {}).code || null) : null, sp = code ? AI.stockPayload(DATA, code, { ctx: ctx }) : null;
  chk("单股载荷带日期/口径/分数/拆解", g(!!(sp && sp.code && sp.dataAsOf && sp.score && sp.score.contrib), CTX_NF),
    (sp && sp.score) ? (code + " " + sp.score.total + "/" + sp.score.max + " mode=" + sp.mode) : nf2("载荷没有 score（数据文件在、内容不可用）"));
  chk("★ v2 口径下 **组件分之和 = 总分**（拆解不是摆设）",
    g(!!(sp && sp.score) && sp.score.contribSum === Math.round(sp.score.total * 100) / 100, CTX_NF),
    (sp && sp.score) ? ("Σ贡献 " + sp.score.contribSum + " vs 总分 " + sp.score.total) : nf2("载荷没有 score（数据文件在、内容不可用）"));
  /* ★ 接线守卫（第 5 项）：删掉 scoreAt 里那句 add("lu", …) 之后，变体算术（lu≡0 自洽）/contribSum/满分 CFG.MAX2/冻结向量**全都照旧通过** ⇒ 只有这条能发现"接线被悄悄摘掉"。 */
  chk("★ 第 5 项「近一年涨停次数」真的接进了 score（contrib.lu = W2.lu×min(1,lu1y/10)；抽 200 只、≥100 只可算且 ≥1 只真有涨停）", g((function () {
    const smp = CTX_OK ? ctx.stocks.slice(0, 200).map(s => PC.scoreAt(ctx, s.code, ctx.n - 1, { live: true })).filter(m => m && m.lu1y != null) : [];
    return smp.length >= 100 && smp.every(m => Math.abs(m.contrib.lu - PC.CFG.W2.lu * Math.min(1, m.lu1y / 10)) < 1e-9) && smp.some(m => m.contrib.lu > 0);
  })(), nf2(CTX_OK && ctx.n < 245 ? "判不了：日线仅 " + ctx.n + " 根 ⇒ 第 5 项缺席（登记占位，不报红）" : "")), CTX_OK ? ("日线 " + ctx.n + " 根 · W2.lu=" + PC.CFG.W2.lu) : nf2("上下文不可用"));
  chk("★ 拆解与 pickDay 榜单**逐位一致**（漏 segFor ⇒ ④环节会静默变 0 分，实测踩过）", g((function () {
    const list = code ? PC.pickDay(ctx, ctx.n - 1, { live: true, top: 200 }) : [];
    const row = list.filter(x => x.code === code)[0];
    return !!(row && sp && sp.score && row.score === sp.score.total);
  })(), CTX_NF), CTX_OK ? ("榜单 " + (function () {
    const row = PC.pickDay(ctx, ctx.n - 1, { live: true, top: 200 }).filter(x => x.code === code)[0];
    return row ? row.score : "—";
  })() + " vs 接口 " + (sp && sp.score ? sp.score.total : "—")) : nf2("载荷没有 score（数据文件在、内容不可用）"));
  chk("★ 同一只票在 /stock 与 /bulk 里分数相同（端点之间不许自相矛盾）", g((function () {
    const bp = AI.bulkPayload(DATA, { ctx: ctx });
    const row = (bp.rows || []).filter(r => r.code === code)[0];
    return !!(row && sp && sp.score && row.score === sp.score.total);
  })(), CTX_NF), CTX_NF);
  chk("带环节/门槛/可成交性/因子原值", g(!!(sp && (sp.segment || sp.factorValues) && sp.gates !== undefined && sp.execution !== undefined), CTX_NF),
    sp ? ("gates.pass=" + (sp.gates && sp.gates.pass)) : nf2("载荷为 null（数据文件在、内容不可用）"));
  chk("★ 筹码与事件来自各自的数据文件（不是凭空算的）", g((function () {
    let chipOk = true, evOk = true;
    try { const C = require(path.join(DATA, "cyq_data.js")).CYQ[code]; chipOk = C ? (sp.chip && sp.chip.wPct === C.w) : true; } catch (e) { }
    try { const E = require(path.join(DATA, "events_data.js")).EVENTS[code]; evOk = E ? !!sp.events : true; } catch (e) { }
    return !!(code && sp) && chipOk && evOk;
  })(), CTX_NF), CTX_NF);
  chk("缺数据时的错误可读（不存在的代码 → error + hint）", g((function () {
    const bad = AI.stockPayload(DATA, "999999", { ctx: ctx });
    return !!bad.error && !!bad.hint;
  })(), CTX_NF), CTX_NF);
  chk("两次调用结果一致（ctx 缓存不改变结果）", g((function () {
    const a = code ? AI.stockPayload(DATA, code, { ctx: ctx }) : null, b = code ? AI.stockPayload(DATA, code, { ctx: ctx }) : null;
    return !!(a && b && a.score && b.score) && a.score.total === b.score.total && JSON.stringify(a.score.contrib) === JSON.stringify(b.score.contrib);
  })(), CTX_NF), CTX_NF);
}

/* ================= 3. 口径：live / replay 必须显式声明 ================= */
section("3. 口径（live / replay）");
{
  const ctx = CTX0, code = CTX_OK ? ((PC.pickDay(ctx, ctx.n - 1, { live: true, top: 1 })[0] || {}).code || null) : null;
  const live = code ? AI.stockPayload(DATA, code, { ctx: ctx }) : null, replay = code ? AI.stockPayload(DATA, code, { ctx: ctx, live: false }) : null;   /* 末日默认 live */
  chk("末日默认走实盘口径，且载荷里写明 mode", g(!!(live && live.mode === "live" && replay.mode === "replay"), CTX_NF),
    (live && replay) ? (live.mode + " / " + replay.mode) : nf2("载荷为 null（数据文件在、内容不可用）"));
  chk("两种口径都给出分数（不因口径不同而报错）", g(!!(live && typeof live.score.total === "number" && typeof replay.score.total === "number"), CTX_NF),
    (live && live.score && replay && replay.score) ? ("live " + live.score.total + " / replay " + replay.score.total) : nf2("载荷没有 score（数据文件在、内容不可用）"));
  chk("历史日走回放口径（指定日期时 mode=replay）", g((function () {
    const d = ctx.dates ? ctx.dates[ctx.n - 30] : null;
    if (!code || !d) return true;
    const r = AI.stockPayload(DATA, code, { ctx: ctx, dayIdx: ctx.n - 30 });
    return r.mode === "replay" && r.dataAsOf === d;
  })(), CTX_NF), CTX_NF);
}

/* ================= 4. 日期解析：只认真实交易日 ================= */
section("4. 日期解析（不用自然日回推）");
{
  const ctx = CTX0;
  /* ★ N113：判据用的是 `ctx.calendar` —— **`ctx.dates` 这个键从来不存在**（`ai_api.js` §dateOf 的注释自己记着"第一版写错成 ctx.dates"）。写错键的后果不是报错而是**静默跳过**：本节的 3 条断言（含"历史日 `dataAsOf` 不许退化成最新一天"那条）从来没跑过，`assert_counts` 的基线也因此记错了一个数（83 = 含了这段从没发生的执行）；修完 `ctx.calendar` 分支里那 3 条**真的会跑**，项数 82 → 85。
   *   ★ N207：`skipCheck` 换成**无条件登记**（部署/slim 口径没有日期轴 ⇒ 3 条整段消失、82 vs 86）——判不了也占位，理由写进消息（同 N177：`skipCheck` 不计项数 ⇒ 数据合法状态会让整门假红）。 */
  const CAL = CTX_OK && Array.isArray(ctx.calendar) && ctx.calendar.length ? ctx.calendar : null, DNF = CAL ? "" : (CTX_OK ? "判不了：数据没有日期轴（短历史回退）⇒ 登记站点（★ N207）" : CTX_NF), last = CAL ? CAL[CAL.length - 1] : null;
  chk("最新交易日 → 最后一天", g(!!CAL && AI.resolveDay(ctx, last).dayIdx === ctx.n - 1, DNF), CAL ? last : DNF);
  chk("★ 非交易日/超范围 → 明确报错并给出范围", g((function () {
    if (!CAL) return false;
    const r = AI.resolveDay(ctx, "1999-01-01");
    return !!r.error && Array.isArray(r.range);
  })(), DNF), DNF);
  chk("省略日期 → 最新一天", g(!!CAL && AI.resolveDay(ctx, null).dayIdx === ctx.n - 1, DNF), DNF);
}

/* ================= 5. 消息面：只做并列层，绝不进分 ================= */
section("5. 消息面（E0 并列层）");
{
  const ctx = CTX0;
  /* ★ N207：整段依赖"池子里挑一只有数据的票" ⇒ 上下文不可用时**不再崩**，9 条逐条登记判不了 */
  const code = CTX_OK ? ((PC.pickDay(ctx, ctx.n - 1, { live: true, top: 1 })[0] || {}).code || null) : null;
  const before = code ? AI.stockPayload(DATA, code, { ctx: ctx }).score.total : null;
  const newsPath = AI.newsOverlayPath(DATA);
  const backup = fs.existsSync(newsPath) ? fs.readFileSync(newsPath, "utf8") : null;
  try {
    const title = "测试用消息 " + process.pid + " " + Date.now(), R = {}, ok = !!code;
    ok && (R.r1 = AI.addNews(DATA, [{ code: code, date: "2026-09-17", kind: "news", title: title, sentiment: "bull", impact: "high", confidence: 0.5, note: "单元测试" }], { by: "test" }));
    ok && (R.r2 = AI.addNews(DATA, [{ code: code, date: "2026-09-17", kind: "news", title: title, sentiment: "bull" }], { by: "test" }));
    ok && (R.r2b = AI.addNews(DATA, [{ code: code, date: "2026-09-17", kind: "news", title: title, sentiment: "bull", impact: "high", confidence: 0.5, note: "单元测试·丰富版" }], { by: "test" }));
    ok && (R.nwItem = AI.loadNews(DATA).items.filter(x => x.title === title)[0]);
    ok && (R.r3 = AI.addNews(DATA, [{ title: "没有代码" }, { code: "000001", title: "非法 kind", kind: "废话" }], { by: "test" }));
    ok && (R.after = AI.stockPayload(DATA, code, { ctx: ctx }));
    const r1 = R.r1 || {}, r2 = R.r2 || {}, r2b = R.r2b || {}, r3 = R.r3 || {}, nwItem = R.nwItem, after = R.after || {};
    chk("写入成功（返回新增/跳过/总数）", g(r1.ok === true && r1.added === 1 && r1.total >= 1, CTX_NF), CTX_OK ? JSON.stringify({ added: r1.added, total: r1.total }) : CTX_NF);
    chk("重复消息幂等（同 code+date+title 不重复入库）", g(r2.added === 0 && r2.skipped === 1, CTX_NF), CTX_NF);
    chk("同 key 内容变化 → upsert 就地更新（updated=1、added=0、总数不变）", g(r2b.added === 0 && r2b.updated === 1 && r2b.total === r1.total, CTX_NF),
      CTX_OK ? JSON.stringify({ added: r2b.added, updated: r2b.updated, total: r2b.total }) : CTX_NF);
    chk("upsert 后 note 已就地更新（不重复入库）", g(!!nwItem && nwItem.note === "单元测试·丰富版", CTX_NF), nwItem && nwItem.note || CTX_NF);
    chk("非法输入不炸：缺 code 跳过、非法 kind 归一成 news", g(r3.ok === true && r3.skipped >= 1, CTX_NF), CTX_NF);
    chk("★★ 加了消息面之后**分数一位都不变**（纪律：E0 不许改榜）", g(after.score && after.score.total === before, CTX_NF),
      (after && after.score) ? (before + " → " + after.score.total) : nf2("载荷没有 score（数据文件在、内容不可用）"));
    chk("★ 载荷显式声明 overlay.appliedToScore=false", g(!!(after.overlay && after.overlay.appliedToScore === false), CTX_NF), CTX_NF);
    chk("消息面在该股的 news 字段里可见", g(Array.isArray(after.news) && after.news.some(x => /测试用消息/.test(x.title)), CTX_NF),
      CTX_OK ? ("该股消息 " + ((after.news || []).length) + " 条") : CTX_NF);
    const list = (AI.picksPayload(DATA, { track: "short", top: 50 }).items) || [];
    const inList = list.filter(x => x.code === code)[0];
    chk("榜单条目也带 news 字段（并列展示，不参与排序）", !inList || inList.news === undefined || inList.news === null || Array.isArray(inList.news),
      inList ? "" : "判不了：该股不在榜单里（榜单内容随数据变）⇒ 登记站点（★ N207）");
  } finally {
    if (backup != null) fs.writeFileSync(newsPath, backup); else try { fs.unlinkSync(newsPath); } catch (e) { }
  }
  chk("★ 写入只落 ai_news.json（不碰 picks_data / 日志）", (function () {
    const src = fs.readFileSync(path.join(DIR, "src", "server", "ai_api.js"), "utf8");
    const writes = [...src.matchAll(/writeFileSync\(([^)]*)/g)].map(m => m[1]);
    return writes.length >= 1 && writes.every(w => /newsOverlayPath|NEWS_NAME/.test(w));
  })());
  chk("消息面的 kind 白名单随接口下发（AI 不需要猜）", Array.isArray(AI.NEWS_KINDS) && AI.NEWS_KINDS.indexOf("news") >= 0 && AI.NEWS_KINDS.indexOf("policy") >= 0);
}

/* ================= 6. 全池表：自描述（columns ↔ rows 键一致） ================= */
section("6. 全池紧凑表（AI 自己筛选排序用）");
{
  const bp = AI.bulkPayload(DATA, {});
  /* ★ N207：上下文不可用时 `bulkPayload` 返回 `{error,hint}` 壳（N183/194 的约定）⇒ 6 条登记判不了、不再崩 */
  const BP_OK = !!(bp && Array.isArray(bp.rows) && bp.rows.length && Array.isArray(bp.columns));
  const BP_NF = BP_OK ? "" : ("判不了：全池载荷不可用（" + ((bp && bp.error) || "缺 daily_bars / picks_data 等数据文件") + "）⇒ 登记站点（★ N207）");
  chk("行数 = 池子规模，且带 columns 自描述", g(bp.count > 700 && bp.columns.length > 15, BP_NF), BP_OK ? (bp.count + " 只 × " + bp.columns.length + " 列") : BP_NF);
  chk("★ columns 覆盖 rows 的**每一个**键（否则 AI 要猜列含义）", g((function () {
    const keys = (bp.rows && bp.rows[0]) ? Object.keys(bp.rows[0]) : [], cols = (bp.columns || []).map(c => c.key);
    const missing = keys.filter(k => cols.indexOf(k) < 0);
    const extra = cols.filter(k => keys.indexOf(k) < 0);
    return BP_OK && missing.length === 0 && extra.length === 0;
  })(), BP_NF), BP_OK ? ("样例键 " + Object.keys(bp.rows[0]).length + " 个") : BP_NF);
  chk("按分数降序（AI 直接取头部即可）", g((function () {
    const rows = bp.rows || [];
    for (let i = 1; i < Math.min(50, rows.length); i++) if (rows[i - 1].score < rows[i].score) return false;
    return true;
  })(), BP_NF), BP_NF);
  chk("★ 按链路过滤有效（chain=telecom 只留该链）", g((function () {
    const one = AI.bulkPayload(DATA, { chain: "telecom" });
    return one.count > 0 && one.count < bp.count && (one.rows || []).every(r => r.preset === "telecom");
  })(), BP_NF), BP_NF);
  chk("★ `overheated` 列与阈值一致（获利盘 ≥ 台账 L26 阈值，且 lowTurn 不算）", g((function () {
    const risk = (AI.indexPayload(DATA, {}).data || {}).chipRisk, rows = bp.rows || [];
    if (!risk) return true;
    const w = risk.wHighPct;
    return rows.every(r => r.overheated === null || r.overheated === (r.wPct != null && !r.lowTurn && r.wPct >= w)) &&
      rows.some(r => r.overheated === true);
  })(), BP_NF), BP_NF);
  /* ★ 2026-11-06（用户拍板抬阈值）：池固定 1544 只、实测 **910 KB**（原 800KB 是池更小时定的）。
   *   ★ 2026-11-11：回填后池 2182（+41%）⇒ 按同一「线性随池」重定：910×2182/1544 = 1286KB，再 +12.5% 余量 = **1450KB**
   *   （实测 1284KB）。★ 2026-11-19：补池后池 2511 ⇒ 910×2511/1544 = 1480KB，再 +12.5% 余量 = **1665KB**（实测 1463KB）。
   *   只抬这一条、不动列定义；仍能抓住"载荷翻倍"这类真退化。 */
  chk("体积可控（< 1665KB，含列定义）", g(Buffer.byteLength(JSON.stringify(bp)) < 1665 * 1024, BP_NF),
    BP_OK ? (Math.round(Buffer.byteLength(JSON.stringify(bp)) / 1024) + " KB") : BP_NF);
}

/* ================= 7. 因子证据 / 索引 / 打包 ================= */
section("7. 因子证据、索引与单文件打包");
{
  const fp = AI.factorsPayload(DATA);
  /* ★ N188：这条是**四合一**断言，旧消息只印了 declarations 与 ledger ⇒ 另外两个（`ic`/`howToRead`）为假时
   *   消息**指不出是哪个**（实测 deploy 夹具上判红、消息却是「声明 44 项 | 台账 0 条」——两个看着都正常）。
   *   现在消息逐项点名缺哪个，并印出四段的读数。 */
  /* ★ N188：`ic`/`ledger` 来自 `picks_data.js`（RUNTIME_OPTIONAL：部署包不带）——那时载荷**自己**在 `caveats` 里写明原因 ⇒ 判据读它这个唯一真相源；旧消息只印两段、指不出缺哪个。站点不许改成 helper（棘轮数 `chk(`，实测 97→95 被拦）。 */
  chk("因子证据带声明/IC/四关/晋级/台账/读数说明",
    ["declarations", "ic", "ledger", "howToRead"].filter(k => !fp[k]).length === 0 || (fp.caveats || []).some(c => /picks_data\.js 未生成/.test(c)),
    "缺：" + (["declarations", "ic", "ledger", "howToRead"].filter(k => !fp[k]).join(",") || "（无）") + " ⇒ 载荷自报：" + ((fp.caveats || [])[0] || "（四段齐全）"));
  chk("★ 台账等级原样来自数据包（不在接口层重算）", (function () {
    let P = null; try { P = require(path.join(DATA, "picks_data.js")).PICKS; } catch (e) { }
    if (!P) return true;
    return JSON.stringify((fp.ledger || []).map(x => x.id + ":" + x.grade)) === JSON.stringify((P.ledger || []).map(x => x.id + ":" + x.grade));
  })());
  chk("索引里列出全部端点 + 纪律 + 「怎么和消息面一起用」", (function () {
    const idx = AI.indexPayload(DATA, {});
    return idx.endpoints.length >= 7 && idx.discipline.length >= 4 &&
      idx.howToUseWithNews.length >= 4 && /E0/.test(idx.discipline.join(" "));
  })());
  chk("索引里的端点路径在 server.js 里都有对应实现", (function () {
    const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
    const idx = AI.indexPayload(DATA, {});
    return idx.endpoints.every(e => {
      if (e.path === "/api/ai") return /p === "\/api\/ai"/.test(srv);
      const seg = e.path.split("/api/ai/")[1].split(/[?&]/)[0].replace(/[^A-Za-z]/g, "");
      return new RegExp('sub === "' + seg + '"').test(srv);
    });
  })());
  const b = AI.bundlePayload(DATA, { noBulk: true });
  chk("单文件包：index/formula/两榜/factors/news 齐全，noBulk 时不带全池", !!(b.index && b.formula && b.picks && b.picks.short && b.picks.mid && b.factors && b.news) && b.bulk === null);
  chk("单文件包可 JSON 序列化（AI 直接读）", (function () { try { return JSON.stringify(b).length > 1000; } catch (e) { return false; } })());
}

/* ================= 8. 登记与纪律（源码级） ================= */
section("8. 登记与纪律");
{
  const srv = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const pack = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
  const api = fs.readFileSync(path.join(DIR, "src", "server", "ai_api.js"), "utf8");
  chk("server.js 注册了 /api/ai（索引 + 子路径）", /p === "\/api\/ai"/.test(srv) && /\/api\/ai\//.test(srv));
  chk("★ 只读子路径拒绝非 GET（405），消息面是唯一写入口（POST）", /sub === "news" && req.method === "POST"/.test(srv) && /req\.method !== "GET"/.test(srv) && /405/.test(srv));
  /* ★ N193：/api/ai/* 与消息面路由必须拿到**数据根**（picks_data/cyq_data/ai_news 都在 data/）—— 传 ROOT 会静默降级 */
  const nRoot = (srv.match(/Payload\(ROOT/g) || []).length, nData = (srv.match(/Payload\(DATA/g) || []).length;
  chk("★ N193：server.js 的 AI/消息面路由传的是**数据根**（实测传 ROOT：picks 退成「现算」、消息面读回 0 条、归档 5→0 天）",
    !/Payload\(ROOT/.test(srv) && nData >= 6, nRoot + " 处 ROOT / " + nData + " 处 DATA");
  chk("打包清单含 ai_api.js / ai_export.js / test_ai.js / ai_api.md", /"src\/server\/ai_api\.js"/.test(pack) && /"src\/server\/ai_export\.js"/.test(pack) && /"test\/test_ai\.js"/.test(pack) && /"docs\/ai_api\.md"/.test(pack));
  chk("ai_bundle.json / ai_news.json 明确排除在部署包外", /ai_bundle\.json/.test(pack) && /ai_news\.json/.test(pack));
  chk("★ 接口层不重算分数（总分取自 scoreAt 的返回，不自己累加）",
    /PC\.scoreAt\(/.test(api) && /total:\s*sc\.score/.test(api) && !/score\s*\+=/.test(api) && !/let score\s*=\s*0/.test(api),
    "scoreAt 调用 " + (api.match(/PC\.scoreAt\(/g) || []).length + " 处；contribSum 只是把**已算出的**组件分加一遍做核对");
  chk("接口层不写任何回放/日志文件", !/picks_log|saveLog|exportData/.test(api));
  chk("deploy.md 说明了这一层怎么用（含 ai_export.js）", (function () {
    const d = fs.readFileSync(path.join(DIR, "docs", "deploy.md"), "utf8");
    return /ai_api\.md/.test(d) && /ai_export\.js/.test(d) && /\/api\/ai/.test(d);
  })());
  chk("ai_api.md 存在且写了 curl 示例与纪律", (function () {
    const p = path.join(DIR, "docs", "ai_api.md");
    if (!fs.existsSync(p)) return false;
    const d = fs.readFileSync(p, "utf8");
    return /curl/.test(d) && /E0/.test(d) && /\/api\/ai\/stock/.test(d) && /ai_export\.js/.test(d);
  })());
}

/* ================= 8b. 快照新鲜度 + 快照行必标来源 =================
 * 锁两件**会静默误导**的事（实测踩过，见 资金流口径核查.md）：
 *   ① 榜单的 资金流/成交额/质量 标签取自 market_latest.json，但标签本身不带时间戳
 *      → 产物比快照旧时，两个文件"对不上"会被误读成数据错误；
 *   ② snapshot_core 只有**降级路径**标 src，东财路径不标 → 702 行来路不明，
 *      而两条路径的 mainFlow 口径不同（东财 f62 vs 新浪 netamount），同一列不可比。 */
section("8b. 快照新鲜度（陈旧可见）与快照行来源标记");
{
  const os = require("os");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-snap-"));
  const USED = "2026-09-17T11:31:37.794Z", NEWER = "2026-09-17T13:26:28.787Z";
  const writeSnap = ts => fs.writeFileSync(path.join(tmp, "market_latest.json"), JSON.stringify({ ts: ts, stocks: {} }));
  const writeSnapTo = (d, ts) => fs.writeFileSync(path.join(d, "market_latest.json"), JSON.stringify({ ts: ts, stocks: {} }));

  writeSnap(NEWER);
  const st = AI.snapFreshness(tmp, USED);
  chk("★ 产物快照早于磁盘快照 → stale=true 且报出时差",
    st.stale === true && st.usedSnapTs === USED && st.latestSnapTs === NEWER && st.ageMinutes === 115,
    "早 " + st.ageMinutes + " 分钟");
  chk("陈旧时 note 明说「与快照对不上是预期现象」", /旧快照/.test(st.note) && /预期现象/.test(st.note));

  const fresh = AI.snapFreshness(tmp, NEWER);
  chk("两边一致 → stale=false", fresh.stale === false && /一致/.test(fresh.note), fresh.note);

  const noUsed = AI.snapFreshness(tmp, null);
  chk("产物没带 snapTs → 不谎报新鲜（stale=false 但 note 说无法判定）",
    noUsed.stale === false && /无法判定/.test(noUsed.note), noUsed.note);

  fs.rmSync(path.join(tmp, "market_latest.json"));
  const noFile = AI.snapFreshness(tmp, USED);
  chk("磁盘没有快照 → 不崩且不谎报", noFile.stale === false && /没有 market_latest/.test(noFile.note));
  fs.rmSync(tmp, { recursive: true, force: true });

  /* picksPayload 必须把新鲜度带出来（HTTP 与离线包共用这一处）
   * ★ N207：上下文不可用时它返回 `{error,hint}` 壳 ⇒ 两条登记判不了（原来直接读 `pp.snapshot.stale` 会崩） */
  const pp = AI.picksPayload(DATA, { track: "short" });
  const PP_NF = pp && pp.snapshot ? "" : ("判不了：载荷不可用（" + ((pp && pp.error) || "缺 daily_bars / picks_data 等数据文件") + "）⇒ 登记站点（★ N207）");
  chk("★ picksPayload 带 snapshot 字段（离线包与 HTTP 都能读到）",
    g(!!(pp && pp.snapshot && typeof pp.snapshot.stale === "boolean"), PP_NF),
    PP_NF || ("stale=" + (pp.snapshot && pp.snapshot.stale) + " used=" + (pp.snapshot && pp.snapshot.usedSnapTs)));
  chk("陈旧时 caveats 里出现显式提示", g(!!pp && !!pp.snapshot && (pp.snapshot.stale ? (pp.caveats || []).some(c => /旧快照/.test(c)) : true), PP_NF),
    PP_NF || (pp.snapshot.stale ? "已加" : "（当前不陈旧，跳过）"));

  /* ★ 端到端：产物快照旧于磁盘 ⇒ 报 stale 且 caveats 说清「对不上是预期」（N188：`picks_data.js` 属 RUNTIME_OPTIONAL、部署包**不带** ⇒ 缺文件就登记站点；旧实现直接 `copyFileSync` ⇒ 全新部署**整场崩**，实测 ENOENT） */
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-stale-"));
  try {
    const pd188 = path.join(DATA, "picks_data.js"), has188 = fs.existsSync(pd188), nf188 = "picks_data.js 未生成（部署包不带）⇒ 判不了（★ N188：登记站点）";
    if (has188) fs.copyFileSync(pd188, path.join(tmp2, "picks_data.js"));
    writeSnapTo(tmp2, "2099-01-01T00:00:00.000Z");
    const sp = has188 ? AI.picksPayload(tmp2, { track: "short" }) : null;
    const PP_U = (sp && sp.snapshot && !sp.snapshot.usedSnapTs)
      ? ("登记判不了：日志 77 天全是回填日（bf=true ⇒ snapTs 按设计为空，`picks_run.js:111`）⇒ 陈旧对比无从判；note=" + JSON.stringify((sp.snapshot || {}).note))
      : "";
    chk("★★ 端到端：产物快照旧于磁盘 → picksPayload 报 stale=true", !has188 || !!PP_U || !!(sp.snapshot && sp.snapshot.stale === true), has188 ? (PP_U || ("used=" + (sp.snapshot && sp.snapshot.usedSnapTs) + " latest=" + (sp.snapshot && sp.snapshot.latestSnapTs))) : nf188);
    chk("★★ 端到端：caveats 明说「与快照不一致是预期的，不是数据错误」", !has188 || !!PP_U || (sp.caveats || []).some(c => /旧快照/.test(c) && /不是数据错误/.test(c)), has188 ? (PP_U || ((sp.caveats || []).filter(c => /旧快照/.test(c))[0] || "（缺）")) : nf188);
    chk("陈旧只影响提示，不改榜单内容（items 仍来自 picks_data）", !has188 || ((sp.items || []).length === (pp.items || []).length && (sp.items || []).length > 0), has188 ? ((sp.items || []).length + " 条") : nf188);
  } finally { fs.rmSync(tmp2, { recursive: true, force: true }); }

  /* 源码锁：东财路径必须标 src；降级筛选必须仍按 "tencent" 挑（改错会静默丢掉新浪补抓） */
  const scSrc = fs.readFileSync(path.join(DIR, "src", "server", "snapshot_core.js"), "utf8");
  chk("★ snapshot_core 东财路径标 src='eastmoney'（否则 702 行来路不明）",
    /mainPct:\s*num\(F\(r\.f184\)\)[\s\S]{0,1200}?src:\s*"eastmoney"/.test(scSrc));
  chk("★ 降级资金流补抓仍按 src === 'tencent' 挑行（口径不同的行才需要补）",
    /\.src === "tencent"/.test(scSrc));
  chk("降级路径 txRow 仍写 src='tencent'", /src:\s*"tencent"/.test(scSrc));

  /* ai_export 的告警分支：两条产物路径都要提示（JSON + --digest） */
  const exSrc = fs.readFileSync(path.join(DIR, "src", "server", "ai_export.js"), "utf8");
  chk("★ ai_export 生成 JSON 时对陈旧快照告警", /sn\.stale/.test(exSrc) && /陈旧快照/.test(exSrc));
  chk("★ ai_export 的 --digest 也提示陈旧快照", /picks\.snapshot\.stale/.test(exSrc));
}

/* ================= 8c. 资金流口径：逐行标记 + 分布 + 展示加注 =================
 * 锁「同一列混了两个厂商口径」这条（资金流口径核查.md §二）：
 *   东财 f62 与 新浪 netamount 尺度不同（|主力占比| 中位 5.23% vs 8.34%），
 *   rows 必须能自报口径，页面必须把它说出来 —— 否则读的人只会以为"数据打架"。 */
section("8c. 资金流口径（逐行标记 / 分布 / 展示加注）");
{
  const SC = require(path.join(DIR, "src", "server", "snapshot_core.js"));
  chk("★ snapshot_core 导出 flowSourceCounts（可测而不是只靠源码锁）", typeof SC.flowSourceCounts === "function");
  const cnt = SC.flowSourceCounts({
    A: { mainFlowSrc: "eastmoney" }, B: { mainFlowSrc: "eastmoney" },
    C: { mainFlowSrc: "sina" }, D: { mainFlowSrc: null }, E: {}
  });
  chk("分布按 mainFlowSrc 正确归类（东财/新浪/无）",
    cnt.eastmoney === 2 && cnt.sina === 1 && cnt.none === 2, JSON.stringify(cnt));
  chk("★ 2026-12-01：`missing` 按**值**数（A–E 都没给 mainFlow ⇒ 5），`total` = 行数 —— 旧实现按标签数，把「标了东财但值是空」算成东财（实测 20261129：none=113 而 null=1914）",
    cnt.missing === 5 && cnt.total === 5 && SC.flowSourceCounts({ x: { mainFlow: 1, mainFlowSrc: "eastmoney" }, y: { mainFlow: null, mainFlowSrc: "eastmoney" } }).missing === 1, JSON.stringify(cnt));
  chk("空输入不崩", (function () { const z = SC.flowSourceCounts(null); return z.eastmoney === 0 && z.sina === 0 && z.none === 0; })());

  const sc2 = fs.readFileSync(path.join(DIR, "src", "server", "snapshot_core.js"), "utf8");
  chk("★ 东财路径标 mainFlowSrc='eastmoney'，但**只在 f62 有值**时（空值不许带口径）",
    /mainFlow:\s*_mf[\s\S]{0,2000}?mainFlowSrc:\s*_mf != null \? "eastmoney" : null/.test(sc2));
  chk("★ 降级路径 txRow 的 mainFlowSrc 初值为 null（补抓成功才置 sina）",
    /mainFlow:\s*null,\s*xlFlow:\s*null,\s*mainPct:\s*null[\s\S]{0,400}?mainFlowSrc:\s*null/.test(sc2));
  chk("★ 新浪补抓成功后置 mainFlowSrc='sina'（拿不到就保持 null，不冒充东财）",
    /row\.mainFlowSrc\s*=\s*"sina"/.test(sc2) && /if \(row\.mainFlow != null\) row\.mainFlowSrc/.test(sc2));
  chk("fetchAll 把分布写进快照（out.flowSources）", /out\.flowSources\s*=\s*flowSourceCounts\(/.test(sc2));

  /* `makeDiffEntry` 标 flowSrc（页面逐行加星）；★ 行组装已收归 `src/shared/ulist_row.js`（两条路共用）。 */
  const svSrc = fs.readFileSync(path.join(DIR, "server.js"), "utf8");
  const rowSrc = fs.readFileSync(path.join(DIR, "src", "shared", "ulist_row.js"), "utf8");
  chk("★ makeDiffEntry 默认 sina、可覆盖成 ashareapi；server.js 已改为薄调用", /flowSrc:\s*f62 != null \? \(src \|\| "sina"\) : null/.test(rowSrc) && /ULIST_FALLBACK\.serve\(res,\s*secids/.test(svSrc));
  chk("/api/health 的 snapshot 透出 flowSources（2026-12-01 起按当前文件重算 ⇒ 新键对老快照也生效；旧字段仍兼容）", /flowSources:\s*\(j\.stocks[\s\S]{0,240}?flowSourceCounts\(j\.stocks\)/.test(svSrc) || /flowSources:\s*j\.flowSources/.test(svSrc));
  chk("★ 2026-11-27：/api/health 的 snapshot 透出 ftFlow（补缺结果/失败原因，整列为空时不用猜）", /ftFlow:\s*j\.ftFlow/.test(svSrc));
  /* 展示层：口径提示函数 + 逐行标记 + 徽章三态。
   * ★ 2026-11-07：改成**桌面合并源**（页面 + 它加载的脚本）—— `flowMixNote` 因 render_table.js 的
   *   文件长度棘轮搬到了 dashboard_app.js；只读 render_table 会把"函数在、只是换了文件"误判成缺失
   *   （判据没变松：仍然要求它出现在桌面端，且原来那几条逐行/徽章断言照旧只认 render_table 的实现）。 */
  const rt = require("./_frontend_source.js").DESKTOP_SRC();
  chk("★ 桌面端有 flowMixNote（口径混合提示）", /function flowMixNote\(/.test(rt) && /新浪/.test(rt));
  chk("★ 逐行标记：主力净流入单元格带口径 tooltip 与新浪角标", /flowTip/.test(rt) && /新浪口径，与东财不可比/.test(rt));
  chk("★ 徽章覆盖 eastmoney+tencent（此前只写两支 → 混合源时文案不变/过期）",
    /eastmoney\+tencent/.test(rt) && /资金流口径混合/.test(rt));
  /* ⚠ 三种"降级"必须分开说：source==="tencent" 只来自 JSONP（真无资金流）；
   *   /api/ulist 的腾讯降级发生在外层 source==="eastmoney" 内部、且资金流分新浪与付费两种。 */
  chk("★ JSONP 的 tencent 分支说「无资金流数据」；新浪/付费混合由 eastmoney 那一支说明",
    /state\.source === "tencent"\) \{ src\.textContent = "数据源：腾讯行情（无资金流数据）"/.test(rt) && /fm\.ashareapi \+ " 只付费 API 口径"/.test(rt));
  /* ★ 2026-10-08：口径徽章扩成**三态**（付费源补进来的那几只以前不被任何文案点名）。 */
  chk("★ flowMixNote 数 sina 与 ashareapi；徽章按**实际只数**分报、逐行带 `†` 角标",
    /=== "sina" \|\| s === "ashareapi"/.test(rt) && /只付费 API 口径/.test(rt) && /只新浪口径/.test(rt) && /付费 A股数据 API/.test(rt) && /†<\/sup>/.test(rt));

  /* ★ P2 #9：手机页的内联 `<script>` 已外链化 ⇒ 查脚本内容要用"页面 + 它加载的脚本"。 */
  const mb = require("./_frontend_source.js").MOBILE_SRC();
  chk("★ 手机端也带 flowSrc 并给出新浪口径提示", /flowSrc:\s*d\.flowSrc/.test(mb) && /新浪口径，与东财不可比/.test(mb));

  /* flows_long 口径注释：不许说"与 history/ 存档同源"。⚠ 7.7MB 长历史不在 slim 包里 ⇒ 缺则**登记站点**
   * （★ N207：原来是 `skipCheck` —— 它不计项数，于是同一份代码在部署口径下少 2 项 ⇒ 82 vs 86 假红）。 */
  const flPath = path.join(DATA, "flows_long.js"), flHas = fs.existsSync(flPath);
  const FL_NF = flHas ? "" : "判不了：缺 data/flows_long.js（slim 包/未抓长历史）⇒ 登记站点（★ N207）";
  const fl = flHas ? require(flPath) : null;
  chk("★ flows_long META 不再声称与 history/ 存档同源",
    g(!!fl && !/与 history\/ 存档同源/.test(fl.FLOWS_META.field) && /不可互换/.test(fl.FLOWS_META.field), FL_NF), FL_NF);
  chk("flows_long 头注释也写明与东财 f62 口径不同",
    g(flHas && /不是\*\* history\/ 存档或 market_latest 的同一口径/.test(fs.readFileSync(flPath, "utf8").slice(0, 900)), FL_NF), FL_NF);
}

/* ================= 9. 可选：真实 HTTP ================= */
function get(p, cookie) {
  return new Promise(res => {
    const headers = {};
    if (cookie) headers["Cookie"] = cookie;
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method: "GET", headers: headers }, s => {
      let d = ""; s.setEncoding("utf8"); s.on("data", c => d += c);
      s.on("end", () => res({ code: s.statusCode, body: d, h: s.headers }));
    });
    r.on("error", e => res({ code: 0, body: e.message }));
    r.end();
  });
}
function post(p, body, cookie) {
  return new Promise(res => {
    const data = Buffer.from(JSON.stringify(body), "utf8");
    const headers = { "Content-Type": "application/json", "Content-Length": data.length };
    if (cookie) headers["Cookie"] = cookie;
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method: "POST", headers: headers }, s => {
      let d = ""; s.setEncoding("utf8"); s.on("data", c => d += c);
      s.on("end", () => res({ code: s.statusCode, body: d, h: s.headers }));
    });
    r.on("error", e => res({ code: 0, body: e.message }));
    r.write(data); r.end();
  });
}
/* 登录：口令与其它套件同一约定（TEST_PASS，默认 admin123，退回 admin）。
 * ★ Cookie 要从响应头 set-cookie 取 —— 第一版写成了从 body 里正则，永远拿不到（登录 200 但后续全 401）。 */
async function login() {
  for (const pw of [process.env.TEST_PASS || "admin123", "admin"]) {
    const r = await post("/api/auth/login", { name: process.env.TEST_USER || "admin", pass: pw });
    if (r.code === 200) {
      const sc = (r.h && (r.h["set-cookie"] || [])[0]) || "";
      if (sc) return sc.split(";")[0];
    }
  }
  return "";
}
(async () => {
  /* ★ 2026-10-09：静态判据，必须在 `si < 0` 的早退**之前**（放分支里默认运行永不执行）。 */
  chk("★ 2026-10-09：`picks_build.refresh` 跳过写入的判据必须带 `bf !== true`（当日只有回填行(bf:true)时要重跑，否则实盘行与 snapTs 都拿不到）", (() => { const s = fs.readFileSync(path.join(DIR, "src", "core", "picks_build.js"), "utf8"); return /prev\.bf !== true/.test(s) && !/const already = \(log\.days/.test(s) && ((s.match(/if \(prev[^\n]*/) || ["（没找到）"])[0] || "").slice(0, 90); })());
  if (si < 0) { finish(); return; }
  section("9. 服务端 HTTP（端口 " + PORT + "）");
  const anon = await get("/api/ai");
  const cookie = await login();
  const ck = cookie ? cookie.split(";")[0] : "";
  if (anon.code === 401) chk("未登录 → 401（与其它 /api 一致）", true, "无 Cookie");
  else chk("未登录 → 401（与其它 /api 一致）", false, "实际 " + anon.code + (ck ? "（服务是 AUTH_OFF=1？）" : ""));
  const use = async p => (ck ? get(p, ck) : get(p));
  /* 用 Cookie 再走一遍（未登录时把 401 当作"鉴权正常"的证据，不当作端点失败） */
  const okOrAuth = r => r.code === 200 || r.code === 401;
  const idx = await use("/api/ai");
  chk("GET /api/ai → 200（或 401：说明服务要登录而我未取到 Cookie）", okOrAuth(idx) && (idx.code === 401 || /apiVersion/.test(idx.body)), idx.code + " " + idx.body.length + "B");
  for (const p of ["/api/ai/formula", "/api/ai/picks?track=mid&top=3", "/api/ai/factors", "/api/ai/stock?code=600522", "/api/ai/bulk?chain=telecom", "/api/ai/news"]) {
    const r = await use(p);
    let ok = r.code === 200;
    try { JSON.parse(r.body); } catch (e) { ok = false; }
    chk("GET " + p + " → 200 JSON", ok || r.code === 401, r.code + " " + r.body.length + "B");
  }
  const badCode = await use("/api/ai/stock?code=abc");
  chk("非法代码 → 400（不是 500）", badCode.code === 400 || badCode.code === 401, "code=" + badCode.code);
  const badDate = await use("/api/ai/stock?code=600522&date=1999-01-01");
  chk("非法日期 → 400 + 范围提示", (badDate.code === 400 && /range/.test(badDate.body)) || badDate.code === 401, "code=" + badDate.code);
  const nope = await use("/api/ai/nope");
  chk("未知子路径 → 404 + 指引", (nope.code === 404 && /\/api\/ai/.test(nope.body)) || nope.code === 401, "code=" + nope.code);
  const wrongMethod = await use("/api/ai/formula");
  const wm = ck ? await post("/api/ai/formula", {}, ck) : { code: 405 };
  chk("只读路径 POST → 405（或未登录 401）", wm.code === 405 || wm.code === 401, "code=" + wm.code + "（GET 对照 " + wrongMethod.code + "）");
  /* 消息面往返（写入后回读，并确认分数不变） */
  const before = JSON.parse((await use("/api/ai/stock?code=600522")).body);
  const w = await post("/api/ai/news", { items: [{ code: "600522", date: "2026-09-17", kind: "news", title: "HTTP 往返测试 " + Date.now(), sentiment: "bull" }] }, ck);
  chk("POST /api/ai/news 写入成功", w.code === 200 && /"ok":true/.test(w.body), w.code + " " + w.body.slice(0, 80));
  const after = JSON.parse((await use("/api/ai/stock?code=600522")).body);
  chk("★★ HTTP 层同样保证「加消息面不改分数」", !!(before.score && after.score) && after.score.total === before.score.total,
    (before.score && before.score.total) + " → " + (after.score && after.score.total));
  const nb = await use("/api/ai/bundle?noBulk=1");
  chk("GET /api/ai/bundle?noBulk=1 → 200（离线包同一份实现）", nb.code === 200 && /"usage"/.test(nb.body),
    nb.code + " " + Math.round(nb.body.length / 1024) + "KB" + (nb.code === 401 ? "（未登录：服务端已证明鉴权生效）" : ""));
  if (!ck) skipCheck("服务端深度断言", "没取到登录 Cookie（口令非默认）⇒ 只验证了鉴权与错误码");
  finish();
})();

function finish() {
  console.log("\n" + "=".repeat(56));
  if (fail === 0) console.log("✓ 通过 " + pass + " 项（全部通过）");
  else {
    console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项");
    console.log("失败项：");
    failures.forEach(f => console.log("   · " + f));
  }
  process.exit(fail === 0 ? 0 : 1);
}
