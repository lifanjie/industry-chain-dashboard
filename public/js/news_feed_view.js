/* =============================================================================
 * news_feed_view.js — 消息面「🛰 自动抓取」面板（★ N376，桌面与手机**唯一实现**）
 *
 * 为什么抽成一份：这块要在桌面「📰 消息面」弹窗与手机同名弹窗里都出现，而两边的渲染
 * 习惯不同（桌面拼 `<table class="postbl">`、手机拼 `<table class="mtbl">`）。各写一份的
 * 代价不是多几行字，而是**判据分叉**：卡片口径、"为什么没进"的措辞、失败态都会慢慢不一样。
 *
 * 数据源：`GET /api/ai/news-feed`（`news_feed.feedPayload`，轻量只读：只读台账，
 * 不抓网络、不装选股上下文）。渲染是**纯字符串**（返回 HTML，不做任何 DOM 操作）——
 * 于是它可以被任何页面按自己的容器插进去，也方便测试直接对字符串断言。
 *
 * ⚠ 纪律：消息面是 **E0 并列层**（未回测）——本模块只把"抓到了什么、为什么没进"摆出来，
 * 不给任何"看多/看空/建议"结论（文案里也不出现那几个词）。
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
    const hits = d.hits || [];
    s += '<div class="aasec" style="font-size:12px">命中明细（最近 ' + hits.length + "/" + (d.hitsN || 0) + " 条）</div>";
    if (!hits.length) s += '<div class="' + sub + '">还没有命中池内标的的快讯 —— 自动抓取只留「点到具体股票」的条目（宏观快讯不算）</div>';
    else {
      s += "<table class='" + cls + "'><thead><tr><th>股票</th><th>时间</th><th>档</th><th>快讯</th></tr></thead><tbody>";
      hits.slice(0, o.mobile ? 15 : 50).forEach(function (x) {
        /* 桌面走弹窗→图表（@seq），手机走抽屉（openDrawer）——两端各自的既有接线，这里只给 data-act */
        const act = o.mobile
          ? 'data-act="openDrawer" data-arg="[&quot;' + esc(String(x.code || "")) + '&quot;]"'
          : 'data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + esc(String(x.code || "")) + '&quot;]]]"';
        s += "<tr " + act + ' style="cursor:pointer"><td><b>' + esc(x.name || "") + '</b><span class="code">' + esc(String(x.code || "")) + "</span></td>"
          + '<td class="code">' + esc(when(x.ts)) + "</td>"
          + '<td class="' + (x.impact === "high" ? "down" : "flat") + '">' + impactTxt(x.impact) + (x.important ? "·源标重要" : "") + "</td>"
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

  /** 取数 + 渲染：把这一段**追加**到 `id` 对应的容器尾部（容器不在/取不到都静默收场 ——
   *  它是消息面弹窗的**补充**，绝不能因为台账读不到就把已经渲染好的消息面明细拖没）。 */
  function attach(id, opt) {
    const box = (typeof document !== "undefined") ? document.getElementById(id) : null;
    if (!box) return Promise.resolve(false);
    return fetch("/api/ai/news-feed", { credentials: "same-origin" })
      .then(function (r) { return r.ok ? r.json() : null; })
      .then(function (d) {
        const el = document.getElementById(id);
        if (!el) return false;
        el.insertAdjacentHTML("beforeend", render(d, opt));
        return true;
      })
      .catch(function () { return false; });
  }

  const api = { render: render, attach: attach, when: when, impactTxt: impactTxt, kindTxt: kindTxt, esc: esc };
  if (typeof window !== "undefined") window.NewsFeedView = api;
  if (typeof module !== "undefined" && module.exports) module.exports = api;
})();
