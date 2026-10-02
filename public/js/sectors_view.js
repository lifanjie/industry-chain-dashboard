/* =============================================================================
 * sectors_view.js — 「🌐 资金纵深」面板渲染（**桌面与手机的唯一实现**）
 *
 * 为什么抽成一份：这块原来是 `public/js/dashboard_app.js` 里的 `sectorsHtml()`，**只有桌面**能用
 * （手机页不加载 dashboard_app.js）⇒ 用户点名"手机端添加资金纵深入口"时，若在手机里再写一份渲染，
 * 两端很快就会各自漂移（这正是本仓反复踩过的"口径分叉"：同一个数字两处算、两套措辞）。
 * 所以把它整块搬出来，两边都调这一份；依赖（PRESETS / state / trendInds / esc）由调用方**注入**，
 * 与 `picks_view` / `news_feed_view` 同一处置。
 *
 * 数据源：`sectors_data.js`（`fetch_sectors.js` 生成；按需懒加载，约 90KB）——
 * 本模块**只读、只渲染**：不打网络、不写任何东西、不改任何分数/名单。
 *
 * 依赖注入（`deps`）：
 *   · `esc`         —— HTML 转义（两页都有同一实现；不给就用本文件内的兜底）
 *   · `PRESETS`     —— 链 key → {label, stocks}（链→板块对照要用链名）
 *   · `state`       —— 读 `state.spark[code]` 算"链内 20 日等权"；没加载时如实显示 `—`
 *   · `trendInds`   —— 由 spark 算 chg20（桌面/手机各有一份**同名同义**的实现，注入即可）
 *   · `mobile`      —— true 时用手机的表格类 `mtbl`（窄屏字号/内边距）
 * ==========================================================================*/
"use strict";
(function () {
  const esc0 = function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  };

  /** 渲染（纯字符串，无 DOM 操作）。`S` = SECTORS，`meta` = SECTORS_META。 */
  function html(S, meta, deps) {
    const d = deps || {};
    const esc = typeof d.esc === "function" ? d.esc : esc0;
    const PRESETS = (d.PRESETS && typeof d.PRESETS === "object") ? d.PRESETS : {};
    const state = (d.state && typeof d.state === "object") ? d.state : { map: {}, spark: {} };
    const trendInds = typeof d.trendInds === "function" ? d.trendInds : function () { return null; };
    if (!S) return '<div class="' + (d.mobile ? "empty" : "fempty") + '">无数据</div>';
    const pct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
    const yi = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "亿");
    const cl = v => (v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat")));
    const sub = d.mobile ? "empty" : "fempty";
    /* 本面板所有表的表格类。★ 全局 `table{min-width:1420px}` 是给**主表**写的，弹窗正文只有约 1294px
     * ⇒ headless Chrome 实测 `#secBody` 横向溢出 **126px**（末列被切）。加 `.fitbl`（= `min-width:0`）
     * 让表宽跟着容器走。⚠ **不套 `.longtxt`**：那条会把所有单元格改成左对齐 + 放开末列折行，
     * 而这里是数字表（右对齐 + nowrap 才读得顺）。 */
    const tcls = d.mobile ? "mtbl" : "postbl fitbl";
    let h = "";

    /* ① 市场温度计 */
    if (S.heat) {
      const t = S.heat;
      const tone = t.upRatio == null ? "flat" : (t.upRatio >= 60 ? "up" : t.upRatio <= 40 ? "down" : "flat");
      h += '<div class="aasec">市场温度计<span class="aahint">本地日线算出（零请求）：先定"今天进攻还是防守"的基调</span></div>';
      h += '<div class="possum"><div class="poscard"><div class="k">涨 / 跌 / 平</div><div class="v ' + tone + '">' + t.up + " / " + t.down + " / " + t.flat + "</div></div>" +
        '<div class="poscard"><div class="k">上涨占比</div><div class="v ' + tone + '">' + (t.upRatio == null ? "—" : t.upRatio.toFixed(1) + "%") + "</div></div>" +
        '<div class="poscard"><div class="k">涨停 / 跌停</div><div class="v"><span class="up">' + t.limitUp + '</span> / <span class="down">' + t.limitDown + "</span></div><div class=\"code\">按各票板块幅度（10/20/30cm、ST 5）</div></div>" +
        /* ★ 2026-10-02 补（用户点名）：**连板高度**。只报"最高几板"会漏掉情绪的宽度 ⇒ 同时给 ≥2 板的只数。 */
        '<div class="poscard"><div class="k">连板高度</div><div class="v ' + (t.lbHeight ? "up" : "flat") + '">' +
          (t.lbHeight == null ? "—" : t.lbHeight + " 板") + '</div><div class="code">' +
          (t.lbHeight == null ? "本地日线不足，判不了" : ("连板 ≥2 板 <b>" + (t.lbCount == null ? "—" : t.lbCount) + "</b> 只 · 从最新一根往回数")) + "</div></div>" +
        /* ★ 2026-10-02 补：成交额分位（数据里早就有，面板此前没显示）。旧值恒等于 100 —— 生成器拿
         *   "全池 20 日均量的最大值"去数分位，与数据无关（已修，见 `src/fetch/sectors_heat.js` 抬头）。
         *   卡片必须同时给出**区间与天数**：只报一个分位，读的人没法判断它是不是"放量"。 */
        '<div class="poscard"><div class="k">成交额分位</div><div class="v ' + (t.volPctile == null ? "flat" : (t.volPctile >= 70 ? "up" : t.volPctile <= 30 ? "down" : "flat")) + '">' +
          (t.volPctile == null ? "—" : t.volPctile + "%") + '</div><div class="code">' +
          (t.volLatest == null ? "池内成交额（量×收盘价近似）"
            : ("最新 " + t.volLatest + " 亿 · 近 " + t.volDays + " 日 " + t.volMin + "~" + t.volMax + " 亿")) + "</div></div>" +
        '<div class="poscard"><div class="k">样本</div><div class="v">' + t.total + " 只</div></div></div>";
    }

    /* ② 板块资金流排行 + 链→板块对照 */
    const bi = (S.boards && S.boards.industry) || [], bc = (S.boards && S.boards.concept) || [];
    /* ★ 本次没抓到板块列表（push2 限流）⇒ 沿用了旧份：必须在**表旁边**说明，否则看到的是一张无标注的旧表 */
    if (meta && meta.boardsStale === true && (bi.length || bc.length)) {
      h += '<div class="fnote warnc">⚠ 板块资金流本次未取到（东财接口限流/改版）——下表为沿用 <b>' + esc(String(meta.boardsFrom || "上一份（时间未知）").slice(0, 16)) + '</b> 的旧数据</div>';
    } else if (meta && meta.boardsSrc && meta.boardsSrc.indexOf("tencent") >= 0 && (bi.length || bc.length)) {
      /* ★ 腾讯降级源：数据是**新的**，但覆盖与口径与东财不同 ⇒ 表旁也必须说（不只依赖横幅） */
      h += '<div class="fnote warnc">⚠ 板块资金流本轮来自 <b>腾讯降级源</b>（' + esc(meta.boardsSrc) + '）——覆盖与口径与东财不同（行业 31 vs 约 300），别与平时直接比</div>';
    }
    if (bi.length || bc.length) {
      /* ★ 2026-10-02：把没用的「代码」列换成「领涨股」（`leader`，数据里一直有、界面从没显示过）。
       *   板块代码在东财口径下是 BK0475 那类、在腾讯口径下是 `pt01801120` 这类**内部 ID** ——
       *   对读的人没有任何可操作价值（既搜不到、也点不开）。代码**不丢**：挪进整行的 title 里备查。
       *   「领涨股」才是读板块时真正要看的那一格（谁在带这个板块）。 */
      const row = b => '<tr title="' + esc(b.name + "（板块代码 " + (b.code || "—") + "）· 领涨股 " + (b.leader || "—") +
        " · 主力净流入 " + yi(b.mainFlow) + (b.flowSrc ? " · 源 " + b.flowSrc : "")) + '">' +
        "<td><b>" + esc(b.name) + "</b></td><td>" + esc(b.leader || "—") + '</td><td class="' + cl(b.chg) + '">' + pct(b.chg) +
        '</td><td class="' + cl(b.mainFlow) + '">' + yi(b.mainFlow) + '</td><td class="' + cl(b.mainPct) + '">' + (b.mainPct == null ? "—" : b.mainPct.toFixed(2) + "%") + "</td></tr>";
      const table = (title, arr, hint) => '<div class="aasec">' + title + (hint ? '<span class="aahint">' + hint + "</span>" : "") + "</div>" +
        (arr.length ? '<table class="' + tcls + '"><thead><tr><th>板块</th><th>领涨股</th><th>今日涨跌</th><th>主力净流入</th><th>主力净占比</th></tr></thead><tbody>' +
          arr.map(row).join("") + "</tbody></table>" : '<div class="' + sub + '">（无）</div>');
      /* 覆盖口径：降级源（腾讯）只有 31 个行业板块 —— 写成"全市场 31 个"是**错话**（东财约 300）。
       *   实测 2026-10-02 就是这种状态（boardsSrc=tencent），而表头一直印着"全市场 31 个"。 */
      const bSrc = (meta && meta.boardsSrc) ? String(meta.boardsSrc) : "";
      const cov = (n, kind) => (/tencent|sina/.test(bSrc)
        ? "本次覆盖 " + n + " 个" + kind + "（降级源 " + esc(bSrc) + "，不是全市场）"
        : "全市场 " + n + " 个" + kind);
      h += table("行业板块 · 资金流入前 10", bi.slice(0, 10), cov(bi.length, "行业板块"));
      h += table("行业板块 · 资金流出前 10", bi.slice(-10).reverse());
      h += table("概念板块 · 资金流入前 8", bc.slice(0, 8), cov(bc.length, "概念板块"));
      h += table("概念板块 · 资金流出前 8", bc.slice(-8).reverse(), "与流入榜**同一批**板块的尾端（东财/腾讯都只给全量排序）");

      const cm = S.chainMatch || {};
      const keys = Object.keys(cm).filter(k => k !== "__unmatched");
      if (keys.length) {
        const chainRows = keys.map(k => {
          const label = PRESETS[k] ? PRESETS[k].label : k;
          const m = cm[k];
          const rows = PRESETS[k] ? PRESETS[k].stocks.map(s => trendInds((state.spark || {})[s.code] || null)) : [];
          const vals = rows.map(r => (r && r.chg20 != null) ? r.chg20 : null).filter(v => v != null);
          const chain20 = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
          return { label: label, board: m.board, boardChg: m.chg, boardFlow: m.mainFlow,
            boardPct: m.mainPct, chain20: chain20, why: m.matched };
        }).sort((a, b) => (b.boardFlow == null ? -1e9 : b.boardFlow) - (a.boardFlow == null ? -1e9 : a.boardFlow));
        h += '<div class="aasec">链 → 板块对照<span class="aahint">板块涨幅=全市场口径，链内 20 日=你的池子口径；背离大说明池子不代表该板块</span></div>' +
          '<table class="' + tcls + '"><thead><tr><th>产业链</th><th>匹配板块</th><th>板块今日</th><th>板块主力净流入</th><th>板块主力净占比</th><th>链内 20 日等权</th></tr></thead><tbody>' +
          chainRows.slice(0, 20).map(r => '<tr title="' + esc("匹配依据：" + (typeof r.why === "number" ? "链名/环节关键词最长匹配（" + r.why + " 字）" : String(r.why || "—"))) + '">' +
            "<td>" + esc(r.label) + "</td><td>" + esc(r.board) + '</td><td class="' + cl(r.boardChg) + '">' + pct(r.boardChg) +
            '</td><td class="' + cl(r.boardFlow) + '">' + yi(r.boardFlow) + '</td><td class="' + cl(r.boardPct) + '">' + (r.boardPct == null ? "—" : r.boardPct.toFixed(2) + "%") +
            '</td><td class="' + cl(r.chain20) + '">' + pct(r.chain20) + "</td></tr>").join("") +
          "</tbody></table>";
        const un = (cm.__unmatched || []);
        if (un.length) h += '<div class="fnote">未匹配到板块的链（未硬凑）：' + esc(un.join("、")) + '　·　可在目录放 <code>sectors_match.json</code> 手工指定</div>';
      }
    } else {
      h += '<div class="aasec">板块资金流</div><div class="' + sub + '">未取到（东财接口限流或改版）。可重跑：<code>node fetch_sectors.js --only boards</code></div>';
    }

    /* ③ 两融 */
    const mg = S.margin;
    if (mg && mg.market) {
      const m = mg.market;
      h += '<div class="aasec">两融（' + esc(m.date) + '，池内 ' + m.n + ' 只合计）<span class="aahint">融资余额=借钱买入的规模（杠杆情绪），不是净买入</span></div>';
      h += '<div class="possum"><div class="poscard"><div class="k">融资余额合计</div><div class="v">' + (m.bal == null ? "—" : (m.bal / 10000).toFixed(2) + " 万亿") + "</div></div>" +
        '<div class="poscard"><div class="k">较 ' + esc(m.prevDate) + '</div><div class="v ' + cl(m.chgBal) + '">' + yi(m.chgBal) + "</div></div>" +
        '<div class="poscard"><div class="k">日变化</div><div class="v ' + cl(m.chgPct) + '">' + pct(m.chgPct) + "</div></div></div>";
      const mgRow = (x, rank) => '<tr class="cmpRow" data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + x.code + '&quot;]]]" title="点击查看该股资金流曲线">' +
        "<td>" + (rank || "") + " " + esc(x.name) + '</td><td class="code">' + x.code + "</td><td>" + (x.bal == null ? "—" : x.bal.toFixed(2) + "亿") +
        '</td><td class="' + cl(x.chgBal) + '">' + yi(x.chgBal) + '</td><td class="' + cl(x.chgPct) + '">' + pct(x.chgPct) +
        '</td><td>' + (x.pct == null ? "—" : x.pct.toFixed(2) + "%") + "</td></tr>";
      const mgTable = (title, arr, hint) => '<div class="aasec">' + title + (hint ? '<span class="aahint">' + hint + "</span>" : "") + "</div>" +
        (arr && arr.length ? '<table class="' + tcls + '"><thead><tr><th>名称</th><th>代码</th><th>融资余额</th><th>日增额</th><th>日增幅</th><th>占流通市值</th></tr></thead><tbody>' +
          arr.map((x, i) => mgRow(x, i + 1)).join("") + "</tbody></table>" : '<div class="' + sub + '">（无）</div>');
      /* ★ 2026-10-02 补：**独立第二源**（上交所官方）逐只对拍结论 —— 数据里一直有（`margin.verify`），
       *   面板此前一个字都没显示，于是"两融数字可不可信"只能去翻服务端日志。
       *   三态必须分清（这是 `sectors_verify.js` 的判据，界面照实转述、**不重算**）：
       *     ok=true 逐元一致 / ok=null 判不了（把 why 说出来）/ ok=false 有出入（给出只数与最大差）。 */
      const vf = mg.verify;
      if (vf) {
        const vt = vf.ok === true ? '<span class="up">✓ 与上交所官方逐只一致</span>'
          : (vf.ok == null ? '<span class="flat">○ 本轮没核成（不下结论）</span>'
            : '<span class="down">⚠ 与官方有出入</span>');
        h += '<div class="fnote">' + vt + "：官方接口逐只对拍" +
          (vf.n != null ? "　可比 <b>" + vf.n + "</b> 只" : "") +
          (vf.ok === true ? "　全部逐元一致（最大差 " + (vf.maxAbs == null ? 0 : vf.maxAbs) + " 元）" : "") +
          (vf.ok === false ? "　不一致 <b>" + (vf.mismatch == null ? "?" : vf.mismatch) + "</b> 只（最大差 " + vf.maxAbs + " 元）" : "") +
          (vf.truncated ? "　·　官方单页上限 2000 行，本轮 " + (vf.covered == null ? "?" : vf.covered) + "/" + (vf.poolSSE == null ? "?" : vf.poolSSE) + " 只被覆盖" : "") +
          (vf.why ? "　·　" + esc(String(vf.why)) : "") +
          "　·　只核不改（复核结论不动任何一个数字）</div>";
      }
      h += mgTable("融资加仓前 10", (mg.top || []).slice(0, 10), "余额单日增幅最大");
      h += mgTable("融资减仓前 10", (mg.bottom || []).slice(0, 10), "余额单日降幅最大（杠杆撤离）");
      h += mgTable("杠杆拥挤度前 10", (mg.crowded || []).slice(0, 10), "融资余额占流通市值越高，回撤时越容易踩踏");
    } else {
      h += '<div class="aasec">两融</div><div class="' + sub + '">未取到（可重跑 node fetch_sectors.js --only margin）</div>';
    }

    /* ④ 北向：净流入已停披露 → 只展示**成交活跃度**，且必须显式标注"不是净流入" */
    h += '<div class="aasec">北向资金</div><div class="fnote">' +
      (S.north && S.north.metric === "dealAmt"
        ? ("最新 " + esc(S.north.date) + " 北向成交活跃度 <b>" +
           (S.north.ratio == null ? "—" : esc(String(S.north.ratio))) + "×</b>（当日成交额 ÷ 近 20 日均值）。" +
           "<b>这是成交额口径，不是净流入</b> —— 北向净流入自 2024-08 起停止披露；" +
           "原始值单位未核实，故只给比值。（源：" + esc(S.north.src || "") + "）")
        : (S.north && S.north.net != null
          ? ("最新 " + esc(S.north.date) + " 净买入 " + yi(S.north.net) + "（" + esc(S.north.src || "") + "）")
          : "<b>北向净流入自 2024-08 起停止披露</b>（接口不再返回 NET_DEAL_AMT 字段）→ 本项目不展示北向净流入数字，避免用停更数据推断资金流向。")) +
      "</div>";
    /* ★ 2026-10-02 补：近 5 日活跃度 + 20 日区间（同口径：每日成交额 ÷ 该序列均值）。
     *   只给一个孤零零的 0.81× 看不出"在升温还是在降温" —— 而这正是活跃度唯一的用法。 */
    if (S.north && S.north.metric === "dealAmt" && Array.isArray(S.north.series)) {
      const ser = S.north.series.map(x => (x && typeof x.dealAmt === "number" && x.dealAmt > 0) ? x.dealAmt : null).filter(v => v != null);
      if (ser.length >= 6) {
        const mean = ser.reduce((a, b) => a + b, 0) / ser.length;
        const f = v => (v / mean).toFixed(2) + "×";
        h += '<div class="fnote">近 5 日活跃度（左新右旧）：<b>' + ser.slice(0, 5).map(f).join(" · ") + "</b>　20 日区间 " +
          f(Math.min.apply(null, ser)) + " ~ " + f(Math.max.apply(null, ser)) +
          '<span class="aahint">比值口径与上面那个 0.81× 同源（同一份 series），不另算第二套</span></div>';
      }
    }
    h += '<div class="note">💡 用法：先看<b>温度计</b>（上涨占比定基调 · <b>成交额分位</b>看放量还是缩量 · <b>连板高度</b>看情绪宽度），再看<b>板块资金流</b>找钱流向哪，' +
      "用<b>链→板块对照</b>检查自己的池子是否跟着板块走（鼠标停在行上可看匹配依据）；<b>两融加仓榜</b>是杠杆在加的地方（也是回撤时最容易踩踏的地方），" +
      "榜上的数字还能用上交所官方接口**逐只复核**（结论就在两融小字里）。" +
      (meta ? "　数据生成于 " + esc(String(meta.gen || "").slice(0, 16).replace("T", " ")) + "。" : "") + "</div>";
    return h;
  }

  /* ---------- 懒加载 + 手机抽屉挂载（★ 2026-10-02 用户点名「手机端添加资金纵深入口」） ----------
   * 数据 `sectors_data.js` 约 90KB ⇒ **不点不开就不下**（与手机「筹码」同一套做法）。
   * 桌面弹窗有自己的加载/重试/错误态（`dashboard_app.loadSectors`，受既有守卫盯着）——
   * 两者都只是**同一份静态文件**的注入器，不含任何口径；口径全在上面那个 `html()` 里。 */
  let DATA = null, ERR = "", LOADING = false;
  /** 懒加载 `sectors_data.js`（单飞 + 缓存）。`cb(S, errText)`：给不了数据时 `S` 为 null、`errText` 说清原因。 */
  function load(cb, force) {
    const done = typeof cb === "function" ? cb : function () { };
    if (DATA && !force) return done(DATA, "");
    if (typeof window !== "undefined" && window.SECTORS && !force) { DATA = window.SECTORS; return done(DATA, ""); }
    if (LOADING) return;                       /* 单飞：正在下就别再插一个 <script> */
    LOADING = true; ERR = "";
    const s = document.createElement("script");
    s.src = "sectors_data.js";
    s.onload = () => {
      LOADING = false;
      if (!window.SECTORS) { ERR = "数据为空（sectors_data.js 里没有 SECTORS）"; return done(null, ERR); }
      DATA = window.SECTORS; done(DATA, "");
    };
    s.onerror = () => { LOADING = false; ERR = "加载失败：请在服务器执行 node fetch_sectors.js 生成 sectors_data.js"; done(null, ERR); };
    document.head.appendChild(s);
  }
  /** 手机端入口（`data-act="openSecM"`，由本模块注册 ⇒ `mobile_app.js` 不必再长一行）。
   *  依赖**从手机页的全局取**（`PRESETS` / `state` / `trendInds` / `esc` 与桌面同名同义，所以没有口径分叉）；
   *  缺哪个就退化成"该列显示 —"，绝不抛。
   *  ⚠ 挂载只走手机页自己的 `openToolM(title, html)`（它负责开抽屉 + 填抽屉正文）——
   *  本文件是**两页共用**的，直接按 id 取那个**只存在于手机页**的容器，会让桌面页的
   *  "无缺失 DOM id"静态守卫误报（那条守卫不剥注释）。 */
  function openM() {
    const g = (typeof window !== "undefined") ? window : {};
    if (typeof g.openToolM !== "function") return;     /* 只有手机页有这个抽屉入口 */
    /* mobile_app.js 的 `PRESETS` / `state` / `trendInds` / `esc` 都是**顶层 const/function** ⇒ 不挂在
     * `window` 上，但它们在**同一个全局词法环境**里，本文件（后加载的脚本）可以按名字直接取；
     * 取用时它们早已初始化（点击发生在页面就绪之后），仍逐项 try 守卫一遍：缺哪个就退化成
     * "该列显示 —"，绝不抛给用户。 */
    let PR = g.PRESETS, ST = g.state, TI = g.trendInds, ES = esc0;
    try { if (typeof PRESETS !== "undefined") PR = PRESETS; } catch (e) { }
    try { if (typeof state !== "undefined") ST = state; } catch (e) { }
    try { if (typeof trendInds !== "undefined") TI = trendInds; } catch (e) { }
    try { if (typeof esc !== "undefined") ES = esc; } catch (e) { }
    const TITLE = "🌐 资金纵深";
    g.openToolM(TITLE, '<div class="empty">正在加载资金纵深数据（sectors_data.js，约 90KB）…</div>');
    load(function (S, errText) {
      if (errText || !S) return g.openToolM(TITLE, '<div class="empty">' + ES(errText || "无数据") + "</div>");
      const meta = (typeof SECTORS_META !== "undefined") ? SECTORS_META : (g.SECTORS_META || null);
      g.openToolM(TITLE, html(S, meta, { PRESETS: PR, state: ST, trendInds: TI, esc: ES, mobile: true }));
    }, false);
  }

  const api = { html: html, esc: esc0, load: load, openM: openM };
  if (typeof window !== "undefined") { window.SectorsView = api; if (!window.openSecM) window.openSecM = openM; }
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();