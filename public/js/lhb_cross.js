/* =============================================================================
 * lhb_cross.js — 龙虎榜页「今日交叉」面板 + 页尾「口径与证据」（2026-11-08 新增，2026-11-13 拆分）
 *
 * 分工：
 *   · `render()` 只写**今天能用的**：同日交叉（上榜/涨停/炸板/机构净买）· 上榜原因芯片；
 *   · `factsHtml()` 写**研究证据**（H6/H7、intentLhbCross 覆盖、H10）到页尾 `#factsBox`，
 *     由 `render()` 末尾顺带写入 —— 这样 `lhb_app.js`（行数已到棘轮上限）不需要多一行接线。
 *   · 不做预测：H6/H7/H10 未过预注册 ⇒ 一律标「未验证 / 样本不足」，不写成次日概率。
 *   · 不取数、不写 localStorage；`lhb_app.js` 把 S.data / analysis 传进来。
 * ==========================================================================*/
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]; }); }
  function num(v) { return typeof v === "number" && isFinite(v) ? v : null; }
  function yi(v) { var n = num(v); if (n == null) return "—"; var s = (n / 1e8).toFixed(2); return s === "-0.00" ? "0.00" : s; }
  function pct(v) { var n = num(v); return n == null ? "—" : (n * 100).toFixed(1) + "%"; }
  function pp(v) { var n = num(v); return n == null ? "—" : (n > 0 ? "+" : "") + (n * 100).toFixed(1) + "pp"; }
  function tag(kind, text, title) { return "<span class='tag " + kind + "'" + (title ? " title='" + esc(title) + "'" : "") + ">" + esc(text) + "</span>"; }

  var ST = { passed: "已验证", failed: "未验证", insufficient: "样本不足" };
  function statusTag(st) {
    if (st === "passed") return tag("verified", "已验证", "留出段通过预注册判据");
    if (st === "failed") return tag("unverified", "未验证", "留出段未通过预注册判据；只作描述");
    return tag("unverified", "样本不足");
  }
  function card(b, label, sub) { return "<div class='mcard'><b>" + b + "</b><span class='ml'>" + label + "</span><span class='mp'>" + sub + "</span></div>"; }

  function counts(lhbRows, ztRows, zbRows) {
    var zt = {}, zb = {}, lhb = {};
    ztRows.forEach(function (r) { zt[r.code] = 1; });
    zbRows.forEach(function (r) { zb[r.code] = 1; });
    lhbRows.forEach(function (r) { lhb[r.code] = 1; });
    var onZt = 0, onZb = 0, org = 0, orgZt = 0, net = 0, netZt = 0;
    lhbRows.forEach(function (r) {
      if (zt[r.code]) onZt++; else if (zb[r.code]) onZb++;
      if (num(r.orgNet) != null) { org++; if (num(r.orgNet) > 0) { if (zt[r.code]) orgZt++; } }
      if (num(r.net) != null && num(r.net) > 0) { net++; if (zt[r.code]) netZt++; }
    });
    return { n: lhbRows.length, onZt: onZt, onZb: onZb, org: org, orgZt: orgZt, net: net, netZt: netZt };
  }

  /* ---------------- 研究证据（页尾折叠区；与"今天看什么"分开） ---------------- */
  function factsHtml(a, lhbRows, sameDay) {
    var out = [], note = [];
    var ev = a && a.eval;
    var le = ev && ev.lhbEval;
    if (le) {
      var h6 = le.h6 || "insufficient", h7 = le.h7 || "insufficient";
      var h6s = (le.h6n && le.h6n.pos != null) ? ("机构买 n=" + le.h6n.pos + " / 机构非买 n=" + le.h6n.nonpos + " · 差 " + pp(le.h6diff)) : "样本不足";
      var h7s = (le.h7n != null) ? ("hold n=" + le.h7n + " · Brier 改善 " + pct(le.h7imp) + " · ECE " + pp(le.h7ece)) : "样本不足";
      out.push("<div class='mcard wide'><b>H6 " + esc(ST[h6] || "样本不足") + " · H7 " + esc(ST[h7] || "样本不足") +
        "</b><span class='ml'>龙虎榜确认 / 次日校准概率（历史证据）</span><span class='mp'>H6：" + esc(h6s) + "；H7：" + esc(h7s) +
        "。H6 覆盖 " + pct(le.h6cov) + "。未过预注册 ⇒ <b>不是次日概率</b></span></div>");
      note.push("H6 " + (ST[h6] || "样本不足") + " · H7 " + (ST[h7] || "样本不足"));
    }
    var ic = a && a.intentLhbCross;
    if (ic) {
      var cov = ic.daysWithLhb + "/" + ic.totalDays;
      if (ic.daysWithLhb < 30) {
        out.push("<div class='mcard wide'><b>覆盖 " + esc(cov) + " 天</b><span class='ml'>T字板意图 × 机构买卖</span><span class='mp'>存档不足 30 天，<b>不展示分组率</b>（n=0/2/3 的率会是噪音）；等 data/lhb/ 逐日积累</span></div>");
        note.push("意图×机构覆盖 " + cov + " 天");
      } else {
        var hl = ic.highlight || {};
        out.push("<div class='mcard wide'><b>被动+机构买 " + pct(hl.passiveOrgBuy && hl.passiveOrgBuy.rate) + " vs 主动+机构卖 " + pct(hl.activeOrgSell && hl.activeOrgSell.rate) +
          "</b><span class='ml'>T字板意图 × 机构买卖（" + esc(cov) + " 天）</span><span class='mp'>差 " + pp(hl.diff) + " · 只描述、不参与概率</span></div>");
        note.push("意图×机构 " + cov + " 天");
      }
    }
    var ce = ev && ev.crossEval;
    if (ce) {
      out.push("<div class='mcard wide'><b>H10 " + statusTag(ce.status) + "</b><span class='ml'>机构净买 → 次日涨停（历史证据）</span><span class='mp'>" +
        "窗口 " + esc((ce.window && ce.window.from) || "—") + " ~ " + esc((ce.window && ce.window.to) || "—") + " · " + (ce.window && ce.window.days || "—") + " 天 · " + (ce.data && ce.data.events || "—") + " 事件；" +
        "分层差 " + pp(ce.diff && ce.diff.diff) + "（n=" + (ce.diff && ce.diff.n1) + "/" + (ce.diff && ce.diff.n0) + "）· Brier 改善 " + pct(ce.prob && ce.prob.improvement) + " · ECE " + pp(ce.prob && ce.prob.ece) +
        (ce.failed && ce.failed.length ? " · 未过：" + esc(ce.failed.join("、")) : "") + "；<b>未过线 ⇒ 不作次日概率</b></span></div>");
      note.push("H10 " + (ST[ce.status] || "样本不足"));
    } else {
      out.push("<div class='mcard wide'><b>H10 未运行</b><span class='ml'>龙虎榜 × 涨停板关联研究</span><span class='mp'>跑 <code>node tools/lhb_cross_study.js --eval --apply</code> 后这里显示结果；未运行时不猜</span></div>");
      note.push("H10 未运行");
    }
    /* 口径兜底：把「这些数字是什么 / 不是什么」写在同一块里，不靠读者翻页脚 */
    out.push("<div class='mcard wide'><b>口径</b><span class='ml'>净买 = 买入 − 卖出（含游资/其他席位）；机构净买单列</span><span class='mp'>" +
      "同日交叉只在榜单与涨停池同一天时成立" + (sameDay ? "（今天成立）" : "（今天不成立：榜单滞后）") +
      "；研究项未过预注册 ⇒ 只作描述，不是概率、不是买卖建议。</span></div>");
    return { html: out.join(""), note: note.join(" · ") + (note.length ? " ⇒ 均不是次日概率" : "") };
  }
  function fillFacts(a, lhbRows, sameDay) {
    var box = $("factsBox"), none = $("factsNote");
    var f = factsHtml(a, lhbRows, sameDay);
    if (box) box.innerHTML = f.html;
    if (none) none.textContent = f.note;
  }

  function render(data, opt) {
    var box = $("crossBox"), note = $("crossNote");
    if (!box) return;
    var d = data || {}, lhb = d.lhb || {};
    var ztRows = (d.zt && d.zt.rows) || [], zbRows = (d.zb && d.zb.rows) || [], lhbRows = lhb.rows || [];
    var a = (opt && opt.analysis) || d.analysis || null;
    var sameDay = !!lhb.sameDay;
    var out = [];

    if (!lhbRows.length) {
      box.innerHTML = "<div class='empty'>没有龙虎榜数据（可能未到发布日）。</div>";
      if (note) note.textContent = "";
      fillFacts(a, lhbRows, false);
      syncChips(false, (opt && opt.flt) || "");
      return;
    }

    var c = sameDay ? counts(lhbRows, ztRows, zbRows) : { n: lhbRows.length };
    if (sameDay) {
      out.push("<div class='mcard wide'><b>" + c.n + "</b><span class='ml'>同日上榜</span><span class='mp'>其中涨停 <b class='up'>" + c.onZt + "</b> · 炸板 <b class='down'>" + c.onZb + "</b> · 非涨停 " + (c.n - c.onZt - c.onZb) + "</span></div>");
      out.push(card(c.orgZt + " / " + c.org, "机构净买股中涨停", "机构数据 " + c.org + " 只；机构净买>0 的 " + c.orgZt + " 只当日涨停"));
      out.push(card(c.netZt + " / " + c.net, "净买股中涨停", "净买>0 的 " + c.net + " 只；含游资/其他席位"));
    } else {
      out.push("<div class='mcard wide'><b>滞后</b><span class='ml'>榜单日 ≠ 数据日</span><span class='mp'>不做同日交叉标记（不拿昨天的榜单去标今天的涨停）；历史证据见页尾「口径与证据」</span></div>");
    }

    box.innerHTML = out.join("");
    var rb = document.createElement("div");
    rb.className = "mcard wide";
    rb.innerHTML = "<span class='ml'>上榜原因（点击按原因筛选；再点一次同一原因即取消）</span><div id='crossReason' class='crossreason'></div>";
    box.appendChild(rb);
    if (note) note.textContent = (sameDay ? "同日交叉只作描述" : "榜单滞后，不做交叉标记") + " · 研究证据已移到页尾折叠区";
    fillFacts(a, lhbRows, sameDay);
    syncChips(sameDay, (opt && opt.flt) || "");
    bindReasons(lhbRows);
  }

  /* 上榜原因下钻：点击写入搜索框（复用既有搜索；再点同一条由搜索清空处理） */
  function bindReasons(rows) {
    var box = $("crossReason");
    if (!box) return;
    var cnt = {};
    rows.forEach(function (r) { (r.reasons || []).forEach(function (x) { if (x) cnt[x] = (cnt[x] || 0) + 1; }); });
    var top = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; }).slice(0, 6);
    box.innerHTML = top.length ? "<span class='sub'>按上榜原因筛选：</span>" + top.map(function (x) {
      return "<button class='chip sm' type='button' data-reason='" + esc(x) + "' title='" + esc(x) + "（" + cnt[x] + " 只）'>" + esc(x.length > 12 ? x.slice(0, 12) + "…" : x) + " (" + cnt[x] + ")</button>";
    }).join("") : "";
    /* 选中态：与搜索框当前值一致的那枚高亮（否则用户不知道"现在按哪条原因筛的"） */
    var q = $("q");
    Array.prototype.forEach.call(box.querySelectorAll("[data-reason]"), function (b) {
      b.classList.toggle("on", !!(q && q.value && q.value === b.getAttribute("data-reason")));
    });
  }

  function syncChips(sameDay, flt) {
    [["crossZt", "同日涨停"], ["crossZb", "同日炸板"]].forEach(function (p) {
      var el = $(p[0]); if (!el) return;
      el.disabled = !sameDay;
      el.classList.toggle("on", !!sameDay && flt === p[0]);
      el.title = sameDay ? ("只看同时" + (p[1] === "同日涨停" ? "涨停" : "炸板") + "的上榜股") : "榜单与数据日不同，不做交叉标记（禁用）";
    });
  }

  function mount(onFilter) {
    var box = $("crossBox");
    if (box) {
      box.addEventListener("click", function (e) {
        var btn = e.target && e.target.closest ? e.target.closest("[data-reason]") : null;
        if (!btn) return;
        var q = $("q");
        if (q) {
          q.value = btn.getAttribute("data-reason") || "";
          q.dispatchEvent(new Event("input", { bubbles: true }));
        }
      });
    }
    [["crossZt", "crossZt"], ["crossZb", "crossZb"]].forEach(function (p) {
      var el = $(p[0]); if (!el) return;
      el.addEventListener("click", function () { if (!el.disabled && typeof onFilter === "function") onFilter(p[1]); });
    });
  }

  function filter(rows, flt, cross) {
    if (!flt || !cross) return rows;
    if (flt === "crossZt") return rows.filter(function (r) { return cross.zt && cross.zt[r.code]; });
    if (flt === "crossZb") return rows.filter(function (r) { return cross.zb && cross.zb[r.code]; });
    return rows;
  }

  window.LhbCross = { render: render, filter: filter, mount: mount, counts: counts, factsHtml: factsHtml };
})();
