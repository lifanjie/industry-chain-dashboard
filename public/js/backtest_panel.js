/* =============================================================================
 * backtest_panel.js — 「🧪 信号体检（历史回放）」面板（模型 / 渲染 / 交互 / 懒加载；桌面与手机共用）
 *
 * 为什么单独成文件（2026-11-12，用户点名「从信息架构、UI 设计、功能实用性角度优化」）：
 *   旧实现是 `dashboard_app.js` 里的 86 行：一张表把 6 类信号平铺，**4 类恒为"无样本"**
 *   （且不写原因），每格塞「均值/胜率/超额/样本」四个数，结论只取最短前瞻那一档，
 *   `median`/`mae`/逐档 verdict 包里有、界面不显示，手机端根本没有入口。
 *   本轮 IA = **数据时点条 → 结论条 → 4 KPI → 期限芯片 → 可测规则表（按该期超额排序）→
 *   详情原位展开 → 未参与（折叠）→ 口径与局限（折叠）**；两页同一份渲染。
 *
 * 数据：`backtest_data.js`（`backtest_core.js --export` 生成；收盘链每日刷新；约 4KB，按需加载）。
 * 规则唯一实现仍是 `signals_core.js`（本文件**不重算任何信号**，只做模型/呈现/交互）。
 * ⚠ 口径：结论 = 样本≥门槛 ∧ 均值>0 ∧ 胜率≥55%（**看绝对收益**）；超额只表示相对基准强弱
 *   ⇒ 会出现「超额为正、结论仍是未见优势」，界面必须同时说清这两件事（D8）。
 *
 * 对外（浏览器）：window.BacktestPanel / loadBacktest / renderBacktestModal / backtestHtml /
 *   openBacktestM / btAct。对外（Node 测试）：module.exports 的纯函数（不触 DOM）。
 * ==========================================================================*/
"use strict";
(function () {
  /* ==================== ① 状态 ==================== */
  const BT_UI = { horizon: null, open: "", hostId: "btBody", mobile: false, err: "", loading: false };
  let btData = null, btSignalsRef = null, btWaiters = [];

  function btSG() {
    if (btSignalsRef) return btSignalsRef;
    if (typeof window !== "undefined" && window.Signals) return window.Signals;
    return (typeof Signals !== "undefined") ? Signals : null;
  }
  function btEsc(v) {
    return String(v == null ? "" : v).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  const num = v => (typeof v === "number" && isFinite(v)) ? v : null;
  const pct = (v, plus) => { const n = num(v); return n == null ? "—" : ((plus && n > 0 ? "+" : "") + n.toFixed(2) + "%"); };
  const cls = v => { const n = num(v); return n == null ? "flat" : (n > 0.0001 ? "up" : (n < -0.0001 ? "down" : "flat")); };
  const yiNum = n => (n == null ? "—" : (n >= 10000 ? (n / 10000).toFixed(2) + " 万" : String(n)));

  /* ==================== ② 模型（纯函数） ==================== */
  function bMeta(B) { return (B && B.meta) || {}; }
  function bHorizons(B) { const m = bMeta(B); return (m.horizons || []).map(String); }
  function bGen(B) { return String(bMeta(B).gen || "").slice(0, 16).replace("T", " "); }
  function bBarsLast(B) { const m = bMeta(B); return (m.bars && m.bars.last) || m.barsLast || null; }
  function bSource(B) { const m = bMeta(B); return (m.bars && m.bars.source) || null; }
  function bBarsN(B) { const m = bMeta(B); return num(m.bars && m.bars.n) || null; }
  function bBarsNote(B) { const m = bMeta(B); return (m.bars && m.bars.note) || ""; }

  function bOrder(B) {
    const sg = btSG();
    if (sg && Array.isArray(sg.ORDER) && sg.ORDER.length) return sg.ORDER.filter(k => B.signals && B.signals[k]);
    return Object.keys((B && B.signals) || {});
  }
  function bTip(key) {
    const sg = btSG();
    const t = sg && sg.TYPES ? sg.TYPES[key] : null;
    return (t && t.tip) || "";
  }

  /** 一类信号在本窗口的可测状态：ok（至少一档有样本）/ no-forward（触发过但留不出前瞻）/ no-fire。 */
  function stageOf(row, HS) {
    const hs = (HS || []).length ? HS : Object.keys((row && row.horizons) || {});
    if (hs.some(h => num(row.horizons && row.horizons[h] && row.horizons[h].n) > 0)) return "ok";
    return (num(row && row.firings) > 0) ? "no-forward" : "no-fire";
  }
  /** 不可测的原因：能说清就逐类说清，绝不写"无样本"了事。 */
  function stageReason(row, HS, maxH) {
    const st = stageOf(row, HS);
    if (st === "ok") return "";
    if (row && row.note) return String(row.note);
    if (st === "no-forward") return "触发过 " + (num(row.firings) || 0) + " 次，但都落在最近 " + (maxH || 20) + " 个交易日内 ⇒ 还留不出前瞻收益";
    return "本窗口未触发（是「没出现」，不是「今天没有」）";
  }

  /** 行模型：把包摊成可排序/可比的行，并按选中期限的超额降序（无样本的排最后）。 */
  function rows(B, horizon) {
    const HS = bHorizons(B);
    const hk = HS.indexOf(String(horizon)) >= 0 ? String(horizon) : HS[0];
    const minSample = num(bMeta(B).minSample) || 20;
    const out = bOrder(B).map(k => {
      const s = B.signals[k] || {};
      const cells = {};
      HS.forEach(h => { cells[h] = (s.horizons || {})[h] || {}; });
      const stage = stageOf(s, HS);
      const c = cells[hk] || {};
      return {
        key: k, label: s.label || k, note: s.note || "", firings: num(s.firings) || 0,
        cells: cells, stage: stage, hk: hk, minSample: minSample,
        verdict: c.verdict || "—", verdictCls: (c.verdict === "有效" ? "up" : (c.verdict === "未见优势" ? "down" : "warnc")),
        excess: num(c.excess), mean: num(c.mean), median: num(c.median), win: num(c.win), mae: num(c.mae), n: num(c.n) || 0
      };
    });
    const rank = r => (r.stage === "ok" ? 0 : 1);
    out.sort((a, b) => rank(a) - rank(b) || ((b.excess == null ? -1e9 : b.excess) - (a.excess == null ? -1e9 : a.excess)));
    return { hk: hk, HS: HS, rows: out, ok: out.filter(r => r.stage === "ok"), rest: out.filter(r => r.stage !== "ok") };
  }

  function summary(B, horizon) {
    const M = rows(B, horizon), m = bMeta(B), base = (m.baseline || {})[M.hk] || {};
    const maxH = Math.max.apply(null, M.HS.map(Number).concat([0]));
    const best = M.ok.slice().sort((a, b) => (b.excess == null ? -1e9 : b.excess) - (a.excess == null ? -1e9 : a.excess))[0] || null;
    const worst = M.ok.slice().sort((a, b) => (a.excess == null ? 1e9 : a.excess) - (b.excess == null ? 1e9 : b.excess))[0] || null;
    const eff = M.ok.filter(r => r.verdict === "有效");
    return {
      hk: M.hk, HS: M.HS, total: M.rows.length, testable: M.ok.length, ok: M.ok, rest: M.rest, rows: M.rows,
      best: best, worst: worst, effective: eff, maxH: maxH,
      allNegative: M.ok.length > 0 && M.ok.every(r => num(r.mean) == null || r.mean <= 0),
      window: num(m.window) || 0, stocks: num(m.stocks) || 0, minSample: num(m.minSample) || 20,
      winThreshold: num(m.winThreshold), gen: bGen(B), barsLast: bBarsLast(B), source: bSource(B), barsN: bBarsN(B), barsNote: bBarsNote(B),
      baseline: { n: num(base.n) || 0, mean: num(base.mean), median: num(base.median), win: num(base.win) }
    };
  }

  /* ==================== ③ 渲染 ==================== */
  function timeHtml(B, S) {
    const srcTxt = S.source === "long" ? ("日线 <b>" + (S.barsN || "?") + "</b> 根（长历史）")
      : S.source === "short" ? ("日线 <b>" + (S.barsN || "?") + "</b> 根（短历史）")
        : "日线源<b>未记录</b>（旧包）";
    let h = '<div class="bttime">回放 <b>' + S.window + "</b> 个交易日" +
      (S.barsLast ? "（截至 <b>" + btEsc(S.barsLast) + "</b>）" : "") +
      " · 标的 <b>" + S.stocks + "</b> 只 · 前瞻 <b>" + S.HS.join("/") + "</b> 日 · 样本门槛 <b>" + S.minSample + "</b> · " +
      srcTxt + (S.gen ? " · 生成 <b>" + btEsc(S.gen) + "</b>" : "") + "</div>";
    if (S.source === "short" || S.barsNote) {
      h += '<div class="btwarn">⚠ ' + btEsc(S.barsNote || "短历史回退：只用 61 根日线") +
        " ⇒ 左侧两类（低位观察/低位转折）只能触发、测不出前瞻。装好长历史并重跑 <code>node src/core/backtest_core.js --export</code> 即可恢复。</div>";
    }
    return h;
  }

  function leadHtml(B, S) {
    if (!S.testable) {
      return '<div class="btlead"><div class="btlead-main">本窗口 <b>0</b> 类可测 —— 见下方「未参与」的原因</div></div>';
    }
    const b = S.best, w = S.worst;
    let main = "<b>" + S.testable + " / " + S.total + "</b> 类可测；";
    if (b) main += "「" + btEsc(b.label) + "」<b class=\"" + cls(b.excess) + "\">" + pct(b.excess, true) + "</b> 的 " + S.hk + " 日超额最好";
    if (w && b && w.key !== b.key) main += "，「" + btEsc(w.label) + "」<b class=\"" + cls(w.excess) + "\">" + pct(w.excess, true) + "</b> 最差";
    let sub;
    if (S.effective.length) sub = "达到「有效」的有 <b>" + S.effective.length + "</b> 类：" + S.effective.map(r => btEsc(r.label)).join(" / ");
    else if (S.allNegative) sub = "没有一条达到「有效」（判据：样本≥" + S.minSample + " ∧ 均值>0 ∧ 胜率≥55%）；" +
      S.testable + " 类可测规则的绝对收益<b>均为负</b> ⇒ 本窗口全部「未见优势」";
    else sub = "没有一条达到「有效」（判据：样本≥" + S.minSample + " ∧ 均值>0 ∧ 胜率≥55%）";
    return '<div class="btlead"><div class="btlead-main">' + main + "</div>" +
      '<div class="btlead-sub">' + sub + "</div>" +
      '<div class="btlead-note">⚠ 跑赢基准 ≠ 赚钱：结论看<b>绝对收益</b>，超额只表示相对同期基准（全部股票-日）的强弱</div></div>';
  }

  function btKpiHtml(B, S) {
    const base = S.baseline;
    const withMae = S.ok.filter(r => r.mae != null).slice().sort((a, b) => a.mae - b.mae)[0];
    const card = (k, v, vcls, sub) => '<div class="poscard"><div class="k">' + k + '</div><div class="v ' + (vcls || "") + '">' + v +
      "</div>" + (sub ? '<div class="code">' + sub + "</div>" : "") + "</div>";
    return '<div class="possum btkpi">' +
      card("可测规则", S.testable + " <small>/ " + S.total + "</small>", "", S.total - S.testable + " 类未参与（见下）") +
      card("回放窗口", S.window + " 日", "", (S.barsLast ? "截至 " + btEsc(S.barsLast) : "") + (S.source === "long" ? " · 长历史" : "")) +
      card("同期基准（" + S.hk + " 日）", pct(base.mean, true), cls(base.mean),
        "胜率 " + (base.win == null ? "—" : base.win.toFixed(1) + "%") + " · 中位 " + pct(base.median, true) + " · n=" + base.n) +
      card("平均最大浮亏（" + S.hk + " 日）", withMae ? pct(withMae.mae, true) : "—", withMae ? "down" : "",
        withMae ? btEsc(withMae.label) + " 最深" : "无样本") +
      "</div>";
  }

  /* data-arg 一律 `JSON.stringify(...)` 再 esc：手写 `[&quot;…&quot;]` 太容易拼错（本仓踩过：
   *  字面量单引号让委托层 JSON.parse 失败 ⇒ 整串被当成一个字符串参数，静默错参）。 */
  function argAttr(arr) { return ' data-arg="' + btEsc(JSON.stringify(arr)) + '"'; }

  function btChipsHtml(B, S) {
    let h = '<div class="btbar"><span class="btlab">按期限看</span>';
    S.HS.forEach(hk => {
      h += '<button class="btchip' + (hk === S.hk ? " active" : "") + '" data-act="btAct"' + argAttr(["horizon", hk]) +
        ' title="按 ' + hk + ' 日超额排序，并显示该期限的结论">' + hk + " 日</button>";
    });
    h += '<span class="btspacer"></span><button class="btbtn" data-act="btAct"' + argAttr(["csv"]) +
      ' title="导出全部规则×全部期限（不只是本页）">⬇ 导出 CSV</button></div>';
    return h;
  }

  function btTableHtml(B, S) {
    if (!S.ok.length) return '<div class="fempty">本窗口没有可测规则（见下方「未参与」的原因）。</div>';
    let h = '<table class="postbl bttbl"><thead><tr><th>规则</th><th>触发</th>';
    S.HS.forEach(hk => { h += '<th class="' + (hk === S.hk ? "on" : "") + '">' + (hk === S.hk ? "▸ " : "") + hk + " 日超额</th>"; });
    h += "<th>样本 " + S.HS.join("/") + "</th><th>" + S.hk + " 日浮亏</th><th>结论</th><th></th></tr></thead><tbody>";
    S.ok.forEach(r => {
      const open = BT_UI.open === r.key;
      h += "<tr>" +
        '<td><b>' + btEsc(r.label) + "</b>" + (r.note ? '<div class="aahint">' + btEsc(r.note) + "</div>" : "") + "</td>" +
        "<td>" + yiNum(r.firings) + "</td>";
      S.HS.forEach(hk => {
        const c = r.cells[hk] || {};
        h += '<td class="' + (hk === S.hk ? "on " : "") + cls(c.excess) + '">' + (num(c.excess) == null ? '<span class="aahint">无样本</span>' : pct(c.excess, true)) + "</td>";
      });
      h += "<td>" + S.HS.map(hk => (num((r.cells[hk] || {}).n) || 0)).join(" / ") + "</td>" +
        '<td class="down">' + (r.mae == null ? "—" : pct(r.mae, true)) + "</td>" +
        '<td class="' + r.verdictCls + '">' + btEsc(r.verdict) + "</td>" +
        '<td><button class="btbtn" data-act="btAct"' + argAttr(["open", r.key]) + ' title="展开逐档证据（均值/中位/胜率/浮亏）+ 规则原文 + 今日同类入口">' +
        (open ? "收起" : "详情") + "</button></td></tr>";
    });
    return h + "</tbody></table>";
  }

  function detailHtml(B, S) {
    const k = BT_UI.open;
    if (!k) return "";
    const r = S.rows.filter(x => x.key === k)[0];
    if (!r) return "";
    const tip = bTip(k);
    let h = '<div class="btdetail"><div class="btbar"><b>' + btEsc(r.label) + "</b>" +
      '<span class="aahint">触发 ' + yiNum(r.firings) + " 次</span><span class=\"btspacer\"></span>" +
      '<button class="btbtn" data-act="btAct"' + argAttr(["open", ""]) + ">收起</button>" +
      '<button class="btbtn" data-act="@seq"' + argAttr([["closeModal", []], ["openModal", ["sigMask"]], ["sigPanelAct", ["openType", k]]]) +
      ' title="打开「今日信号」并筛到这一类">看今日这类 →</button></div>';
    h += '<table class="postbl longtxt"><thead><tr><th>前瞻</th><th>样本</th><th>均值</th><th>中位</th><th>胜率</th><th>超额</th><th>平均最大浮亏</th><th>结论</th></tr></thead><tbody>';
    S.HS.forEach(hk => {
      const c = r.cells[hk] || {};
      h += "<tr><td>" + hk + " 日</td><td>" + (num(c.n) || 0) + "</td>" +
        '<td class="' + cls(c.mean) + '">' + pct(c.mean, true) + "</td>" +
        '<td class="' + cls(c.median) + '">' + pct(c.median, true) + "</td>" +
        "<td>" + (num(c.win) == null ? "—" : c.win.toFixed(1) + "%") + "</td>" +
        '<td class="' + cls(c.excess) + '"><b>' + pct(c.excess, true) + "</b></td>" +
        '<td class="down">' + (num(c.mae) == null ? "—" : pct(c.mae, true)) + "</td>" +
        "<td>" + btEsc(c.verdict || "—") + "</td></tr>";
    });
    h += "</tbody></table>";
    if (tip) h += '<div class="aahint btrule">规则：' + btEsc(tip) + "</div>";
    h += '<div class="aahint">判定：样本 ≥' + S.minSample + " 且 均值>0 且 胜率≥55% ⇒ 有效；胜率按涨幅 >" +
      (S.winThreshold == null ? 0.5 : S.winThreshold) + "% 计（未计交易成本）。超额 = 该档均值 − 同期基准均值（同一天里算的差）。</div></div>";
    return h;
  }

  function restHtml(B, S) {
    if (!S.rest.length) return "";
    let h = '<details class="btsec"' + (S.ok.length ? "" : " open") + '><summary>○ 未参与的规则（' + S.rest.length + " 类）—— 「无样本」≠「今天没有」</summary>" +
      '<table class="postbl longtxt"><thead><tr><th>规则</th><th>触发</th><th>原因</th></tr></thead><tbody>';
    S.rest.forEach(r => {
      h += "<tr><td><b>" + btEsc(r.label) + "</b></td><td>" + yiNum(r.firings) + '</td><td class="aahint">' + btEsc(stageReason({ firings: r.firings, note: r.note }, S.HS, S.maxH)) + "</td></tr>";
    });
    return h + "</tbody></table></details>";
  }

  function notesHtml(B, S) {
    return '<details class="btsec"><summary>📐 口径与局限（读数字前必看）</summary>' +
      '<div class="hwarn">① <b>质量动量仍用当前评级</b>（同一类前视，尚未做成 point-in-time）<br>' +
      "② <b>幸存者偏差</b>：股票池是今天筛出来的（已含涨跌结果）<br>" +
      "③ <b>未计交易成本</b>与滑点，也未处理涨跌停不可成交；<b>连续资金流两条没有回测</b>（回放只读日线，不含逐日主力净流入）<br>" +
      "④ <b>各档可观察天数不同</b>（20 日档天然比 5 日档少），所以同一规则的样本 n 逐档递减 —— 跨档比「超额」可以，比「样本」没有意义<br>" +
      "⑤ 结论按<b>绝对收益</b>判定（样本≥" + S.minSample + " ∧ 均值>0 ∧ 胜率≥55%），<b>不看过超额</b> ⇒ 「超额为正 + 结论未见优势」是正常组合</div>" +
      '<div class="note">💡 怎么用：<b>结论=有效</b>才值得放进日常规则；<b>未见优势</b>的降级成观察项或调参后再验（调参要预注册）；' +
      "样本 n 小于门槛的一律不能下结论（数字再漂亮也是噪声）。重跑：<code>node src/core/backtest_core.js --export</code>（收盘链每日自动刷新）。" +
      "数据源：<code>daily_bars_long.js</code> 长历史（640 根）优先，缺失时回退 <code>daily_bars.js</code>（61 根）。</div></details>";
  }

  function btMobileHtml(B, S) {
    let h = timeHtml(B, S) + leadHtml(B, S) + btChipsHtml(B, S);
    if (!S.ok.length) h += '<div class="fempty">本窗口没有可测规则（见下方原因）。</div>';
    S.ok.forEach(r => {
      const open = BT_UI.open === r.key;
      h += '<div class="btcard"><div class="btcard-h"><b>' + btEsc(r.label) + "</b>" +
        '<span class="btvd ' + r.verdictCls + '">' + btEsc(r.verdict) + "</span></div>";
      S.HS.forEach(hk => {
        const c = r.cells[hk] || {};
        h += '<div class="btcard-r"><span class="btcard-k">' + hk + " 日</span>" +
          '<b class="' + cls(c.excess) + '">' + pct(c.excess, true) + "</b>" +
          '<span class="aahint">均值 ' + pct(c.mean, true) + " · 胜率 " + (num(c.win) == null ? "—" : c.win.toFixed(0) + "%") +
          " · n=" + (num(c.n) || 0) + "</span></div>";
      });
      h += '<div class="btcard-f"><span class="aahint">触发 ' + yiNum(r.firings) + " · " + S.hk + " 日浮亏 " + (r.mae == null ? "—" : pct(r.mae, true)) + "</span>" +
        '<button class="btbtn" data-act="btAct"' + argAttr(["open", r.key]) + ">" + (open ? "收起" : "详情") + "</button></div></div>";
    });
    h += detailHtml(B, S) + restHtml(B, S) + notesHtml(B, S);
    return "<div>" + h + "</div>";
  }

  function btBuild(B, deps) {
    const d = deps || {};
    if (d.horizon != null) BT_UI.horizon = Number(d.horizon);
    if (typeof d.mobile === "boolean") BT_UI.mobile = d.mobile;
    if (!B || !B.meta || !B.signals) return '<div class="fempty">回测数据格式不正确</div>';
    const S = summary(B, BT_UI.horizon);
    if (BT_UI.mobile) return btMobileHtml(B, S);
    return "<div>" + timeHtml(B, S) + leadHtml(B, S) + btKpiHtml(B, S) + btChipsHtml(B, S) +
      '<div class="aasec">📊 可测的规则（按 ' + S.hk + " 日超额排序）</div>" + btTableHtml(B, S) + detailHtml(B, S) +
      restHtml(B, S) + notesHtml(B, S) + "</div>";
  }

  /* ==================== ④ 导出 ==================== */
  function bGenDay(B) { const s = String(bMeta(B).gen || "").slice(0, 10); return s || "export"; }
  function csv(B) {
    const HS = bHorizons(B), M = rows(B, BT_UI.horizon);
    const head = ["规则", "触发", "期限", "样本", "均值%", "中位%", "胜率%", "超额%", "平均最大浮亏%", "结论", "备注"];
    const out = [head.join(",")];
    M.rows.forEach(r => {
      HS.forEach(hk => {
        const c = r.cells[hk] || {};
        const cell = [r.label, r.firings, hk, num(c.n) || 0, num(c.mean), num(c.median), num(c.win), num(c.excess), num(c.mae),
          (c.verdict || ""), (hk === HS[0] ? (r.note || "") : "")];
        out.push(cell.map(v => {
          const s = (v == null ? "" : String(v));
          return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        }).join(","));
      });
    });
    return out.join("\n");
  }
  function downloadCsv(B) {
    if (typeof document === "undefined") return;
    const blob = new Blob(["\ufeff" + csv(B)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "信号体检_" + bGenDay(B) + ".csv";
    document.body.appendChild(a); a.click();
    setTimeout(function () { try { URL.revokeObjectURL(a.href); } catch (e) { } a.remove(); }, 0);
  }

  /* ==================== ⑤ 渲染/交互 ==================== */
  function host() { return (typeof document === "undefined") ? null : document.getElementById(BT_UI.hostId); }
  function draw() {
    const box = host();
    if (!box) return;
    if (BT_UI.err) { box.innerHTML = '<div class="fempty">' + btEsc(BT_UI.err) + "</div>"; return; }
    if (!btData) { box.innerHTML = '<div class="fempty">正在加载回测结果（backtest_data.js，约 4KB）…</div>'; return; }
    box.innerHTML = btBuild(btData, { mobile: BT_UI.mobile, horizon: BT_UI.horizon });
  }
  function flush(err) { const ws = btWaiters; btWaiters = []; ws.forEach(cb => { try { cb(err || null); } catch (e) { } }); }

  function btLoadData(force, cb) {
    if (typeof cb === "function") {
      if (btData && !force) { cb(null); return; }
      btWaiters.push(cb);
    }
    if (btData && !force) { draw(); return; }
    if (force) btData = null;
    if (BT_UI.loading) return;
    BT_UI.loading = true; BT_UI.err = "";
    if (typeof document === "undefined") { BT_UI.loading = false; return; }
    const s = document.createElement("script");
    s.src = "backtest_data.js";              /* ⚠ 不带 ?_= ：带了 ETag/304 永不命中，每开一次就整份重传 */
    s.onload = function () {
      BT_UI.loading = false;
      /* 包用 `var BACKTEST`（不是 const）⇒ 重载/重注入不会抛 "already been declared" */
      if (typeof window === "undefined" || !window.BACKTEST) { BT_UI.err = "回测数据为空（backtest_data.js 已加载但没有 BACKTEST）"; }
      else btData = window.BACKTEST;
      draw(); flush(BT_UI.err ? BT_UI.err : null);
    };
    s.onerror = function () {
      BT_UI.loading = false;
      BT_UI.err = "加载失败：先在服务器执行 node src/core/backtest_core.js --export 生成 backtest_data.js（收盘链每日自动刷新）";
      draw(); flush(BT_UI.err);
    };
    document.head.appendChild(s);
  }

  function btActFn(kind, val) {
    if (kind === "horizon") {
      const h = Number(val);
      BT_UI.horizon = isFinite(h) ? h : null;
      draw();
    } else if (kind === "open") {
      const k = String(val || "");
      BT_UI.open = (BT_UI.open === k) ? "" : k;
      draw();
    } else if (kind === "csv") {
      if (btData) downloadCsv(btData);
    } else if (kind === "reload") {
      BT_UI.open = "";
      btLoadData(true);
    }
  }

  function btRenderEl(el, deps) {
    if (!el) return;
    const d = deps || {};
    if (el.id) BT_UI.hostId = el.id;
    if (typeof d.mobile === "boolean") BT_UI.mobile = d.mobile;
    draw();
  }

  function btRenderModal() { BT_UI.mobile = false; BT_UI.hostId = "btBody"; draw(); }
  function btOpenM() {
    if (typeof openToolM !== "function") return;
    BT_UI.mobile = true; BT_UI.hostId = "toolBody"; BT_UI.open = "";
    openToolM("🧪 信号体检", '<div class="fempty">正在加载回测结果（backtest_data.js，约 4KB）…</div>');
    btLoadData(false, function () { draw(); });
  }

  /* ==================== ⑥ 导出 ==================== */
  const BacktestPanel = {
    html: btBuild, render: btRenderEl, renderModal: btRenderModal, draw: draw, load: btLoadData, openM: btOpenM, act: btActFn,
    summary: summary, rows: rows, stageOf: stageOf, stageReason: stageReason, csv: csv, tip: bTip,
    _inject: function (deps) {
      const d = deps || {};
      if (d.Signals) btSignalsRef = d.Signals;
      if (d.data !== undefined) btData = d.data;
      if (d.ui) Object.assign(BT_UI, d.ui);
      return BacktestPanel;
    },
    reset: function () { BT_UI.horizon = null; BT_UI.open = ""; BT_UI.mobile = false; BT_UI.hostId = "btBody"; BT_UI.err = ""; btData = null; btSignalsRef = null; btWaiters = []; }
  };
  if (typeof window !== "undefined") {
    window.BacktestPanel = BacktestPanel;
    window.loadBacktest = btLoadData;
    window.renderBacktestModal = btRenderModal;
    window.backtestHtml = function (B) { return btBuild(B, { mobile: false }); };   /* 旧全局名，兼容 signals_view 的注释与旧调用 */
    window.openBacktestM = btOpenM;
    window.btAct = btActFn;
  }
  if (typeof module !== "undefined" && module.exports) module.exports = BacktestPanel;
})();
