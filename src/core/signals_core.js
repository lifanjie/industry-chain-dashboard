/* =============================================================================
 * signals_core.js — 今日信号引擎（PC 看板 / 手机端 / Node 脚本共用，纯函数无副作用）
 *
 * 解决什么问题：
 *   看板早就能逐股算"量价齐升/反转/股性升温"，但要一条链一条链翻着看，没法回答
 *   "今天全库有几只出现买点信号、分别是谁"。本模块把规则集中到一处，供三处消费：
 *     ① 工具栏「🎯 今日信号」面板（按类型聚合 + 点击筛表）
 *     ② 表格内「仅看信号」开关与逐行信号徽章
 *     ③ 手机端信号条
 *
 * 信号（每条都带数据完整性前置条件，缺数据一律不出信号，绝不"猜"）：
 *   flowIn     连续 N 日主力净流入（要求这 N 日快照都有效且非回填行）
 *   flowOut    连续 N 日主力净流出
 *   volBreak   放量新高：当日量 ≥ 前 20 日均量×倍数 且 收盘 ≥ 前 20 日最高收盘
 *   heat       股性升温：s30 ≥ s60×1.5 且 s30 ≥ 60 且 w ≥ 2（近期才活跃，且非单窗口脉冲）
 *   qMom       质量动量：质量评级 A/B 且 20 日涨幅 > 0 且 主力净流入 > 0
 *   lsTurn     低位转折：低位（收盘<MA60 且 61日区间位≤35%）+ 当日涨≥2% + 量比≥1.3
 *   lsPool     低位观察：低位观察池（超集，含已触发的 lsTurn）
 *
 * ⚠ lsTurn / lsPool 是**左侧交易**用的观察与预告，不是买入信号：实测扣费后
 *   净超额仅 +0.07%/3日、+0.05%/5日，非重叠 t=1.94，留出段与三段切分均不成立。
 *   全部读数与反证见 `左侧交易改造方案.md`。它们**不参与任何排序**（与其它信号一样，
 *   只做筛选与提示），也不改 picks 的默认记分卡。
 *
 * 数据可用性（进信号前先算）：
 *   ctx.bars.days = { code: [日期...] } 或 ctx.bars 自身可用时用 bars.lastDates()
 *   ctx.hist      = history_core 索引（按日期升序），用于连续资金流天数
 *   ctx.flowDays  = { code: n }  该股在窗口内"可用"的资金流天数（跳过 partial / 回填行）
 *
 * 用法：
 *   const S = Signals.eval({ codes, map, bars, meta, hist, char, grades, cfg });
 *   // map: { code: { f2 价, f3 涨跌%, f5 量(手), f62 主力净流入(元) } }
 *   // hist: [{date, partial, byCode:{code:{mainFlow,...}}}]（history_core.buildIndex 的输出）
 *   // char: CHARACTER（s/s30/s60/w）  grades: { code: "A".."D" }
 *   // 返回 { list:[{code,name,signals:[{key,label,level,msg,tip}]}], byType:{key:{label,level,items:[]}}, count }
 * ==========================================================================*/
"use strict";
(function () {
  const CFG = {
    streak: 3,          // 连续资金流天数
    flowYi: 0.2,        // 资金流量级门槛（亿）：按 |连续合计|/天数 的**日均**判定，不是逐日判定
    volX: 1.8,          // 放量倍数（当日量 / 前 20 日均量）
    /* 股性升温：不看绝对分（s30 与 s60 同尺度、不可直接比大小），而是看"30 日排名显著强于 60 日排名"
     * —— 即近期才活跃起来，而不是长期就这么活跃。w=1 说明只有单窗口活跃 → 附脉冲提示。 */
    heat: { rank30: 0.15, rank60: 0.40, w: 1 },
    qMom: { grades: ["A", "B"], chg20: 0, flowYi: 0 },
    /* ── 左侧交易：低位观察池 + 转折触发 ────────────────────────────────────
     * 为什么"低位"的锚是 MA60 而不是 MA20：价格收复 MA20 时涨幅往往已经发生
     * （实测 002281 光迅科技：收复 MA20 当天已 +10.00%，次日才被 v2 选入）。
     * 阈值取自实测唯一净值双正的组合「低位放量首阳 × 距MA60」，**预注册、不做网格搜索**。
     * ⚠ 该组合实测净超额仅 +0.07%(3日) / +0.05%(5日)、非重叠 t=1.94<2、三段切分反号，
     *   且只覆盖 149/335 天 → 它**不是**已验证的获利规则，只作观察池与预告用。
     *   依据与全部反证见 `左侧交易改造方案.md` §四/§六（含留出段复核）。 */
    ls: { posWin: 61, posMax: 35, volX: 1.3, chgMin: 2 }
  };
  /* ==========================================================================
   * ★ 2026-09-25 预注册走查候选（**不改默认**）：左侧门槛收紧
   *
   * 现状 `ls = {posMax:35, chgMin:2, volX:1.3}`；候选把三条同时收紧到 `≤25% / ≥3% / ≥1.5`。
   *
   * 训练依据（`tools/dev/_logic_verify.js` · 真实路径 · 池内超额 · 扣 0.30% · 两段面板同口径）：
   *   | 面板 | 默认档 5 日净 | 紧档 5 日净 | 紧档 日 t / 非重叠 t | 紧档触发频率 |
   *   |---|---|---|---|---|
   *   | 生产 541 天 | +0.07% | **+0.61%** | 2.0 / 0.6 | 6.7 次/天 |
   *   | 冻结长历史 901 天 | +0.06% | **+0.50%** | 2.8 / 1.7 | 6.3 次/天 |
   *   ⇒ 两段面板**同号同方向**，是四条逻辑里唯一出现"日 t ≥ 2 且两长面板同号"的子口径。
   *
   * ⚠ 为什么**不许**直接改 `ls`：它是同一段数据上的**第二次筛选**（多重比较），
   *   且紧档在生产面板上后半段为 −0.12%（两半段不同号）。按项目纪律只能进走查协议。
   *
   * 预注册判据（**冻结日之后的新样本**才能判；冻结日之前的数据都算训练段）：
   *   ① 净超额 > 0　② 非重叠窗口 ≥ 12　③ 两半段同号　④ 非重叠 |t| ≥ 2
   * 复核入口：`node archive/dev-scripts/_ls_tight_walkforward.js`（默认取本常量的 frozenAt 之后）。
   * ⇒ 通过前**不改 `CFG.ls`**；通过后仍需一次人工提交（与 `mom14` 同一套约定）。
   * ========================================================================== */
  const LS_TIGHT_CANDIDATE = {
    key: "lsTight", label: "左侧门槛收紧（≤25% / ≥3% / ≥1.5）",
    frozenAt: "2026-09-25",
    params: { posMax: 25, chgMin: 3, volX: 1.5 },
    mainH: 5,
    train: {
      prod: { panel: "生产 541 天（2024-06-07~2026-08-27）", defaultNet: 0.07, tightNet: 0.61, tightT: 2.0, tightTIndep: 0.6, freqPerDay: 6.7 },
      long: { panel: "冻结长历史 901 天（2022-12-09~2026-08-27）", defaultNet: 0.06, tightNet: 0.50, tightT: 2.8, tightTIndep: 1.7, freqPerDay: 6.3 }
    },
    criteria: "冻结日之后的新样本：净超额 > 0 ∧ 非重叠窗口 ≥ 12 ∧ 两半段同号 ∧ 非重叠 |t| ≥ 2",
    status: "走查中（0 天新样本）",
    note: "默认 `CFG.ls` 一行未动；本常量只作登记与复核靶子，没有任何生产路径读它。"
  };
  /* 类型定义：level 决定徽章配色（up=偏多机会 / down=风险提示 / flat=中性观察） */
  const TYPES = {
    flowIn: { label: "连续净流入", level: "up", tip: "主力资金连续多日净流入：资金持续建仓，非单日脉冲" },
    flowOut: { label: "连续净流出", level: "down", tip: "主力资金连续多日净流出：资金持续撤离" },
    volBreak: { label: "放量新高", level: "up", tip: "当日成交量≥前20日均量×倍数，且收盘创前20日新高" },
    heat: { label: "股性升温", level: "up", tip: "30日股性显著高于60日（近期才活跃）且非单窗口脉冲" },
    qMom: { label: "质量动量", level: "up", tip: "质量评级 A/B + 20日涨幅转正 + 主力净流入：基本面干净且有资金" },
    /* 左侧两类：lsTurn = 今天刚出现"低位放量首阳"（次日开盘前预挂限价单的对象）；
     * lsPool = 仍在低位的观察池（含已触发的那批，所以池子是个超集）。 */
    lsTurn: { label: "低位转折", level: "up", tip: "低位（收盘<MA60 且 61日区间位≤35%）+ 当日涨≥2% + 量比≥1.3：转折第一天。实测（400 根长历史）这是唯一扣费后净值双正的组合，但只到 t≈1.9，未过门槛 —— 只作预告，不是买入信号。⚠ 信号体检里显示「无样本」不是出错：那份回测只读 daily_bars.js 的 61 根日线，撑不起 61 日位置窗口；当日清单用 node leftside_watch.js" },
    lsPool: { label: "低位观察", level: "flat", tip: "低位观察池：收盘 < MA60 且 61日区间位 ≤35%。锚用 MA60 是因为收复 MA20 时涨幅往往已经发生。⚠ 本类**不是精选名单**（实测约占全池一半，牛市回调里过半股票都在 MA60 下方）：它只回答「哪些票还在地上」，请按距 MA60 从深到浅看，不要当短名单用；本类没有任何已验证的超额。同样在信号体检里显示「无样本」（61 根日线不够 61 日窗口）" }
  };
  const ORDER = ["flowIn", "lsTurn", "volBreak", "heat", "qMom", "lsPool", "flowOut"];

  const num = v => (typeof v === "number" && isFinite(v)) ? v : null;
  const yi = v => (v == null ? "—" : (v / 1e8).toFixed(2) + "亿");

  /* ---------- 单日有效行：partial（覆盖不足/非交易日）不参与，回填行不参与资金流信号 ---------- */
  function usableDay(day) {
    if (!day || day.partial) return null;
    return day.byCode || null;
  }

  /* 连续资金流天数：从最新一天往前数同号天数
   *   - partial 日（覆盖不足/非交易日）一律跳过，不跨缺口拼接
   *   - 回填行可以参与（它的 mainFlow 来自东财 fflow，是真实数据），但会单独计数并在提示里标注
   *   - mainFlow 为空的回填行直接停（没有可信资金流）
   *   - minYuan 参数**仅回传、不做逐日过滤**：量级门槛由调用方用"日均"判定
   *     （见 evalCode：per = |amount|/days ≥ flowYi*1e8）。所以单日可小于门槛，
   *     例如某只股票有一天 0.05 亿，只要日均够 0.2 亿仍会入选。 */
  function flowStreak(hist, code, minYuan) {
    if (!Array.isArray(hist) || !hist.length) return { days: 0, sign: 0, usable: 0, backfilled: 0, amount: 0 };
    let sign = 0, days = 0, usable = 0, backfilled = 0, sum = 0, partialSkipped = 0;
    for (let i = hist.length - 1; i >= 0; i--) {
      const day = hist[i];
      /* ★ N363：**只跳过"休市快照"**（它的资金流是同一交易日更早那份的同日累计值 ⇒ 会被数两遍）。
       *   原来 `!day.partial` 就整天跳过 —— 那是**日级**旗标（为"多日对比"设的：12 只没取到就算整天不算），
       *   可连续资金流只需要**这一只票那一行**有效，于是 1.3% 的缺口把功能打死（实测 09-24 起全市场 0 只，
       *   而 09-30 的 929/929 行其实是新鲜的：逐日对拍只有 2/929 相同）。逐只的诚实由下面 `!row` / `f == null` 守。 */
      const by = (day && !day.nonTrade) ? (day.byCode || null) : null;
      if (!by) { partialSkipped++; continue; }          // 休市快照：跳过该日继续往前找
      const row = by[code];
      if (!row) { partialSkipped++; continue; }          // 这只票当天不在池里（如新上市）：跳过该日
      const f = num(row.mainFlow);
      if (f == null) break;                              // 有行但资金流缺失：序列到此为止
      usable++;
      if (row.bf === 1) backfilled++;
      const s = f > 0 ? 1 : (f < 0 ? -1 : 0);
      if (s === 0) break;
      if (sign === 0) { sign = s; days = 1; sum = f; continue; }
      if (s !== sign) break;
      days++; sum += f;
    }
    return { days: days, sign: sign, usable: usable, backfilled: backfilled, partialSkipped: partialSkipped, amount: sum, minYuan: minYuan };
  }

  /* ============================================================================
   * ★★ 「当日是否已经在日线序列里」的**唯一定义**（2026-09-26 修休市日缺陷后集中到这里）
   *
   * 为什么必须集中：同一段日期比较**曾散在三处** —— 本文件的 `volBreak` 与 `lsState`、
   *   `alerts_core.prevAvgVol`。它在**非交易日**是错的：服务器休市日也照刷
   *   `market_latest.json`，于是"快照日期 > 日线末根"看起来像"盘前"，
   *   但上游给的价格与成交量**就是最后一根的那一份**。
   *   实测 2026-09-25（中秋休市）：快照价与日线末根收盘**逐只相同（926/926）**，
   *   而左侧仍按"盘前口径"把同一根收盘再拼一遍 ⇒ **末根被算两遍**
   *   （dev60 差 0.5–1.2pp、pos 差 ~0.6pp；量比的分母把末日也算进均量 ⇒ 偏低）。
   *
   * 修法：**只有真出现"新的一份报价"才允许补一根**（价比不上就比量）。
   *   返回 { append, inclToday, sameDay, newQuote, why }：
   *     · append    = 把实时价拼成"今天"这一根（`lsState` 用它决定序列长度）
   *     · inclToday = 序列末元素就是**正在评估的那一天** ⇒ 算基线时要从末尾排掉它
   *                   （`volBreak` / `prevAvgVol` 用它决定"要不要排除最后一条"）
   *   两者**恒互补**：append=true ⇒ inclToday=false；append=false ⇒ inclToday=true。
   *
   * 五种情形：
   *   · seriesThroughDay=true —— 回放路径（barsAt 已把序列切到第 i 日）⇒ 已在，不补。
   *   · meta.today === meta.last —— 收盘后 ⇒ 已在，不补。
   *   · 日期领先且报价**与末根相同** —— 休市/隔夜刷新 ⇒ **不补**（本次修复的点）。
   *   · 日期领先且报价**不同**（价或量）—— 真盘前/盘中 ⇒ 补一根。
   *   · 拿不到有效报价（停牌/缺快照）—— 以日线为准，不补。
   *
   * ⚠ 改这里必须同时跑 `test_dashboard.js` 的「当日是否已在日线里」那组断言
   *   （含一条静态守卫：三处调用点不许再自己写日期比较）。
   * ==========================================================================*/
  function liveBarState(b, meta, todayPrice, todayVol, seriesThroughDay) {
    if (seriesThroughDay === true) return { append: false, inclToday: true, sameDay: false, newQuote: false, why: "回放：序列已切到该日" };
    const ld = (meta && meta.last) ? String(meta.last).replace(/-/g, "") : "";
    const td = (meta && meta.today) ? String(meta.today).replace(/-/g, "") : "";
    const sameDay = !!(ld && td && ld === td);
    if (sameDay) return { append: false, inclToday: true, sameDay: true, newQuote: false, why: "日线已含当日（收盘后口径）" };
    const px = num(todayPrice);
    if (!(px > 0)) return { append: false, inclToday: true, sameDay: false, newQuote: false, why: "无有效报价（停牌/缺快照）→ 以日线为准" };
    const lastClose = (b && Array.isArray(b.c) && b.c.length) ? b.c[b.c.length - 1] : null;
    let lastVol = null;
    if (b && Array.isArray(b.v)) for (let i = b.v.length - 1; i >= 0; i--) if (b.v[i] > 0) { lastVol = b.v[i]; break; }
    const tv = num(todayVol);
    const pxNew = !(lastClose > 0) || Math.abs(px - lastClose) > 1e-9;
    const volNew = (tv > 0 && lastVol > 0 && Math.abs(tv - lastVol) > 1e-9);
    const newQuote = pxNew || volNew;
    return { append: newQuote, inclToday: !newQuote, sameDay: false, newQuote: newQuote,
      why: newQuote ? "出现新报价 → 用实时价补一根" : "报价与末根相同（休市/隔夜刷新）→ 不补，避免同一根算两遍" };
  }

  /* 整份快照里**是否有任一只**的报价与日线末根不同（= 真的出现了新的一天）。
   * 与 `liveBarState` 配套：那个判**单只**，这个判**整份** —— 供"这份快照代表哪一天"的调用方使用
   * （目前是 `leftside_core`；`alerts_core` 走的是 `liveBarState`）。
   * 只比价：休市日上游也可能因四舍五入给出不同量，用价更稳（2026-09-25 实测 926/926 全等）。 */
  function snapHasNewQuote(bars, snapStocks) {
    const sp = snapStocks || {};
    const codes = Object.keys(sp);
    for (let i = 0; i < codes.length; i++) {
      const s = sp[codes[i]], b = bars ? bars[codes[i]] : null;
      if (!s || !(s.price > 0) || !b || !Array.isArray(b.c) || !b.c.length) continue;
      if (Math.abs(s.price - b.c[b.c.length - 1]) > 1e-9) return true;
    }
    return false;
  }

  /* 放量新高：排除当日后统计前 20 日（日线缓存含当日时避免把今天算进均量） */
  function volBreak(bars, meta, code, todayVol, todayPrice, cfg) {
    const b = bars ? bars[code] : null;
    if (!b || !Array.isArray(b.c) || b.c.length < 21) return null;
    if (!Array.isArray(b.v) || b.v.length < 6) return null;
    const lb = liveBarState(b, meta, todayPrice, todayVol, false);
    const closes = b.c.slice(0, lb.inclToday ? -1 : undefined);
    const vols = (b.v || []).slice(0, lb.inclToday ? -1 : undefined);
    if (closes.length < 21 || vols.length < 6) return null;
    const prev20 = vols.slice(-20).filter(x => x != null && x > 0);
    if (prev20.length < 5) return null;
    const avg = prev20.reduce((a, x) => a + x, 0) / prev20.length;
    const px = num(todayPrice) != null ? todayPrice : closes[closes.length - 1];
    if (avg <= 0 || px == null) return null;
    const high20 = Math.max.apply(null, closes.slice(-20));
    const x = (num(todayVol) != null && todayVol > 0) ? todayVol / avg : null;   // 盘中量未给则不判放量
    if (x == null || x < cfg.volX) return null;
    if (!(px >= high20)) return null;
    return { x: x, high20: high20 };
  }

  /* 股性排名：**只在有 s30 且 s60 的标的之间排名**（缺数据的不能把分位拉偏） */
  function heatRanks(char, stocks) {
    const withScore = (stocks || []).filter(st => char && char[st.code] && char[st.code].s30 != null && char[st.code].s60 != null);
    const by30 = withScore.slice().sort((a, b) => char[b.code].s30 - char[a.code].s30);
    const by60 = withScore.slice().sort((a, b) => char[b.code].s60 - char[a.code].s60);
    const r30 = {}, r60 = {};
    by30.forEach((st, i) => { r30[st.code] = i + 1; });
    by60.forEach((st, i) => { r60[st.code] = i + 1; });
    return { total: withScore.length, r30: r30, r60: r60 };
  }

  /* 股性升温：30 日排名进前列，而 60 日排名还没进（= 近期才活跃起来） */
  function heat(char, code, cfg, ranks) {
    const ch = char ? char[code] : null;
    if (!ch || !ranks || !ranks.total) return null;
    const a = ranks.r30[code], b = ranks.r60[code];
    if (!a || !b) return null;
    if (a > ranks.total * cfg.heat.rank30) return null;     // 近 30 日不够活跃
    if (b <= ranks.total * cfg.heat.rank60) return null;    // 60 日已经很活跃 → 属"持续活跃"，不是升温
    const w = num(ch.w);
    if (w == null || w < cfg.heat.w) return null;
    return { s30: ch.s30, s60: ch.s60, w: w, r30: a, r60: b, total: ranks.total, pulse: w <= 1 };
  }

  /* 质量动量：质量评级干净 + 20日转正 + 主力净流入 */
  function qMom(grade, tr, flow, cfg) {
    if (cfg.qMom.grades.indexOf(String(grade || "")) < 0) return null;
    if (!tr || tr.chg20 == null || tr.chg20 <= cfg.qMom.chg20) return null;
    if (flow == null || flow <= cfg.qMom.flowYi) return null;
    return { grade: grade, chg20: tr.chg20 };
  }
  /* 回测降级口径：历史无逐日主力资金流 → 只保留"质量 + 20日动量"两个维度 */
  function qMomNoFlow(grade, tr, cfg) {
    if (cfg.qMom.grades.indexOf(String(grade || "")) < 0) return null;
    if (!tr || tr.chg20 == null || tr.chg20 <= cfg.qMom.chg20) return null;
    return { grade: grade, chg20: tr.chg20, noFlow: true };
  }
  /* 量价齐升/资金背离（📈/⚠️ 徽章）唯一实现：chg20=20日涨幅%、mainFlow=主力净流入、chg=当日涨跌% */
  function qsOf(chg20, mainFlow, chg) {
    if (chg20 == null || mainFlow == null || chg == null) return null;
    return chg20 > 3 && mainFlow > 0 && chg > 0 ? "up" : (chg20 > 5 && mainFlow < 0 && chg < 0 ? "div" : null);
  }

  /* ---------- 左侧：低位观察池 + 转折触发 ----------
   * 与记分卡同口径的两个量：
   *   位置  = 收盘在**近 61 日**区间中的位置%（低=超跌）
   *   距MA60 = 收盘 / MA60 − 1（<0 = 仍在地上；这一步替代了 v2 的"站上 MA20"）
   *   量比   = 当日量 / 前 5 日均量（与 CFG ③ 同一口径）
   * 数据不足一律返回 null（缺数据不出信号，绝不猜）—— 61 根收盘是硬前置。
   * meta.today 决定"当日"是否已经在日线里：与 volBreak 完全同一套处理，
   * 两者若不同步会让量比把今天算进均量。 */
  function lsState(bars, meta, code, todayPrice, todayChg, todayVol, cfg, seriesThroughDay) {
    const b = bars ? bars[code] : null;
    if (!b || !Array.isArray(b.c) || !b.c.length) return null;
    const pxIn = num(todayPrice);
    const hasPx = pxIn != null && pxIn > 0;
    /* ★ 是否补一根由 **`liveBarState`（唯一定义）** 决定 —— 它比"日期是否领先"多看一眼
     *   报价是否真的变了，因此**休市日/隔夜刷新不会被误判成"盘前"**（2026-09-26 修）。 */
    const lb = liveBarState(b, meta, todayPrice, todayVol, seriesThroughDay);
    const vols = (b.v || []).slice(0, lb.inclToday ? -1 : undefined);
    /* 序列 = 历史收盘（[+ 当日实时价，仅当真的出现新报价时]）。
     * 三种情形的完整说明见 `liveBarState` 的注释；这里只保留"怎么用"：
     *   · 回放（seriesThroughDay）：barsAt 已把序列切到第 i 日 → 已在。
     *   · 实盘收盘后：meta.last === meta.today → 已在（用日线收盘，与回放口径一致）。
     *   · 实盘盘前/盘中且报价变了 → 用实时价补一根（这才是"盘前看今日"）。
     *   · 休市/隔夜刷新（报价与末根相同）→ **不补**（否则同一根被算两遍）。 */
    const ser = lb.append ? b.c.concat([pxIn]) : b.c;
    const px = ser[ser.length - 1];
    if (px == null || px <= 0) return null;
    if (ser.length < cfg.ls.posWin) return null;                 // 位置窗口不足 → 不出
    const win = ser.slice(-cfg.ls.posWin);
    const hi = Math.max.apply(null, win), lo = Math.min.apply(null, win);
    const pos = hi > lo ? (px - lo) / (hi - lo) * 100 : null;
    const nMa = Math.min(60, ser.length);
    const ma60 = ser.slice(-nMa).reduce((a, x) => a + x, 0) / nMa;
    const dev60 = ma60 > 0 ? (px / ma60 - 1) * 100 : null;
    const prev5 = vols.slice(-5).filter(x => x != null && x > 0);
    const tv = (num(todayVol) != null && num(todayVol) > 0) ? num(todayVol)
      : (lb.inclToday && b.v && b.v.length ? b.v[b.v.length - 1] : null);    const volRatio = (prev5.length >= 3 && num(tv) > 0)
      ? tv / (prev5.reduce((a, x) => a + x, 0) / prev5.length) : null;
    const chg = num(todayChg);
    const low = dev60 != null && dev60 < 0 && pos != null && pos <= cfg.ls.posMax;
    const turn = low && chg != null && chg >= cfg.ls.chgMin
      && volRatio != null && volRatio >= cfg.ls.volX;
    return { pos: pos, dev60: dev60, ma60: ma60, volRatio: volRatio, chg: chg, low: low, turn: turn };
  }

  /* 合并配置：heat / qMom 是嵌套对象，浅合并会把子项整个覆盖掉
   * （回测只传 qMom.skipFlow 时，曾把 qMom.grades 一起丢掉 → 直接抛错） */
  function mergeCfg(base, over) {
    const o = over || {};
    const out = Object.assign({}, base, o);
    out.heat = Object.assign({}, base.heat, o.heat || {});
    out.qMom = Object.assign({}, base.qMom, o.qMom || {});
    out.ls = Object.assign({}, base.ls, o.ls || {});
    return out;
  }

  /* 一只股票的全部信号（ctx.map / ctx.trendOf 提供行情与趋势；ctx.ranks 由 evalAll 预计算） */
  function evalCode(code, st, ctx) {
    const cfg = mergeCfg(CFG, ctx.cfg);
    const d = (ctx.map || {})[code] || {};
    const out = [];
    const push = (key, msg, note) => out.push({ key: key, label: TYPES[key].label, level: TYPES[key].level, msg: msg, tip: TYPES[key].tip, note: note || "" });

    /* ① 连续资金流（要求快照完整：partial 日跳过；回填行参与但在提示里标注） */
    const fs = flowStreak(ctx.hist, code, cfg.flowYi * 1e8);
    if (fs.days >= cfg.streak) {
      const per = Math.abs(fs.amount) / fs.days;
      const bfNote = fs.backfilled > 0 ? "其中 " + fs.backfilled + " 日来自历史回填" : "";
      if (fs.sign > 0 && per >= cfg.flowYi * 1e8) push("flowIn", "连续 " + fs.days + " 日净流入（合计 " + yi(fs.amount) + "）", bfNote);
      else if (fs.sign < 0 && per >= cfg.flowYi * 1e8) push("flowOut", "连续 " + fs.days + " 日净流出（合计 " + yi(fs.amount) + "）", bfNote);
    }

    /* ② 放量新高 */
    const vb = volBreak(ctx.bars, ctx.meta, code, d.f5, d.f2, cfg);
    if (vb) push("volBreak", "放量 " + vb.x.toFixed(1) + " 倍 · 收盘 " + (d.f2 != null ? d.f2 : "—") + " ≥ 前20日高 " + vb.high20.toFixed(2));

    /* ③ 股性升温 */
    const ht = heat(ctx.char, code, cfg, ctx.ranks);
    if (ht) push("heat", "30日活跃度 #" + ht.r30 + "/" + ht.total + "，60日仅 #" + ht.r60 + "（w=" + ht.w + "）",
      ht.pulse ? "仅单窗口活跃：弹性可能是一次性脉冲，需看后续能否延续" : "");

    /* ④ 质量动量 */
    const tr = ctx.trendOf ? ctx.trendOf(code) : null;
    const flow = num(d.f62);
    /* cfg.qMom.skipFlow：回测专用——历史没有逐日主力资金流，去掉资金流维度后仍可回测
     * （页面会标注"已去掉资金流维度"，避免把降级口径当成完整规则） */
    const qm = cfg.qMom.skipFlow
      ? qMomNoFlow(ctx.grades ? ctx.grades[code] : null, tr, cfg)
      : qMom(ctx.grades ? ctx.grades[code] : null, tr, flow, cfg);
    if (qm) push("qMom", "质量 " + qm.grade + " · 20日 " + (qm.chg20 > 0 ? "+" : "") + qm.chg20.toFixed(2) + "%" +
      (cfg.qMom.skipFlow ? "（回测口径：未含资金流）" : " · 主力 " + yi(flow)));

    /* ⑤ 左侧：低位转折（今天动了）与低位观察池（含已触发的，所以池子是超集）
     * 顺序有意为之：lsTurn 先 push → 行内徽章优先显示"低位转折"，而不是"低位观察"。 */
    const ls = lsState(ctx.bars, ctx.meta, code, d.f2, d.f3, d.f5, cfg, ctx.seriesThroughDay === true);
    if (ls && ls.turn) {
      /* msg 不带「低位转折」前缀：渲染层（sigTagHtml）会用 label 拼「低位转折：msg」，
       * 若 msg 再带一次前缀会变成「低位转折：低位转折：…」。 */
      push("lsTurn", "区间位 " + ls.pos.toFixed(0) + "% · 距MA60 " + ls.dev60.toFixed(1) +
        "% · 今涨 " + (ls.chg > 0 ? "+" : "") + ls.chg.toFixed(2) + "% · 量比 " + ls.volRatio.toFixed(2),
        "左侧入场靠执行：实测转折日开盘价只比前收盘高 0.37%（002281）→ 必须在开盘前挂限价单，等信号收盘再买会贵 ~11%");
    }
    if (ls && ls.low) {
      push("lsPool", "区间位 " + ls.pos.toFixed(0) + "% · 距MA60 " + ls.dev60.toFixed(1) + "%" +
        (ls.volRatio != null ? " · 量比 " + ls.volRatio.toFixed(2) : ""),
        "仅观察名单；本类没有已验证的超额（见 左侧交易改造方案.md §六）");
    }

    return out;
  }

  /* 全库评估：返回 { count, list, byType, cfg, days } */
  function evalAll(ctx) {
    const cfg = mergeCfg(CFG, ctx.cfg);
    const stocks = ctx.stocks || [];
    const ranks = ctx.ranks || heatRanks(ctx.char, stocks);
    const full = Object.assign({}, ctx, { cfg: cfg, ranks: ranks });
    const list = [], byType = {};
    ORDER.forEach(k => { byType[k] = { key: k, label: TYPES[k].label, level: TYPES[k].level, tip: TYPES[k].tip, items: [] }; });
    stocks.forEach(st => {
      const sigs = evalCode(st.code, st, full);
      if (!sigs.length) return;
      const d = (ctx.map || {})[st.code] || {};
      const item = { code: st.code, name: st.name || st.code, seg: st.seg || "", chg: num(d.f3), price: num(d.f2), mainFlow: num(d.f62), signals: sigs };
      list.push(item);
      sigs.forEach(s => { if (byType[s.key]) byType[s.key].items.push(item); });
    });
    /* 每类按当日涨幅降序（先看到最强的）；列表整体按信号数降序 */
    Object.keys(byType).forEach(k => byType[k].items.sort((a, b) => (b.chg == null ? -999 : b.chg) - (a.chg == null ? -999 : a.chg)));
    list.sort((a, b) => (b.signals.length - a.signals.length) || ((b.chg == null ? -999 : b.chg) - (a.chg == null ? -999 : a.chg)));
    /* 数据可用性说明（"连续资金流为什么没出现"）。★ N363：口径必须与 `flowStreak` **同一条**（只跳休市快照；
     *   日级 `partial` 不再是逐只否决）—— 否则这里报"可算天数 1"而规则其实算得出 3 天，会误导读者。 */
    const hist = ctx.hist || [];
    const complete = hist.filter(d => !d.partial);
    let flowDays = 0;                       // 从最新往前，`flowStreak` 真正会用的天数（跳过休市快照）
    for (let i = hist.length - 1; i >= 0; i--) {
      if (hist[i].nonTrade) continue;
      flowDays++;
    }
    return { count: list.length, list: list, byType: byType, cfg: cfg, days: { hist: hist.length, complete: complete.length, flowDays: flowDays } };
  }

  /* 单只查询（表格逐行徽章用）：带缓存，避免每次 render 重算 792 只 */
  function makeCache(ctx) {
    let key = null, memo = {};
    return function (code) {
      const k = (ctx.cacheKey ? ctx.cacheKey() : "") + "|" + (ctx.histKey ? ctx.histKey() : "");
      if (k !== key) { key = k; memo = {}; }
      if (!memo[code]) memo[code] = evalCode(code, { code: code }, ctx);
      return memo[code];
    };
  }

  /* ---------- 历史某日评估（回测专用） ----------
   * 为什么要它：回测必须与实盘用**同一套规则**，否则"回测有效、实盘无效"永远说不清。
   * 做法：把 (code, 截止到第 i 日) 转成当日视角的 ctx，再调用同一个 evalCode。
   * 注意：heat 用当前 character_data、qMom 用当前质量评级（point-in-time 不可得）→
   *       回测会低估这些信号的时点精度，脚本与页面里都要标注（幸存者偏差/前视偏差）。
   */
  /* 逆序对齐：v 只保留最近 vn 日（如 21），c 有 n 日（如 61）→
   * 第 i 日的成交量下标 = v.length - (c.length - i)，而不是 i（早期版本这里错位，导致回测里
   * 把"今天的成交量"当成"很久以前的成交量"对比，放量信号永远不触发） */
  /* 逆序对齐：v 只保留最近 vn 日（如 21），c 有 n 日（如 61）→ 前面补 null，
   * 让 v[k] 恒等于"第 k 日"的成交量（NaN/undefined 表示该日没有量数据）
   * 早期版本按下标切片，把"今天的量"错当成"很久以前的量"，放量信号永远不触发 */
  function barsAt(bars, code, dayIdx) {
    const b = bars ? bars[code] : null;
    if (!b || !Array.isArray(b.c) || dayIdx < 0 || dayIdx >= b.c.length) return null;
    const c = b.c.slice(0, dayIdx + 1);
    let v = null;
    if (Array.isArray(b.v) && b.v.length) {
      /* ★ v 存的是**整个序列末尾**的 vlen 天（绝对索引 off..n-1），不是"截止 dayIdx 的末尾"。
       * 必须按绝对索引对齐。曾按"贴到 dayIdx 结尾"实现，结果是：任何 dayIdx < n-1 都返回
       * **最后一天**的成交量 —— 回放日用量能项打分时用的全是未来成交量（实测面板 21 天里
       * 每一天的"当日量"都等于第 60 天的量，即未来 20~40 天）。这是前视偏差，必须修。 */
      const off = b.c.length - b.v.length;
      v = new Array(c.length).fill(null);
      for (let k = Math.max(0, off); k <= dayIdx; k++) {
        const j = k - off;
        if (j >= 0 && j < b.v.length) v[k] = b.v[j];
      }
    }
    return { c: c, v: v, y0: b.y0 };
  }
  function evalForDay(ctx, code, dayIdx) {
    const bb = barsAt(ctx.bars, code, dayIdx);
    if (!bb) return [];
    const one = {}; one[code] = bb;
    /* 当日行情：优先用调用方给的 quoteAt，否则从日线自身取（f2 收盘 / f5 当日成交量）
     * —— 实盘里 map 是 {f2 价, f3 涨跌%, f5 量, f62 主力}；回测没有实时快照，这里用日线还原，
     *    否则 volBreak 会把"收盘价"当成"成交量"比较，信号永远不会触发。 */
    let quote = ctx.quoteAt ? ctx.quoteAt(code, dayIdx) : null;
    if (!quote) {
      const vk = bb.v ? bb.v[bb.v.length - 1] : null;
      quote = { f2: bb.c[bb.c.length - 1], f5: (vk == null ? null : vk), f62: null };
      if (bb.c.length >= 2) {
        const prev = bb.c[bb.c.length - 2];
        if (prev > 0) quote.f3 = (bb.c[bb.c.length - 1] / prev - 1) * 100;
      }
    }
    const codeCtx = {
      map: (function () { const m = {}; m[code] = quote; return m; })(),
      bars: one,
      /* ★ 序列已在第 i 日收盘处（barsAt 的语义）→ 左侧类必须知道这一点，
       *   否则会把当日再拼一次（回放时 meta.last 是全池最新日，与序列末日必然不等）。 */
      seriesThroughDay: true,
      /* meta.last 决定 volBreak 是否把"当日的量"从 20 日均量里剔除：
       * asOfAt 给出"这一天"的日期，与 bars 最新日一致时说明 bars 已含当日 → 需要剔除 */
      meta: ctx.metaAt ? ctx.metaAt(dayIdx) : null,
      hist: ctx.histUntil ? ctx.histUntil(dayIdx) : [],
      char: ctx.char, grades: ctx.grades, ranks: ctx.ranks, cfg: ctx.cfg,
      trendOf: function () {
        if (bb.c.length < 21) return { chg20: null };
        const m = bb.c.length;
        return { chg20: (bb.c[m - 1] / bb.c[m - 21] - 1) * 100 };
      }
    };
    if (ctx.asOfAt) {
      const asOf = ctx.asOfAt(code, dayIdx);
      if (asOf) codeCtx.meta = Object.assign({}, codeCtx.meta || {}, { today: String(asOf).replace(/-/g, "") });
    }
    return evalCode(code, { code: code }, codeCtx);
  }

  const api = { CFG: CFG, TYPES: TYPES, ORDER: ORDER, LS_TIGHT_CANDIDATE: LS_TIGHT_CANDIDATE, liveBarState: liveBarState, snapHasNewQuote: snapHasNewQuote, evalAll: evalAll, evalCode: evalCode, evalForDay: evalForDay, barsAt: barsAt, flowStreak: flowStreak, volBreak: volBreak, heat: heat, heatRanks: heatRanks, qMom: qMom, qMomNoFlow: qMomNoFlow, lsState: lsState, makeCache: makeCache, usableDay: usableDay, qsOf: qsOf };
  if (typeof window !== "undefined") window.Signals = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
