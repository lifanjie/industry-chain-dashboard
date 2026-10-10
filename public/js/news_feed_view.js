/* =============================================================================
 * news_feed_view.js — 消息面「🛰 自动抓取」面板 + 「🎯 参考选股连榜」（★ N376 / 本轮）
 *
 * 为什么抽成一份：这块要在桌面「📰 消息面」弹窗与手机同名弹窗里都出现，而两边的渲染
 * 习惯不同（桌面拼 `<table class="postbl">`、手机拼 `<table class="mtbl">`）。各写一份的
 * 代价不是多几行字，而是**判据分叉**：卡片口径、"为什么没进"的措辞、失败态都会慢慢不一样。
 *
 * 数据源：`GET /api/ai/news-feed`（`news_feed.feedPayload`，轻量只读：只读台账，
 * 不抓网络、不装选股上下文）。渲染是**纯字符串**（返回 HTML，不做任何 DOM 操作）——
 * 于是它可以被任何页面按自己的容器插进去，也方便测试直接对字符串断言。
 *
 * ⚠ 纪律：消息面是 **E0 并列层**（未回测）——本模块只把"抓到了什么、为什么没进"、
 * "哪只票被提及得最多/最连续"摆出来，不给任何"看多/看空/建议"结论（文案里也不出现那几个词）。
 *
 * ---------- 「🎯 参考选股连榜」（★ 用户点名：消息面参考选股连榜 · 内容分类 · 按钮选择） ----------
 * 口径（写在数据旁，防止"看着像因子"）：
 *   · **连榜** = 在**本次筛选后的消息面日期序列**上，从它最后出现的那个消息日往回**连续**出现的天数；
 *   · **上榜天数** = 它出现在几个不同的消息日；**条数** = 命中它的消息条数；
 *   · **在榜** = 最后出现的日子就是最新消息日（与 picks 连榜的 `isCurrent` 同一语义：
 *     连续中断后重新计数，但保留它自己那一段的读数，不假装它还连着）。
 *   ⚠ 消息面日期本身**不连续**（只覆盖有消息写入的交易日）⇒ 这里的"连榜"与 📈/🎯 选股榜的
 *     连榜**不可比**，也**不是买点**：它只回答"这条消息面里谁被反复提到"。
 * 分类按钮：`kind`（内容类型，词表 = `KIND_TXT`）与 `sentiment`（方向），点一次筛选、再点取消；
 *   未知键一律**放行**（= 不筛选），与 `sigPass` 对未知筛选键的处理同一道理 —— 宁可"过滤没生效"，
 *   也不要"什么都看不见"。按钮是 `data-act="newsRankPick"`（CSP 已禁内联 on*，走委托层）。
 * ==========================================================================*/
"use strict";
(function () {
  const esc = function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  };
  const when = function (t) { return t ? String(t).slice(5, 16).replace("T", " ") : "—"; };
  /* 档位 → 人话（与 `news_hits.impactOf` 的三档一一对应：high=源标重要 / mid=命中标的 / low=只命中链） */
  const impactTxt = function (v) { return v === "high" ? "高" : (v === "mid" ? "中" : "低"); };
  /* 类型 → 中文（`ai_api.NEWS_KINDS` 的 6 个白名单值）。与 `impactTxt` 同一处置：**只在视图层做一次**、
   *  桌面/手机共用这一份（消息面的「类型」列不许再抄第二份）。
   *  ⚠ 未知/缺失值**原样显示**（宁可露出英文 token，也不要印出空白或硬猜一个中文 —— 与 `sigPass`
   *  对未知筛选键一律放行同一个道理：白名单以后加了新 kind，界面要先"看得见它"，而不是"看不见"。 */
  const KIND_TXT = { news: "新闻", announcement: "公告", policy: "政策", research: "研报", rumor: "传闻", industry: "行业" };
  const kindTxt = function (v) { const k = String(v == null ? "" : v); return KIND_TXT[k] || k || "新闻"; };

  /** 渲染（纯函数）：`d` = `/api/ai/news-feed` 的响应；`opt.mobile` 用手机的表格类。
   *  `d` 缺失/形状不对时返回一句**说清楚**的失败态（不是空白）。 */
  function render(d, opt) {
    const o = opt || {};
    const cls = (o.mobile ? "mtbl" : "postbl") + " longtxt";
    const sub = o.mobile ? "empty" : "fempty";
    if (!d || typeof d !== "object") return '<div class="' + sub + '">自动抓取台账读不到（/api/ai/news-feed）</div>';
    const last = d.last || {};
    let s = '<div class="aasec"' + (o.mobile ? ' style="margin-top:10px;"' : "") + ">🛰 自动抓取（金十/财联社快讯 → 消息面）</div>";
    s += '<div class="' + (o.mobile ? "mnote" : "possum") + '">'
      + (o.mobile ? "" : '<div class="poscard"><div class="k">最近一次成功</div><div class="v">' + esc(when(d.lastOkAt)) + '</div><div class="code">共 ' + (d.rounds || 0) + " 轮台账</div></div>")
      + '<div class="poscard"><div class="k">最近一轮取回</div><div class="v">' + (last.fetched == null ? "—" : last.fetched) + ' 条</div><div class="code">' + esc(when(last.at)) + "</div></div>"
      + '<div class="poscard"><div class="k">命中池内标的</div><div class="v">' + (last.matched == null ? "—" : last.matched) + " 条</div><div class=\"code\">" + esc((d.sources || []).join("/") || "—") + "</div></div>"
      + (o.mobile ? '<div class="code">最近成功 ' + esc(when(d.lastOkAt)) + " · 共 " + (d.rounds || 0) + " 轮</div>" : "")
      + "</div>";
    if (last.error) s += '<div class="hwarn">⚠ 上游报错：' + esc(last.error) + "（下一轮会重试；连续失败会体现在上面的时间上）</div>";
    if (last.cls) s += '<div class="' + sub + '">财联社通道：' + esc(last.cls) + "</div>";
    if (last.em) s += '<div class="' + sub + '">东方财富 7×24 通道：' + esc(last.em) + "</div>";
    /* ★ 2026-10-08（用户点名「多源交叉，按相关性排序」）：把**排序依据**摊开给用户看 —— 一行说清
     *   "三源各取了几条 + 相关性最高多少分 + 几条是跨源交叉命中"，明细里每条带「来源★分(交叉 n)」。
     *   ⚠ 与推送文案同一纪律：只报"哪只票、什么消息、什么时候"，**不写买卖结论**。 */
    s += '<div class="' + sub + '">来源：' + esc((d.sources || []).join(" / ") || "—") + " · 相关性最高 " + (last.topScore == null ? "—" : last.topScore) +
      " 分 · 跨源交叉命中 " + (last.crossN == null ? "—" : last.crossN) + " 条（分 = 命中标的/重要/关联/时效/跨源）</div>";
    const hits = d.hits || [];
    s += '<div class="aasec" style="font-size:12px">命中明细（最近 ' + hits.length + "/" + (d.hitsN || 0) + " 条）</div>";
    if (!hits.length) s += '<div class="' + sub + '">还没有命中池内标的的快讯 —— 自动抓取只留「点到具体股票」的条目（宏观快讯不算）</div>';
    else {
      s += "<table class='" + cls + "'><thead><tr><th>股票</th><th>时间</th><th>档</th><th>来源·相关性</th><th>快讯</th></tr></thead><tbody>";
      hits.slice(0, o.mobile ? 15 : 50).forEach(function (x) {
        /* 桌面走弹窗→图表（@seq），手机走抽屉（openDrawer）——两端各自的既有接线，这里只给 data-act */
        const act = o.mobile
          ? 'data-act="openDrawer" data-arg="[&quot;' + esc(String(x.code || "")) + '&quot;]"'
          : 'data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + esc(String(x.code || "")) + '&quot;]]]"';
        s += "<tr " + act + ' style="cursor:pointer"><td><b>' + esc(x.name || "") + '</b><span class="code">' + esc(String(x.code || "")) + "</span></td>"
          + '<td class="code">' + esc(when(x.ts)) + "</td>"
          + '<td class="' + (x.impact === "high" ? "down" : "flat") + '">' + impactTxt(x.impact) + (x.important ? "·源标重要" : "") + "</td>"
          + '<td class="code">' + esc(x.source || "") + (x.score == null ? "" : " ★" + x.score + (x.cross ? "(交叉" + x.cross + ")" : "")) + "</td>"
          + "<td>" + esc((x.title || "").slice(0, o.mobile ? 40 : 200))
          + (x.chains && x.chains.length ? '<div class="code">关联：' + esc(x.chains.join("/")) + "</div>" : "") + "</td></tr>";
      });
      s += "</tbody></table>";
    }
    const skip = d.skipped || [];
    if (skip.length) {
      s += '<div class="aasec" style="font-size:12px">最近一轮没进消息面的（' + (last.skippedN || 0) + " 条，示例 " + skip.length + "）</div>";
      s += "<table class='" + cls + "'><thead><tr><th>来源</th><th>时间</th><th>关联链</th><th>快讯</th></tr></thead><tbody>";
      skip.forEach(function (x) {
        s += "<tr><td>" + esc(x.source || "") + '</td><td class="code">' + esc(when(x.ts)) + "</td>"
          + '<td class="flat">' + esc((x.chains || []).join("/") || "—") + "</td><td>" + esc((x.title || "").slice(0, o.mobile ? 40 : 200)) + "</td></tr>";
      });
      s += "</tbody></table>";
    }
    /* ★ 今日抓到（★ 目标 1）：光看"命中了什么"会让人以为一天只有几条 —— 这里把**抓到的原文标题**
     *   摆出来，用户才知道"今天是真没什么，还是抓取坏了"，也才看得见这层数据到底有多少。 */
    const feed = d.feed || [];
    if (feed.length) {
      s += '<div class="aasec" style="font-size:12px">今天自动抓到（' + feed.length + " / 共 " + (d.feedN || 0) + " 条，未命中池内标的的不进消息面）</div>";
      s += "<table class='" + cls + "'><tbody>";
      feed.forEach(function (x) {
        /* 外链只给 http(s)（`javascript:` 之类一律不落成链接）；外部文本一律转义 */
        const href = /^https?:\/\//.test(String(x.url || "")) ? String(x.url) : "";
        const t = esc((x.title || "").slice(0, o.mobile ? 46 : 120));
        s += '<tr><td class="code">' + esc(when(x.ts)) + "</td><td>" + esc(x.source || "") + "</td><td>"
          + (href ? '<a href="' + esc(href) + '" target="_blank" rel="noopener noreferrer">' + t + "</a>" : t)
          + (x.important ? ' <span class="up">源标重要</span>' : "") + "</td></tr>";
      });
      s += "</tbody></table>";
    }
    s += '<div class="' + sub + '">' + esc(d.discipline || "") + "</div>";
    return s;
  }

  /* ==========================================================================
   * 「🎯 参考选股连榜」：分类 → 按钮选择 → 榜单（纯函数 + 一处状态）
   * ========================================================================*/
  /* 两条分类轴（按钮行按这个顺序渲染）。`label` 同时是行标题与「全部」按钮的前缀。 */
  const CAT_AXES = [
    { key: "kind", label: "内容类型", all: "全部类型" },
    { key: "sentiment", label: "方向", all: "全部方向" }
  ];
  const SENT_TXT = { bull: "偏多", bear: "偏空", neutral: "中性" };
  const DISCIPLINE = "消息面 E0：连榜只按「提及条数 / 连续提及天数」排——它是**提及记录**，不是买点，也不进记分卡、不改榜。";

  /** 分类轴的值 → 中文（kind 走 `KIND_TXT`，未知值原样显示；sentiment 未知值也原样显示）。 */
  function catTxt(axis, v) {
    return axis === "kind" ? kindTxt(v) : (SENT_TXT[v] || String(v == null ? "" : v));
  }
  /** 条目是否落在当前分类里（空值 = 该轴不筛选）。未知筛选值**放行**（`sigPass` 同一道理）。 */
  function inCat(x, cat) {
    const c = cat || {};
    if (c.kind && String((x && x.kind) || "news") !== c.kind) return false;
    if (c.sentiment && String((x && x.sentiment) || "neutral") !== c.sentiment) return false;
    return true;
  }
  /** 消息面里的日期序列（升序去重，只认 `YYYY-MM-DD`）。空/坏日期不参与 —— 绝不猜。 */
  function dayList(items) {
    const s = Object.create(null);
    (items || []).forEach(function (x) {
      const d = String((x && x.date) || "").slice(0, 10);
      if (/^\d{4}-\d{2}-\d{2}$/.test(d)) s[d] = 1;
    });
    return Object.keys(s).sort();
  }
  /** 分类按钮的计数：对**全部**条目统计（与当前筛选无关 —— 否则点一次就再也点不回来，
   *  且"某类 0 条"这个事实也会被当前筛选掩掉）。 */
  function catsOf(items) {
    const out = {};
    CAT_AXES.forEach(function (a) {
      const m = Object.create(null);
      (items || []).forEach(function (x) {
        const v = a.key === "kind" ? String((x && x.kind) || "news") : String((x && x.sentiment) || "neutral");
        m[v] = (m[v] || 0) + 1;
      });
      out[a.key] = Object.keys(m).sort().map(function (k) { return { key: k, label: catTxt(a.key, k), n: m[k] }; });
    });
    return out;
  }
  /** 连榜榜（纯函数）：按 `cat` 筛条目 → 逐票聚合 → 排序。
   *  排序：在榜 → 连榜天数 → 上榜天数 → 条数 → 代码（**全序**，同输入必同输出）。 */
  function rankOf(items, cat) {
    const list = (items || []).filter(function (x) { return x && x.code && inCat(x, cat); });
    const days = dayList(list);
    const di = Object.create(null);
    days.forEach(function (d, i) { di[d] = i; });
    const by = Object.create(null), order = [];
    list.forEach(function (x) {
      const code = String(x.code);
      let e = by[code];
      if (!e) {
        e = by[code] = { code: code, name: "", n: 0, ds: Object.create(null), kinds: Object.create(null),
          high: 0, latest: null, latestTitle: "" };
        order.push(code);
      }
      e.n++;
      if (!e.name && x.name) e.name = String(x.name);
      const d = String(x.date || "").slice(0, 10);
      if (di[d] != null) e.ds[d] = 1;
      const k = String(x.kind || "news");
      e.kinds[k] = (e.kinds[k] || 0) + 1;
      if (String(x.impact || "") === "high") e.high++;
      /* 最近提及只认**能用的日期**（与 `dayList` 同口径：日期坏掉就不参与，不拿它排序/计数） */
      if (di[d] != null && (!e.latest || d > e.latest)) { e.latest = d; e.latestTitle = String(x.title || ""); }
    });
    const rows = order.map(function (code) {
      const e = by[code];
      const ds = Object.keys(e.ds).sort();
      const last = ds.length ? ds[ds.length - 1] : null;
      let streak = 0;
      if (last != null && di[last] != null) {
        let i = di[last];
        while (i >= 0 && e.ds[days[i]]) { streak++; i--; }
      }
      return { code: code, name: e.name, n: e.n, days: ds.length, streak: streak,
        isCurrent: last != null && last === days[days.length - 1],
        kinds: Object.keys(e.kinds).sort(), high: e.high,
        latest: last, latestTitle: e.latestTitle };
    });
    rows.sort(function (a, b) {
      return (Number(b.isCurrent) - Number(a.isCurrent)) || (b.streak - a.streak) || (b.days - a.days) ||
        (b.n - a.n) || String(a.code).localeCompare(String(b.code));
    });
    return { rows: rows, days: days, n: list.length, codes: rows.length };
  }

  /* ---------- 按钮 / 榜单渲染 ---------- */
  /** 分类芯片：`data-act="newsRankPick"` + JSON 数组参数（走委托层，CSP 已禁内联 on*）。 */
  function chipHtml(axis, key, label, n, active, mobile) {
    const cls = (mobile ? "sigchip" : "chip sig flat") + (active ? " active" : "") + (n ? "" : " empty");
    return '<span class="' + cls + '" title="' + esc(label + " · " + n + " 条 · 点一次筛选，再点取消") +
      '" data-act="newsRankPick" data-arg="[&quot;' + esc(axis) + '&quot;,&quot;' + esc(key) + '&quot;]">' +
      esc(label) + " <b>" + n + "</b></span>";
  }
  /** 榜单区（纯函数）：分类按钮行 + 榜单表 + 纪律句。`board` = `/api/ai/news-board` 的响应。 */
  function rankHtml(board, st, opt) {
    const o = opt || {};
    const cls = (o.mobile ? "mtbl" : "postbl") + " longtxt";
    const sub = o.mobile ? "empty" : "fempty";
    const small = o.mobile ? "mnote" : "fnote";
    let s = '<div class="aasec"' + (o.mobile ? ' style="margin-top:10px;"' : "") + ">🎯 参考选股连榜（消息面提及 · 分类可点选）</div>";
    if (!board || !Array.isArray(board.items)) {
      return s + '<div class="' + sub + '">消息面数据读不到（/api/ai/news-board）—— 榜单算不出来</div>';
    }
    /* 只对**能上榜**的条目（有代码）统计与排名：没有代码的消息面进不了榜，让它参与计数
     * 只会让「全部 7 条」与「筛出 6 条」对不上（用户会以为漏了）。 */
    const list = board.items.filter(function (x) { return x && x.code; });
    const cats = catsOf(list), cat = st || {};
    CAT_AXES.forEach(function (a) {
      s += '<div class="' + small + '" style="margin-top:6px">' + esc(a.label) + "：</div>";
      s += '<div style="display:flex;flex-wrap:wrap;gap:6px;margin:4px 0 2px">';
      s += chipHtml(a.key, "", a.all, list.length, !cat[a.key], o.mobile);
      (cats[a.key] || []).forEach(function (c) { s += chipHtml(a.key, c.key, c.label, c.n, cat[a.key] === c.key, o.mobile); });
      s += "</div>";
    });
    const r = rankOf(list, cat);
    s += '<div class="' + small + '" style="margin-top:6px">筛出 ' + r.n + " 条 / " + r.codes + " 只"
      + "；连榜＝在**有消息的交易日**上连续被提及"
      + (r.days.length ? "（消息面覆盖 " + r.days.length + " 天：" + esc(r.days[0]) + " ~ " + esc(r.days[r.days.length - 1]) + "）" : "")
      + "</div>";
    if (!r.rows.length) {
      s += '<div class="' + sub + '">该分类下没有条目 —— 换一个分类，或等新的消息面写入（消息面只覆盖 AI/自动写入的那些日期）</div>';
    } else {
      const rowAct = x => o.mobile
        ? 'data-act="openDrawer" data-arg="[&quot;' + esc(x.code) + '&quot;]"'
        : 'data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + esc(x.code) + '&quot;]]]"';
      /* 手机是**两列**（窄屏塞 8 列实测被横向截断：类型/最近一条整片在屏幕外）——
       *  统计量折进名称下面一行小字。口径与桌面**同源**（同一份 `r.rows`），只是排版不同。 */
      if (o.mobile) s += "<table class='" + cls + "'><thead><tr><th>股票 / 提及</th><th>最近一条</th></tr></thead><tbody>";
      else s += "<table class='" + cls + "'><thead><tr><th>#</th><th>股票</th><th>连榜</th><th>上榜天数</th><th>条数</th><th>最近提及</th><th>类型</th><th>最近一条</th></tr></thead><tbody>";
      const rowLimit = (st && st.limit != null) ? st.limit : (o.mobile ? 20 : 50);
      r.rows.slice(0, rowLimit).forEach(function (x, i) {
        const act = rowAct(x);
        /* 「在榜/已断」**不着色**：`up`/`down` 在本页是涨跌方向的意思，用红绿标连榜等于
         *  给它加了一层"好/坏"的方向暗示 —— 而它只是一条提及记录（E0）。靠加粗 + 文字区分。 */
        const streakTxt = x.streak + (x.isCurrent ? " 天（在榜）" : " 天（已断）");
        const kindTxt2 = esc(x.kinds.map(function (k) { return kindTxt(k); }).join("/")) + (x.high ? "｜重要 " + x.high : "");
        if (o.mobile) {
          /* ⚠ 小字必须显式 `white-space:normal`：`.mtbl.longtxt` 只放开**末列**折行、其余列 nowrap，
           *  不放开时长统计量那一格会把自己撑到整屏宽，把「最近一条」挤成一列一个字（实测截图确认）。 */
          s += "<tr " + act + ' style="cursor:pointer"><td><b>' + esc(x.name || "") + '</b><span class="code">' + esc(x.code) + "</span>"
            + '<div class="code" style="white-space:normal;overflow-wrap:anywhere">连榜 ' + streakTxt + " · 上榜 " + x.days + " 天 · " + x.n + " 条 · " + esc(x.latest || "—") + " · " + kindTxt2 + "</div></td>"
            + "<td>" + esc(String(x.latestTitle || "").slice(0, 40)) + "</td></tr>";
        } else {
          s += "<tr " + act + ' style="cursor:pointer"><td class="code">' + (i + 1) + "</td>"
            + "<td><b>" + esc(x.name || "") + '</b><span class="code">' + esc(x.code) + "</span></td>"
            + '<td class="flat"><b>' + streakTxt + "</b></td>"
            + '<td class="num">' + x.days + "</td><td class=\"num\">" + x.n + "</td>"
            + '<td class="code">' + esc(x.latest || "—") + "</td>"
            + '<td class="flat">' + kindTxt2 + "</td>"
            + "<td>" + esc(String(x.latestTitle || "").slice(0, 120)) + "</td></tr>";
        }
      });
      s += "</tbody></table>";
      if (r.rows.length > rowLimit) {
        s += '<div class="' + small + '" style="margin-top:4px">只显示前 ' + rowLimit + " 只（共 " + r.rows.length + " 只）"
          + ' <a href="#" data-act="newsRankShowAll" data-arg="[]" style="color:#58a6ff;text-decoration:underline;">显示全部</a></div>';
      }
    }
    s += '<div class="' + sub + '">' + esc(DISCIPLINE) + "</div>";
    return s;
  }

  /* ---------- 状态与按钮选择（就地重绘，不重新取数） ---------- */
  let rankBoard = null, rankMobile = false, rankState = { kind: "", sentiment: "", limit: 50 };
  /** 把榜单区包成可重绘的一块：`state` 每次打开重置为「全部」（换个弹窗不该继承上次的筛选）。 */
  function rankSection(board, opt) {
    rankBoard = board || null;
    rankMobile = !!(opt && opt.mobile);
    rankState = { kind: "", sentiment: "", limit: opt && opt.mobile ? 20 : 50 };
    return '<div id="newsRankWrap">' + rankHtml(rankBoard, rankState, { mobile: rankMobile }) + "</div>";
  }
  /** 按钮选择：点一次筛选、再点同一个取消；`axis` 不认识 ⇒ 什么也不做（不猜）。
   *  只重绘 `#newsRankWrap`（按钮的选中态与榜单一起重绘），不动弹窗里的其它内容。 */
  function rankPick(axis, value) {
    if (axis !== "kind" && axis !== "sentiment") return;
    const v = String(value == null ? "" : value);
    rankState[axis] = (rankState[axis] === v) ? "" : v;
    const el = (typeof document !== "undefined") ? document.getElementById("newsRankWrap") : null;
    if (el) el.innerHTML = rankHtml(rankBoard, rankState, { mobile: rankMobile });
  }

  /** 显示全部：把 limit 设为 Infinity 并重绘榜单区。 */
  function rankShowAll() {
    rankState.limit = Infinity;
    const el = (typeof document !== "undefined") ? document.getElementById("newsRankWrap") : null;
    if (el) el.innerHTML = rankHtml(rankBoard, rankState, { mobile: rankMobile });
  }

  /** 取数（读不出来给 null，由渲染层说清是"哪一份没读到"）。 */
  function fetchJson(url) {
    return fetch(url, { credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .catch(function () { return null; });
  }

  /** 取数 + 渲染：把这两块**追加**到 `id` 对应的容器尾部（容器不在/取不到都静默收场 ——
   *  它们是消息面弹窗的**补充**，绝不能因为台账读不到就把已经渲染好的消息面明细拖没）。
   *  `opt.board` 已给（两页调它时手里就有 `/api/ai/news-board` 的响应）⇒ 不重复取数；
   *  没给才自己取一次（本模块自包含，别的调用方不必先取 board）。 */
  function attach(id, opt) {
    const o = opt || {};
    const box = (typeof document !== "undefined") ? document.getElementById(id) : null;
    if (!box) return Promise.resolve(false);
    return Promise.all([fetchJson("/api/ai/news-feed"), o.board ? Promise.resolve(o.board) : fetchJson("/api/ai/news-board")])
      .then(function (res) {
        const el = document.getElementById(id);
        if (!el) return false;
        el.insertAdjacentHTML("beforeend", rankSection(res[1], o) + render(res[0], o));
        return true;
      })
      .catch(function () { return false; });
  }

  const api = { render: render, attach: attach, when: when, impactTxt: impactTxt, kindTxt: kindTxt, esc: esc,
    CAT_AXES: CAT_AXES, SENT_TXT: SENT_TXT, DISCIPLINE: DISCIPLINE,
    dayList: dayList, catsOf: catsOf, rankOf: rankOf, inCat: inCat, catTxt: catTxt,
    chipHtml: chipHtml, rankHtml: rankHtml, rankSection: rankSection, rankPick: rankPick };
  if (typeof window !== "undefined") { window.NewsFeedView = api; window.newsRankPick = rankPick; window.newsRankShowAll = rankShowAll; }
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
