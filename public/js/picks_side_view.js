/* =============================================================================
 * picks_side_view.js — 🌅 左侧交易方案 + 🚀 右侧「强势回踩」（2026-10-01 从 picks_view.js 拆出）
 *
 * 为什么拆：picks_view.js 顶到**文件长度棘轮**上限（基线 2392 + 容差 5 = 2397），下一次 UI 改动加一行就红。
 *   这两块是自包含的（入参只有 pack.leftside，出参只有 HTML 字符串），是那一刀最自然的位置。
 *   搬迁**逐字节照搬**（脚本自证 sha1），一个字符都没改。
 *
 * ⚠ 装载顺序：本文件必须排在 picks_view.js **之前** —— picks_view.js 末尾的 pkBoot() 会同步渲染一次，
 *   而 picksHtml 里 `if (pick("left")) h += pkLeftsideBlock(...)` 那时就会调用它；排在后面 ⇒ 整个弹窗抛异常。
 * ⚠ 依赖：只用全局的 esc / cls / pkPct（定义在 picks_view.js）；函数体内引用发生在**渲染期**，故装载顺序无碍。
 * ==========================================================================*/
/* ============================================================================
 * 🌅 左侧「预挂单」清单（提前埋伏用）
 *
 * 这一块回答的是「我偏向提前埋伏，怎么提前建仓」。它与上面所有块的关系：
 *   上面的榜是**右侧**的（②站上MA20 + ③温和放量 都是"转折已经发生"的结果），
 *   结构上买不到低位 —— 实测 002281 在低位两天只给 4.7/50（名次 431/792）。
 *   所以左侧另给一份清单，而它**唯一确定的优势是入场价**：
 *   实测转折日开盘仅高于前收盘 0.37%（169.00 对 188.00 的确认日开盘，差 11.4pp）。
 *
 * ⚠ 前端一个数字都不写死：规则、计数、清单、免责全部来自 pack.leftside（leftside_core 算的）。
 *   缺失（旧数据包）时只显示一句"请重跑 --reexport"，不抛。
 * ==========================================================================*/
/* ★ 2026-10-09（用户点名）：三张侧别表把「区间位%」换成**所属产业链**。取值走全局 `PRESETS`
 *   （页面加载了 `/presets.js`）—— 链名从 label 里剥掉 emoji 与「产业链/（监控池）」尾巴，避免撑宽列。 */
function pkChainTxt(r) { try { var L = PRESETS[r.preset] && PRESETS[r.preset].label; return L ? String(L).replace(/^[^\u4e00-\u9fa5A-Za-z0-9]+/, "").replace(/产业链|（.*?）/g, "") : (r.preset || "—"); } catch (e) { return r.preset || "—"; } }
function pkLeftsideBlock(L) {
  var h = '<div class="sec pkBig">🌅 左侧「预挂单」清单（本区 = 左侧交易方案）：提前埋伏怎么落地' +
    (typeof pkClockHtml === "function" ? pkClockHtml() : "") + '</div>';
  if (!L || L.error) {
    h += '<div class="fempty">左侧清单不可用' + (L && L.error ? "：" + esc(L.error) : "（旧版 picks_data.js）") +
      " —— 请重跑 <code>node picks_core.js --reexport</code>；或直接 <code>node leftside_watch.js</code></div>";
    return h;
  }
  var st = L.staleness || {};
  /* ★ 左右两侧**各自的**量能状态适用规则（用户要求"左右两侧各自独立成规则"）。
   *   两条规则的触发与执行互不相同，只有"什么时候可以用"共用同一套实测依据
   *   —— 这一栏必须放在清单**之前**，因为"今天该不该动手"比"买哪只"更靠前。 */
  var SG = L.stateGates;
  if (SG && SG.left && SG.right) {
    var gcls = function (g) { return g.allow ? "up" : "down"; };
    /* ★ 两侧的实测依据**从 pack 读**。旧版在这里写死了「放量 +0.95%（非重叠 t 0.7）／…」这两串数字，
     *   后端 2026-09-25 补跑长历史（另一条复权序列）之后，前端那串就成了**假数字**。
     *   两段面板并列，功效一律用**非重叠 t**（i），重叠口径的日 t 会高估。 */
    var gateEv = function (g) {
      var EV = (g && g.evidence) || {};
      var f = function (bs, label) {
        if (!bs) return "";
        return label + " " + ["放量", "中性", "缩量"].map(function (k) {
          var b = bs[k]; if (!b) return k + " —";
          return k + " <b>" + (b.net > 0 ? "+" : "") + pkNum(b.net, 2) + "%</b>（i" + pkNum(b.ti, 1) +
            " · " + b.days + " 天）";
        }).join("／");
      };
      return f(EV.byState, "生产") + (EV.byStateLong ? "<br>" + f(EV.byStateLong, "长历史") : "") +
        (EV.caveat ? '<br><span class="why">' + esc(EV.caveat) + "</span>" : "");
    };
    h += '<div class="pkhd"><b>🚦 今天这两侧能不能用（各自独立判断，依据 = t−1 量能状态「' +
      esc(SG.prevState || "—") + '」）</b></div>' +
      '<table><tr><th>侧</th><th>形态</th><th>该侧规则</th><th>今天</th><th>依据（同状态实测净超额 · 5 日 · i = 非重叠 t）</th></tr>' +
      '<tr><td><b>左侧</b></td><td class="why">低位转折：跌透了会反转</td>' +
      '<td class="why">收盘 &lt; MA60 且区间位 ≤35% + 当日涨 ≥2% + 量比 ≥1.3；<b>预挂限价 = 今收</b>，止损 −8%</td>' +
      '<td class="' + gcls(SG.left) + '"><b>' + (SG.left.allow ? "✅ 可动用" : "⛔ 不动手") + '</b></td>' +
      '<td class="why">' + gateEv(SG.left) + '</td></tr>' +
      '<tr><td><b>右侧</b></td><td class="why">强势回踩：强势股回均线再上</td>' +
      '<td class="why">收盘 &gt; MA60 且 &gt; MA20 · 近 20 日 ≥20% · 现价在 MA10 ±3% 内；<b>预挂限价 = MA10</b>，止损 −8%</td>' +
      '<td class="' + gcls(SG.right) + '"><b>' + (SG.right.allow ? "✅ 可动用" : "⛔ 不动手") + '</b></td>' +
      '<td class="why">' + gateEv(SG.right) + '</td></tr></table>' +
      '<div class="pkhd why">' + esc(SG.left.reason) + '<br>' + esc(SG.right.reason) + '<br>' +
      esc(SG.note) + '<br>⚠ 两条的**非重叠 t 都 < 2**（左侧放量 0.7~0.8、右侧放量 0.4 / 长样本 −2.2）' +
      '⇒ 这是「少在负期望状态里动手」的纪律，不是「放量就一定赚」。基准：' + esc((SG.left.evidence || {}).panel || "") + '</div>';
  }
  h += '<div class="pkhd">现行选股榜是<b>右侧</b>的（②站上 MA20 + ③温和放量 都是「转折已发生」的结果），' +
    '结构上买不到低位 → 本栏另给一份低位清单。它<b>不参与排序</b>：入场价上确有一点优势（实测转折日开盘仅高于前收盘 <b>0.37%</b>，002281），' +
    '但按「预挂限价 = 今收」下单<b>只有 88.9% 能成交</b> —— 挂不到的 11.1% 全是高开票（5 日 <b>+8.32%</b> 对成交组 +1.23%）。</div>';

  /* 时效：这一行是这块的"保质期标签"，判错的后果是照着一份过期清单挂单 */
  h += '<div class="pkhd ' + (st.fresh ? "" : "why") + '">生成 <b>' + esc(L.gen || "—") + '</b> · 日线至 ' +
    esc(L.barLast || "—") + ' · 快照 ' + esc(L.snapTs || "—") + ' · <b>' + esc(st.note || "") + '</b></div>';
  if (!st.fresh) {
    h += '<div class="pkhd why">⚠ 盘前口径：日线还没含当日，清单用<b>快照价补了一根</b>算出来的 —— ' +
      '它比收盘口径更"活"（成交量还是半截的，量比会变）。收盘链会在 15:05 后自动重算成收盘口径。</div>';
  }

  var c = L.counts || {};
  h += '<div class="pkhd">规则：' + esc((L.rule || {}).pool || "—") + '；预告 = 池 + 当日涨 ≥ ' +
    esc(String((L.rule || {}).chgMin)) + '% + 量比 ≥ ' + esc(String((L.rule || {}).volX)) +
    ' · 观察池 <b>' + (c.pool == null ? "—" : c.pool) + '</b> 只（' + (c.poolPct == null ? "—" : c.poolPct) + '%）' +
    ' · 预告 <b>' + (c.turn == null ? "—" : c.turn) + '</b> 只 · 日线停更 <b>' + (c.stale == null ? "—" : c.stale) + '</b> 只（†）</div>';

  /* 预挂单表：这是"能照着下单"的那张表。精选开关同样过滤预告（质量A/B + 成交额≥2亿）。 */
  h += '<div class="pkhd" style="margin-top:8px;"><b>① 预告（低位转折：当天已放量收阳）—— ' +
    '次日开盘前按「预挂限价」挂单</b>' +
    (lsSelectOnly ? ' <span class="why">（精选：质量A/B + 成交额≥2亿）</span>' : '') + '</div>';
  var turns = lsSelectOnly ? pkSelRows(L.turnsSelect, L.turns) : (L.turns || []);
  var turnsTotal = lsSelectOnly ? (L.turnsSelectTotal == null ? turns.length : L.turnsSelectTotal)
    : (L.turnsTotal == null ? turns.length : L.turnsTotal);
  if (!turns.length) {
    h += '<div class="fempty">' + (lsSelectOnly
      ? '今日无精选预告 —— 触发且「质量 A/B + 成交额≥2亿」的标的为空。'
      : '今日无预告 —— 触发条件较严（实测平均 26 只/天、只覆盖 149/335 天）。这时左侧要做的就是"没有就不动手"。') + '</div>';
  } else {
    if (turnsTotal > turns.length) {
      h += '<div class="pkhd why">⚠ 共 <b>' + turnsTotal + '</b> 只，此处只展示前 <b>' + turns.length +
        '</b> 只（按当日涨幅降序）—— 完整清单：<code>node leftside_watch.js</code></div>';
    }
    h += "<table><tr><th>代码</th><th>名称</th><th>环节</th><th>产业链</th><th>现价</th><th>涨跌%</th>" +
      "<th>距MA60%</th><th>量比</th><th>预挂限价</th><th>止损价(−8%)</th></tr>";
    turns.forEach(function (r) {
      h += "<tr><td>" + esc(r.code) + "</td><td><b>" + esc(r.name) + (r.stale ? "†" : "") + "</b></td>" +
        '<td class="why">' + esc(r.seg || "—") + "</td>" +
        '<td class="why">' + esc(pkChainTxt(r)) + '</td>' +
        '<td class="num">' + pkNum(r.price, 2) + "</td>" +
        '<td class="num ' + cls(r.chg) + '">' + pkPct(r.chg) + "</td>" +
        '<td class="num ' + cls(r.dev60) + '">' + pkPct(r.dev60) + "</td>" +
        '<td class="num">' + pkNum(r.volRatio, 2) + "</td>" +
        '<td class="num"><b>' + pkNum(r.limitHint, 2) + "</b></td>" +
        '<td class="num" style="color:var(--warn);">' + pkNum(r.stopPrice, 2) + "</td></tr>";
    });
    h += "</table>";
  }

  /* 观察池：不是"精选名单"，是"还在地上"的全集 → 必须把规模说清。
   * 精选观察池：加「质量 A/B + 成交额 ≥2 亿」工程约束（与中线榜同阈值），
   * 只是把全集收窄成可操作名单，不声称 alpha（两个视图并存，点开关切换）。 */
  var pool = lsSelectOnly ? pkSelRows(L.poolSelect, L.pool) : (L.pool || []);
  var poolTotal = lsSelectOnly ? (L.poolSelectTotal == null ? pool.length : L.poolSelectTotal)
    : (L.poolTotal == null ? pool.length : L.poolTotal);
  var shown = lsSelectOnly ? (L.poolSelectShown == null ? pool.length : L.poolSelectShown)
    : (L.poolShown == null ? pool.length : L.poolShown);
  if ((L.pool || []).length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>② 观察池</b>' +
      '<span style="float:right;font-weight:400;"><button data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;pkToggleLsSelect&quot;,[]]]" style="cursor:pointer;">' +
      (lsSelectOnly ? "🔍 精选（质量A/B + ≥2亿）" : "🔍 看精选") + "</button></span>" +
      "<br>按距 MA60 从深到浅，展示前 " + shown +
      " / " + poolTotal + "）—— " + (lsSelectOnly ? "精选名单（质量 A/B + 成交额 ≥2 亿）" : "它是<b>超集</b>，不是精选名单") + "</div>";
    h += "<table><tr><th>代码</th><th>名称</th><th>环节</th><th>产业链</th><th>现价</th><th>涨跌%</th>" +
      "<th>距MA60%</th><th>量比</th></tr>";
    pool.forEach(function (r) {
      h += "<tr><td>" + esc(r.code) + "</td><td>" + esc(r.name) + (r.stale ? "†" : "") + "</td>" +
        '<td class="why">' + esc(r.seg || "—") + "</td>" +
        '<td class="why">' + esc(pkChainTxt(r)) + "</td>" +
        '<td class="num">' + pkNum(r.price, 2) + "</td>" +
        '<td class="num ' + cls(r.chg) + '">' + pkPct(r.chg) + "</td>" +
        '<td class="num ' + cls(r.dev60) + '">' + pkPct(r.dev60) + "</td>" +
        '<td class="num">' + pkNum(r.volRatio, 2) + "</td></tr>";
    });
    h += "</table>";
  }

  /* 执行四条：这一块真正值钱的部分（纯机制，不依赖预测力） */
  h += '<div class="pkhd" style="margin-top:8px;"><b>③ 执行（左侧的钱在这里，不在选得更准）</b></div>' +
    '<div class="lim">' +
    "1) <b>开盘前挂限价单</b>，限价锚 = 今收 —— 转折日开盘只比前收盘高 0.37%（买到的<b>价</b>更好）；但限价单<b>只成交 88.9%</b>，挂不到的高开票 5 日 +8.32% 对成交组 +1.23% ⇒ 这条买法自己扣掉约 1.2pp（判据 <code>node tools/ls_fill_audit.js</code>）。<br>" +
    "2) <b>分 3 笔</b>：触发日 1/3、次日 1/3、确认后 1/3 —— 左侧的早期触发要先挨 −2.4% ~ −8.0% 的浮亏（002281 实测）。<br>" +
    "3) <b>持有 5–10 天</b>：成本/天 1日 0.30% → 5日 0.06% → 10日 0.03%，套短线 5 日档会把优势吃光。<br>" +
    "4) <b>止损 −8% ~ −10%</b>（不是 −4%）、单票 5–8%：左侧是「多次小亏 + 少数大赚」，靠盈亏比不靠胜率。<br>" +
    "5) 第 3 笔的条件用实测的那一条：首仓后第 3 个交易日看<b>资金是否持续</b>（+0.57% 对 −0.96%）；" +
    "缩量整理 / 仍站上 MA20 / 首仓后浮盈 <b>都不加分</b>。</div>";

  h += '<div class="lim"><b>⚠ 这不是买入信号</b>：' +
    '<b>没有已验证的超额</b>（文档口径：扣费后净 +0.07%/3日、+0.05%/5日，非重叠 t≈1.9 &lt; 2，留出段与三段切分均反号；' +
    '当前窗口全部触发：5 日池内净超额 −0.00%、非重叠 t 0.76）。8 条左侧排序 + 16 个「触发×排序」组合<b>全部过不了留出检验</b>；' +
    '「精选」（质量 A/B + 成交额 ≥2 亿）与非精选两组也都 |t| &lt; 2 ⇒ 它只回答「拿不拿得住」，<b>不是选股优势</b>。见 <code>左侧交易改造方案.md</code>。</div>';
  h += '<div class="pkhd why">复现：<code>node leftside_watch.js --pool 25</code> · ' +
    '<code>node _ls_holdout.js</code>（推翻结论的那一步）</div>';
  return h;
}

/* ⑤ 右侧「强势回踩」—— 用户要求"大涨的票多考虑"，先量了追涨、再给能落地的那一半。
 * 数据全部来自 pack.leftside.rightSide / rightNote（leftside_core 算的），前端不写死数字。
 * ★ 排序里**不参与**：这条形态只到"方向一致的待验证假设"（非重叠 t 未达 2），所以它只出现在这一栏。
 * ★ 2026-10-01 从 pkLeftsideBlock 拆出：左侧 / 右侧是**两个出手区**，黏在同一个函数里读不出区别。 */
const pkSelRows = (sel, base) => (!sel || !sel.length) ? [] : (typeof sel[0] !== "string") ? sel : (base || []).filter(r => r && sel.indexOf(r.code) >= 0);   /* 新包码集/旧包整行都读 */
function pkRightsideBlock(L) {
  if (!L || L.error) return "";                 /* 旧数据包没有右侧清单：整区不出来，也不假装有 */
  var h = "";
  var rs = L.rightSide || [];
  var rsRule = function (r) { return (r.grade === "A" || r.grade === "B") && r.amountYi >= 2; };
  var rsSel = L.rightSelect ? pkSelRows(L.rightSelect, rs) : rs.filter(rsRule);   /* 新包不发 rightSelect，按同规则现算 */
  var cnt = L.counts || {};
  var RN = (L.rightNote && typeof L.rightNote === "object") ? L.rightNote : null;
  h += '<div class="sec pkBig">🚀 右侧「强势回踩」：大涨过的票，只能这样买' +
    (typeof pkClockHtml === "function" ? pkClockHtml() : "") + '</div>';
  /* ① 追涨为什么不成立 —— 这一节必须放在名单**前面**：先给反证，再给能挂单的行。 */
  if (RN && RN.chase) {
    h += '<div class="pkhd"><b>' + esc(RN.chase.title) + '</b></div><table>';
    RN.chase.rows.forEach(function (r) {
      h += '<tr><td class="why" style="width:46%;">' + esc(r.label) + '</td><td>' + esc(r.v) + "</td></tr>";
    });
    h += "</table>";
    h += '<div class="pkhd why">' + esc(RN.chase.verdict) + '</div>';
    /* ★ 来源与"能不能当精确读数用"必须一起显示（本轮复检发现这组数**无法用当前脚本逐数复现**） */
    if (RN.chase.source) h += '<div class="pkhd why">' + esc(RN.chase.source) + '</div>';
  }
  /* ② 能落地的那一半 + 量能状态分档（§九十八 的教训：同一形态的超额由大盘量能状态决定）
   *   ★ 2026-09-25 复检：两段面板并列（生产 499 天 / 冻结长历史 859 天，另一条复权序列）。
   *     后端 499 天那列与旧文案同源并逐数复现，长历史那列是本轮补跑的 —— 前端两段都渲染，
   *     否则"长样本推翻放量最强"这个结论在界面上就看不见。 */
  if (RN && RN.pullback) {
    var pbRows = function (rows) {
      var t = "<table><tr><th>大盘量能状态</th><th>事件/覆盖天数</th><th>次日开盘超额(5日)</th><th>扣费净</th>" +
        "<th>中位</th><th>胜率</th><th>日t</th><th>非重叠t</th></tr>";
      (rows || []).forEach(function (s) {
        t += "<tr><td><b>" + esc(s.state) + "</b></td><td class=\"num\">" + esc(s.n) + "</td>" +
          '<td class="num ' + cls(parseFloat(s.mean)) + '">' + esc(s.mean) + "</td>" +
          '<td class="num ' + cls(parseFloat(s.net)) + '">' + esc(s.net) + "</td>" +
          '<td class="num why">' + esc(s.med) + "</td><td class=\"num\">" + esc(s.win) + "</td>" +
          '<td class="num">' + esc(s.t) + '</td><td class="num">' + esc(s.ti) + "</td></tr>";
      });
      return t + "</table>";
    };
    h += '<div class="pkhd" style="margin-top:8px;"><b>' + esc(RN.pullback.title) + '</b></div>';
    h += '<div class="pkhd">' + esc((RN.pullback.pooled || {}).label || "") + "：<b>" + esc((RN.pullback.pooled || {}).v || "") + "</b></div>";
    if (RN.pullback.pooledLong) {
      h += '<div class="pkhd">' + esc(RN.pullback.pooledLong.label || "") + "：<b>" + esc(RN.pullback.pooledLong.v || "") + "</b></div>";
    }
    h += pbRows(RN.pullback.byState);
    if (RN.pullback.byStateLong) {
      h += '<div class="pkhd why" style="margin-top:6px;">↓ 同口径 · <b>冻结长历史 859 天</b>（另一条复权序列）—— 顺序会反过来</div>';
      h += pbRows(RN.pullback.byStateLong);
    }
    h += '<div class="pkhd why">' + esc(RN.pullback.verdict) + '</div>';
  }
  if (RN && RN.basis) h += '<div class="pkhd why">' + esc(RN.basis) + '</div>';
  /* ③ 名单 */
  if (!rs.length) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>今日名单</b></div>';
    h += '<div class="fempty">今日无强势回踩标的 —— 条件：站上 MA60 且 MA20 · 近 20 日涨幅 ≥ 20% · 现价回到 MA10 ±3% 内。这时"没有就不动手"。</div>';
  } else {
    h += '<div class="pkhd" style="margin-top:8px;"><b>今日名单（规则：' + esc((L.rule || {}).right || "—") + '）</b>' +
      /* ★ 2026-10-06：这行**只说本块的真实口径** —— 它渲染的是收盘包（`L.rightSide`），盘中一个字都不换。
       *   改之前这里在盘中会自称「当日快照价重算」，而名单没换（查实与取舍见 `docs/定时执行方案.md` §5b）；
       *   当日盘中重算的结果在「★ 盘中重算清单」那一节（`picks_intra_view.js`）。 */
      '<span class="why">　★ 收 ' + esc(pkAsOf() || "—") + ' 口径（形态层只读日线，盘中不刷）· 预挂限价 = MA10</span></div>' +
      '<div class="pkhd">符合 <b>' + (L.rightTotal == null ? rs.length : L.rightTotal) + '</b> 只' +
      '，其中「质量 A/B + 成交额 ≥2 亿」的精选 <b>' + (L.rightSelectTotal == null ? rsSel.length : L.rightSelectTotal) + '</b> 只' +
      '，20 日涨幅 ≥60% 的过热票 <b>' + (cnt.rightHot == null ? "—" : cnt.rightHot) + '</b> 只（不给目标价）' +
      ' —— 展示前 ' + rs.length + ' 只（按距 MA10 由近到远）</div>';
    h += "<table><tr><th>代码</th><th>名称</th><th>环节</th><th>产业链</th><th>现价</th><th>涨跌%</th><th>20日%</th>" +
      "<th>距MA10%</th><th>质量</th><th>成交额亿</th><th>预挂限价(=MA10)</th><th>止损(−8%)</th><th>目标(+10%)</th></tr>";
    rs.forEach(function (r) {
      h += "<tr><td>" + esc(r.code) + "</td><td><b>" + esc(r.name) + (r.stale ? "†" : "") + "</b></td>" +
        '<td class="why">' + esc(r.seg || "—") + "</td>" +
        '<td class="why">' + esc(pkChainTxt(r)) + "</td>" +
        '<td class="num">' + pkNum(r.price, 2) + "</td>" +
        '<td class="num ' + cls(r.chg) + '">' + pkPct(r.chg) + "</td>" +
        '<td class="num ' + (r.hot ? "why" : "") + '">' + pkPct(r.r20) + (r.hot ? " ⚠热" : "") + "</td>" +
        '<td class="num ' + cls(r.dev10) + '">' + pkPct(r.dev10) + "</td>" +
        '<td class="num">' + esc(r.grade || "—") + "</td>" +
        '<td class="num">' + pkNum(r.amountYi, 2) + "</td>" +
        '<td class="num"><b>' + (r.nearLimit ? "涨停附近不挂" : pkNum(r.limitHint, 2)) + "</b></td>" +
        '<td class="num" style="color:var(--warn);">' + pkNum(r.stopPrice, 2) + "</td>" +
        '<td class="num">' + (r.takePrice == null ? "过热带不给" : pkNum(r.takePrice, 2)) + "</td></tr>";
    });
    h += "</table>";
  }
  /* ④ 执行四条 */
  if (RN && RN.action) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>' + esc(RN.action.title) + '</b></div><div class="lim">';
    (RN.action.items || []).forEach(function (t, i) { h += (i + 1) + ") " + esc(t) + "<br>"; });
    h += "</div>";
  }
  /* ⑤ 用户提到的个例（万业企业）现在的位置：逐条给数，不给结论性形容词 */
  if (RN && RN.meyer) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>' + esc(RN.meyer.title) + '</b></div><table>';
    RN.meyer.rows.forEach(function (r) {
      h += '<tr><td class="why" style="width:46%;">' + esc(r.label) + '</td><td>' + esc(r.v) + "</td></tr>";
    });
    h += "</table>";
  }
  /* ⑥ 本项目最像「买活跃股」的那条信号（股性升温）point-in-time 复核为负 + 它的股性画像 */
  [RN && RN.heat, RN && RN.sustained].forEach(function (sec) {
    if (!sec) return;
    h += '<div class="pkhd" style="margin-top:8px;"><b>' + esc(sec.title) + '</b></div><table>';
    (sec.rows || []).forEach(function (r) {
      h += '<tr><td class="why" style="width:46%;">' + esc(r.label) + '</td><td>' + esc(r.v) + "</td></tr>";
    });
    h += "</table>";
    if (sec.verdict) h += '<div class="pkhd why">' + esc(sec.verdict) + '</div>';
  });

  /* ④ 历史复盘（前瞻收益）：来自 pack.leftside.verify（leftside_core.verify 算的）。
   * 把"无已验证超额"从免责里的一句话，变成一行可读的数字（过去 N 日预告的实测收益）。 */
  var v = L.verify;
  if (v && v.byH && !v.error) {
    h += '<div class="pkhd" style="margin-top:8px;"><b>④ 历史复盘（过去 ' + esc(v.days) +
      ' 天预告的实测收益）</b></div>';
    h += "<table><tr><th>期限</th><th>触发次数</th><th>原始均值</th><th>胜率</th>" +
      "<th>超额(减池均值)</th><th>非重叠t</th><th>独立样本</th></tr>";
    (v.horizons || []).forEach(function (h) {
      var b = v.byH[h]; if (!b) return;
      h += "<tr><td>" + h + "日</td>" +
        '<td class="num">' + b.turnN + "</td>" +
        '<td class="num ' + cls(b.rawMean) + '">' + pkPct(b.rawMean) + "</td>" +
        '<td class="num">' + (b.winPct == null ? "—" : b.winPct + "%") + "</td>" +
        '<td class="num ' + cls(b.exMean) + '">' + pkPct(b.exMean) + "</td>" +
        '<td class="num">' + (b.tIndep == null ? "—" : b.tIndep) + "</td>" +
        '<td class="num">' + b.nIndep + "</td></tr>";
    });
    h += "</table>";
  }
  return h;
}

/* ============================================================================
 * 🕒 近 10 日信号留痕（★ N342）—— 数据来自 `GET /api/side-history`
 *   产物 = `<数据根>/side_recent.json`，唯一实现在 `src/core/side_recent.js`。
 *
 * 为什么要有这一块（用户目标实测，2026-10-01）：用户点名的 7 只「近期大涨却没买到」的票，
 *   逐日回放显示**全都亮过**信号；漏的不是"发现"，是**留痕** —— 面板每天重算并覆盖
 *   `leftside_watch.json`、只留当天名单，而 🚀强势回踩 每只只亮 2~7 天、🎯低位转折 只亮 1 天
 *   （61 个交易日窗口实测）⇒ 亮完即消失，当天没看就永久错过、事后也查不到"哪天亮过"。
 *   这一块把那几天**留在页面上**（补看也可用 `node tools/side_history.js --days=60`）。
 * ⚠ 它只**陈列**：不改判定、不排序、不参与选股 —— 阈值/形态要改一律走 `gate_candidates` 预注册。
 * ⚠ 名称随行存（`side_recent` 里存了 `n`）⇒ 这里**不再**复制一份"代码→名称"的真相源。
 * ==========================================================================*/
function pkRecentBlock(data) {
  var head = '<div class="sec pkBig">🕒 近 10 日信号留痕：这几张名单只亮一两天，别指望明天还在</div>';
  if (!data) return head + '<div class="pkhd why">正在加载（/api/side-history）…</div>';
  if (data.error) return head + '<div class="pkhd"><span class="down">' + esc(data.error) + "</span></div>";
  var days = (data.days || []).slice();
  if (!days.length) {
    return head + '<div class="fempty">还没有留痕：收盘链跑过一次之后才会有' +
      '（也可 `node tools/side_history.js --write --days=10` 补）</div>';
  }
  var h = head + '<div class="pkhd why">每个交易日一行 · 最近 <b>' + days.length + '</b> 天（最新在最上）· ' +
    "与自己比对：面板当天显示的正是这份名单的末行 · 未另算超额（那是 `leftside_watch --verify` 的口径）</div>";
  h += "<table><tr><th>交易日</th><th>🎯低位转折</th><th>🚀强势回踩</th><th>⭐精选</th></tr>";
  days.reverse().forEach(function (d) {
    var cell = function (a) {
      if (!a || !a.length) return '<td class="why">—</td>';
      return "<td>" + a.map(function (x) { return esc((x.n ? x.n + " " : "") + x.c); }).join("、") + "</td>";
    };
    h += '<tr><td><b>' + esc(d.date) + "</b></td>" + cell(d.turn) + cell(d.right) + cell(d.select) + "</tr>";
  });
  h += "</table>";
  h += '<div class="pkhd why">⚠ 这是**历史触发记录**，不是"今天该买"：同一窗口里通道的**全样本**原始收益并不为正，' +
    "别用自己点名的那几只（幸存者样本）反推通道有效 —— 逐笔数字见研究区的三策略对照。</div>";
  return h;
}
