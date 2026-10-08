/* =============================================================================
 * signals_view.js — 今日信号面板（从 storage_dashboard.html 内联脚本拆出）
 *
 * 职责：把 signals_core.js 的全库扫描结果呈现出来 —— 顶部筛选条（renderSigBar）、
 *       行内徽章（sigTagHtml）、清单弹窗（renderSignalModal）、以及筛表用的 sigPass。
 *       规则本身在 signals_core.js（纯函数），本文件只做展示与筛选。
 *
 * 依赖（都在**先加载**的文件里；经典 script 共享同一个顶层作用域）：
 *   ui_core.js ：esc
 *   内联段     ：state、allStocks()、trendInds()、riskGrade()、render()、openChart()、
 *               openModal()、closeModal()、cmpJump()、loadBacktest()、todayStr()
 *   数据/库    ：signals_core.js（Signals）、DAILY_BARS、HISTORY_RECENT、BACKTEST
 *   本文件只定义、不主动执行副作用。
 *
 * 登记点（见 deploy.md）：HTML <script src> → sw.js SHELL → server.js STATIC_ALLOW
 *   → pack_deploy.js FRONTEND → test_dashboard.js FRONTEND_JS（第 5 处最隐蔽）。
 * 拆完务必：node test_dashboard.js + node test_split_modules.js <端口>
 * ==========================================================================*/
"use strict";

/* ==================== 今日信号（signals_core.js 全库扫描） ====================
 * 与预警的分工：
 *   预警(alerts_core) = 持仓/自选范围内"已发生的事"（涨跌幅/放量/破位/止损）→ 要立刻看
 *   信号(signals_core) = 全库范围"可行动的机会"（连续资金流/放量新高/股性升温/质量动量）→ 挑标的
 * 数据依赖：state.map（实时行情）+ state.sigSpark（日线缓存，**全库**，不随当前链变化）
 *          + HISTORY_RECENT（连续资金流；未加载时该两类信号自动不出，并在面板里说明原因）
 * 性能：按"数据批次(epoch)"缓存，每批数据只全库算一次，逐行徽章与面板共用同一结果 */
let sigIdx = null, sigEpoch = -1, sigSpark = null, sigCtx = null;
let sigOnly = "off",   // off = 不过滤；"any" = 只看有任意信号；否则为具体信号类型 key
    sigCounts = { total: 0, byType: {} };

function sigSparkFor(code) {
  const b = (typeof DAILY_BARS !== "undefined" && DAILY_BARS) ? DAILY_BARS[code] : null;
  if (!b || !Array.isArray(b.c) || b.c.length < 21) return null;
  return { closes: b.c, vols: b.v || null, firstClose: b.y0 };
}

/* 信号上下文（map 直接传引用：refresh 会整体替换 state.map，故用 getter 每次取最新） */
function sigVisible() { return typeof Signals !== "undefined" && Signals; }
function refreshSigContext() {
  if (!sigVisible()) return null;
  if (!sigSpark) {
    sigSpark = {};
    (typeof DAILY_BARS !== "undefined" && DAILY_BARS ? allStocks() : []).forEach(st => {
      const sp = sigSparkFor(st.code);
      if (sp) sigSpark[st.code] = sp;
    });
  }
  const hist = sigHistIndex();
  const trendOf = code => {
    const sp = sigSpark[code] || null;
    return sp ? trendInds(sp) : { chg20: null };
  };
  sigCtx = {
    stocks: allStocks(), map: state.map, bars: (typeof DAILY_BARS !== "undefined" ? DAILY_BARS : null),
    meta: (typeof BARS_META !== "undefined" ? Object.assign({}, BARS_META, { today: todayStr() }) : null),
    hist: hist, char: (typeof CHARACTER !== "undefined" ? CHARACTER : null),
    grades: null, trendOf: trendOf
  };
  return sigCtx;
}
function sigGrades() {
  const g = {};
  allStocks().forEach(st => { g[st.code] = riskGrade(st.code); });
  return g;
}
/* 历史索引：优先用已加载的 HISTORY_RECENT（多日对比包），拿不到就返回 []。
 * ⚠ 全局名是 **`HistCore`**（`history_core.js` 末尾 `window.HistCore = api`）。2026-09-26 实测：写 `window.HistoryCore`
 *   永远 undefined ⇒ **连续净流入/净流出两类信号恒为 0 只**，且「📊 多日对比」报"history_core.js 未加载"。
 *   探针 `archive/dev-scripts/_histcore_probe.js`；`test_dashboard` 有静态守卫禁 HistoryCore。 */
function sigHistIndex() {
  if (typeof HISTORY_RECENT === "undefined" || !HISTORY_RECENT || !HISTORY_RECENT.length) return [];
  if (!window.HistCore || !HistCore.buildIndex) return [];
  const maxCount = HISTORY_RECENT.reduce((a, d) => Math.max(a, d.count || 0), 0);
  const snaps = HISTORY_RECENT.map(d => ({
    /* ★ N365：`nonTrade` **必须一并搬** —— `flowStreak` 只跳休市快照（N363），少了它浏览器会把休市日当交易日数（同一天数两遍）⇒ 两端不同解。 */
    date: d.date, partial: d.partial === true, nonTrade: d.nonTrade === true, coverage: { pool: maxCount },
    stocks: Object.keys(d.rows || {}).reduce((o, c) => {
      const r = d.rows[c];
      o[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
      return o;
    }, {})
  }));
  return HistCore.buildIndex(snaps);
}
function buildSignalIndex() {
  const ctx = refreshSigContext();
  if (!ctx) { sigIdx = null; return {}; }
  ctx.grades = sigGrades();
  /* ★ 2026-10-08：顺手存全库**量比**（`ui_core.volRatioOf`，唯一实现）—— 主表「量比」列与
   *   「个人习惯」复合排序都读它。放这里是因为本函数**每批数据只跑一次**（按 `state.lastOk` 的
   *   epoch 缓存），而主表每 15 秒重建行 ⇒ 在 buildRows 里现算等于每次刷新重算 975 只。
   *   ⚠ `typeof` 守卫：测试夹具会**只抽本文件的一部分**进沙箱（`test_dashboard` §8g）——
   *   无守卫时抽不到 `storeVol` 就 ReferenceError（实测踩过一次）。 */
  if (typeof storeVol === "function") storeVol(ctx);
  const r = Signals.evalAll(ctx);
  sigIdx = r;
  sigCounts = { total: r.count, byType: {} };
  Signals.ORDER.forEach(k => { sigCounts.byType[k] = (r && r.byType[k]) ? r.byType[k].items.length : 0; });
  return r.byType;
}
/* 全库量比缓存（键 = 代码）。与 `sigIdx` 同寿命、同失效口径：数据批次变了就整份重算。 */
let volCache = null;
function storeVol(ctx) {
  const m = ctx.meta, bars = ctx.bars;
  volCache = {};
  (ctx.stocks || []).forEach(st => {
    const d = (ctx.map || {})[st.code] || {};
    const v = volRatioOf(bars, m, st.code, d.f2, d.f5);
    if (v != null) volCache[st.code] = v;
  });
  return volCache;
}
/* 给主表读的量比：**只在那一刻的缓存里查**，缓存没建立就说"没有"（null），不自己算第二份。 */
function sigVolRatio(code) { return (volCache && volCache[code] != null) ? volCache[code] : null; }
function sigByType() {
  const epoch = (state.lastOk || 0);
  if (!sigIdx || sigEpoch !== epoch) { sigEpoch = epoch; return buildSignalIndex(); }
  const bt = {};
  Signals.ORDER.forEach(k => { bt[k] = sigIdx.byType[k]; });
  return bt;
}
function sigTypesOf(code) {
  const bt = sigByType();
  const out = [];
  if (!bt) return out;
  /* 把该股在各类型清单里的条目，还原成"带 label/level"的信号对象（与 Signals.evalCode 输出同构） */
  Signals.ORDER.forEach(k => {
    const t = Signals.TYPES[k];
    (bt[k] && bt[k].items || []).forEach(it => {
      if (it.code !== code) return;
      const s = (it.signals || []).filter(x => x.key === k)[0] || {};
      out.push({ key: k, label: (s.label || t.label), level: (s.level || t.level), msg: s.msg || "", note: s.note || "", tip: s.tip || t.tip });
    });
  });
  return out;
}
/* 表格行过滤：any = 有任意信号；具体 key = 含该类型信号 */
/* ── 右侧「强势回踩」标志（2026-09-25 用户要求"做成可过滤选项"）──────────────────
 * 数据来自 `picks_data.js` 的 `pack.leftside.filterCodes.rightSide`（**全集代码**，不是只发前 N 行的展示列表）。
 * 与上面那批 `signals_core` 信号的区别：它是**名单成员关系**（在不在右侧清单里），
 * 不是逐股现算的信号 ⇒ 过滤时只需一次集合查找，不必重跑扫描。
 *
 * ★ 2026-09-26 用户决定：左侧的 `leftPool` / `leftTurn` 两个键**去掉** ——
 *   它们与信号家族的「低位观察 / 低位转折」是**同一条规则**（唯一实现 `signals_core.lsState`），
 *   芯片里本来就有那两项（实时口径），留着就是同一事实两个入口、还会给出不同答案
 *   （实测 489 vs 491、6 只不一致）。顺带省下数据包体积：`leftPool` 约 489 个代码（≈3.4KB）。 */
const SIDE_KEYS = { rightSide: "强势回踩" };
/* ★ 2026-10-05（用户点名「加形态芯片筛选」）：筹码形态芯片。**与 SIDE_KEYS 同一类**（不是信号家族）——
 *   它筛的是"数据包里这只票的形态标签"，不依赖 `signals_core`（引擎没加载也能用），
 *   所以走 `sigPass` 里 `SIDE_KEYS` 那条分支的**同类分支**（`shapeKeys()` 兜底）。 */
function shapeKeys() {
  try { return (typeof SHAPE_KEYS === "object" && SHAPE_KEYS) ? SHAPE_KEYS : null; } catch (e) { return null; }
}
function shapeOf(code) {
  try { return (typeof cyqShapeOf === "function") ? cyqShapeOf(code) : null; } catch (e) { return null; }
}
/* 六种形态在全库里的只数（数据包没加载时给 0，且**不当成"今天没有"** —— 空表提示里会点明） */
function shapeCount(key) {
  let n = 0;
  try {
    const CYQ = (typeof window !== "undefined" && window.CYQ) ? window.CYQ : null;
    if (!CYQ) return 0;
    Object.keys(CYQ).forEach(c => { const s = shapeOf(c); if (s && s.key === key) n++; });
  } catch (e) { return 0; }
  return n;
}
/* ★ N323（方案 O1）：侧别芯片是**收盘口径**（数据来自 `picks_data.js`），信号芯片（含低位观察/低位转折）是
 *   **实时口径**（每次快照刷新重算）—— 两者并排 ⇒ tooltip 必须说清各是谁的时钟，否则"同一行两枚徽章不同答案"
 *   会被读成数据出错（489 vs 491 那次误读就是这般）。 */
function sideAsOf() { try { return (typeof PICKS !== "undefined" && PICKS && PICKS.leftside && PICKS.leftside.asOf) || ""; } catch (e) { return ""; } }
let sideSets = null, sideEpoch = -1;
function sideCodes() {
  try { return (typeof PICKS !== "undefined" && PICKS && PICKS.leftside) ? PICKS.leftside.filterCodes : null; }
  catch (e) { return null; }
}
function buildSideSets() {
  const fc = sideCodes();
  if (!fc) { sideSets = null; return null; }
  /* 码集是**逗号连接的字符串**（省体积）；这里 split 一次建 Set，之后只做 O(1) 查找 */
  const mk = v => {
    if (typeof v !== "string" || !v) return null;
    const s = new Set();
    v.split(",").forEach(c => { if (c) s.add(c); });
    return s;
  };
  sideSets = { rightSide: mk(fc.rightSide) };
  return sideSets;
}
function sideSet(key) {
  const epoch = (state.lastOk || 0);
  if (!sideSets || sideEpoch !== epoch) { sideEpoch = epoch; buildSideSets(); }
  return sideSets ? sideSets[key] : null;
}
function sideCount(key) { const s = sideSet(key); return s ? s.size : 0; }
function sigPass(code) {
  if (!sigOnly || sigOnly === "off") return true;
  /* 右侧标志：只要该 code 在对应集合里就通过 */
  if (SIDE_KEYS[sigOnly]) { const s = sideSet(sigOnly); return s ? s.has(code) : false; }
  /* 筹码形态：与上面同一类（数据包标签），命中就是命中；没加载 ⇒ false，由空表提示说清"数据没到" */
  if (shapeKeys() && shapeKeys()[sigOnly]) { const s = shapeOf(code); return !!s && s.key === sigOnly; }
  if (typeof Signals === "undefined") return true;
  const bt = sigByType();
  if (!bt) return true;
  if (sigOnly === "any") return Signals.ORDER.some(k => (bt[k] && bt[k].items || []).some(it => it.code === code));
  /* ★ 未知的筛选键一律**放行**（= 视作不过滤）：`sigOnly` 是内存态、正常不会持久化，
   *   但键一旦被改名/删除（本轮就删了 leftPool/leftTurn），残留的旧值会让 `bt[key]` 为空
   *   ⇒ 表格**整片空白**且没有任何报错。宁可"过滤没生效"，不要"什么都看不见"。 */
  if (!Signals.TYPES[sigOnly]) return true;
  return (bt[sigOnly] && bt[sigOnly].items || []).some(it => it.code === code);
}
function setSigFilter(k) {
  sigOnly = (sigOnly === k) ? "off" : k;
  closeModal();
  sigEnsureHist(sigOnly);
  render();
}
/* ---------- 空表诊断（2026-09-26 用户要求"检查其他信号的查询条件是否有效"）----------
 * 现象：工具栏「条件」或信号芯片一选，表格可能整片空白，而原先只有一句
 *   「无匹配标的（可在"✎ 自选编辑"中添加）」—— 用户无法区分三种完全不同的情况：
 *   ① 这类信号今天**全库**就是 0 只（规则没命中，规则本身在悬浮提示里）；
 *   ② 全库有 N 只，但**当前产业链 / 搜索 / 勾选项**里一只都没有（换个链就有）；
 *   ③ 这一类**依赖多日快照包**（连续资金流），没加载时必然 0 只 —— 这是"数据没到"，不是"今天没有"。
 *   三者给用户的下一步动作完全不同（换链 / 等新报价 / 加载存档），所以必须分开说。
 *   `signals_view.js` 只算文字，桌面 `render_table.js` 与手机 `mobile_app.js` 各自套壳。
 * 返回 "" = 当前没有信号条件在生效（如纯搜索无结果）⇒ 调用方保留原来的空表文案。 */
/* 只有「连续资金流」两类**必须**有逐日快照包；其余信号都能用日线+当日快照现算 */
function sigNeedsHist(k) {
  if (k !== "flowIn" && k !== "flowOut") return false;
  return !(typeof HISTORY_RECENT !== "undefined" && HISTORY_RECENT && HISTORY_RECENT.length);
}
let sigHistPending = false;
/* 逐日快照包（HISTORY_RECENT）到位/变化 ⇒ 信号索引必须**整包重算**：
 * `sigIdx` 只按 `state.lastOk` 的 epoch 缓存，而"历史变长"不改这个 epoch。
 * 由 `dashboard_app.loadHistoryPack` 在加载成功后统一调用（**唯一入口**，谁加载都记得清缓存）——
 * 原先只有"从条件里自动补数据"那条路径清，从「📊 多日对比」加载的那条漏了，
 * 表现就是"存档明明进来了，连续资金流还是 0 只"（2026-09-26 探针实测）。 */
function sigInvalidate() { sigIdx = null; sigEpoch = -1; }
/* 选中"必须有多日包"的条件时静默补一次数据（不弹窗）：加载完**整表重算 + 重渲染**。 */
function sigEnsureHist(k) {
  if (!sigNeedsHist(k) || sigHistPending || typeof loadHistoryPack !== "function") return;
  sigHistPending = true;
  loadHistoryPack(function () {
    sigHistPending = false;
    sigInvalidate();
    if (typeof render === "function") render();
  });
}
/* 该类在**全库**里的只数（与当前产业链无关）：判"规则没命中"还是"当前链里没有"要用它 */
function sigCondSize(k) {
  if (!k || k === "off") return null;
  if (SIDE_KEYS[k]) return sideCount(k);
  if (shapeKeys() && shapeKeys()[k]) return shapeCount(k);
  if (k === "any") return sigCounts.total || 0;
  const bt = sigByType();
  return (bt && bt[k] && bt[k].items || []).length;
}
function sigCondLabel(k) {
  if (k === "any") return "全部信号";        // 只有芯片、没有下拉项，但空表说明里也要说人话
  if (SIDE_KEYS[k]) return SIDE_KEYS[k];
  if (shapeKeys() && shapeKeys()[k]) return "筹码形态：" + shapeKeys()[k];
  const t = (typeof Signals !== "undefined" && Signals.TYPES) ? Signals.TYPES[k] : null;
  return (t && t.label) || k;
}
/* 最近 n 个**完整截面**里"整列缺主力净流入"的日期（带缺口行数）。
 * 为什么要它：`flowStreak` 遇到 mainFlow 为 null **就停**（不跨缺口硬拼，见 signals_core 的注释），
 *   于是一天缺列 ⇒ 全市场连续天数都被截断 ⇒ 两类资金流恒为 0，而界面只会说"今天没有"。
 *   实测 2026-09-23 那份快照 **917 行全部** mainFlow=null（当天东财资金流没抓到、降级腾讯），
 *   所以 09-24 那天全库连续天数都只有 1 天 —— 这不是规则问题，是存档缺列，必须点名。 */
function sigFlowGaps(n) {
  const hist = (sigCtx && sigCtx.hist) || [];
  const complete = hist.filter(d => !d.partial);
  const out = [];
  complete.slice(-Math.max(1, n)).forEach(d => {
    const by = d.byCode || {};
    const codes = Object.keys(by);
    if (!codes.length) return;
    let ok = 0;
    codes.forEach(c => { if (by[c] && by[c].mainFlow != null) ok++; });
    if (ok / codes.length < 0.5) out.push({ date: d.date, ok: ok, n: codes.length });
  });
  return out;
}
/* "为什么是 0"里可以**确证**的那几条（其余只报事实，不编原因）：
 * 两类资金流信号完全建立在逐日快照上 ⇒ 只有它们有"数据没到/缺列"这种非市场原因。 */
function sigCondWhy(k) {
  /* 筹码形态：0 只的**唯一**非市场原因是数据包没到（它是纯标签，规则不会"不命中"） */
  if (shapeKeys() && shapeKeys()[k]) {
    if (typeof cyqHave === "function" && !cyqHave()) return "筹码数据包（cyq_data.js）还没加载 —— 形态是**标签**不是规则，加载完这一项才会有数";
    return "形态是**数据包标签**：这份 cyq_data.js 里没有该形态的标的（或该包是重生成前的旧份，缺 shape 字段）";
  }
  if (k !== "flowIn" && k !== "flowOut") return "";
  if (sigHistPending) return "正在加载多日快照存档（history_recent.js）…稍等，加载完会自动重算";
  if (typeof cmpLoadErr === "string" && cmpLoadErr) return "多日快照存档加载失败：" + cmpLoadErr;
  const cfg = (typeof Signals !== "undefined" && Signals && Signals.CFG) ? Signals.CFG : null;
  const days = (sigIdx && sigIdx.days) || { hist: 0, complete: 0, flowDays: 0 };
  const streak = cfg ? cfg.streak : 3;
  if (cfg && days.flowDays < streak) {
    if (!days.hist) return "连续资金流要 ≥" + streak + " 天完整截面才成立，当前一包存档都没加载 —— 点工具栏「📊 多日对比」加载一次即可";
    return "连续资金流要 ≥" + streak + " 天完整截面才成立，当前可算 " + days.flowDays + " 天（存档 " + days.hist +
      " 天）—— 存档还不够，等逐日快照再积累，或在服务器跑 node src/server/history_backfill.js 补齐";
  }
  const gaps = sigFlowGaps(streak);
  if (gaps.length) return "存档里 " + gaps.map(g => g.date + " 那份快照整列缺主力净流入（" + g.ok + "/" + g.n + " 行）").join("、") +
    " —— 连续天数在那天就断了、全库都算不出；在服务器跑 node src/server/history_backfill.js --flow-gap 补齐即可";
  return "";
}
function sigEmptyHint() {
  const k = (sigOnly && sigOnly !== "off") ? sigOnly : "";
  if (!k) return "";
  const label = sigCondLabel(k);
  const n = sigCondSize(k);
  const base = (typeof state !== "undefined" && state && state.sigBaseN != null) ? state.sigBaseN : null;
  const why = sigCondWhy(k);
  const clear = '<span class="sigclear" data-act="setSigFilter" data-arg="[&quot;' + k + '&quot;]" title="取消筛选">✕ 清除筛选</span>';
  const t = (!SIDE_KEYS[k] && k !== "any" && typeof Signals !== "undefined" && Signals.TYPES[k]) ? Signals.TYPES[k] : null;
  let h = "已按「" + esc(label) + "」筛选：";
  if (why) h += "⚠ " + esc(why) + "。";
  else if (!n) h += "全库 <b>0</b> 只 —— 今天没有符合这条规则的标的。";
  else h += "全库 <b>" + n + "</b> 只，但当前" + (base != null ? "产业链 / 搜索 / 勾选条件下的 " + base + " 只" : "表格范围") +
    "里一只都没有 —— " + (SIDE_KEYS[k] ? "右侧清单按产业链给出，换个链看看" : "换个产业链或把搜索框清空") + "。";
  h += "<br>" + clear;
  /* 分类型清单能把该类**全库**的结果摊开看（含每只的信号详情）——"这个条件到底在筛什么"的最快答案 */
  if (!SIDE_KEYS[k]) h += '　<span class="sigclear" data-act="@open" data-arg="[&quot;sigMask&quot;,&quot;renderSignalModal&quot;]" title="看该类在全库的完整清单">看该类清单 →</span>';
  if (t) {
    let rule = String(t.tip || "").split("：")[0];
    if (rule.length > 70) rule = rule.slice(0, 70) + "…";
    if (rule) h += '<br><span class="aahint">规则：' + esc(rule) + "</span>";
  }
  return h;
}
/* -------- 工具栏「条件」下拉（2026-09-26 用户要求：强势回踩 / 低位观察 / 低位转折）--------
 * 与信号行芯片是**同一个状态**（`sigOnly`）：这里只是工具栏上的第二个入口，不引入第二份口径。
 * 选项**不写死在页面里**，由本函数从 `SIDE_KEYS`（右侧）+ `Signals.ORDER/TYPES`（各类信号）生成 ——
 * 加一类信号只改 signals_core.js 一处（与 `sort_registry.fillSelect` 同一套路）。
 * 三枚重点（右侧 / 低位观察 / 低位转折）放在最上面一组，其余信号类进「其它信号」组。 */
/* 下拉填充分两半：信号引擎（ORDER）与筹码形态（要 cyq_data.js，**懒加载、比本函数晚到**）。
 * ⚠ 所以**不能**用"填过就不再填"的标记 —— 那样「筹码形态」那一组永远补不上。
 *   判据改成**看 DOM**：`#condSel` 里已经有「筹码形态」这个 optgroup 才算填全；
 *   填充是**幂等**的（内容不变就不动 innerHTML），被 render 高频调用也不会抖。 */
function fillCondSelect() {
  const sel = document.getElementById("condSel");
  if (!sel) return sel;
  const ORDER = (typeof Signals !== "undefined" && Signals && Signals.ORDER) ? Signals.ORDER : [];
  const TYPES = (typeof Signals !== "undefined" && Signals && Signals.TYPES) ? Signals.TYPES : {};
  const SK = shapeKeys();
  const hasShapeGroup = !SK || sel.querySelector('optgroup[label="筹码形态"]') != null;
  /* 引擎与筹码都齐了、且内容没变 ⇒ 不重建 DOM（丢焦点），但**必须**把选中值对回来：
   * 下面是幂等重建路径，重建后 `<select>` 会落回第一个选项（"不筛选"）—— 而 `sigOnly` 可能还生效着。 */
  const settled = ORDER.length > 0 && hasShapeGroup && !!sel.querySelector("option");
  if (settled) { syncCondSel(sel); return sel; }
  const focus = [["rightSide", "🚀 强势回踩"], ["lsPool", "🎯 低位观察"], ["lsTurn", "🎯 低位转折"]];
  let h = '<option value="off">不筛选</option><optgroup label="左侧 / 右侧">';
  focus.forEach(x => { h += '<option value="' + x[0] + '">' + x[1] + "</option>"; });
  h += "</optgroup>";
  const rest = ORDER.filter(k => !focus.some(x => x[0] === k));
  if (rest.length) {
    h += '<optgroup label="其它信号">';
    rest.forEach(k => { h += '<option value="' + k + '">' + esc((TYPES[k] && TYPES[k].label) || k) + "</option>"; });
    h += "</optgroup>";
  }
  /* ★ 筹码形态（2026-10-05）：与芯片同一个状态、同一批键（`SHAPE_KEYS`）；包没加载时不出这一组 */
  if (SK && typeof cyqHave === "function" && cyqHave()) {
    h += '<optgroup label="筹码形态">';
    Object.keys(SK).forEach(k => { h += '<option value="' + k + '">' + esc(SK[k]) + "</option>"; });
    h += "</optgroup>";
  }
  sel.innerHTML = h;
  syncCondSel(sel);
  return sel;
}
/* 下拉的选中值 = `sigOnly`（工具��那个入口与信号行芯片是**同一个状态**） */
function syncCondSel(sel) {
  if (!sel) return sel;
  const want = (sigOnly && sigOnly !== "off") ? sigOnly : "off";
  if (sel.value !== want) sel.value = want;
  return sel;
}
/* 工具栏「条件」下拉：填充是**幂等**的（`fillCondSelect` 自己看 DOM 判断要不要重建），
 * 所以筹码包晚到也不需要谁去"重置标记" —— cyq_view 在数据到位时直接调一次 fillCondSelect() 即可。 */
function resetCondSelect() {
  return fillCondSelect();
}

/* 下拉的处理器（委托层按 `data-arg="[@value]"` 把当前值传进来）。
 * ⚠ 与芯片的 `setSigFilter` 不同：这里是**绝对赋值**（选什么就是什么），不是再点一次取消。
 * 未知值一律当作"不筛选" —— 与 `sigPass` 的未知键放行同一条纪律（宁可不过滤，不要整表空白）。 */
function setCondFilter(v) {
  const k = String(v == null ? "" : v);
  const known = k === "off" ? false : (!!SIDE_KEYS[k] || (typeof Signals !== "undefined" && !!Signals.TYPES[k]));
  sigOnly = known ? k : "off";
  closeModal();
  sigEnsureHist(sigOnly);
  render();
}

/* -------- 工具栏按钮 + 信号行 -------- */
function renderSigBar() {
  const btn = document.getElementById("sigBtn");
  if (btn) {
    const n = sigCounts.total || 0;
    btn.innerHTML = "🎯 今日信号" + (n ? ' <b class="' + (n >= 60 ? "up" : "") + '">' + n + "</b>" : "");
    btn.title = n ? ("全库 " + n + " 只有信号，点击看分类型清单；也可用下方信号行直接筛表")
      : "今日无信号（数据不足或市场无符合规则的标的）";
  }
  const row = document.getElementById("sigRow");
  /* 工具栏「条件」下拉与芯片是同一个状态：每次渲染都对一次值（下拉自己选过之后也走同一条路）。
   * 放在 row 的 early-return 之前 —— 信号行不显示时，工具栏那个入口也得是准的。 */
  {
    const cs = fillCondSelect();
    if (cs) syncCondSel(cs);
  }
  if (!row) return;
  /* ★ 右侧标志**不依赖 signals_core**：即使信号引擎没加载，这个筛选项也必须在。
   *   所以先单独渲染它，再渲染信号 chips（引擎缺失时只隐藏后者）。
   *   ⚠ 左侧两项（低位池/转折）已去掉 —— 信号 chips 里的「低位观察 / 低位转折」就是它们（实时口径）。 */
  const sideChips = (function () {
    const fc = sideCodes();
    if (!fc) return "";
    const chip = (key, label, cnt, tip) => {
      const act = (sigOnly === key);
      return '<span class="chip sig ' + (key === "rightSide" ? "up" : "flat") + (act ? " active" : "") +
        (cnt ? "" : " empty") + '" data-act="setSigFilter" data-arg="[&quot;' + key + '&quot;]" title="' + esc(tip) + "｜点击" +
        (act ? "取消筛选" : "只看这些标的") + '">' + label + ' <b>' + cnt + "</b></span>";
    };
    return chip("rightSide", "🚀 强势回踩", sideCount("rightSide"),
      ">MA60/>MA20 · 近 20 日 ≥20% · 回到 MA10 ±3%：预挂限价 = MA10｜★ **收盘口径**，数据日 " +
      (sideAsOf() || "—") + "（形态层只读日线，盘中不刷）");
  })();
  if (typeof Signals === "undefined") {
    row.innerHTML = sideChips;
    row.style.display = sideChips ? "" : "none";
    return;
  }
  const bt = sigByType();
  if (!bt && !sideChips) { row.style.display = "none"; return; }
  const any = sigCounts.total || 0;
  const chip = (key, label, cnt, level, tip) => {
    const act = (sigOnly === key) || (key === "any" && sigOnly === "any");
    return '<span class="chip sig ' + level + (act ? " active" : "") + (cnt ? "" : " empty") + '" data-act="setSigFilter" data-arg="[&quot;' + key + '&quot;]" title="' +
      esc(tip) + "｜★ **实时口径**（随行情快照刷新）｜点击" + (act ? "取消筛选" : "只看这些标的") + '">' + label + ' <b>' + cnt + "</b></span>";
  };
  /* ★ 筹码形态芯片（2026-10-05）：与右侧标志同一类（**数据包标签**，不依赖信号引擎）。
   *   ⚠ 只在筹码包**已加载**时才出芯片：没加载时出六枚 0 的芯片会让人读成"今天没有这种形态"
   *   （而实际是"数据没到"）—— 与 `sigEmptyHint` 的第三条同一条纪律。 */
  const shapeChips = (function () {
    const SK = shapeKeys();
    if (!SK || typeof cyqHave !== "function" || !cyqHave()) return "";
    const chips = Object.keys(SK).map(k => {
      const act = (sigOnly === k);
      const cnt = shapeCount(k);
      const nm = SK[k];
      const tip = "筹码形态「" + nm + "」：判据 cyq_core.analyzePeaks（峰高门槛 + 两峰隔 ≥4 桶 + 次峰须 ≥ 主峰 50%；" +
        "密/散 = 最窄峰半高宽是否 ≤ 价格域 " + (function () { try { return (cyqMeta() || {}).denseMax; } catch (e) { return "—"; } })() + "）" +
        "｜★ **收盘口径**（数据日 " + (function () { try { return (cyqMeta() || {}).last || "—"; } catch (e) { return "—"; } })() + "，盘中不刷）" +
        "｜⚠ 描述性判读，不是买卖信号｜点击" + (act ? "取消筛选" : "只看这些标的");
      return '<span class="chip sig flat' + (act ? " active" : "") + (cnt ? "" : " empty") +
        '" data-act="setSigFilter" data-arg="[&quot;' + k + '&quot;]" title="' + esc(tip) + '">' + esc(nm) + " <b>" + cnt + "</b></span>";
    }).join("");
    return '<span class="sigsep">│</span><span class="aahint" style="margin-right:4px;">筹码形态</span>' + chips;
  })();
  let h = sideChips + shapeChips + (sideChips ? '<span class="sigsep">│</span>' : "");
  h += chip("any", "全部信号", any, "level-any", "含任意一类信号的标的（全库扫描，不受当前产业链限制）");
  if (bt) Signals.ORDER.forEach(k => {
    const t = Signals.TYPES[k];
    const cnt = bt[k] ? bt[k].items.length : 0;
    h += chip(k, t.label, cnt, t.level, t.tip);
  });
  if (sigOnly && sigOnly !== "off") h += '<span class="sigclear" data-act="setSigFilter" data-arg="[&quot;' + sigOnly + '&quot;]" title="取消筛选">✕ 清除筛选</span>';
  row.innerHTML = h;
  row.style.display = "";
}
/* 行内信号徽章：显示该股命中的**第一类**信号（+N 表示还有几类），悬浮提示列出全部。
 * ⚠ 2026-09-26：这里一度加过 `opts.drop` 用来与「左右两侧」徽章去重；用户随后决定
 *   **左侧那两枚直接去掉**（🌅左池/🌅转折），由本徽章的 `🎯低位观察/🎯低位转折` 独家表达 —
 *   于是 drop 参数与调用点一并撤掉，别再加回来（要加先看 roadmap §一百六十三）。 */
function sigTagHtml(code) {
  const list = sigTypesOf(code);
  if (!list.length) return "";
  const first = list[0];
  const tip = list.map(s => s.label + "：" + s.msg + (s.note ? "（" + s.note + "）" : "")).join("\n") + "\n\n" + (first.tip || "");
  const more = list.length > 1 ? "+" + (list.length - 1) : "";
  return '<span class="sigtag ' + first.level + '" title="' + esc(tip) + '">🎯' + esc(first.label + more) + "</span>";
}
/* -------- 弹窗：分类型清单 -------- */
function renderSignalModal() {
  const box = document.getElementById("sigBody");
  if (!box) return;
  if (typeof Signals === "undefined") { box.innerHTML = '<div class="fempty">signals_core.js 未加载（检查脚本标签与 STATIC_ALLOW 白名单）</div>'; return; }
  buildSignalIndex();
  const r = sigIdx || { list: [], byType: {}, days: null };
  const days = r.days || { hist: 0, complete: 0, flowDays: 0 };
  const yi = v => (v == null ? "—" : (v / 1e8).toFixed(2) + "亿");
  const pct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");

  let h = '<div class="note" style="margin-top:0;">全库扫描 <b>' + (r.count || 0) + "</b> 只有信号　·　" +
    "连续资金流可算天数：<b>" + days.flowDays + "</b>（快照存档 " + days.hist + " 天，其中完整截面 " + days.complete + " 天）";
  if (days.flowDays < Signals.CFG.streak) h += "　·　⚠ 不足 " + Signals.CFG.streak + " 天，连续资金流信号暂不可用";
  if (!days.hist) h += "　·　⚠ 多日对比包未加载（点工具栏「📊 多日对比」加载一次即可）";
  /* 回测结论摘要：只在已加载过体检数据时显示（避免打开弹窗就多发一个请求） */
  if (typeof BACKTEST !== "undefined" && BACKTEST && BACKTEST.signals) {
    const hs = (BACKTEST.meta.horizons || []).map(String);
    const lastH = hs[hs.length - 1];
    const parts = Signals.ORDER.map(k => {
      const row = BACKTEST.signals[k];
      const x = row && row.horizons ? row.horizons[lastH] : null;
      if (!x || !x.n) return null;
      return Signals.TYPES[k].label + " " + lastH + "日 " + (x.mean > 0 ? "+" : "") + x.mean.toFixed(2) + "%（胜率 " + x.win.toFixed(0) + "%，n=" + x.n + "，<b>" + x.verdict + "</b>）";
    }).filter(Boolean);
    if (parts.length) h += '<br>🧪 <b>回测</b>（窗口 ' + BACKTEST.meta.window + ' 日，相对基准）：' + parts.join("　·　") +
      '　<a style="cursor:pointer;color:var(--accent);" data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openModal&quot;,[&quot;btMask&quot;]],[&quot;loadBacktest&quot;,[]]]">看完整体检 →</a>';
  }
  h += "</div>";

  Signals.ORDER.forEach(k => {
    const t = Signals.TYPES[k];
    const items = (r.byType[k] && r.byType[k].items) || [];
    h += '<div class="aasec">' + t.label + '（' + items.length + "）<span class=\"aahint\">" + esc(t.tip) + "</span></div>";
    if (!items.length) { h += '<div class="fempty">今日无符合条件的标的</div>'; return; }
    h += '<table class="postbl"><thead><tr><th>名称</th><th>代码</th><th>现价</th><th>今日</th><th>主力净流入</th><th>信号详情</th></tr></thead><tbody>';
    items.slice(0, 30).forEach(x => {
      const s = x.signals.filter(y => y.key === k)[0] || {};
      h += '<tr class="cmpRow">' +
        '<td data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;openChart&quot;,[&quot;' + x.code + '&quot;]]]" title="点击查看该股资金流曲线与业绩" style="cursor:pointer;"><b>' + esc(x.name) + "</b></td>" +
        '<td class="code" data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;cmpJump&quot;,[&quot;' + x.code + '&quot;]]]" title="切到该股所在产业链并搜索" style="cursor:pointer;">' + x.code + "</td>" +
        "<td>" + (x.price == null ? "—" : x.price) + "</td>" +
        '<td class="' + cls(x.chg) + '">' + pct(x.chg) + "</td>" +
        "<td>" + yi(x.mainFlow) + "</td>" +
        "<td>" + esc(s.msg || "") + (s.note ? '<span class="aahint">（' + esc(s.note) + "）</span>" : "") + "</td></tr>";
    });
    h += "</tbody></table>";
    if (items.length > 30) h += '<div class="fempty">另有 ' + (items.length - 30) + " 只未列出</div>";
  });
  h += '<div class="note">💡 用法：点<b>信号行</b>上的类型可把表格筛成"只有该类信号"；点<b>名称</b>看该股曲线，点<b>代码</b>切到它所在产业链。' +
    '信号是<b>候选池生成器</b>（全库扫描），不是买卖指令——每条规则的历史胜率与样本量见工具栏「🧪 信号体检」。</div>';
  box.innerHTML = h;
}
