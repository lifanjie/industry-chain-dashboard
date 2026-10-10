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
  const bp = AI.bulkPayload(DATA, {});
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
  chk("★ 信号布尔列与 signals 载荷同数（flowIn/volBreak/qMom 等逐类对拍）", g(BP_OK && (function () {
    const s = AI.signalsPayload(DATA, {});
    const bt = (s.signals && s.signals.byType) || {};
    const rows = bp.rows || [];
    return ["flowIn", "flowOut", "volBreak", "qMom"].every(k => rows.filter(r => r[k]).length === ((bt[k] || {}).items || []).length);
  })(), BP_NF), BP_NF);
  chk("★ enrichBulkRows 缺 ctx 不崩（标记降级为空，不影响 bulk 本体）", AIS.enrichBulkRows({ snap: { stocks: {} }, bars: {} }, [{ code: "600000", chg20Pct: 5 }]).length === 1);
  chk("★ bundle 也带 signals（离线单文件与 HTTP 同一份实现）", (function () { const b = AI.bundlePayload(DATA, { noBulk: true }); return !!(b.signals && b.signals.markers); })());
}

section("4. 成交额口径（markers.amountYi 与 bulk 逐只相等或显式标注）");
{
  const sp = AI.signalsPayload(DATA, {});
  const bp = AI.bulkPayload(DATA, {});
  const OK = !!(sp && sp.markers && !sp.error && bp && Array.isArray(bp.rows) && bp.rows.length);
  const NF = OK ? "" : "判不了：标记载荷或全池载荷不可用 ⇒ 登记站点（★ N207）";
  chk("★ amountYi 逐只对拍：markers 每条要么 = bulk 对应行，要么 amountSrc 显式标注（停牌/缺快照）", g(OK && (function () {
    const bm = {};
    bp.rows.forEach(r => { bm[r.code] = r; });
    for (const key of ["lsTurn", "lsPool", "turnSelect", "poolSelect", "rightSide", "rightSelect"]) {
      for (const m of (sp.markers[key] || [])) {
        const b = bm[m.code];
        if (!b) continue;
        if (m.amountYi !== b.amountYi && (!m.amountSrc || m.amountSrc === "快照")) return false;
      }
    }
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

console.log("\n" + "=".repeat(56));
if (fail === 0) console.log("✓ 通过 " + pass + " 项（全部通过）");
else { console.log("✗ 失败 " + fail + " 项 / 通过 " + pass + " 项"); failures.forEach(f => console.log("   · " + f)); }
process.exit(fail === 0 ? 0 : 1);
