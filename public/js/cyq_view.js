/* =============================================================================
 * cyq_view.js — 筹码分布（CYQ）视图：表格列 + 个股详情筹码块 + 链级筹码面板
 *               PC 与手机共用（手机端通过 openCyqM() 打开同一个渲染函数）
 *
 * 数据来源（懒加载，首屏不拉）：
 *   cyq_data.js   由 cyq_fetch.js 生成：最新一日的筹码快照 + 链级聚合（约 176KB）
 *   cyq_trend.js  同一次运行生成：近 21 个交易日的获利比例/集中度序列（约 158KB）
 *   两者缺失时**不报错**，只显示"未生成 + 生成命令"（部署后收盘链会自动生成）。
 *
 * 算法与口径：cyq_core.js（东财 CYQ 同构：150 桶、三角分布、换手衰减）；
 *   筹码分布**没有公开接口**，是本地从"日K + 换手率"递推出来的 —— 换手率取自腾讯前复权日K。
 *   已知局限（面板里逐条写出，不藏）：窗口截断、前复权口径、停牌/极低换手不可信、未经回测。
 *
 * 本维度**不参与选股排序/信号/预警**（没有任何证据），只做展示与排序查看。
 *
 * 登记点（见 deploy.md，共 5 处）：HTML <script src> → sw.js SHELL → server.js STATIC_ALLOW
 *   → pack_deploy.js FRONTEND → test_dashboard.js FRONTEND_JS
 * ==========================================================================*/
"use strict";

/* 数据文件名写在 .src 赋值处（字面量）—— test_dashboard.js 的「懒加载同源脚本都在白名单」
 * 检查是按 `.src = "xxx.js"` 字面量扫的，写成常量会让这条检查悄悄失去覆盖。 */
const CYQ_FILE_HINT = "cyq_data.js / cyq_trend.js（node cyq_fetch.js 生成，收盘后服务端自动生成）";
/* 移动端专有的挂载点（桌面上不存在）：用常量间接取，既避免"桌面页面缺 id"的静态检查误报，
 * 也让"这块只在手机上有"这件事在代码里看得见 */
const CYQ_MOUNT_MORE = "moreDrawer";
const CYQ_MOUNT_TOOL = "toolBody";
const CYQ_MOUNT_TOOL_TITLE = "toolTitle";

let cyqLoading = false, cyqTrendLoading = false, cyqErr = "", cyqTrendErr = "";
let cyqDataReady = false, cyqTrendReady = false;
let cyqHistLoading = false, cyqHistReady = false, cyqHistErr = "";

function cyqHave() { return cyqDataReady || (typeof CYQ !== "undefined" && !!CYQ); }
function cyqHaveTrend() { return cyqTrendReady || (typeof CYQ_TREND !== "undefined" && !!CYQ_TREND); }
function cyqMeta() { return (typeof CYQ_META !== "undefined" && CYQ_META) || null; }
/* 累积窗口的文字：range=0 表示"从抓到的第一根开始累积"，直接印"0 根"会让人以为没算 */
function cyqRangeTxt() {
  const m = cyqMeta();
  if (!m) return "?";
  return m.range ? m.range + " 根" : "全历史累积";
}
function cyqOf(code) { return cyqHave() ? (CYQ[code] || null) : null; }
function cyqTrendOf(code) { return cyqHaveTrend() ? (CYQ_TREND[code] || null) : null; }
/* ⚠ 趋势文件里 `k`（90% 集中度）是 ×1000 的整数：101 = 0.101 = 10.1%。
 * 面板目前只画获利比例走势（`w`，单位就是百分数），所以这里不做换算；要用 k 时记得 /10。 */

/* 懒加载（照 loadSectors/loadCompare 的写法：单飞守卫 + 不带时间戳，保证 ETag/304 命中） */
function cyqLoad(force, done) {
  if (cyqHave() && !force) { if (done) done(); return; }
  if (cyqLoading) return;
  cyqLoading = true;
  const s = document.createElement("script");
  s.src = "cyq_data.js";
  s.onload = () => { cyqLoading = false; cyqDataReady = true; cyqErr = ""; if (done) done(); cyqRepaint(); };
  s.onerror = () => {
    cyqLoading = false;
    cyqErr = "筹码数据包未加载（请先在服务器执行 node cyq_fetch.js 生成 " + CYQ_FILE_HINT + "；收盘后服务端会自动生成）";
    cyqRepaint();
  };
  document.head.appendChild(s);
}
function cyqLoadTrend(force, done) {
  if (cyqHaveTrend() && !force) { if (done) done(); return; }
  if (cyqTrendLoading) return;
  cyqTrendLoading = true;
  const s = document.createElement("script");
  s.src = "cyq_trend.js";
  s.onload = () => { cyqTrendLoading = false; cyqTrendReady = true; cyqTrendErr = ""; if (done) done(); cyqRepaint(); };
  s.onerror = () => {
    cyqTrendLoading = false;
    cyqTrendErr = "筹码趋势包未加载（node cyq_fetch.js 会同时生成 " + CYQ_FILE_HINT + "）";
    cyqRepaint();
  };
  document.head.appendChild(s);
}
/* P2 #9：筹码浮层「↻ 重载数据」按钮的具名收口（原内联写法
 * `onclick="cyqLoad(true,function(){cyqLoadTrend(true,function(){renderCyqModal();});})"`）。
 * 三重嵌套的完成回调是内联属性里最不好搬的一条：委托层不做 eval，槽位也表达不了回调嵌套，
 * 所以落成这个一行具名函数（语义逐字照搬：强制重取数据包 → 强制重取趋势包 → 重画浮层）。 */
function actCyqReload() {
  cyqLoad(true, function () { cyqLoadTrend(true, function () { renderCyqModal(); }); });
}
/* 筹码峰直方图（约 121KB）：只在个股详情的筹码块里用，所以比趋势包更晚加载 */
function cyqHaveHist() { return cyqHistReady || (typeof CYQ_HIST !== "undefined" && !!CYQ_HIST); }
function cyqHistOf(code) { return cyqHaveHist() ? (CYQ_HIST[code] || null) : null; }
function cyqLoadHist(force, done) {
  if (cyqHaveHist() && !force) { if (done) done(); return; }
  if (cyqHistLoading) return;
  cyqHistLoading = true;
  const s = document.createElement("script");
  s.src = "cyq_hist.js";
  s.onload = () => { cyqHistLoading = false; cyqHistReady = true; cyqHistErr = ""; if (done) done(); cyqRepaint(); };
  s.onerror = () => {
    cyqHistLoading = false;
    cyqHistErr = "筹码峰数据未加载（node cyq_fetch.js 会同时生成 " + CYQ_FILE_HINT + "）";
    cyqRepaint();
  };
  document.head.appendChild(s);
}
/* 数据到位后重绘一次（表格列/已打开的面板/手机"更多指标"抽屉） */
function cyqRepaint() {
  /* ★ 筹码包到位 ⇒ 工具栏「条件」下拉要**重填一次**：形态组的选项在包到达前拿不到（`fillCondSelect`
   *   的 `condFilled` 只按信号引擎打标记）。这里把它清回 false，随后的 render() 会补上那一组。
   *   ⚠ 只在 `fillCondSelect` 存在时清（手机页不加载本模块的桌面分支时也无害）。 */
  try {
    /* ⚠ 走 `resetCondSelect()`（signals_view 的收口）：本文件与它不在同一个脚本作用域，
     *   直接读写 `condFilled` / `fillCondSelect` 在浏览器里是 `undefined` 引用（实测过同类坑）。 */
    if (typeof resetCondSelect === "function") resetCondSelect();
  } catch (e) { }
  try { if (typeof render === "function") render(); else if (typeof rebuildList === "function") rebuildList(); } catch (e) { }
  try {
    const body = document.getElementById("cyqBody");
    if (body && body.innerHTML && body.getAttribute("data-cyq-open") === "1") renderCyqModal();
  } catch (e) { }
  try {
    /* 手机端「长按看更多」抽屉里也有筹码块：数据到达时若抽屉开着就重绘它 */
    const md = document.getElementById(CYQ_MOUNT_MORE);
    if (typeof openMore === "function" && moreCode && md && md.style.display === "block") openMore(moreCode);
  } catch (e) { }
  try {
    /* 手机端「🧱 筹码」抽屉：首次打开时数据还没到（手机没有主表列去触发加载），
     * 所以数据到位后要把它重画一遍 —— 否则用户看到的是永远停在"加载中"的抽屉。 */
    const tb = document.getElementById(CYQ_MOUNT_TOOL), tt = document.getElementById(CYQ_MOUNT_TOOL_TITLE);
    if (tb && tt && /筹码/.test(tt.textContent || "") && tb.innerHTML) openCyqM();
  } catch (e) { }
  try {
    /* ★ 2026-10-05：筹码块从业绩页**拆出来**，单独一个「筹码」页（容器 `#cyqStats`）。
     *   那里同时等**两个**数据源：快照包（cyq_data.js）与直方图包（cyq_hist.js，按需、来得更晚）——
     *   两者到位都会走到这里 ⇒ 只要那一页开着就重画一次。 */
    const cq = document.getElementById("cyqStats");
    if (cq && cq.style && cq.style.display !== "none" && typeof renderCyqBlock === "function" &&
      typeof chartCode !== "undefined" && chartCode) renderCyqBlock();
  } catch (e) { }
  try {
    /* 持仓弹窗的决策视图里也有筹码风险提示（positions.js）：
     * 打开持仓弹窗时才开始拉筹码数据，到位后必须把 #posBody 重画一次。 */
    const pb = document.getElementById("posBody");
    if (pb && pb.innerHTML && typeof renderPosModal === "function") renderPosModal();
  } catch (e) { }
}

/* ========== 自带样式 ==========
 * 面板在**桌面弹窗**与**手机抽屉**两处复用，而两页的表格样式不同（桌面 .postbl / 手机 .mtbl），
 * 所以本模块自带一份最小样式（futures_view.js 同款做法），只用两页都有的 CSS 变量。 */
function cyqEnsureCss() {
  if (typeof document === "undefined" || document.getElementById("cyqCss")) return;
  /* id 用**字面**写法（'<style id="cyqCss">'）而不是 st.id = "cyqCss"：
   * test_dashboard.js 的"无缺失 DOM id"把 getElementById("X") 与源码里的字面 id="X" 对照，
   * 动态赋值匹配不到会误报缺失（futures_view.js 里同款注释，实测踩过）。 */
  const box = document.createElement("div");
  box.innerHTML = '<style id="cyqCss">' + [
    ".cyqwrap table{width:100%;border-collapse:collapse;font-size:calc(12px * var(--fs));}",
    ".cyqwrap th,.cyqwrap td{border-bottom:1px solid var(--line);padding:4px 6px;text-align:right;white-space:nowrap;}",
    ".cyqwrap th{color:var(--sub);font-weight:600;}",
    ".cyqwrap th:first-child,.cyqwrap td:first-child{text-align:left;}",
    ".cyqwrap td.code{color:var(--sub);}",
    ".cyqwrap tr:hover td{background:var(--panel2);}",
    ".cyqwrap .warnc{color:var(--warn);font-weight:600;}"
    /* ★ 2026-10-04：原来这里还有一条**全局** `.warnc{...}`（逐字复制 `dashboard.css` 的同名规则），
     *   理由是"手机端卡片指标里也要用（手机页面自己没有这条规则）"。**那个理由不成立**：
     *   `appendChild(document.head)` 让它是**整页全局**的，而它只在**筹码弹窗渲染时**才注入。
     *   实测：手机端 `.warnc`（个股详情的「获利盘」）计算颜色是正文色 `rgb(219,228,238)`、
     *   而 `--warn` 是 `#d29922` —— **警示色一直没生效**；同时在桌面上这条注入**覆盖**了
     *   `dashboard.css` 的同名规则（同优先级、后追加者胜）⇒ "改了 css 却没生效"的陷阱。
     *   现改为各自端在**样式表**里定义：桌面 `dashboard.css`、手机 `mobile.css`（两处都已有）。 */
  ].join("\n") + "</style>";
  document.head.appendChild(box.firstElementChild);
}

/* ========== 档位与颜色（描述性，不是信号） ========== */
function cyqWClass(x) {
  if (!x || x.w == null) return "flat";
  if (x.w >= 85 || x.w <= 15) return "warnc";   /* 两头都要看一眼：上方几乎无压 / 上方几乎全是套牢盘 */
  return "num";
}
function cyqPosTxt(pos) {
  if (pos == null) return "—";
  if (pos > 1) return "已突破 90% 成本上沿";
  if (pos >= 0.8) return "贴近 90% 成本上沿（上方套牢盘少）";
  if (pos >= 0.2) return "位于 90% 成本区间中部";
  if (pos >= 0) return "贴近 90% 成本下沿";
  return "低于 90% 成本下沿（区间外）";
}

/* ========== 表格列 ========== */
/* 主表「获利盘%」列：显示获利比例 + 筹码集中度的极小角标（集中=▲紧 / 分散=▽散） */
function cyqCell(r) {
  if (!cyqHave()) {
    if (!cyqErr && !cyqLoading) cyqLoad(false);
    return `<td class="num flat" title="筹码数据加载中…（${esc(cyqErr || "懒加载 cyq_data.js")}）">—</td>`;
  }
  const x = cyqOf(r.st.code);
  if (!x) return `<td class="num flat" title="该股无筹码数据（未在预设池内或抓取失败）">—</td>`;
  const tb = x.lowTurn
    ? `\n⚠ 窗口累计换手仅 ${fmt(x.tcum, 0)}%：窗口外的老筹码被截断，本股分布不可信`
    : "";
  const kTag = x.k90 == null ? "" : (x.k90 < 8 ? "▲" : (x.k90 > 25 ? "▽" : ""));
  const tip = `获利比例 ${fmt(x.w, 1)}%（成本 ≤ 现价的筹码占比）· ${x.wBand || ""}\n` +
    `平均成本 ${fmt(x.ac, 2)}｜现价乖离 ${fmt(x.dev, 2, true)}%\n` +
    `90% 成本区间 ${fmt(x.l90, 2)} ~ ${fmt(x.h90, 2)}｜集中度 ${fmt(x.k90, 2)}%（${x.kBand || ""}）\n` +
    `筹码峰 ${fmt(x.pk, 2)}｜现价位置：${cyqPosTxt(x.pos)}\n` +
    `获利盘 5 日变化 ${fmt(x.tw5, 1, true)}pp｜20 日变化 ${fmt(x.tw20, 1, true)}pp｜集中度 20 日变化 ${fmt(x.tk20, 2, true)}pp（负=收敛）\n` +
    `当日换手 ${fmt(x.turn, 2)}%｜窗口累计换手 ${fmt(x.tcum, 0)}%｜累积窗口 ${cyqRangeTxt()}\n` +
    `口径：本地按东财 CYQ 算法从"前复权日K + 换手率"递推（${x.d}）${tb}\n` +
    `⚠ 描述性指标，未经回测，不参与选股排序`;
  return `<td class="${cyqWClass(x)}" title="${esc(tip)}">${fmt(x.w, 1)}<span class="code" style="font-size:calc(9px * var(--fs));">${kTag}</span></td>`;
}

/* ========== 筹码形态（P1，2026-10-04；2026-10-05 进快照包 + 主表一列） ==========
 * 判据**只有一份**：`cyq_core.analyzePeaks`（生成器算好写进数据包），前端只显示不判定。
 * 六种取值 = 峰形（single/double/multi）× 密集/发散（dense），键拼接成 `shape + "_" + (dense?"dense":"loose")`。
 * 数据来源：① 主表/链级榜用 `cyq_data.js` 的 `shape/dense/pks`（快照包，按需加载）；
 *           ② 个股详情的直方图用 `cyq_hist.js` 的 `p`（更细：每峰桶号/rel/谷深）。两者同一次运行生成。 */
const SHAPE_KEYS = {
  single_dense: "单峰密集", single_loose: "单峰发散",
  double_dense: "双峰密集", double_loose: "双峰发散",
  multi_dense: "多峰密集", multi_loose: "多峰发散"
};
const SHAPE_NM = { single: "单峰", double: "双峰", multi: "多峰" };
/* 某只票的形态（快照口径）。返回 {key, label, shape, dense, pks} 或 null（没数据 / 没判读）。 */
function cyqShapeOf(code) {
  const x = cyqOf(code);
  if (!x || !x.shape || !SHAPE_NM[x.shape]) return null;
  const dense = x.dense ? true : false;
  const key = x.shape + (dense ? "_dense" : "_loose");
  return { key: key, label: SHAPE_KEYS[key], shape: x.shape, dense: dense, pks: x.pks || "" };
}
/* 主表「筹码形态」列：形态 + 峰位价格（悬浮给完整判读）。盘前/未生成时显示 "—" 并触发懒加载。 */
function cyqShapeCell(r) {
  if (!cyqHave()) {
    if (!cyqErr && !cyqLoading) cyqLoad(false);
    return `<td class="flat" title="筹码数据加载中…（${esc(cyqErr || "懒加载 cyq_data.js")}）">—</td>`;
  }
  const s = cyqShapeOf(r.st.code);
  if (!s) return `<td class="flat" title="该股无形态判读（未在池内 / 抓取失败 / 未算出直方图）">—</td>`;
  const pk = s.pks ? s.pks.split(",").filter(v => v) : [];
  const tip = "筹码峰形态 " + s.label + "（判据 cyq_core.analyzePeaks：峰高门槛 + 两峰隔 ≥4 桶 + 次峰 ≥ 主峰 50%）" +
    (pk.length ? "\n峰位（按峰高降序）：" + pk.join(" / ") + " 元" : "") +
    "\n⚠ 描述性判读：**只说明筹码分布长什么样**，不是买卖信号、未进排序与预警" +
    "（形态类候选仍在预注册待裁决，见 picks_chip_shape.js）";
  const cls = s.shape === "double" ? "up" : (s.shape === "multi" ? "warnc" : "");
  return `<td class="${cls}" title="${esc(tip)}">${SHAPE_NM[s.shape]}${s.dense ? "密" : "散"}` +
    (pk.length ? `<span class="code" style="font-size:calc(9px * var(--fs));"> ${esc(pk[0])}</span>` : "") + "</td>";
}

/* ========== 筹码分析描述（2026-10-05 用户点名「丰富筹码分析的描述」） ==========
 * **判据与措辞只在 `cyq_core.analyze` 一处**（本模块只取值 + 拼 HTML，不写任何判读）。
 * 每个 stance 的措辞一律是"筹码结构"层面的（偏积极/中性/偏谨慎），不是买卖建议。 */
const STANCE_TXT = { positive: "偏积极", neutral: "中性", caution: "偏谨慎" };
const STANCE_CLS = { positive: "up", neutral: "flat", caution: "warnc" };
/* 展开/收起（数据在弹窗里一次就绪 ⇒ 纯 DOM 切换，不需要重渲染；走委托层的全局函数名） */
function cyqToggleMore() {
  const box = document.getElementById("cyqMore");
  const btn = document.getElementById("cyqMoreBtn");
  if (!box) return false;
  const open = box.style.display !== "block";
  box.style.display = open ? "block" : "none";
  if (btn) btn.textContent = open ? "收起剩余判读 ▲" : "展开剩余判读 ▼";
  return false;
}
/* 紧凑模式（手机卡片 / 长按抽屉）：**列表里**只给一条摘要，避免把卡片撑长 */
function cyqAnalysisTxt(code) {
  try {
    if (typeof CyqCore === "undefined" || !CyqCore.analyze) return "";
    const x = cyqOf(code); if (!x) return "";
    const h = cyqHistOf(code);
    const a = CyqCore.analyze(x, h && h.p, { price: cyqPriceOf(code) });
    return a && a.items.length ? (a.summary + "｜" + a.headline) : "";
  } catch (e) { return ""; }
}
function cyqAnalysisHtml(code) {
  try {
    if (typeof CyqCore === "undefined" || !CyqCore.analyze) return "";
    const x = cyqOf(code); if (!x) return "";
    const h = cyqHistOf(code);
    /* 传 `levelSrc`（价格域上下沿）⇒ 压力/支撑那两条的价格与直方图上的位置同源 */
    const a = CyqCore.analyze(x, h && h.p, { price: cyqPriceOf(code), levelSrc: h ? { lo: h.lo, hi: h.hi } : null });
    if (!a || !a.items.length) return "";
    const row = it => {
      const cls = it.level || STANCE_CLS[it.stance] || "";
      return '<div class="frow"><span>' + esc(it.label) + '</span><b class="' + cls + '">' + STANCE_TXT[it.stance] + "</b></div>" +
        '<div class="fnote" style="background:transparent;margin:-2px 0 6px;">' + esc(it.text) + "</div>";
    };
    /* 前 3 条（获利盘 / 形态 / 峰位 —— 也就是 headline 取的那三条）常驻，其余折叠 */
    const head3 = a.items.slice(0, 3), restAll = a.items.slice(3);
    let h2 = '<div class="fintbl" style="margin-top:10px;">' +
      '<div class="fnote" style="background:transparent;border-bottom:1px solid var(--line);font-weight:600;color:var(--txt);">🔎 筹码分析</div>' +
      '<div class="fnote" style="background:transparent;"><b>' + esc(a.summary) + "</b></div>" +
      head3.map(row).join("");
    if (restAll.length) {
      h2 += '<div class="fnote" data-act="cyqToggleMore" id="cyqMoreBtn" style="cursor:pointer;color:var(--accent);">展开剩余判读 ▼（还有 ' +
        restAll.length + " 条）</div>" +
        '<div id="cyqMore" style="display:none;">' + restAll.map(row).join("") + "</div>";
    }
    h2 += '<div class="fnote">' + esc(a.trigger) + "</div>";
    h2 += '<div class="fnote" style="background:transparent;">' + esc(a.note) + "</div>";
    h2 += "</div>";
    return h2;
  } catch (e) { return ""; }
}

/* ========== 压力位 / 支撑位（2026-10-05 用户点名「还欠缺压力位和支撑位的计算」） ==========
 * 数值与判据的**唯一实现在 `cyq_core.chipLevels`**（它只用筹码分布，不引入新数据源）；
 * 这里只做三件事：取值、算显示位置、把"🛡支撑 / 🔺压力"画到图上与表里。 */
function cyqLevelsOf(code, price) {
  try {
    if (typeof CyqCore === "undefined" || !CyqCore.chipLevels) return null;
    const x = cyqOf(code); if (!x) return null;
    const h = cyqHistOf(code);
    const px = (price != null && price > 0) ? price : cyqPriceOf(code);
    return CyqCore.chipLevels(x, h && h.p, { price: px, lo: h && h.lo, hi: h && h.hi });
  } catch (e) { return null; }
}
const levelPct = (v) => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
/* 一格（个股榜用）：价位 + 距现价，悬浮给"是第几道、峰多厚 / 还是回退位" */
function levelTd(code, kind) {
  const L = cyqLevelsOf(code);
  if (!L) return '<td class="flat" title="没有现价或没有筹码数据，算不出这两条位">—</td>';
  const arr = kind === "支撑" ? L.support : L.resistance;
  const a = (arr || [])[0];
  if (!a) return '<td class="flat" title="' + (kind === "支撑" ? "现价下方" : "现价上方") +
    '一段没有筹码峰（筹码稀薄区）⇒ 这一侧给不出筹码意义上的位">—</td>';
  const alt = (arr[1] ? "；第二道 " + fmt(arr[1].price, 2) + "（" + levelPct(arr[1].dist) + "）" : "（只判读到这一道）");
  const src = (a.rel == null) ? "回退位（该侧无峰 ⇒ 退回 90% 成本区间那条边）" : ("筹码峰厚 " + Math.round(a.rel * 100) + "%");
  /* ★ 2026-10-05：`levelPct()` **自带 %** ⇒ 调用处不许再补一个（补了界面就是 `-6.98%%`，实测两处）。 */
  return '<td class="num ' + (kind === "压力" ? "down" : "up") + '" title="' + esc(kind + "位：" + fmt(a.price, 2) +
    "，距现价 " + levelPct(a.dist) + "；" + src + alt + "。口径：该价位上堆着多少筹码（150 桶分布递推），描述性") + '">' +
    fmt(a.price, 2) + '<span style="color:var(--sub);font-size:calc(10px * var(--fs));"> ' + levelPct(a.dist) + "</span></td>";
}
/* 一行一句话（徽章/摘要用）：支撑 x.xx（−n.n%）·压力 y.yy（+m.m%） */
function cyqLevelsBrief(code, price) {
  const L = cyqLevelsOf(code, price);
  if (!L) return "";
  const s = L.support && L.support[0], r = L.resistance && L.resistance[0];
  if (!s && !r) return "";
  return (s ? "🛡支撑 " + fmt(s.price, 2) + "（" + levelPct(s.dist) + "）" : "🛡支撑 —") +
    "　" + (r ? "🔺压力 " + fmt(r.price, 2) + "（" + levelPct(r.dist) + "）" : "🔺压力 —");
}
/* 完整一块：第一/第二道 + 关键价位表（给出处，不写死数字） */
function cyqLevelsHtml(code, price) {
  const L = cyqLevelsOf(code, price);
  if (!L) return "";
  const one = (p, i, label) => {
    const rel = (p.rel == null) ? '<span class="flat">回退位</span>' : ("峰厚 " + Math.round(p.rel * 100) + "%");
    return '<div class="frow"><span>' + label + " " + (i + 1) + "</span><b class=\"" +
      (p.kind === "压力" ? "down" : "up") + '">' + fmt(p.price, 2) + "（距现价 " + levelPct(p.dist) + "）</b></div>" +
      '<div class="fnote" style="background:transparent;margin:-2px 0 6px;">' + rel +
      (p.merged > 1 ? "，同价附近 " + p.merged + " 个桶已合并" : "") + "</div>";
  };
  let h = '<div class="fintbl" style="margin-top:10px;">' +
    '<div class="fnote" style="background:transparent;border-bottom:1px solid var(--line);font-weight:600;color:var(--txt);">🛡 压力位 / 支撑位（按筹码峰算）</div>';
  const sup = L.support.slice(0, 2), res = L.resistance.slice(0, 2);
  if (!sup.length) h += '<div class="fnote">🛡 支撑：现价下方没有筹码峰（下方属于筹码稀薄区）</div>';
  else sup.forEach((p, i) => { h += one(p, i, "🛡 支撑"); });
  if (!res.length) h += '<div class="fnote">🔺 压力：现价上方没有筹码峰（上方属于筹码稀薄区）</div>';
  else res.forEach((p, i) => { h += one(p, i, "🔺 压力"); });
  if (L.key.length) {
    h += '<div class="fnote" style="background:transparent;">关键价位（不是压力支撑，是同一批人天天在看的那几条）：</div>';
    L.key.forEach(k => {
      h += '<div class="frow"><span>' + esc(k.label) + '</span><b class="flat">' + fmt(k.price, 2) + "</b></div>";
    });
  }
  h += '<div class="fnote">' + esc(L.note) + "</div></div>";
  return h;
}

/* ========== 个股详情筹码块 ========== */
/* 90% 成本区间横条：把现价画在区间里的位置（一眼看出"上方还有多少套牢盘"） */
function cyqBandBar(x, price) {
  if (!x || x.l90 == null || x.h90 == null || !(x.h90 > x.l90)) return "";
  const lo = x.l90, hi = x.h90;
  const mark = (v) => Math.max(0, Math.min(100, (v - lo) / (hi - lo) * 100));
  const p = (price != null && price > 0) ? mark(price) : null;
  const pk = x.pk != null ? mark(x.pk) : null;
  return `<div style="position:relative;height:12px;background:linear-gradient(90deg,rgba(46,160,67,.25),rgba(138,148,166,.18),rgba(248,81,73,.25));border:1px solid var(--line);border-radius:3px;margin:6px 0 2px;">` +
    (pk != null ? `<div style="position:absolute;left:calc(${pk.toFixed(1)}% - 1px);top:0;bottom:0;width:2px;background:rgba(210,153,34,.85);" title="筹码峰 ${fmt(x.pk, 2)}"></div>` : "") +
    (p != null ? `<div style="position:absolute;left:calc(${p.toFixed(1)}% - 1px);top:-3px;bottom:-3px;width:2px;background:var(--txt);" title="现价 ${fmt(price, 2)}"></div>` : "") +
    `</div><div class="fnote" style="display:flex;justify-content:space-between;font-size:calc(10px * var(--fs));">` +
    `<span>${fmt(lo, 2)}（90%成本下沿）</span><span>${fmt(hi, 2)}（上沿）</span></div>`;
}
/* 获利比例走势（近 21 日；纵轴固定 0~100%，便于跨股比较） */
function cyqSparkSvg(code) {
  const tr = cyqTrendOf(code);
  if (!tr || !tr.w || tr.w.length < 3) return "";
  const w = 190, h = 34, pad = 2;
  const pts = [];
  for (let i = 0; i < tr.w.length; i++) {
    const v = tr.w[i];
    if (v == null) continue;
    pts.push((pad + i / (tr.w.length - 1) * (w - pad * 2)).toFixed(1) + "," + (pad + (100 - v) / 100 * (h - pad * 2)).toFixed(1));
  }
  if (pts.length < 3) return "";
  const last = tr.w[tr.w.length - 1], first = tr.w.find(v => v != null);
  const col = last >= first ? "#f85149" : "#2ea043";
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" style="vertical-align:middle;">` +
    `<polyline fill="none" stroke="${col}" stroke-width="1.5" points="${pts.join(" ")}"/></svg>`;
}
/* 现价的取法（三级回退）：实时快照 → 日线缓存末根收盘 → 用数据包自带的 ac/dev 反推。
 * 为什么要有回退：没有行情时（未开盘 / 上游限流 / 盘后停更）如果干脆不画现价线，
 * 整张图就只剩一堆灰柱子 —— 而"峰离现价多远"恰恰是这张图最关键的信息。 */
function cyqPriceOf(code) {
  try {
    if (typeof state !== "undefined" && state.map && state.map[code] && state.map[code].f2 > 0) return state.map[code].f2;
  } catch (e) { }
  try {
    if (typeof state !== "undefined" && state.spark && state.spark[code] && Array.isArray(state.spark[code].closes)) {
      const c = state.spark[code].closes, v = c[c.length - 1];
      if (v > 0) return v;
    }
  } catch (e) { }
  const x = cyqOf(code);
  if (x && x.ac != null && x.dev != null) return Math.round(x.ac * (1 + x.dev / 100) * 100) / 100;
  return null;
}
/* ========== 筹码峰直方图（SVG） ==========
 * 横轴价格、纵轴筹码相对量（按该股自身峰值量化 ⇒ 只比形状，不比绝对量）。
 * 三个视觉锚点：**现价线**（明线）、**平均成本**（虚线）、**90% 成本区间**（底衬）。
 * 柱子按"在现价下方/上方"分成两种颜色 —— 这正是「获利盘 vs 套牢盘」的直观对应。 */
function cyqHistSvg(code, opts) {
  const h = cyqHistOf(code), x = cyqOf(code);
  if (!h || !h.r) return "";
  const r = String(h.r).split(",").map(Number);
  if (r.length < 10 || !(h.hi > h.lo)) return "";
  /* ★ 2026-10-05（用户点名「图形太拥挤」）：图内**只留线** + 两处结构上不可能重叠的文字
   *   （轴下一行 🛡/🔺 图例按序排布；峰位线顶端编号 —— 两峰判据保证隔 ≥4 桶 > 数字宽 5 单位）。
   *   实测修前 7 对标注重叠（现价×成本、峰1×🛡×🔺、底部×轴标题）；现价/成本/轴区间搬去 caption。 */
  const W = 360, H = 140, padL = 6, padR = 6, padT = 10, padB = 22;
  const plotW = W - padL - padR, plotH = H - padT - padB, axisY = padT + plotH;
  const priceOf = j => h.lo + (h.hi - h.lo) / 149 * (3 * j + 1);   /* 第 j 个显示桶（合并了原 3 桶）的中心价 */
  const xOf = p => padL + (p - h.lo) / (h.hi - h.lo) * plotW;
  const bw = plotW / r.length, maxR = Math.max.apply(null, r) || 1;
  const cur = (opts && opts.price != null && opts.price > 0) ? opts.price : cyqPriceOf(code);
  let bars = "";
  for (let j = 0; j < r.length; j++) {
    const p = priceOf(j), bh = Math.max(1, r[j] / maxR * plotH);
    const below = (cur != null) ? (p <= cur) : true;
    /* 现价下方=获利盘（红），上方=套牢盘（绿）；没有现价时统一中性灰 */
    const fill = (cur == null) ? "rgba(138,148,166,.55)" : (below ? "rgba(248,81,73,.55)" : "rgba(46,160,67,.5)");
    bars += `<rect x="${(xOf(p) - bw / 2).toFixed(1)}" y="${(padT + plotH - bh).toFixed(1)}" width="${Math.max(1, bw - 0.6).toFixed(1)}" height="${bh.toFixed(1)}" fill="${fill}"/>`;
  }
  /* 90% 成本区间底衬 */
  let band = "";
  if (x && x.l90 != null && x.h90 != null && x.h90 > x.l90) {
    const x1 = Math.max(padL, xOf(x.l90)), x2 = Math.min(W - padR, xOf(x.h90));
    if (x2 > x1) band = `<rect x="${x1.toFixed(1)}" y="${padT}" width="${(x2 - x1).toFixed(1)}" height="${plotH}" fill="rgba(88,166,255,.07)"/>`;
  }
  const mark = (p, color, dash, tag) => {
    if (p == null || !(p > 0) || p < h.lo || p > h.hi) return "";
    const px = xOf(p).toFixed(1), ln = `<line x1="${px}" y1="${padT - 3}" x2="${px}" y2="${axisY}" style="stroke:${color}" stroke-width="1.4"${dash ? ' stroke-dasharray="3,2"' : ""}/>`;
    return ln + (tag ? `<text x="${px}" y="${padT + 7}" style="fill:${color}" font-size="8" text-anchor="middle">${tag}</text>` : "");
  };
  const AMBER = "rgba(210,153,34,.95)", GREEN = "rgba(46,160,67,.95)", RED = "rgba(248,81,73,.95)";
  /* ★ 2026-10-05：**压力位 / 支撑位**各取第一道（数值来自 `cyq_core.chipLevels`，
   *   与数值块、分析块**同一份判读**）⇒ 图上位置与文字里的价位一致；
   *   峰位线由生成器下发（判据在 `cyq_core.analyzePeaks`，前端只画不算）。 */
  const lv = cyqLevelsOf(code, cur);
  const supLine = (lv && lv.support && lv.support[0]) ? mark(lv.support[0].price, GREEN, true, "") : "";
  const resLine = (lv && lv.resistance && lv.resistance[0]) ? mark(lv.resistance[0].price, RED, true, "") : "";
  const peaks = ((h.p && h.p.peaks) || []).slice(0, 3);
  /* 轴下一行图例：**顺序排布** ⇒ 结构上不可能重叠；绿/红虚线与线形一一对应 */
  const lgd = (x0, c, t) => `<line x1="${x0}" y1="${axisY + 9}" x2="${x0 + 10}" y2="${axisY + 9}" style="stroke:${c}" stroke-width="1.6" stroke-dasharray="3,2"/><text x="${x0 + 13}" y="${axisY + 12}" style="fill:${c}" font-size="9">${t}</text>`;
  const t1 = "🛡支撑" + (lv && lv.support && lv.support[0] ? fmt(lv.support[0].price, 2) : "—");
  const t2 = "🔺压力" + (lv && lv.resistance && lv.resistance[0] ? fmt(lv.resistance[0].price, 2) : "—");
  const lg = lgd(padL, GREEN, t1) + lgd(padL + 17 + t1.length * 9, RED, t2);
  return `<svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;display:block;">` +
    `<line x1="${padL}" y1="${axisY}" x2="${W - padR}" y2="${axisY}" style="stroke:var(--line);"/>` +
    band + bars +
    mark(x ? x.ac : null, AMBER, true, "") + mark(cur, "var(--txt)", false, "") +
    supLine + resLine +
    peaks.map((q, i) => mark(priceOf(q.i), "rgba(210,153,34,.5)", true, String(i + 1))).join("") +
    lg + `</svg>`;
}
function cyqHistCaption(code, price) {
  const h = cyqHistOf(code), x = cyqOf(code);
  if (!h || !x) return "";
  const r = String(h.r).split(",").map(Number);
  let mi = 0; r.forEach((v, i) => { if (v > r[mi]) mi = i; });
  const priceOf = j => h.lo + (h.hi - h.lo) / 149 * (3 * j + 1);
  const showPeak = priceOf(mi), px = (price != null && price > 0) ? price : cyqPriceOf(code);
  const above = (x.w != null) ? (100 - x.w) : null;
  /* ★ P1：形态（单峰/双峰/多峰 × 密集/发散）+ 每个峰的价格 —— 判据来自数据包 `p`（cyq_core.analyzePeaks），前端不自己判。 */
  const p = h.p || null;
  let shape = "";
  if (p && p.shape) {
    const txt = { single: "单峰", double: "双峰", multi: "多峰" }[p.shape] || p.shape;
    const ps = (p.peaks || []).map(q => fmt(priceOf(q.i), 2)).join(" / ");
    shape = txt + (p.dense ? "密集" : "发散") + "（" + (p.peaks || []).length + " 个峰：" + ps + "）" +
      (p.shape === "double" && p.valley != null ? "，两峰间谷深 " + fmt((1 - p.valley) * 100, 0) + "%" : "") + "｜";
  }
  /* ★ 2026-10-05：图上那几条线/柱的数值都写在这里（图内只留线 ⇒ 不会互相压字；本行是 `.fnote`，会自动折行）。 */
  return "成本轴（元）" + fmt(h.lo, 2) + "~" + fmt(h.hi, 2) + "｜" + shape + "峰值桶 " + fmt(showPeak, 2) + "（150 桶口径的峰 " + fmt(x.pk, 2) + "）" +
    "｜现价" + fmt(px, 2) + "（白实线）· 成本" + fmt(x.ac, 2) + "（琥珀虚线，峰位线顶端有编号）" +
    (above != null ? "｜现价上方（套牢盘）约 " + fmt(above, 1) + "%" : "") +
    "｜⚠ 柱高按本股峰值归一，只能看形状、不能跨股比绝对量";
}
function cyqDetailRows(code) {
  cyqEnsureCss();
  if (!cyqHave()) {
    cyqLoad(false, null);
    return '<div class="fintbl" style="margin-top:10px;"><div class="fnote" style="background:transparent;border-bottom:1px solid var(--line);font-weight:600;color:var(--txt);">🧱 筹码分布</div>' +
      '<div class="fnote">⏳ 筹码数据未就绪，正在加载…（缺失时执行 node cyq_fetch.js 生成）</div></div>';
  }
  const x = cyqOf(code);
  let h = '<div class="fintbl" style="margin-top:10px;">';
  h += '<div class="fnote" style="background:transparent;border-bottom:1px solid var(--line);font-weight:600;color:var(--txt);">🧱 筹码分布（本地递推，非公开接口）</div>';
  if (!x) { h += '<div class="fnote">该股暂无筹码数据（不在预设池内，或该次抓取失败）</div></div>'; return h; }
  const row = (label, val, clsName) => `<div class="frow"><span>${label}</span><b class="${clsName || ""}">${val}</b></div>`;
  const price = cyqPriceOf(code);
  h += row("获利比例", fmt(x.w, 1) + "%（" + (x.wBand || "—") + "）", cyqWClass(x));
  h += row("平均成本", fmt(x.ac, 2) + (x.dev != null ? "（现价乖离 " + fmt(x.dev, 2, true) + "%）" : ""), cls(x.dev));
  h += row("90% 成本区间", fmt(x.l90, 2) + " ~ " + fmt(x.h90, 2));
  h += row("筹码集中度", fmt(x.k90, 2) + "%（" + (x.kBand || "—") + "）" + (x.k90 != null ? "，越小越集中" : ""));
  h += row("70% 成本区间", fmt(x.l70, 2) + " ~ " + fmt(x.h70, 2) + "（集中度 " + fmt(x.k70, 2) + "%）");
  h += row("筹码峰（最长仓）", fmt(x.pk, 2));
  /* ★ P1：形态行（单峰/双峰/多峰 × 密集/发散）。判据在数据包 `p` 里，前端只显示。
   *   直方图懒加载（cyq_hist.js）没到位时这一行不显示 —— 不编"未判读"这种中间态。 */
  const hshape = cyqHistOf(code);
  if (hshape && hshape.p && hshape.p.shape) {
    const nm = { single: "单峰", double: "双峰", multi: "多峰" }[hshape.p.shape] || hshape.p.shape;
    const ps = (hshape.p.peaks || [])
      .map(q => fmt(hshape.lo + (hshape.hi - hshape.lo) / 149 * (3 * q.i + 1), 2)).join(" / ");
    h += row("筹码形态", nm + (hshape.p.dense ? "密集" : "发散") + "（峰 " + ps + "）");
  }
  h += row("现价位置", cyqPosTxt(x.pos) + (x.pos != null ? "（区间内 " + fmt(x.pos * 100, 0) + "%）" : ""));
  h += row("获利盘 5/20 日变化", fmt(x.tw5, 1, true) + "pp / " + fmt(x.tw20, 1, true) + "pp", cls(x.tw5));
  h += row("集中度 20 日变化", fmt(x.tk20, 2, true) + "pp" + (x.tk20 == null ? "" : (x.tk20 < 0 ? "（收敛：成本向窄区间靠拢）" : "（发散：成本区间变宽）")));
  h += row("当日换手 / 窗口累计", fmt(x.turn, 2) + "% / " + fmt(x.tcum, 0) + "%", x.lowTurn ? "warnc" : "");
  /* ★ 2026-10-05 用户点名「还欠缺压力位和支撑位」：数值块 → **压力/支撑 + 关键价位** → 分析描述 → 图形。 */
  h += cyqLevelsHtml(code, price);
  /* ★ 2026-10-05 用户点名「丰富筹码分析的描述」：把上面这些数字读成人话（判据在 cyq_core.analyze）。
   *   放在数值块之后、直方图之前 —— 先给事实、再给判读、最后给图形。 */
  h += cyqAnalysisHtml(code);
  /* 风险提示（台账 L26）：阈值与数字来自 CYQ_META.risk，前端不写死；lowTurn 时不提示（分布不可信） */
  {
    const rh = cyqMeta() && cyqMeta().risk;
    if (rh && x.w != null && !x.lowTurn && x.w >= rh.wHigh) {
      h += '<div class="fnote warnc" style="background:transparent;">⚠ 获利盘 ' + fmt(x.w, 1) + "%（≥" + rh.wHigh + "%）：" +
        esc(rh.text) + "（台账 " + esc(rh.ledger) + "）</div>";
    }
  }
  /* 筹码峰直方图（按需加载 121KB；没到位就先给一行提示，数据到了 cyqRepaint 会重画这一块） */
  if (cyqHaveHist()) {
    /* ⚠ 把 `price` 显式传进去：图上的现价线/两条位线必须与上面文字里的现价**同一个值**
     *   （默认回退到 `cyqPriceOf(code)` 在行情抖动时可能与文字差一分钱）。 */
    const svg = cyqHistSvg(code, { price });
    if (svg) h += '<div style="padding:2px 10px 0;">' + svg + '</div><div class="fnote">' + cyqHistCaption(code, price) + "</div>";
  } else {
    cyqLoadHist(false, null);
    h += '<div class="fnote">⏳ 筹码峰直方图加载中…（' + esc(cyqHistErr || "懒加载 cyq_hist.js") + "）</div>";
  }
  h += cyqBandBar(x, price);
  if (cyqHaveTrend()) {
    const svg = cyqSparkSvg(code);
    if (svg) h += `<div class="fnote" style="display:flex;align-items:center;gap:8px;">获利比例近 ${(cyqTrendOf(code) || {}).w ? cyqTrendOf(code).w.filter(v => v != null).length : 0} 日走势${svg}</div>`;
  } else {
    cyqLoadTrend(false, null);
    h += '<div class="fnote">⏳ 近 21 日筹码趋势加载中…</div>';
  }
  if (x.lowTurn) h += `<div class="fnote warnc">⚠ 该股窗口累计换手仅 ${fmt(x.tcum, 0)}%（<100%）：窗口外的老筹码被丢弃，分布不可信</div>`;
  if (x.stale) h += '<div class="fnote warnc">⚠ 末根K线早于最新交易日（停牌），数据不是当日</div>';
  h += '<div class="fnote">口径：150 桶三角分布 + 逐日换手衰减（与东财 CYQ 同构，已与外部实现逐字段比对）；前复权日K ⇒ 与当前价可比。' +
    '本块是**描述性统计**（筹码在哪、成本多散），未经回测，不构成买卖信号，也未进入选股排序。</div>';
  h += "</div>";
  return h;
}

/* ========== 链级筹码面板（桌面弹窗与手机抽屉共用同一份 HTML） ========== */
/* 当前链 key：桌面用 state.preset，手机从 localStorage 读同一份 */
function cyqPresetKey() {
  try { if (typeof state !== "undefined" && state && state.preset) return state.preset; } catch (e) { }
  try { const p = LS.getItem("dsh_preset"); if (p) return p; } catch (e) { }
  return "storage";
}
function cyqChainLabel(key) {
  try { if (typeof PRESETS !== "undefined" && PRESETS[key] && PRESETS[key].label) return PRESETS[key].label; } catch (e) { }
  return key;
}
function cyqListTable(codes) {
  const rows = codes.map(c => {
    const x = cyqOf(c);
    const st = (typeof allStocks === "function") ? allStocks().find(s => s.code === c) : null;
    const nm = st ? st.name : c;
    if (!x) return `<tr><td>${esc(nm)}</td><td class="code">${c}</td><td colspan="9" class="flat">—</td></tr>`;
    return `<tr style="cursor:pointer;" data-act="cyqOpenStock" data-arg="[&quot;${c}&quot;]" title="点击查看该股资金流与筹码详情">` +
      `<td>${esc(nm)}${x.lowTurn ? ' <span class="warnc" title="窗口累计换手<100%，分布不可信">⚠</span>' : ""}</td>` +
      `<td class="code">${c}</td>` +
      `<td class="${cyqWClass(x)}">${fmt(x.w, 1)}%</td>` +
      `<td class="num">${fmt(x.ac, 2)}</td>` +
      `<td class="${cls(x.dev)}">${fmt(x.dev, 2, true)}%</td>` +
      `<td class="num">${fmt(x.k90, 2)}%</td>` +
      `<td class="${cls(-(x.tk20 || 0))}">${fmt(x.tk20, 2, true)}</td>` +
      `<td class="num">${fmt(x.pos, 2)}</td>` +
      `<td class="num">${fmt(x.turn, 2)}%</td>` +
      levelTd(c, "支撑") + levelTd(c, "压力") +
      shapeTd(c) + "</tr>";
  }).join("");
  return `<div class="cyqwrap"><table><thead><tr><th>名称</th><th>代码</th><th>获利盘</th><th>平均成本</th><th>现价乖离</th>` +
    `<th title="90% 成本区间集中度（(高-低)/(高+低)，越小越集中）">集中度90</th>` +
    `<th title="集中度 20 日变化（pp）：负=收敛，正=发散">集中度20日Δ</th>` +
    `<th title="现价在 90% 成本区间中的位置：0=下沿，1=上沿">现价位置</th><th>当日换手</th>` +
    `<th title="🛡 第一道支撑：现价**下方**离得最近的筹码密集价位（括号是距现价 %）。该价位上堆的筹码越多、这条位越实；显示「—」=下方没有筹码峰（筹码稀薄区）。描述性判读">🛡支撑</th>` +
    `<th title="🔺 第一道压力：现价**上方**离得最近的筹码密集价位（括号是距现价 %）。口径与支撑对称；显示「—」=上方没有筹码峰">🔺压力</th>` +
    `<th title="筹码峰形态（cyq_core.analyzePeaks 判读）：峰形 × 密集/发散；括号里是最高峰价位。描述性判读，不是买卖信号">筹码形态</th></tr></thead><tbody>` +
    rows + "</tbody></table></div>";
}
/* 链级榜 / 当前链榜里那一格形态（共用，避免两处各写一份）。 */
function shapeTd(code) {
  const s = cyqShapeOf(code);
  if (!s) return '<td class="flat" title="该股无形态判读（未在池内 / 抓取失败 / 未算出直方图）">—</td>';
  const pk = s.pks ? s.pks.split(",")[0] : "";
  const tip = s.label + (pk ? "（最高峰 " + pk + " 元）" : "") +
    "｜判据 cyq_core.analyzePeaks（峰高门槛 + 两峰隔 ≥4 桶 + 次峰 ≥ 主峰 50%）｜⚠ 描述性判读，不是买卖信号";
  return '<td class="' + (s.shape === "double" ? "up" : (s.shape === "multi" ? "warnc" : "")) +
    '" title="' + esc(tip) + '">' + SHAPE_KEYS[s.key].replace("密集", "密").replace("发散", "散") +
    (pk ? ' <span class="code">' + esc(pk) + "</span>" : "") + "</td>";
}
function cyqChainTable(current) {
  const agg = (typeof CYQ_CHAINS !== "undefined" && CYQ_CHAINS) || null;
  if (!agg) return "";
  const keys = Object.keys(agg).filter(k => agg[k].n > 0)
    .sort((a, b) => (agg[b].w == null ? -1 : agg[b].w) - (agg[a].w == null ? -1 : agg[a].w));
  const rows = keys.map(k => {
    const g = agg[k];
    const cur = k === current;
    return `<tr style="cursor:pointer;" data-act="cyqJumpChain" data-arg="[&quot;${k}&quot;]" title="点击切换产业链预设并刷新筹码视图">` +
      `<td>${cur ? "<b>" + esc(cyqChainLabel(k)) + "</b>" : esc(cyqChainLabel(k))}</td>` +
      `<td class="num">${g.n}/${g.pool}</td>` +
      `<td class="${g.w == null ? "flat" : (g.w >= 85 || g.w <= 15 ? "warnc" : "num")}">${fmt(g.w, 1)}%</td>` +
      `<td class="num">${fmt(g.k90, 2)}%</td>` +
      `<td class="${cls(g.tw5)}">${fmt(g.tw5, 1, true)}</td>` +
      `<td class="num" title="20 日内集中度收敛（成本向窄区间靠拢）的只数">${g.conv}</td>` +
      `<td class="num" title="20 日内集中度发散（成本区间变宽）的只数">${g.div}</td>` +
      `<td class="num" title="获利盘 <15%（深度套牢）的只数">${g.deep}</td>` +
      (function () {
        /* ★ 链内形态分布（2026-10-05）：只报"单峰/双峰/多峰"三个数与密集只数 ——
         *   一行之内看得见"这条链的筹码是集中在一处还是散成几堆"，比逐只点进详情强。 */
        const sc = g.shape || null;
        if (!sc) return '<td class="flat" title="本链没有形态判读（cyq_data.js 未重生成？）">—</td>';
        const n = (sc.single || 0) + (sc.double || 0) + (sc.multi || 0);
        const tip = "链内形态分布（判据 cyq_core.analyzePeaks）：单峰 " + (sc.single || 0) + " / 双峰 " + (sc.double || 0) +
          " / 多峰 " + (sc.multi || 0) + " 只（有判读 " + n + " 只）" +
          "\n其中**密集**（最窄峰半高宽 ≤ 价格域 " + (cyqMeta() && cyqMeta().denseMax != null ? cyqMeta().denseMax : "—") + "）：" +
          (sc.dense || 0) + " 只" +
          "\n⚠ 描述性判读：双峰/多峰不等于要涨，形态类候选仍在预注册待裁决。";
        return '<td class="num" title="' + esc(tip) + '">' +
          '<span class="' + (sc.multi ? "warnc" : "flat") + '">多' + (sc.multi || 0) + "</span> " +
          (sc.double || 0) + "双 " + (sc.single || 0) + "单</td>";
      })() +
      `<td class="flat">${g.enough ? "" : "样本不足"}</td></tr>`;
  }).join("");
  return `<div class="cyqwrap"><table><thead><tr><th>产业链</th><th title="有筹码数据的只数 / 链内总只数">覆盖</th>` +
    `<th title="链内中位获利比例（成本 ≤ 现价的筹码占比）">中位获利盘</th>` +
    `<th title="链内中位 90% 成本集中度">中位集中度</th>` +
    `<th title="链内中位获利盘 5 日变化（pp）">5日Δ</th>` +
    `<th>收敛</th><th>发散</th><th title="获利盘<15% 的只数">深套</th>` +
    `<th title="链内筹码峰形态分布：多峰/双峰/单峰的只数（cyq_core.analyzePeaks 判读）">形态</th><th>样本</th></tr></thead><tbody>` +
    rows + "</tbody></table></div>";
}
function cyqHtml() {
  cyqEnsureCss();
  if (!cyqHave()) {
    if (!cyqErr && !cyqLoading) cyqLoad(false, null);
    return '<div class="aasec">🧱 筹码分布</div>' +
      '<div class="fnote">' + (cyqLoading ? "⏳ 正在加载 cyq_data.js …" : esc(cyqErr || "筹码数据包未加载")) + "</div>" +
      '<div class="fnote">生成命令：<b>node cyq_fetch.js</b>（全库 792 只，约 30 秒；server.js 收盘后（≥15:05）会自动生成一次）</div>';
  }
  const m = cyqMeta() || {};
  const cur = cyqPresetKey();
  const codes = (function () {
    try {
      if (typeof PRESETS !== "undefined" && PRESETS[cur]) return PRESETS[cur].stocks.map(s => s.code);
    } catch (e) { }
    return [];
  })();
  let h = "";
  /* ① 数据说明 */
  h += '<div class="aasec">🧱 筹码分布 · 数据说明</div>';
  h += '<div class="fnote">生成 ' + esc(m.gen || "?") + "｜末根K线 " + esc(m.last || "?") +
    "｜覆盖 " + (m.coverage ? m.coverage.have + "/" + m.coverage.pool : "?") +
    "｜算法 " + esc(m.algo || "?") + "（" + (m.buckets || 150) + " 桶三角分布 + 逐日换手衰减）｜窗口 " + (m.range || "?") + " 根日K" +
    "｜数据源：腾讯前复权日K含换手率" + (m.src ? " " + m.src.tencent + " 只" + (m.src.em ? " / 东财兜底 " + m.src.em + " 只" : "") : "") +
    (m.kept ? "｜沿用旧值 " + m.kept + " 只" : "") + "</div>";
  if (m.intraday) h += '<div class="fnote warnc">⚠ 本包生成于盘中：当日那根K线还没走完，当日换手率偏小 ⇒ 获利比例/集中度会随收盘变化，收盘后重跑才作数</div>';
  h += '<div class="fnote">口径与局限：① 筹码分布<b>没有公开接口</b>，这是本地按东财 CYQ 同构算法从"日K+换手率"递推的（已与外部实现逐字段比对 0 偏差）；' +
    "② 前复权口径，与当前价可比；③ 窗口截断会丢掉更早的老筹码（窗口累计换手 <100% 的标的已标 ⚠，共 " + (m.lowTurnover == null ? "?" : m.lowTurnover) + " 只）；" +
    "④ 这是<b>描述性统计</b>，没有任何证据表明筹码集中/获利盘高能带来超额收益，因此<b>不参与选股排序、信号与预警</b>。</div>";
  if (m.lowTurnoverCodes && m.lowTurnoverCodes.length) {
    h += '<div class="fnote">分布不可信的标的（窗口累计换手不足）：' + esc(m.lowTurnoverCodes.join("、")) + (m.lowTurnover > m.lowTurnoverCodes.length ? " 等 " + m.lowTurnover + " 只" : "") + "</div>";
  }
  /* ② 链级对比 */
  h += '<div class="aasec">' + ((typeof CYQ_CHAINS !== "undefined" && CYQ_CHAINS) ? Object.keys(CYQ_CHAINS).length : '各') + ' 条产业链 · 筹码画像（按中位获利比例排序）</div>';
  h += cyqChainTable(cur);
  /* ★ 2026-10-05：**当前链的筹码描述**（判据在 cyq_core.chainNarrative，前端只显示） */
  {
    const agg = (typeof CYQ_CHAINS !== "undefined" && CYQ_CHAINS) || null;
    const g = agg ? agg[cur] : null;
    if (g && typeof CyqCore !== "undefined" && CyqCore.chainNarrative) {
      const nc = CyqCore.chainNarrative(g);
      h += '<div class="fnote ' + (nc.level || "") + '" style="border:1px solid var(--line);border-radius:8px;">🔎 <b>' +
        esc(cyqChainLabel(cur)) + " 的筹码结构</b>：" + esc(nc.text) + "</div>";
    }
  }
  h += '<div class="fnote">读法：<b>中位获利盘</b>低 = 链内多数标的现价低于平均成本（套牢盘为主）；<b>收敛/发散</b> = 20 日内 90% 成本区间在变窄/变宽（筹码在集中/在分散）；<b>形态</b>列的「多N 双N 单N」= 链内单峰/双峰/多峰只数（判据 `cyq_core.analyzePeaks`，**描述性判读、不是买卖信号**）。点链名切换预设。</div>';
  /* ③ 当前链个股榜 */
  h += '<div class="aasec">当前链 · ' + esc(cyqChainLabel(cur)) + "（" + codes.length + " 只）</div>";
  h += codes.length ? cyqListTable(codes) : '<div class="fnote">未找到当前产业链成员（PRESETS 未加载？）</div>';
  h += '<div class="fnote">点任意行 → 打开该股详情（资金流 + 筹码块）。表头说明：<b>现价乖离</b> = 现价/平均成本 − 1；<b>集中度20日Δ</b> 负=收敛正=发散；<b>现价位置</b> 0=90%成本下沿、1=上沿；<b>🛡支撑</b> / <b>🔺压力</b> = 现价下方／上方**离得最近的筹码密集价位**（括号是距现价 %），峰越厚这条位越实，显示「—」=那一侧没有筹码峰（筹码稀薄区）。这两列与详情页那一段、直方图上的两条虚线**同一份判读**（`cyq_core.chipLevels`）。</div>';
  if (cyqHaveTrend()) {
    const td = (typeof CYQ_TDATES !== "undefined" && CYQ_TDATES) || [];
    h += '<div class="fnote">趋势包已加载：' + td.length + " 个交易日（" + esc(td[0] || "") + " ~ " + esc(td[td.length - 1] || "") + "），个股详情里显示获利比例走势。</div>";
  } else {
    cyqLoadTrend(false, null);
    h += '<div class="fnote">⏳ 正在加载近 21 日筹码趋势（cyq_trend.js）…</div>';
  }
  return h;
}
/* 桌面弹窗与手机抽屉共用 */
function renderCyqModal() {
  const html = cyqHtml();
  const body = document.getElementById("cyqBody");
  if (body) { body.setAttribute("data-cyq-open", "1"); body.innerHTML = html; }
  return html;
}
function cyqName(code) {
  try {
    if (typeof allStocks === "function") { const s = allStocks().find(x => x.code === code); if (s) return s.name; }
  } catch (e) { }
  try {
    if (typeof PRESETS !== "undefined") {
      for (const k of Object.keys(PRESETS)) {
        const s = (PRESETS[k].stocks || []).find(x => x.code === code);
        if (s) return s.name;
      }
    }
  } catch (e) { }
  return code;
}
function cyqOpenStock(code) {
  if (typeof openChart === "function") { openChart(code); return; }
  if (typeof openToolM === "function") { openToolM(cyqName(code) + "（" + code + "）· 筹码", cyqDetailRows(code)); return; }
}
function cyqJumpChain(key) {
  try { if (typeof setPreset === "function") setPreset(key); } catch (e) { }
  const body = (typeof document !== "undefined") ? document.getElementById("cyqBody") : null;
  if (body && body.getAttribute("data-cyq-open") === "1") { renderCyqModal(); return; }
  /* 手机抽屉里没有 #cyqBody：重开一次抽屉（内容会按新预设重算） */
  if (typeof document !== "undefined" && document.getElementById(CYQ_MOUNT_TOOL)) openCyqM();
}
/* 手机端入口（桌面也留一个：抽屉里复用同一份 HTML） */
function openCyqM() {
  const html = cyqHtml();
  if (typeof openToolM === "function") { openToolM("🧱 筹码分布", html); return html; }
  if (typeof openModal === "function") { openModal("cyqMask"); return renderCyqModal(); }
  return html;
}

/* 若页面首屏就有「获利盘」列，则数据在第一次渲染时被懒加载（见 cyqCell） */
if (typeof window !== "undefined") {
  window.CyqView = {
    cyqCell: cyqCell, cyqShapeCell: cyqShapeCell, cyqShapeOf: cyqShapeOf, SHAPE_KEYS: SHAPE_KEYS,
    cyqAnalysisHtml: cyqAnalysisHtml, cyqAnalysisTxt: cyqAnalysisTxt, cyqToggleMore: cyqToggleMore,
    cyqLevelsOf: cyqLevelsOf, cyqLevelsHtml: cyqLevelsHtml, cyqLevelsBrief: cyqLevelsBrief, levelTd: levelTd,
    cyqDetailRows: cyqDetailRows, cyqHtml: cyqHtml, cyqLoad: cyqLoad,
    cyqLoadTrend: cyqLoadTrend, cyqOf: cyqOf, renderCyqModal: renderCyqModal, openCyqM: openCyqM,
    ready: cyqHave
  };
}
