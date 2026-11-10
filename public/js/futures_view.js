/* =============================================================================
 * futures_view.js — 期货看板（自包含模块：自带挂载 / 弹窗 / 刷新）
 *
 * 设计取舍：**两个页面都不需要在各自的主脚本里补一行代码**。
 *   挂载：找到 #futStrip / #futTheme 才启用，找不到就静默退出（移动端未加容器也不会报错）
 *   弹窗：自己把 DOM 注入 document.body，不依赖页面是否已有对应 markup
 *   刷新：自己起 60s 定时 + 监听页面刷新按钮 + 标签页重新可见时补一次
 * 依赖：ui_core.js 的 fmt/esc/cls（只在函数体内引用，故本文件可先于/后于它加载）、
 *       futures_core.js（代码校验/单位）、futures_data.js（分组/默认清单/联动表）。
 *
 * 行情来源：/api/futures（服务端代理新浪 hq.sinajs；浏览器直连会被 Referer 防盗链拒绝）。
 * ==========================================================================*/
"use strict";

/* ---------- 状态 ---------- */
var FUT_KEY = "dsh_futwatch";
var futQuote = {};          // code → 行情记录
var futCtx = {};            // code → 日线上下文（20 日新低/新高、连涨连跌），来自 /api/futures 的 ctx
var futTs = "";             // 服务端时间戳
var futErr = "";            // 最近一次错误（面板要显式告诉用户为什么空）
var futAlerts = null;       // 服务端下发的告警阈值（与推送依据是同一组数）
var futCollapsed = false;   // 分组区折叠（桌面默认折叠、手机 FUT tab 默认展开；见 futBoot）
var futTimer = null;

function futGroupLabel(g) {
  var gr = (typeof FUT_GROUPS !== "undefined" ? FUT_GROUPS : []).find(function (x) { return x.g === g; });
  return gr ? gr.l + "" : g;
}
function futClone(x) { return { c: x.c, l: x.l, g: x.g, tag: x.tag, unit: x.unit, strip: x.strip }; }

function futLoadWatch() {
  try {
    var v = LS.getItem(FUT_KEY);
    if (v) {
      var a = JSON.parse(v);
      if (Array.isArray(a) && a.length && a.every(function (x) { return x && x.c && x.l && x.g; })) return a;
    }
  } catch (e) { }
  return (typeof FUT_DEFAULT !== "undefined" ? FUT_DEFAULT : []).map(futClone);
}
var futWatch = futLoadWatch();

function futSaveWatch() { try { LS.setItem(FUT_KEY, JSON.stringify(futWatch)); } catch (e) { } }
function futResetWatch() { futWatch = FUT_DEFAULT.map(futClone); futSaveWatch(); futRenderEdit(); futLoad(true); }

/* ---------- 取数 ---------- */
function futLoad(force) {
  var strip = document.getElementById("futStrip");
  if (!strip) return;                                   // 未挂载容器：本页不启用期货看板
  if (!futWatch.length) { futRender(); return; }
  var codes = futWatch.map(function (x) { return x.c; });
  var url = "/api/futures?codes=" + encodeURIComponent(codes.join(",")) + (force ? "&fresh=1" : "");
  fetch(url, { credentials: "same-origin" })
    .then(function (r) {
      if (r.status === 404) throw new Error("服务端没有 /api/futures（旧版 server.js？需更新后重启）");
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    })
    .then(function (j) {
      if (j && j.error) throw new Error(j.error);
      var q = {};
      (j.items || []).forEach(function (x) { if (!x.empty && !x.unsupported) q[x.c] = x; });
      futQuote = q; futTs = j.ts || ""; futErr = "";
      /* 阈值随 /api/futures 一起下发，与期货推送用的是同一组数（alerts_server.futCfg）。
       * 这样面板上的 ⚡ 标记与"会不会收到推送"永远一致，不会出现两套口径。 */
      futAlerts = j.alerts || null;
      /* 日线上下文（服务端从 data/futures_bars.js 算出后随行情一起下发）：
       * 归档缺失时为空对象 —— 面板照常显示，只是没有"20日新低"这类标注。 */
      futCtx = j.ctx || {};
      /* 用户手输的代码没有显示名 → 用接口回传的品种名补齐并持久化 */
      var changed = false;
      futWatch.forEach(function (w) {
        var rec = q[w.c];
        if (rec && rec.name && (!w.l || w.l === w.c)) { w.l = rec.name; changed = true; }
      });
      if (changed) futSaveWatch();
      if (j.unsupported && j.unsupported.length) futErr = "已跳过不支持的品种：" + j.unsupported.join("、");
      futRender();
    })
    .catch(function (e) { futErr = e.message || String(e); futRender(); });
}

/* ---------- 渲染 ---------- */
function futPctHtml(rec) {
  /* suspect（|涨跌幅|>30%）不显示涨跌色：字段错位时宁可显示"?"，也不要用错误的红绿误导判断 */
  if (!rec || rec.pct === null || rec.pct === undefined) return '<span class="c flat">—</span>';
  if (rec.suspect) return '<span class="c flat" title="涨跌幅异常（>' + FuturesCore.SUSPECT_PCT + '%），疑字段异常，已抑制显示">⚠?</span>';
  var arrow = rec.pct > 0 ? "▲" : (rec.pct < 0 ? "▼" : "•");
  return '<span class="c ' + cls(rec.pct) + '">' + arrow + " " + fmt(rec.pct, 2, true) + "%</span>";
}
function futPriceOf(rec) {
  if (!rec || rec.price === null) return "—";
  return fmt(rec.price, rec.price >= 10000 ? 0 : (rec.price >= 100 ? 1 : 2));
}
/* 有效配置：本地 aacfg.fut（用户刚在「⚙ 预警设置」里改的）优先，其次 /api/futures 下发的服务端值。
 * 两者本是同一份配置（aacfg 经 /api/sync 同步到服务端 memo.json，alerts_server.futCfg() 读的就是它），
 * 本地优先只是为了改动即时可见，不是引入第二套口径。 */
function futCfgEff() {
  try { if (typeof aaFut === "function") return aaFut(); } catch (e) { }
  return futAlerts || null;
}
function futThr(code) {
  var cfg = futCfgEff();
  if (!cfg || cfg.on === false) return null;
  try {
    if (typeof AAlerts !== "undefined" && AAlerts.futThreshold) return AAlerts.futThreshold(cfg, code);
  } catch (e) { }
  if (cfg.pct && typeof cfg.pct[code] === "number") return cfg.pct[code];
  return cfg.def || 2.5;
}
/* 是否"会被推送"。必须与 alerts_core.evalFutures 的判定一致：幅度达阈值 **且** 方向被允许。
 * 只看幅度会漏掉方向 —— 用户把方向改成"只推下跌"后，上涨的品种不会被推送，
 * 面板却仍标 ⚡，那就成了骗人的标记。 */
function futIsHot(w) {
  var rec = futQuote[w && w.c];
  if (!rec || rec.suspect || rec.pct === null || rec.pct === undefined) return false;
  var cfg = futCfgEff();
  if (!cfg || cfg.on === false) return false;
  var thr = futThr(w.c);
  if (thr === null || Math.abs(rec.pct) < thr) return false;
  if (cfg.dir === "up" && rec.pct <= 0) return false;
  if (cfg.dir === "down" && rec.pct >= 0) return false;
  return true;
}
function futHotCount() { return futWatch.filter(futIsHot).length; }

/* 日线上下文徽章：只陈述"已发生的事实"，不给方向判断（期货层不参与排序） */
function futCtxHtml(code) {
  var c = futCtx[code];
  if (!c) return "";
  var parts = [];
  if (c.newLow20) parts.push("20日新低");
  else if (c.newHigh20) parts.push("20日新高");
  if (c.streak >= 2) parts.push("连涨" + c.streak + "天");
  else if (c.streak <= -2) parts.push("连跌" + (-c.streak) + "天");
  if (!parts.length && c.chg20 !== null && c.chg20 !== undefined) parts.push("20日" + (c.chg20 >= 0 ? "+" : "") + c.chg20 + "%");
  if (!parts.length) return "";
  return '<span class="futctx">' + esc(parts.join(" · ")) + "</span>";
}

function futItemHtml(w, rec, small) {
  var unit = w.unit || (typeof futUnit === "function" ? futUnit(w.c) : "");
  var hot = futIsHot(w);
  var thr = futThr(w.c);
  var cx = futCtx[w.c];
  var tip = w.l + "（" + w.c + "）" + (unit ? " 单位 " + unit : "") +
    (thr !== null ? "｜异动阈值 " + thr + "%" : "") +
    (cx ? "｜日线上下文：20 日区间 " + cx.lo20 + " ~ " + cx.hi20 +
      (cx.chg20 === null ? "" : "，20 日 " + (cx.chg20 >= 0 ? "+" : "") + cx.chg20 + "%") +
      (cx.streak ? "，连续 " + Math.abs(cx.streak) + " 天" + (cx.streak > 0 ? "上涨" : "下跌") : "") +
      "（截至 " + cx.asOf + "，仅陈述事实、不构成方向判断）" : "") +
    (rec && rec.time ? "｜行情时间 " + rec.time : "") + "｜点击看影响的 A 股";
  var tag = (small && w.tag) ? '<span class="tg">' + esc(w.tag) + "</span>" : "";
  return '<span class="futitem' + (small ? " sm" : "") + (hot ? " hot" : "") + '" title="' + esc(tip) + '" data-act="futOpenMap" data-arg="[&quot;' + w.c + '&quot;]">' +
    '<span class="n">' + esc(w.l) + tag + "</span>" +
    '<span class="p">' + futPriceOf(rec) + "</span>" + futPctHtml(rec) + futCtxHtml(w.c) +
    (hot ? '<span class="hotmark" title="已越过告警阈值 ' + thr + "%，会被推送\">⚡</span>" : "") + "</span>";
}

function futRender() {
  var strip = document.getElementById("futStrip");
  if (!strip) return;
  if (!futWatch.length) {
    strip.innerHTML = '<span class="futlabel">🌐 期货</span><span class="futitem"><span class="n">（空，点 ✎ 添加）</span></span>';
    var t0 = document.getElementById("futTheme"); if (t0) t0.innerHTML = "";
    return;
  }
  var hotN = futHotCount();
  var head = '<span class="futlabel">🌐 期货看板</span>' +
    '<button class="futedit" data-act="futOpenEdit" data-arg="[]" title="编辑观察品种">✎</button>' +
    '<button class="futedit" data-act="futToggle" data-arg="[]" title="折叠/展开分组">' + (futCollapsed ? "▸ 展开" : "▾ 收起") + "</button>" +
    (hotN ? '<span class="futhot" title="已越过告警阈值，会被服务端推送（面板与推送用同一组阈值）">⚡ 异动 ' + hotN + "</span>" : "");
  var html = "";
  futWatch.filter(function (x) { return x.strip; }).forEach(function (w) { html += futItemHtml(w, futQuote[w.c], false); });
  var note = futErr ? '<span class="futerr" title="' + esc(futErr) + '">⚠ ' + esc(futErr.slice(0, 40)) + "</span>"
    : (futTs ? '<span class="futtim">更新 ' + esc(futTs.slice(11, 19)) + "</span>" : "");
  strip.innerHTML = head + (html || '<span class="futitem"><span class="n">（常驻栏为空，见分组区）</span></span>') + note;

  var theme = document.getElementById("futTheme");
  if (!theme) return;
  if (futCollapsed) { theme.innerHTML = ""; return; }
  var out = "";
  (typeof FUT_GROUPS !== "undefined" ? FUT_GROUPS : []).forEach(function (gr) {
    var items = futWatch.filter(function (x) { return x.g === gr.g; });
    if (!items.length) return;
    /* 按 |涨跌幅| 降序：期货看板的用处就是"哪个品种今天在动" */
    items = items.slice().sort(function (a, b) {
      var pa = futQuote[a.c] && futQuote[a.c].pct !== null ? Math.abs(futQuote[a.c].pct) : -1;
      var pb = futQuote[b.c] && futQuote[b.c].pct !== null ? Math.abs(futQuote[b.c].pct) : -1;
      return pb - pa;
    });
    var sum = 0, n = 0, body = "";
    items.forEach(function (w) {
      var q = futQuote[w.c];
      if (q && q.pct !== null && !q.suspect) { sum += q.pct; n++; }
      body += futItemHtml(w, q, true);
    });
    var avg = n ? sum / n : null;
    out += '<div class="futcard"><h4 title="组内等权平均涨跌幅">' + (gr.icon || "") + " " + esc(gr.l) +
      (avg === null ? "" : ' <span class="avg ' + cls(avg) + '">' + fmt(avg, 2, true) + "%</span>") +
      ' <span class="hint">' + items.length + " 个品种 · 按 |涨跌| 排序</span></h4>" +
      '<div class="items">' + body + "</div></div>";
  });
  theme.innerHTML = out;
}

function futToggle() { futCollapsed = !futCollapsed; try { LS.setItem("dsh_futcollapse", futCollapsed ? "1" : "0"); } catch (e) { } futRender(); }

/* ---------- 联动弹窗（自带 DOM，不依赖页面 markup） ---------- */
function futEnsureCss() {
  /* id 用**字面**写法（'<style id="futCss">'）而不是 st.id = "futCss"：
   * test_dashboard.js 的"无缺失 DOM id"把 getElementById("X") 与源码字面 id="X" 对照，
   * 动态赋值匹配不到会误报缺失（实测 futCss/futMaskBody/futEditMaskBody 三个被报出）。 */
  if (document.getElementById("futCss")) return;
  var box = document.createElement("div");
  box.innerHTML = '<style id="futCss">' + [
    ".futstrip{display:flex;align-items:center;gap:4px;flex-wrap:wrap;background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:6px 10px;margin-bottom:8px;}",
    ".futstrip .futlabel{font-size:calc(12px * var(--fs));color:#d29922;font-weight:700;flex-shrink:0;margin-right:2px;}",
    ".futitem{display:inline-flex;align-items:baseline;gap:5px;flex-shrink:0;padding:2px 10px;border-right:1px solid var(--line);cursor:pointer;}",
    ".futitem:last-child{border-right:none;}",
    ".futitem:hover{background:var(--panel2);}",
    ".futitem .n{font-size:calc(12px * var(--fs));color:var(--sub);}",
    ".futitem .p{font-size:calc(13px * var(--fs));font-weight:700;font-variant-numeric:tabular-nums;}",
    ".futitem .c{font-size:calc(11px * var(--fs));font-variant-numeric:tabular-nums;}",
    /* 日线上下文（20日新低 / 连跌N天）：比价格弱一档，只作事实标注 */
    ".futitem .futctx{font-size:calc(10px * var(--fs));color:var(--sub);margin-left:4px;white-space:nowrap;}",
    ".futitem.sm{padding:3px 10px;}",
    ".futitem.sm .n{font-size:calc(11px * var(--fs));}",
    ".futitem.sm .p{font-size:calc(12px * var(--fs));}",
    ".futitem.sm .c{font-size:calc(10px * var(--fs));}",
    ".futitem.hot{background:var(--warnbg);}",
    ".futitem .hotmark{color:#d29922;font-weight:700;margin-left:2px;}",
    ".futstrip .futhot{font-size:calc(11px * var(--fs));color:#d29922;font-weight:700;margin-left:6px;flex-shrink:0;}",
    ".futstrip .futedit{background:none;border:none;color:var(--sub);cursor:pointer;font-size:calc(14px * var(--fs));padding:0 4px;}",
    ".futstrip .futedit:hover{color:#d29922;}",
    ".futstrip .futtim{margin-left:auto;font-size:calc(11px * var(--fs));color:var(--sub);flex-shrink:0;}",
    ".futstrip .futerr{margin-left:auto;font-size:calc(11px * var(--fs));color:var(--up);flex-shrink:0;}",
    ".futtheme{display:flex;flex-wrap:wrap;gap:10px;margin-bottom:8px;}",
    ".futcard{flex:1;min-width:320px;background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:8px 10px;}",
    ".futcard h4{font-size:calc(13px * var(--fs));color:#d29922;margin-bottom:6px;}",
    ".futcard h4 .avg{font-size:calc(12px * var(--fs));margin-left:6px;font-weight:700;}",
    ".futcard h4 .hint{font-size:calc(10px * var(--fs));color:var(--sub);font-weight:normal;margin-left:4px;}",
    ".futcard .items{display:flex;flex-wrap:wrap;align-items:center;}",
    ".futitem .tg{display:inline-block;font-size:calc(9px * var(--fs));color:var(--sub);border:1px solid var(--line);border-radius:4px;padding:0 3px;margin-left:3px;}",
    "#futMask .futrow{display:flex;align-items:center;gap:8px;padding:6px 0;border-bottom:1px solid var(--line);font-size:calc(13px * var(--fs));}",
    "#futMask .futrow:last-child{border-bottom:none;}",
    "#futMask .futrow .fn{min-width:150px;}",
    "#futMask .futrow .fl{color:var(--sub);font-size:calc(12px * var(--fs));}",
    "#futMask .futsec{margin:10px 0 4px;font-size:calc(12px * var(--fs));color:var(--sub);font-weight:700;}",
    "#futMask .futbig{font-size:calc(15px * var(--fs));font-weight:700;margin-right:10px;}",
    "#futMask .futedit-row{display:flex;align-items:center;gap:8px;padding:5px 0;border-bottom:1px solid var(--line);font-size:calc(13px * var(--fs));}",
    "#futMask .futedit-row .fc{color:var(--sub);font-size:calc(11px * var(--fs));min-width:104px;}",
    "#futMask .futedit-row button{background:none;border:1px solid var(--line);color:var(--sub);border-radius:6px;cursor:pointer;padding:2px 8px;}"
  ].join("\n") + "</style>";
  document.head.appendChild(box.firstElementChild);
}
/* 弹窗 markup 写成字面常量：一来让 id 能被静态检查看到，二来比拼接字符串好读 */
var FUT_MASK_HTML = {
  futMask: '<div class="modal-mask" id="futMask" style="display:none;position:fixed;inset:0;background:#000a;z-index:60;align-items:center;justify-content:center;padding:20px;">' +
    '<div class="modal" style="background:var(--panel);border:1px solid var(--line);border-radius:12px;max-width:760px;width:100%;max-height:82vh;overflow:auto;padding:14px 16px;">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
    '<b style="color:#d29922;font-size:calc(14px * var(--fs));">🌐 期货 → A股联动</b>' +
    '<button data-act="futClose" data-arg="[&quot;futMask&quot;]" style="background:none;border:none;color:var(--sub);cursor:pointer;font-size:calc(16px * var(--fs));">✕</button></div>' +
    '<div id="futMaskBody"></div></div></div>',
  futEditMask: '<div class="modal-mask" id="futEditMask" style="display:none;position:fixed;inset:0;background:#000a;z-index:60;align-items:center;justify-content:center;padding:20px;">' +
    '<div class="modal" style="background:var(--panel);border:1px solid var(--line);border-radius:12px;max-width:820px;width:100%;max-height:82vh;overflow:auto;padding:14px 16px;">' +
    '<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">' +
    '<b style="color:#d29922;font-size:calc(14px * var(--fs));">✎ 编辑期货观察</b>' +
    '<button data-act="futClose" data-arg="[&quot;futEditMask&quot;]" style="background:none;border:none;color:var(--sub);cursor:pointer;font-size:calc(16px * var(--fs));">✕</button></div>' +
    '<div id="futEditMaskBody"></div></div></div>'
};
function futEnsureMask() {
  futEnsureCss();
  Object.keys(FUT_MASK_HTML).forEach(function (id) {
    if (document.getElementById(id)) return;
    var box = document.createElement("div");
    box.innerHTML = FUT_MASK_HTML[id];
    var el = box.firstElementChild;
    el.addEventListener("click", function (ev) { if (ev.target === el) futClose(id); });
    document.body.appendChild(el);
  });
}
function futOpen(id) { futEnsureMask(); var m = document.getElementById(id); if (m) m.style.display = "flex"; }
function futClose(id) { var m = document.getElementById(id); if (m) m.style.display = "none"; }

/* A股现价/涨跌：页面的 state.map 若可用就带上，不可用也不影响联动展示 */
function futAShare(code) {
  try {
    if (typeof state !== "undefined" && state && state.map && state.map[code]) {
      var d = state.map[code];
      return { price: d.f2, chg: d.f3 };
    }
  } catch (e) { }
  return null;
}
function futOpenMap(code) {
  futEnsureMask();
  var w = futWatch.filter(function (x) { return x.c === code; })[0] || { c: code, l: code };
  var rec = futQuote[code];
  var mp = (typeof FUT_MAP !== "undefined" && FUT_MAP[code]) ? FUT_MAP[code].items : null;
  var unit = w.unit || (typeof futUnit === "function" ? futUnit(code) : "");
  var h = '<div style="margin-bottom:6px;"><span class="futbig">' + esc(w.l) + "</span>" +
    (rec ? '<span class="' + cls(rec.pct) + '" style="font-weight:700;">' + futPriceOf(rec) + " " +
      (rec.pct === null ? "" : fmt(rec.pct, 2, true) + "%") + "</span>" +
      '<span class="fl" style="margin-left:8px;color:var(--sub);font-size:calc(11px * var(--fs));">' +
      esc(code) + (unit ? " · " + esc(unit) : "") + (rec.time ? " · " + esc(rec.time) : "") + "</span>"
      : '<span style="color:var(--sub);">（暂无行情）</span>') + "</div>";
  if (!mp) {
    h += '<div style="color:var(--sub);margin-top:8px;">该品种暂未配置 A 股联动映射。可在 futures_data.js 的 FUT_MAP 中补充。</div>';
  } else {
    var up = mp.filter(function (i) { return (i[3] === undefined ? 1 : i[3]) === 1; });
    var dn = mp.filter(function (i) { return i[3] === -1; });
    var row = function (i) {
      var st = futAShare(i[0]);
      var cls2 = st && st.chg !== null && st.chg !== undefined ? cls(st.chg) : "flat";
      return '<div class="futrow"><span class="fn">' + esc(i[1]) + ' <span class="fl">' + i[0] + "</span></span>" +
        (st ? '<span class="' + cls2 + '" style="font-variant-numeric:tabular-nums;">' +
          (st.price == null ? "—" : fmt(st.price, 2)) + " " + (st.chg == null ? "" : fmt(st.chg, 2, true) + "%") + "</span>" : "") +
        '<span class="fl">' + esc(i[1] && i[2] === 1 ? "强关联" : "次级关联") + "</span>" +
        '<button data-act="futJump" data-arg="[&quot;' + i[0] + '&quot;]" style="margin-left:auto;background:none;border:1px solid var(--line);color:var(--sub);border-radius:6px;cursor:pointer;padding:2px 8px;">看走势</button></div>';
    };
    if (up.length) h += '<div class="futsec">▲ 期货上涨通常利好（上游/资源/同向景气）</div>' + up.map(row).join("");
    if (dn.length) h += '<div class="futsec">▼ 期货上涨通常是成本、反而承压</div>' + dn.map(row).join("");
    h += '<div style="margin-top:10px;color:var(--sub);font-size:calc(11px * var(--fs));">' +
      "映射关系来自 futures_data.js 的人工关联表（相关性假设，不是因果）；A股行情为页面当前快照。</div>";
  }
  document.getElementById("futMaskBody").innerHTML = h;
  futOpen("futMask");
}
function futJump(code) {
  futClose("futMask");
  try { if (typeof openChart === "function") { openChart(code); return; } } catch (e) { }
  try { window.open("https://quote.eastmoney.com/" + (String(code).charAt(0) === "6" ? "sh" : "sz") + code + ".html", "_blank"); } catch (e) { }
}

/* ---------- 编辑弹窗 ---------- */
function futRenderEdit() {
  futEnsureMask();
  var box = document.getElementById("futEditMaskBody");
  if (!box) return;
  var groups = (typeof FUT_GROUPS !== "undefined" ? FUT_GROUPS : []);
  var rows = futWatch.map(function (w, i) {
    return '<div class="futedit-row"><b>' + esc(w.l) + '</b><span class="fc">' + esc(w.c) + "</span>" +
      '<span class="fl" style="color:var(--sub);font-size:calc(11px * var(--fs));">' + esc(futGroupLabel(w.g)) +
      (w.strip ? " · 常驻" : "") + "</span>" +
      '<button data-act="futRemove" data-arg="[&quot; + i + &quot;]" style="margin-left:auto;">移除</button></div>';
  }).join("") || '<div style="color:var(--sub);">暂无，请添加</div>';
  box.innerHTML =
    '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;align-items:center;">' +
    '<input id="futAddCode" placeholder="代码，如 nf_RB0 / hf_GC" style="flex:1;min-width:150px;background:var(--bg);color:var(--txt);border:1px solid var(--line);border-radius:6px;padding:5px 8px;">' +
    '<input id="futAddLabel" placeholder="显示名（留空自动取）" style="flex:1;min-width:130px;background:var(--bg);color:var(--txt);border:1px solid var(--line);border-radius:6px;padding:5px 8px;">' +
    '<select id="futAddGroup" style="background:var(--bg);color:var(--txt);border:1px solid var(--line);border-radius:6px;padding:5px 8px;">' +
    groups.map(function (g) { return '<option value="' + g.g + '">' + esc(g.l) + "</option>"; }).join("") + "</select>" +
    '<label style="color:var(--sub);font-size:calc(12px * var(--fs));"><input type="checkbox" id="futAddStrip"> 常驻细条</label>' +
    '<button data-act="futAdd" data-arg="[]" style="background:none;border:1px solid var(--line);color:var(--txt);border-radius:6px;cursor:pointer;padding:5px 12px;">添加</button></div>' +
    '<div style="color:var(--sub);font-size:calc(11px * var(--fs));margin-bottom:6px;">' +
    "可用前缀：<b>hf_</b> 外盘（如 hf_CL 纽约原油、hf_CHA50CFD 富时中国A50）、<b>nf_</b> 国内商品（如 nf_RB0 螺纹钢、nf_CU0 沪铜）。" +
    "⛔ 中金所股指/国债（nf_IF0 等）字段布局未验证，已主动不支持。</div>" +
    rows +
    '<div style="margin-top:12px;display:flex;gap:8px;">' +
    '<button data-act="futResetWatch" data-arg="[]" style="background:none;border:1px solid var(--line);color:var(--sub);border-radius:6px;cursor:pointer;padding:4px 10px;">恢复默认 ' + FUT_DEFAULT.length + " 只</button>" +
    '<span style="color:var(--sub);font-size:calc(11px * var(--fs));align-self:center;">共 ' + futWatch.length + " 个品种</span></div>";
}
function futOpenEdit() { futRenderEdit(); futOpen("futEditMask"); }
function futAdd() {
  var c = (document.getElementById("futAddCode").value || "").trim();
  var l = (document.getElementById("futAddLabel").value || "").trim();
  var g = document.getElementById("futAddGroup").value;
  var strip = !!(document.getElementById("futAddStrip") || {}).checked;
  if (!c) return;
  /* 代码校验走 futures_core（与服务端同一套规则），避免手输垃圾进观察列表 */
  if (typeof FuturesCore === "undefined" || !FuturesCore.codeOk(c)) { alert("代码格式不合法：只接受 hf_ / nf_ 前缀，如 hf_CL、nf_RB0"); return; }
  if (futWatch.some(function (x) { return x.c === c; })) { alert("已在观察列表内：" + c); return; }
  var rec = futQuote[c];
  futWatch.push({ c: c, l: l || (rec && rec.name) || c, g: g, unit: (typeof futUnit === "function" ? futUnit(c) : ""), strip: strip || undefined });
  futSaveWatch(); futRenderEdit(); futLoad(true);
  document.getElementById("futAddCode").value = ""; document.getElementById("futAddLabel").value = "";
}
function futRemove(i) { futWatch.splice(i, 1); futSaveWatch(); futRenderEdit(); futLoad(true); }

/* ---------- 挂载与自动刷新 ---------- */
function futBoot() {
  var strip = document.getElementById("futStrip");
  if (!strip) return;                                    // 本页没有期货容器 → 不启用
  futEnsureCss();
  /* §七百一十九：桌面默认折叠、手机 FUT tab 默认展开；手动选择写 dsh_futcollapse 后以存储为准。
   * 用 querySelector（#viewFUT 只在手机页）—— getElementById 会被静态守卫误报为桌面缺 id。 */
  try { var lsv = LS.getItem("dsh_futcollapse"); futCollapsed = (lsv != null) ? lsv === "1" : !document.querySelector("#viewFUT"); }
  catch (e) { futCollapsed = !document.querySelector("#viewFUT"); }
  futLoad();
  if (futTimer) clearInterval(futTimer);
  /* 期货（尤其外盘）盘中变化快，60s 刷新；服务端另有 30s 缓存兜底 */
  futTimer = setInterval(function () { if (!document.hidden) futLoad(); }, 60000);
  document.addEventListener("visibilitychange", function () { if (!document.hidden) futLoad(); });
  /* 挂到页面已有的刷新按钮上（桌面 #refreshBtn；移动端若 id 不同则跳过，定时器仍在跑） */
  var rb = document.getElementById("refreshBtn");
  if (rb && !rb.__futHooked) { rb.__futHooked = 1; rb.addEventListener("click", function () { futLoad(true); }); }
}
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", futBoot);
else futBoot();

if (typeof window !== "undefined") {
  window.futLoad = futLoad; window.futRender = futRender; window.futOpenMap = futOpenMap;
  window.futOpenEdit = futOpenEdit; window.futAdd = futAdd; window.futRemove = futRemove;
  window.futResetWatch = futResetWatch; window.futToggle = futToggle; window.futClose = futClose;
  window.futJump = futJump; window.futBoot = futBoot;
  window.futThr = futThr; window.futIsHot = futIsHot; window.futHotCount = futHotCount;
}
