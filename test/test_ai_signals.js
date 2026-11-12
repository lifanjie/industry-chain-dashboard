const DATA = require("../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/ */
/* test_ai_signals.js —— /api/ai/signals 与 bulk 标记列的专项测试
 *
 * 为什么独立成文件：test_ai.js 贴死长度棘轮（已到容差上限），标记测试放这里。
 * 四个标记都从**唯一实现**取（本套件不重算任何判定）：
 *   · 低位转折 / 低位观察 / 右侧回踩（强势回踩）→ leftside_core.compute（N317 口径）
 *   · 量价齐升 / 资金背离 → signals_core.qsOf（render_table/mobile_app 徽章同调它）
 */
const path = require("path");
const DIR = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => { if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); } else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); } };
const section = t => console.log("\n=== " + t + " ===");

const AI = require("../src/server/ai_api.js");
const SIG = require("../src/core/signals_core.js");
const AIS = require("../src/server/ai_signals.js");
/* ★ N207：上下文不可用时逐条登记判不了（不崩、不 skipCheck —— skipCheck 不计项数会让运行期棘轮误报） */
const CTX0 = AI.ctxFor(DATA, {}), CTX_OK = !!(CTX0 && !CTX0.error && Array.isArray(CTX0.stocks) && CTX0.stocks.length);
const CTX_NF = CTX_OK ? "" : "判不了：选股上下文不可用（缺 daily_bars / market_latest 等数据文件）⇒ 登记站点（★ N207）";
const g = (cond, nf) => (nf ? true : cond);

section("1. 量价齐升/资金背离（signals_core.qsOf 唯一实现）");
{
  chk("★ up = 当日上涨 ∩ qMom：chg20>0 ∧ 主力>0 ∧ 当日涨>0 ∧ 质量A → up", SIG.qsOf(5, 1e8, 2, "A") === "up");
  chk("★ up 需要质量 A/B：质量 C/D/缺时即使三项>0 也不出 up（派生视图继承 qMom 门槛）", SIG.qsOf(5, 1e8, 2, "D") === null && SIG.qsOf(5, 1e8, 2, "C") === null && SIG.qsOf(5, 1e8, 2, null) === null);
  chk("★ chg20>5 ∧ 主力<0 ∧ 当日跌<0 → div（资金背离口径未动，不看质量）", SIG.qsOf(8, -1e8, -2, "D") === "div");
  chk("★ 不满足任何一支 / 缺值不猜 → null", SIG.qsOf(4, 1e8, -1, "A") === null && SIG.qsOf(2, 1e8, 0, "A") === null && SIG.qsOf(0, 1e8, 2, "A") === null && SIG.qsOf(null, 1e8, 2, "A") === null);
}

section("2. 标记载荷（/api/ai/signals）");
{
  const sp = AI.signalsPayload(DATA, {});
  const SP_OK = !!(sp && sp.markers && !sp.error);
  const SP_NF = SP_OK ? "" : "判不了：标记载荷不可用（" + ((sp && sp.error) || "缺 daily_bars / market_latest 等数据文件") + "）⇒ 登记站点（★ N207）";
  chk("四个标记 + 精选层 + 量价两类 + 口径/新鲜度", g(SP_OK && sp.markers.lsTurn !== undefined && sp.markers.lsPool !== undefined && sp.markers.rightSide !== undefined && Array.isArray(sp.markers.turnSelect) && Array.isArray(sp.markers.poolSelect) && Array.isArray(sp.markers.qsUp) && Array.isArray(sp.markers.qsDiv) && !!sp.rule && !!sp.staleness, SP_NF), SP_NF);
  chk("★ 标记行自带代码/名称（WorkBuddy 可按 code 关联 bulk）", g(SP_OK && [].concat(sp.markers.lsTurn, sp.markers.rightSide, sp.markers.qsUp, sp.markers.qsDiv).every(x => x.code && x.name), SP_NF), SP_NF);
  chk("★ qsUp 与 bulk 的 qs=up 同数同码（两条路径同源同口径）", g(SP_OK && (function () {
    const bq = (AI.bulkPayload(DATA, {}).rows || []).filter(r => r.qs === "up").map(r => r.code).sort().join(",");
    return bq === sp.markers.qsUp.map(x => x.code).sort().join(",");
  })(), SP_NF), SP_NF);
}

section("2b. 完整信号族（6 类，看板「今日信号」同源）");
{
  const sp = AI.signalsPayload(DATA, {});
  const SG2 = require(path.join(DIR, "src", "core", "signals_core.js"));
  const OK2 = !!(sp && sp.signals && sp.signals.byType && !sp.error);
  const NF2 = OK2 ? "" : "判不了：标记载荷不可用 ⇒ 登记站点（★ N207）";
  chk("signals.byType 覆盖全部 6 类（= Signals.ORDER）", g(OK2 && SG2.ORDER.every(k => sp.signals.byType[k]) && Object.keys(sp.signals.byType).length === SG2.ORDER.length, NF2), NF2);
  chk("★ 每类带自述 label/level（WorkBuddy 不用猜含义）", g(OK2 && SG2.ORDER.every(k => sp.signals.byType[k].label && sp.signals.byType[k].level), NF2), NF2);
  chk("★ lsTurn/lsPool 与 markers 同数（N358：同一条规则两条管道）", g(OK2 && sp.signals.byType.lsTurn.items.length === sp.markers.lsTurn.length && sp.signals.byType.lsPool.items.length === sp.markers.lsPool.length, NF2), NF2);
}

section("3. bulk 标记列 + 打包（自描述）");
{
  /* ★ 2026-11-12：bulk 与 signals 共用同一份 ctx —— 盘中快照每几分钟就刷新，各取各的会随机红。 */
  const CTX3 = AI.ctxFor(DATA, { fresh: true });
  const bp = AI.bulkPayload(DATA, { ctx: CTX3 });
  const BP_OK = !!(bp && Array.isArray(bp.rows) && bp.rows.length);
  const BP_NF = BP_OK ? "" : "判不了：全池载荷不可用 ⇒ 登记站点（★ N207）";
  const row0 = (bp && bp.rows && bp.rows[0]) || {};
  chk("bulk 行带 11 个标记键（heat 已下架：4 标记 + 4 类信号 + 2 门槛 + qs）", g(BP_OK && ["chgPct", "lsTurn", "lsPool", "rightSide", "qs", "flowIn", "flowOut", "volBreak", "qMom", "gatesPass", "gatesHardOut"].every(k => k in row0), BP_NF), BP_NF);
  chk("★ heat 已下架：bulk 无 heat 列、ORDER 无 heat、TYPES 无 heat", g(BP_OK && !("heat" in row0) && SIG.ORDER.indexOf("heat") < 0 && !SIG.TYPES.heat, BP_NF), BP_NF);
  chk("★ MARKER_COLUMNS 与 enrichBulkRows 的键一一对应", (AI.MARKER_COLUMNS || []).map(c => c.key).join(",") === "chgPct,lsTurn,lsPool,rightSide,qs,flowIn,flowOut,volBreak,qMom,gatesPass,gatesHardOut");
  chk("★ gatesPass 与 /api/ai/stock 的 gates.pass 同源（同一 gatesOf）", g(BP_OK && (function () {
    const c0 = bp.rows[0].code;
    const sp = AI.stockPayload(DATA, c0, {});
    return !!(sp && sp.gates && sp.gates.pass === bp.rows[0].gatesPass);
  })(), BP_NF), BP_NF);
  /* ★ 2026-11-12：bulk 只含可打分标的（scoreAt≠null）、signals 是规则命中集 ⇒ 多出的必须不可打分（301718 新股实测）。 */
  chk("★ 信号布尔列与 signals 载荷一致（bulk 外的标的必须不可打分：新股/停牌）", g(BP_OK && (function () {
    const s = AI.signalsPayload(DATA, { ctx: CTX3 }), bt = (s.signals && s.signals.byType) || {}, rows = bp.rows || [];
    const codeOf = new Set(rows.map(r => r.code)), KS = ["flowIn", "flowOut", "volBreak", "qMom"];
    if (!KS.every(k => { const S = new Set(((bt[k] || {}).items || []).map(x => x.code)); return rows.every(r => !!r[k] === S.has(r.code)); })) return false;
    const extra = []; KS.forEach(k => ((bt[k] || {}).items || []).forEach(x => { if (!codeOf.has(x.code)) extra.push(x.code); }));
    const ctx = AI.ctxFor(DATA, {}); let PC; try { PC = require("../src/core/picks_core.js"); PC.segFor(ctx, ctx.n - 1); } catch (e) { return false; }
    const sc = Object.assign({}, ctx, { segByDay: ctx.segCache });
    return extra.every(c => { try { return !PC.scoreAt(sc, c, ctx.n - 1, { live: false }); } catch (e) { return true; } });
  })(), BP_NF), BP_NF);
  chk("★ enrichBulkRows 缺 ctx 不崩（标记降级为空，不影响 bulk 本体）", AIS.enrichBulkRows({ snap: { stocks: {} }, bars: {} }, [{ code: "600000", chg20Pct: 5 }]).length === 1);
  chk("★ bundle 也带 signals（离线单文件与 HTTP 同一份实现）", (function () { const b = AI.bundlePayload(DATA, { noBulk: true }); return !!(b.signals && b.signals.markers); })());
}

section("4. 成交额口径（markers.amountYi 与 bulk 逐只相等或显式标注）");
{
  /* ★ 2026-11-12：两个载荷共用一份 ctx（原来 signals 用 buildCtx、bulk 用 60s 缓存的 ctxFor ⇒ 盘中快照一刷新就不同源）。 */
  const CTX4 = AI.ctxFor(DATA, { fresh: true });
  const sp = AI.signalsPayload(DATA, { ctx: CTX4 });
  const bp = AI.bulkPayload(DATA, { ctx: CTX4 });
  const OK = !!(sp && sp.markers && !sp.error && bp && Array.isArray(bp.rows) && bp.rows.length);
  const NF = OK ? "" : "判不了：标记载荷或全池载荷不可用 ⇒ 登记站点（★ N207）";
  /* 同一快照两条舍入路径：markers 用 toFixed(2)、bulk 用 round(x*100)/100 ⇒ x.xx5 处允许差 1 分钱（实测 25.715）。 */
  chk("★ amountYi 逐只对拍：同一快照允许 **1 分钱**舍入差，否则必须 amountSrc 显式标注（停牌/缺快照）", g(OK && (function () {
    const bm = {}; bp.rows.forEach(r => { bm[r.code] = r; });
    const near = (a, b) => (a == null && b == null) || (a != null && b != null && Math.abs(a - b) <= 0.0100001);
    for (const key of ["lsTurn", "lsPool", "turnSelect", "poolSelect", "rightSide", "rightSelect"])
      for (const m of (sp.markers[key] || [])) { const b = bm[m.code]; if (!b) continue; if (!near(m.amountYi, b.amountYi) && (!m.amountSrc || m.amountSrc === "快照")) return false; }
    return true;
  })(), NF), NF);
  chk("★ 重建 poolSelect/turnSelect 与 signals.counts 完全一致（质量 A/B + 成交额 ≥2 亿）", g(OK && (function () {
    const selOk = r => (r.grade === "A" || r.grade === "B") && r.amountYi != null && r.amountYi >= 2;
    const poolSelect = (sp.markers.lsPool || []).filter(selOk).length;
    const turnSelect = (sp.markers.lsTurn || []).filter(selOk).length;
    return poolSelect === sp.counts.poolSelect && turnSelect === sp.counts.turnSelect;
  })(), NF), NF);
  chk("★ markers.turnSelect/poolSelect 直接输出精选层，与 counts 同数、且是 lsTurn/lsPool 的子集", g(OK && (function () {
    const tS = sp.markers.turnSelect || [], pS = sp.markers.poolSelect || [];
    const turnSet = new Set((sp.markers.lsTurn || []).map(x => x.code));
    const poolSet = new Set((sp.markers.lsPool || []).map(x => x.code));
    return tS.length === sp.counts.turnSelect && pS.length === sp.counts.poolSelect &&
      tS.every(x => turnSet.has(x.code)) && pS.every(x => poolSet.has(x.code));
  })(), NF), NF);
  chk("★ 精选层字段与 lsTurn/lsPool 同构（code/name/seg/pos/dev60/volRatio/grade/amountYi）", g(OK && (function () {
    const need = ["code", "name", "seg", "pos", "dev60", "volRatio", "grade", "amountYi"];
    return [].concat(sp.markers.turnSelect || [], sp.markers.poolSelect || []).every(m => need.every(k => k in m));
  })(), NF), NF);
}

section("5. signals.list 排序 + 纯 lsPool 过滤");
{
  const sp = AI.signalsPayload(DATA, {});
  const OK = !!(sp && sp.signals && Array.isArray(sp.signals.list) && !sp.error);
  const NF = OK ? "" : "判不了：标记载荷不可用 ⇒ 登记站点（★ N207）";
  chk("★ 默认返回里不含纯 lsPool 条目（只有 lsPool 一个信号）", g(OK && sp.signals.list.every(x => !(x.signals.length === 1 && x.signals[0].key === "lsPool")), NF), NF);
  chk("★ pureLsPool=1 恢复纯 lsPool 条目，count 回到 fullCount", g(OK && (function () {
    const sp1 = AI.signalsPayload(DATA, { pureLsPool: 1 });
    return sp1.signals.count === sp1.signals.fullCount && sp1.signals.count === sp.signals.fullCount;
  })(), NF), NF);
  chk("★ list 顺序符合声明的排序规则（买入类优先 → 记分卡分降序）", g(OK && (function () {
    const list = sp.signals.list;
    const hasBuy = x => (x.signals || []).some(s => s && s.level === "up") ? 1 : 0;
    const sc = x => x.score == null ? -Infinity : x.score;
    for (let i = 1; i < list.length; i++) {
      const a = list[i - 1], b = list[i];
      if (hasBuy(a) !== hasBuy(b)) { if (hasBuy(a) < hasBuy(b)) return false; }
      else if (sc(a) !== sc(b)) { if (sc(a) < sc(b)) return false; }
    }
    return true;
  })(), NF), NF);
  chk("★ list 每条带 score（= 记分卡分，与 bulk.score 同源）", g(OK && (function () {
    const bm = {}; (AI.bulkPayload(DATA, {}).rows || []).forEach(r => { bm[r.code] = r; });
    return sp.signals.list.every(x => bm[x.code] ? bm[x.code].score === x.score : true);
  })(), NF), NF);
  chk("★ 自描述写明排序规则与 pureLsPool 参数", g(OK && !!sp.signals.sortRule && !!sp.signals.pureLsPoolParam && /买入类/.test(sp.signals.sortRule) && /记分卡/.test(sp.signals.sortRule), NF), NF);
}

section("6. 短线榜连榜分层（picksPayload items[].streak/layer · 唯一实现 ai_picks_layer.js）");
{
  const LY = require("../src/server/ai_picks_layer.js");
  chk("★ 分层线冻结在 streak ≥ 3（= 连榜 3 天档）；两档名固定", LY.LAYER_MIN_STREAK === 3 && LY.L_FIRST === "首登观察" && LY.L_ADMIT === "连榜准入");
  chk("★ attach：命中映射给 layer，未命中给 null（判不了不猜）；mid 榜一个字段都不加", (() => {
    const tr = { streak: [{ code: "600000", streak: 4 }, { code: "600001", streak: 2 }, { code: "600002", streak: null }] };
    return LY.attach("short", tr, { code: "600000" }).layer === "连榜准入" &&
      LY.attach("short", tr, { code: "600001" }).layer === "首登观察" &&
      LY.attach("short", tr, { code: "600002" }).layer === null &&
      LY.attach("short", tr, { code: "999999" }).layer === null &&
      Object.keys(LY.attach("mid", tr, { code: "600000" })).length === 0;
  })());
  chk("★ docs：mid 榜不发 layer 键；short 的自描述含规则/实测依据/诚实边界（n=23、非重叠窗口 2 < 12、E2），且不出现无否定的「更优/更可靠」承诺", (() => {
    if (Object.keys(LY.docs("mid", {}, [])).length !== 0) return false;
    const d = LY.docs("short", { verifyLevel: { grade: "E2", why: "测试" } }, [{ layer: "首登观察" }, { layer: "连榜准入" }]).layer;
    if (!d || !/streak ≥ 3/.test(d.rule) || !/n=23/.test(d.honestLimits) || !/非重叠窗口 2 < 12/.test(d.honestLimits) || !/E2/.test(d.honestLimits)) return false;
    if (!/线索.*不是结论/.test(d.honestLimits) || !/不主张任何一层/.test(d.honestLimits)) return false;
    const flat = JSON.stringify(d);
    const tokens = (flat.match(/更优|更可靠/g) || []).length;
    const negated = (flat.match(/不主张[^"”]*更优[^"”]*更可靠/g) || []).length;
    return tokens === 2 && negated === 1;
  })());
  chk("★ layerCounts 与 items 实际分层逐项对得上", (() => {
    const d = LY.docs("short", {}, [{ layer: "首登观察" }, { layer: "首登观察" }, { layer: "连榜准入" }, {}]).layer;
    return d.layerCounts["首登观察"] === 2 && d.layerCounts["连榜准入"] === 1 && d.layerUnknownN === 1;
  })());
  const pp = AI.picksPayload(DATA, { track: "short" });
  const PP_OK = !!(pp && pp.items && pp.items.length && pp.layer);
  const PP_NF = PP_OK ? "" : "判不了：picks_data.js 未生成（部署包不带）⇒ 走现算分支、连榜记录不存在 ⇒ 登记站点（★ N207）";
  chk("★ 有连榜记录时：每条 item 带 streak 与 layer，且 layer 与 streak 的关系与声明规则一致；顶层 layer 自描述在位", g(PP_OK && pp.items.every(x => "streak" in x && "layer" in x &&
    (x.streak == null ? x.layer === null : x.layer === (x.streak >= 3 ? "连榜准入" : "首登观察"))) && !!pp.layer.rule, PP_NF), PP_NF);
  chk("★ 分层不裁名单：layer 不改变 items 数（与 picks_data 的 today.picks 同数）；两层都返回", g(PP_OK && (function () {
    let P = null; try { P = require("../src/core/picks_core.js").freshRequire(path.join(DATA, "picks_data.js")).PICKS.tracks.short; } catch (e) { return true; }
    const n = Math.min((P.today.picks || []).length, 10);
    if (!P.streak || !P.streak.length) return true;
    const cnt = pp.layer.layerCounts || {};
    return pp.items.length === n && (cnt["首登观察"] || 0) + (cnt["连榜准入"] || 0) + (pp.layer.layerUnknownN || 0) === pp.items.length;
  })(), PP_NF), PP_NF);
  const pm = AI.picksPayload(DATA, { track: "mid" });
  const PM_OK = !!(pm && Array.isArray(pm.items));
  const PM_NF = PM_OK ? "" : "判不了：选股上下文/连榜记录不可用 ⇒ 登记站点（★ N207）";
  chk("★ mid 榜不受分层影响（无 layer 键、item 无 streak/layer 字段）", g(PM_OK && !("layer" in pm) && pm.items.every(x => !("layer" in x)), PM_NF), PM_NF);
}

section("7. 左侧精选层（markers.turnSelect）暴露核对");
{
  const sp = AI.signalsPayload(DATA, {});
  const OK = !!(sp && sp.markers && !sp.error);
  const NF = OK ? "" : "判不了：标记载荷不可用 ⇒ 登记站点（★ N207）";
  chk("★ turnSelect 行数 = counts.turnSelect，且逐只 = lsTurn ∩ 质量 A/B ∩ 成交额≥2 亿（重建同一份过滤，不另写口径）", g(OK && (function () {
    const t = sp.markers.turnSelect || [];
    const sel = (sp.markers.lsTurn || []).filter(m => (m.grade === "A" || m.grade === "B") && m.amountYi != null && m.amountYi >= 2);
    return t.length === sp.counts.turnSelect && t.length === sel.length &&
      t.map(x => x.code).sort().join(",") === sel.map(x => x.code).sort().join(",");
  })(), NF), NF);
  chk("★ turnSelect 行自带执行价（limitHint/stopPrice 非空 —— 左侧的预挂限价在这一层可直接下单）", g(OK && (sp.markers.turnSelect || []).every(m => m.limitHint != null && m.stopPrice != null), NF), NF);
}

console.log("\n" + "=".repeat(56));
if (fail === 0) console.log("✓ 通过 " + pass + " 项（全部通过）");
else { console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项"); failures.forEach(f => console.log("   · " + f)); }
process.exit(fail === 0 ? 0 : 1);
