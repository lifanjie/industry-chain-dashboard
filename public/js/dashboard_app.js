"use strict";
let usWatch = loadUSWatch();
let usQuote = {}, usSpark = {}, usFx = "", usTime = "";   // 行情/5日K线/汇率/时间缓存（避免刷新互相覆盖）
let usSortMode = {};                                       // 每张主题卡的排序方向：down=跌幅优先(默认) up=涨幅优先
function loadUSWatch() {
  try {
    const v = LS.getItem("dsh_uswatch");
    if (v) { const a = JSON.parse(v); if (Array.isArray(a) && a.length && a.every(x => x && x.c && x.l)) {
      // 旧版韩股代码迁移为美股 OTC 代码（emKRX000660 → usSKHY / 105.USSKHY）
      const migrate = { emKRX000660: { c: "usSKHY", secid: "105.USSKHY" }, emKRX005930: { c: "usSSNLF", secid: "105.SSNLF" } };
      a.forEach(x => { const m = migrate[x.c]; if (m) { x.c = m.c; x.secid = m.secid; } });
      return a;
    } }
  } catch(e){}
  return US_DEFAULT.map(x => ({ c: x.c, l: x.l, g: x.g, tag: x.tag, src: x.src, secid: x.secid }));
}
function saveUSWatch() { try { LS.setItem("dsh_uswatch", JSON.stringify(usWatch)); } catch(e){} }
function resetUSWatch() { usWatch = US_DEFAULT.map(x => ({ c: x.c, l: x.l, g: x.g, tag: x.tag, src: x.src, secid: x.secid })); saveUSWatch(); renderUSWatchModal(); refresh(); }
function toggleUSSort(g) { usSortMode[g] = usSortMode[g] === "up" ? "down" : "up"; renderUS(); }
function usGroupLabel(g) { const gr = US_GROUPS.find(x => x.g === g); return gr ? gr.icon + " " + gr.l : g; }
function renderUSWatchModal() {
  const box = document.getElementById("usList");
  document.getElementById("usCount").textContent = usWatch.length;
  const rb = document.getElementById("usResetBtn");
  if (rb) rb.textContent = "恢复默认 " + US_DEFAULT.length + " 只";
  box.innerHTML = usWatch.map(x =>
    `<div class="witem"><span class="wname">${esc(x.l)}</span><span class="wcode">${x.c}</span><span class="wseg">${esc(usGroupLabel(x.g))}${x.src === "em" ? ' <span class="tg">东财全球</span>' : ""}</span><button class="wdel" data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;removeUSItem&quot;,[&quot;${x.c}&quot;,&quot;${x.g}&quot;]]]">移除</button></div>`
  ).join("") || '<div class="wempty">暂无，请添加</div>';
}
function addUSItem() {
  const raw = document.getElementById("usAddCode").value.trim();
  const l = document.getElementById("usAddLabel").value.trim();
  const g = document.getElementById("usAddGroup").value;
  if (!raw) return;
  // 含 "." → 东财全球代码（如 100.KRX000660）；否则腾讯代码（us/hk）
  let item = { c: raw, l: l || raw, g };
  if (raw.indexOf(".") > 0) item = { c: "em" + raw.replace(/^[0-9]+\./, ""), l: l || raw, g, src: "em", secid: raw };
  if (usWatch.some(x => x.c === item.c && x.g === g)) { document.getElementById("usAddCode").value = ""; return; }
  usWatch.push(item);
  saveUSWatch(); renderUSWatchModal(); refresh();
  document.getElementById("usAddCode").value = ""; document.getElementById("usAddLabel").value = "";
}
function removeUSItem(c, g) {
  usWatch = usWatch.filter(x => !(x.c === c && (g === undefined || x.g === g)));
  saveUSWatch(); renderUSWatchModal(); refresh();
}
function usSparkSvg(x) {
  const arr = usSpark[x.c];
  if (!arr || arr.length < 2) return "";
  const closes = arr.map(p => p.c);
  const up = closes[closes.length - 1] >= closes[0];
  const col = up ? "#f85149" : "#2ea043";
  const w = 36, h = 10, pad = 1;
  const mn = Math.min(...closes), mx = Math.max(...closes), span = (mx - mn) || 1;
  const pts = closes.map((v, i) => (pad + i / (closes.length - 1) * (w - pad * 2)).toFixed(1) + "," + (pad + (mx - v) / span * (h - pad * 2)).toFixed(1)).join(" ");
  return `<svg width="${w}" height="${h}" style="vertical-align:middle;margin-left:4px;" title="近5日收盘"><polyline fill="none" stroke="${col}" stroke-width="1.2" points="${pts}"/></svg>`;
}
function usItemHtml(x, q, small, titleExtra) {
  const pct = q.pct;
  const arrow = pct > 0 ? "▲" : (pct < 0 ? "▼" : "•");
  const tag = (small && x.tag) ? `<span class="tg">${x.tag}</span>` : "";
  const tip = x.c + (titleExtra || "") + "：点击查看影响 A 股";
  return `<span class="usitem${small ? " sm" : ""}" title="${esc(tip)}" data-act="openUSMap" data-arg="[&quot;${x.c}&quot;]"><span class="n">${x.l}${tag}</span><span class="p ${cls(pct)}">${fmt(q.price, q.price > 10000 ? 0 : 2)}</span><span class="c ${cls(pct)}">${arrow} ${fmt(pct, 2, true)}%</span>${small ? usSparkSvg(x) : ""}</span>`;
}
function renderUS() {
  const strip = document.getElementById("usStrip");
  const theme = document.getElementById("usTheme");
  let stripHtml = "";
  usWatch.filter(x => x.g === "idx").forEach(x => { const q = usQuote[x.c]; if (q) stripHtml += usItemHtml(x, q); });
  const base = '<span class="uslabel">🇺🇸 隔夜美股</span>' +
    '<button class="usedit" data-act="@open" data-arg="[&quot;usEditMask&quot;,&quot;renderUSWatchModal&quot;]" title="编辑观察标的">✎</button>' +
    '<button class="usedit" data-act="@open" data-arg="[&quot;usAlertMask&quot;,&quot;renderUSAlertModal&quot;]" title="联动预警设置">⚙</button>' +
    (stripHtml || '<span class="usitem"><span class="n">—</span></span>') +
    (usTime ? `<span class="ustime">更新 ${usTime.slice(5, 10)} ${usTime.slice(-8, -3)}</span>` : "");
  if (strip) strip.innerHTML = base + usFx;
  let themeHtml = "";
  US_GROUPS.filter(gr => gr.g !== "idx").forEach(gr => {
    const items = usWatch.filter(x => x.g === gr.g);
    if (!items.length) return;
    const mode = usSortMode[gr.g] === "up" ? 1 : -1;   // down=跌幅优先(升序) up=涨幅优先(降序)
    items.sort((a, b) => mode * ((usQuote[a.c] ? usQuote[a.c].pct : 0) - (usQuote[b.c] ? usQuote[b.c].pct : 0)));
    let sum = 0, n = 0, wsum = 0, mcapSum = 0, itemHtml = "";
    items.forEach(x => { const q = usQuote[x.c]; if (!q) return; sum += (q.pct || 0); n++; if (q.mcap > 0) { wsum += (q.pct || 0) * q.mcap; mcapSum += q.mcap; } });
    items.forEach(x => {
      const q = usQuote[x.c]; if (!q) return;
      const w = mcapSum > 0 && q.mcap > 0 ? q.mcap / mcapSum : 0;
      const contrib = w * (q.pct || 0);
      const extra = w > 0 ? ` · 权重 ${(w * 100).toFixed(1)}% · 贡献 ${fmt(contrib, 2, true)}pp` : "";
      itemHtml += usItemHtml(x, q, true, extra);
    });
    const avg = mcapSum > 0 ? wsum / mcapSum : (n ? sum / n : 0);   // 总市值加权；无市值数据时退化为简单平均
    const sortTxt = mode === -1 ? "按跌幅 ↓" : "按涨幅 ↑";
    themeHtml += `<div class="uscard"><h4 data-act="toggleUSSort" data-arg="[&quot;${gr.g}&quot;]" title="点击切换排序">${gr.icon} ${gr.l} <span class="avg ${cls(avg)}" data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;openBrk&quot;,[&quot;${gr.g}&quot;]]]" title="涨跌贡献拆解（市值加权）">${fmt(avg, 2, true)}%</span> <span class="hint">${sortTxt} · 点均涨跌看贡献拆解</span></h4><div class="items">${itemHtml || '<span class="n">—</span>'}</div></div>`;
  });
  if (theme) theme.innerHTML = themeHtml;
  // 联动预警条（配置可在 ⚙ 中修改；仅在美股观察列表内生效）
  let alertHtml = "";
  usAlertCfg.forEach(a => {
    if (!usWatch.some(x => x.c === a.c)) return;   // 预警标的需在观察列表内
    const q = usQuote[a.c];
    if (q && q.pct != null && q.pct <= a.th) {
      const mp = US_MAP[a.c] ? US_MAP[a.c].p : "ai";
      const jmp = a.jump || "";
      const click = jmp ? `onclick="jumpUS('${mp}','${jmp}')"` : "";
      const tail = jmp ? ` → ${a.link} 明日承压风险高，点击查看` : `（${a.link || "关联说明" }）`;
      alertHtml += `<div class="usalert" ${click} title="${esc(a.tip)}">${a.icon} 联动预警：<b class="up">${a.l} ${fmt(q.pct, 2, true)}%</b>（单日跌幅已超 ${Math.abs(a.th)}% 阈值）${tail}</div>`;
    }
  });
  const al = document.getElementById("usAlert");
  if (al) al.innerHTML = alertHtml;
}
function loadUSQuotes(force) {
  if (!usWatch.length) {
    const strip = document.getElementById("usStrip");
    if (strip) strip.innerHTML = '<span class="uslabel">🇺🇸 隔夜美股</span><span class="usitem"><span class="n">（空，点 ✎ 添加）</span></span>';
    const theme = document.getElementById("usTheme");
    if (theme) theme.innerHTML = "";
    return;
  }
  const tx = usWatch.filter(x => x.src !== "em" || /^us/i.test(x.c));   // 腾讯可试：普通 us/hk + us 前缀的东财标的（OTC，腾讯支持则数据更全）
  const em = usWatch.filter(x => x.src === "em");                       // 东财兜底（仅当腾讯未提供时写入）
  let pending = (tx.length ? 1 : 0) + (em.length ? 1 : 0);
  const done = () => { if (--pending <= 0) { renderUS(); loadFX(force); } };
  if (em.length) loadEMQuotes(em, done);
  if (!tx.length) { done(); return; }
  const codes = tx.map(x => x.c).join(",");
  const s = document.createElement("script");
  s.src = "https://qt.gtimg.cn/q=" + codes + "&_=" + Date.now();
  s.onload = () => {
    tx.forEach(x => {
      const g = window["v_" + x.c] || window["v_" + x.c.toLowerCase()];
      if (!g) return;
      const f = g.split("~");
      if (f.length < 35) return;
      usQuote[x.c] = { price: parseFloat(f[3]), chg: parseFloat(f[31]), pct: parseFloat(f[32]), t: f[30] || "", mcap: parseFloat(f[45]) || null };
      if (f[30]) usTime = f[30];
    });
    done();
  };
  s.onerror = () => done();   // 腾讯失败：东财源数据仍可渲染
  document.head.appendChild(s);
}
/* 东财全球行情源（韩股等腾讯不覆盖的市场）：push2 直连 → /api/ulist 代理兜底 */
async function loadEMQuotes(em, done) {
  const secids = em.map(x => x.secid).join(",");
  let j = null;
  try { j = await fetchJson("https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=" + secids + "&fields=" + EM_FIELDS + "&_=" + Date.now(), 8000); }
  catch (e) { try { j = await fetchJson("/api/ulist?secids=" + secids, 10000); } catch (e2) {} }
  const diff = j && j.data && j.data.diff;
  if (Array.isArray(diff)) {
    diff.forEach(d => {
      if (!d || d.f12 == null || d.f3 == null) return;
      const item = em.find(x => matchSecid(x, d.f12));
      if (!item) return;
      if (!usQuote[item.c]) usQuote[item.c] = { price: d.f2 != null ? d.f2 : null, chg: d.f4 != null ? d.f4 : null, pct: d.f3 != null ? d.f3 : null, t: "", mcap: null };   // 腾讯已有时不覆盖（腾讯数据含市值）
    });
  }
  done();
}
function matchSecid(x, f12) {
  const want = String(x.secid || "").replace(/^[0-9]+\./, "").toUpperCase();   // 100.KRX000660 → KRX000660
  const got = String(f12).toUpperCase();
  return got === want || got.endsWith(want) || want.endsWith(got);
}
async function loadFX(force) {
  let fx = "";
  try {
    const j = await fetchJson("/api/fx" + (force ? "?fresh=1" : ""), 8000);
    const add = (o, label, tip) => {
      if (o && o.price != null) {
        const pct = o.pct != null ? o.pct : 0;
        fx += `<span class="usitem" title="${tip}"><span class="n">${label}</span>` +
              `<span class="p ${cls(-pct)}">${fmt(o.price, 4)}</span>` +
              `<span class="c ${cls(-pct)}">${fmt(pct, 2, true)}%</span></span>`;
      }
    };
    add(j.cnh, "USD/CNH", "离岸人民币：正=美元升值/人民币贬值（利空）");
    add(j.cny, "USD/CNY", "在岸人民币：正=美元升值/人民币贬值（利空）");
  } catch(e) {}
  usFx = fx;
  if (fx) state.lastFxTs = Date.now();
  renderUS();
}
async function loadUSSpark(force) {
  const syms = [...new Set(usWatch.map(x => (x.c.startsWith("us") ? x.c.slice(2) : null)).filter(Boolean))];
  if (!syms.length) return;
  try {
    const j = await fetchJson("/api/uskline?symbols=" + syms.join(",") + (force ? "&fresh=1" : ""), 40000);
    (j.list || []).forEach(d => { if (d && d.closes && d.closes.length) usSpark["us" + d.symbol] = d.closes; });
    renderUS();
  } catch(e) {}
}
/* 美股 → 影响A股映射（[代码, 关联逻辑, 联动强度 1高/2中]） */

/* 合并 2026H1 数据到 FIN */
if (typeof H1 !== "undefined") Object.keys(H1).forEach(c => { if (FIN[c]) { FIN[c].h1 = H1[c].h1; FIN[c].h1note = H1[c].h1note; } });
/* ========== 状态（含当前板块预设） ========== */
function loadPreset(){
  try { const p = LS.getItem("dsh_preset"); if (PRESETS[p]) return p; } catch(e){}
  return "storage";
}
/* ========== 列定义与可见性（列自定义） ========== */
const BASE_COLS = [
  { k: "name", l: "名称/代码", force: true },
  { k: "price", l: "现价" }, { k: "chg", l: "涨跌幅" }, { k: "chgAmt", l: "涨跌额" },
  { k: "chg5", l: "5日涨幅", trend: true }, { k: "chg20", l: "20日涨幅", trend: true }, { k: "chg60", l: "60日涨幅", trend: true }, { k: "rsi", l: "RSI(14)", trend: true }, { k: "trend", l: "趋势", trend: true },
  { k: "open", l: "今开" }, { k: "high", l: "最高" }, { k: "low", l: "最低" }, { k: "amount", l: "成交额(亿)" },
  { k: "turnover", l: "换手率" }, { k: "pe", l: "PE(动)" },
  { k: "character", l: "股性60日", trend: true, tip: "股性评分（主口径 60 个交易日）= σ×3 + 平均振幅×1.5 + 平均换手×0.8 + 大涨(≥7%)×2 + 涨停×3。右上角标记：● 30/60/120 日三窗口都活跃（弹性持续）；◐ 两个窗口活跃；○ 仅单一窗口活跃（脉冲风险，可能是一波行情尾声）。鼠标悬停查看三窗口数值与明细。" },
  { k: "cyq", l: "获利盘%", trend: true, tip: "筹码获利比例 = 成本低于现价的筹码占比（本地按东财 CYQ 同构算法从「前复权日K + 换手率」递推，150 桶三角分布 + 逐日换手衰减）。角标：▲ 90% 成本集中度 <8%（成本高度集中）；▽ >25%（高度分散）。黄色数字 = 获利盘 ≥85%（上方几乎无套牢盘）或 ≤15%（深度套牢）。鼠标悬停看平均成本 / 90% 成本区间 / 筹码峰 / 20 日变化。⚠ 描述性指标，未经回测，不参与选股排序与预警。" },
  { k: "mainFlow", l: "主力净流入(亿)" }, { k: "mainPct", l: "主力占比" },
  { k: "ytd", l: "YTD(年初至今)", trend: true }, { k: "spark", l: "近30日走势", trend: true }, { k: "mcap", l: "总市值(亿)" }
];
function loadCols() {
  try {
    const raw = LS.getItem("dsh_cols");
    if (raw != null) {
      const v = JSON.parse(raw);
      if (v && typeof v === "object") {
        userColsCustom = true;   // 用户自定义过列 → 之后视口切换不再自动重置
        const o = {};
        BASE_COLS.forEach(c => o[c.k] = v[c.k] !== false);   // 默认全部显示
        o.name = true;                                         // 名称列强制显示
        return o;
      }
    }
  } catch(e){}
  return defaultColsForViewport();
}
let userColsCustom = false;
/* 移动端精简列：窄屏时默认只显示核心 8 列（手机一屏内少滚动；宽屏恢复全部） */
const MOBILE_COLS = ["name","price","chg","trend","chg20","mainFlow","ytd","spark"];
function isMobileView() { try { return window.matchMedia && window.matchMedia("(max-width:900px)").matches; } catch(e){ return false; } }
function defaultColsForViewport() {
  const o = {};
  if (isMobileView() && !userColsCustom) {
    BASE_COLS.forEach(c => o[c.k] = MOBILE_COLS.includes(c.k));
  } else {
    BASE_COLS.forEach(c => o[c.k] = true);
  }
  o.name = true;
  return o;
}
function saveCols() { try { LS.setItem("dsh_cols", JSON.stringify(state.cols)); } catch(e){} syncPush("cols"); }

/* 字号缩放：9 档（85% ~ 200%），写入 --fs 变量，localStorage 记忆；对整页文本、行高、徽章、弹窗同时生效。
 * 175%/200% 两档为低视力用户准备：表格会横向滚动（tablebox overflow:auto），
 * 且 data-fsbig（≥135%）已收起信号 tag 与跨链角标，把宽度让给名称与代码。 */
const FS_STEPS = [0.85, 0.925, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2];
function loadFontIdx() {
  try { const v = parseInt(LS.getItem("dsh_fs"), 10); if (!isNaN(v) && v >= 0 && v < FS_STEPS.length) return v; } catch (e) { }
  return 2;   // 默认 100%
}
/* 极端字号阈值：**130% 以上**（即 135% 与 150% 两档）把名称列的宽度优先给「名称 + 代码」，
 * 收起信号 tag 与跨链角标（CSS 规则见 .sigtag / .chainbdg 附近）。
 * 注意别写成 `v >= FS_BIG - 0.3` 之类——那会把 120% 甚至 100% 也算进来。 */
const FS_BIG = 1.3;
function applyFont() {
  const v = FS_STEPS[state.fsIdx];
  document.documentElement.style.setProperty("--fs", String(v));
  document.documentElement.setAttribute("data-fsbig", v >= FS_BIG ? "1" : "0");
  const lb = document.getElementById("fsLabel");
  if (lb) lb.textContent = Math.round(v * 100) + "%";
}
function stepFont(dir) {
  const i = state.fsIdx + dir;
  if (i < 0 || i >= FS_STEPS.length) return;
  state.fsIdx = i;
  try { LS.setItem("dsh_fs", String(i)); } catch (e) { }
  syncPush("fs");
  applyFont();
  render();      // 行高/列宽随字号变化，重排一次
}
function resetFont() {
  state.fsIdx = 2;
  try { LS.setItem("dsh_fs", "2"); } catch (e) { }
  applyFont(); render();
}
/* 快捷键：Ctrl+Alt+= 放大 / Ctrl+Alt+- 缩小 / Ctrl+Alt+0 复位（避开浏览器自带 Ctrl+/- 缩放） */
document.addEventListener("keydown", e => {
  if (!e.ctrlKey || !e.altKey) return;
  if (e.key === "=" || e.key === "+") { e.preventDefault(); stepFont(1); }
  else if (e.key === "-" || e.key === "_") { e.preventDefault(); stepFont(-1); }
  else if (e.key === "0") { e.preventDefault(); resetFont(); }
});

/* 表格密度：comfortable（默认）/ dense（紧凑），localStorage 记忆 */
function loadDensity(){ try { return LS.getItem("dsh_density") === "1"; } catch(e){ return false; } }
function applyDensity(){
  const on = state.density;
  const t = document.getElementById("tbl");
  if (t) t.classList.toggle("dense", !!on);
  const b = document.getElementById("densityBtn");
  if (b) { b.textContent = on ? "▤ 标准" : "▤ 紧凑"; b.title = on ? "当前：紧凑模式（行高减半）→ 点击恢复标准" : "当前：标准模式 → 点击切换为紧凑（同屏多看 30~40% 行）"; }
}
function toggleDensity(){
  state.density = !state.density;
  try { LS.setItem("dsh_density", state.density ? "1" : "0"); } catch(e){}
  syncPush("density");
  applyDensity();
  render();
}
/* 高对比模式：更亮文字/网格线，帮助低视力用户看清表格。localStorage 记忆（设备级，不跨设备同步） */
function loadHC(){ try { return LS.getItem("dsh_hc") === "1"; } catch(e){ return false; } }
function applyHC(){
  const on = !!state.hc;
  document.documentElement.setAttribute("data-hc", on ? "1" : "0");
  const b = document.getElementById("hcBtn");
  if (b) { b.textContent = on ? "🔆 高对比·开" : "🔆 高对比"; b.title = on ? "当前：高对比已开（文字更亮、网格线更清楚）→ 点击关闭" : "当前：标准配色 → 点击开启高对比（老年/低视力更易看清）"; }
}
function toggleHC(){
  state.hc = !state.hc;
  try { LS.setItem("dsh_hc", state.hc ? "1" : "0"); } catch(e){}
  applyHC();
}
/* 浅色/深色主题：localStorage 键 dsh_theme（设备级），默认深色 */
function loadTheme(){ try { return LS.getItem("dsh_theme") === "light" ? "light" : "dark"; } catch(e){ return "dark"; } }
function applyTheme(){
  const t = state.theme || "dark";
  document.documentElement.setAttribute("data-theme", t);
  const b = document.getElementById("thBtn");
  if (b) { b.textContent = t === "light" ? "🌙 深色" : "☀️ 浅色"; }
}
function toggleTheme(){
  state.theme = state.theme === "light" ? "dark" : "light";
  try { LS.setItem("dsh_theme", state.theme); } catch(e){}
  applyTheme();
}
let state = { map: {}, spark: {}, density: loadDensity(), hc: loadHC(), theme: loadTheme(), fsIdx: loadFontIdx(), preset: loadPreset(), source: null, filter: "全部", sort: "seg", search: "", lastOk: 0, showFin: loadShowFin(), riskOnly: loadRiskOnly(), trendOnly: loadTrendOnly(), qsOnly: loadQsOnly(), posOnly: loadPosOnly(), cols: loadCols(), lastSparkTs: 0, lastFxTs: 0 };
function loadPosOnly(){
  try { const v = LS.getItem("dsh_posOnly"); if (v !== null) return v === "1"; } catch(e){}
  return false;
}
function loadShowFin(){
  try { const v = LS.getItem("dsh_showFin"); if (v !== null) return v === "1"; } catch(e){}
  return true;
}
function loadRiskOnly(){
  try { const v = LS.getItem("dsh_riskOnly"); if (v !== null) return v === "1"; } catch(e){}
  return false;
}
function loadTrendOnly(){
  try { const v = LS.getItem("dsh_trendOnly"); if (v !== null) return v === "1"; } catch(e){}
  return false;
}
function loadQsOnly(){
  try { const v = LS.getItem("dsh_qsOnly"); if (v !== null) return v === "1"; } catch(e){}
  return false;
}

/* ========== 自选股持久化（每个板块预设各自独立） ========== */
let watch = loadWatch();
function loadWatch(){
  const key = "dsh_watch_" + state.preset;
  try {
    let v = LS.getItem(key);
    // 旧版本单一自选数据迁移到“存储产业链”预设
    if (!v && state.preset === "storage") { v = LS.getItem("dsh_watch"); if (v) LS.setItem(key, v); }
    if (v) {
      const a = JSON.parse(v);
      if (Array.isArray(a) && a.length) {
        // 剔除已不在股票池中的代码（如被排除的科创板/北证）
        const valid = a.filter(c => curPreset().stocks.some(s => s.code === c));
        if (valid.length) return valid;
      }
    }
  } catch(e){}
  return PRESETS[state.preset].stocks.filter(s => s.def).map(s => s.code);
}
function saveWatch(){ try { LS.setItem("dsh_watch_" + state.preset, JSON.stringify(watch)); } catch(e){} syncPush("watch"); }
/* 交易权限切换（科创板/北证）：改 perm → 持久化 → 重过滤股票池 → 重载自选（剔除不再可见的） → 重绘 + 同步 */
function syncPermUI() {
  const s = document.getElementById("starPerm"); if (s) s.checked = !!PERM.star;
  const b = document.getElementById("bjPerm"); if (b) b.checked = !!PERM.bj;
}
function setPerm(star, bj) {
  PERM = { star: !!star, bj: !!bj };
  try { LS.setItem("dsh_perm", JSON.stringify(PERM)); } catch (e) {}
  applyPermFilter();
  watch = loadWatch();
  try { renderHead(); render(); } catch (e) {}
  syncPermUI();
  syncPush("perm");
}
function curPreset(){ return PRESETS[state.preset]; }
function visibleStocks(){ return curPreset().stocks.filter(s => watch.includes(s.code)); }
function allStocks(){
  const seen = {}, out = [];
  Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => { if (!seen[s.code]) { seen[s.code] = 1; out.push(s); } }));
  return out;
}

/* ========== 质量评级辅助 ========== */
const riskGrade = code => { const g = QUAL && QUAL.grade ? QUAL.grade(FIN[code]) : null; return g ? g.grade : "Q"; };
const riskScore = code => { const g = QUAL && QUAL.grade ? QUAL.grade(FIN[code]) : null; return g ? g.score : -999; };
function riskBadge(code) {
  const g = QUAL && QUAL.grade ? QUAL.grade(FIN[code]) : null;
  if (!g) return '<span class="gbadge gQ" title="无业绩数据">?</span>';
  const t = "质量评级 " + g.grade + "（评分 " + g.score + "）" + (g.flags.length ? "：" + g.flags.join("、") : "");
  return `<span class="gbadge g${g.grade}" title="${esc(t)}">${g.grade}</span>`;
}
let timer = null, freq = 15, refreshing = false;
/* 差量渲染的缓存（见 render 里的说明）：
 *   struct = 结构签名（行顺序 + 可见列数 + 是否含业绩列）；一变就整体重建
 *   map    = 每个 <tr> 上次写入的 HTML（分组行存 td 内容、股票行存 cells），逐行比对用
 *   lastSeg= 上次遍历到的分组名（分组边界由数据决定，比对时需要复现） */
/* 差量渲染缓存（P1⑤ 2026-09-26 扩充）：
 *   struct = **行集合**（与顺序无关）+ 列集合（变了 ⇒ 整表重建）
 *   order  = 行顺序（只顺序变了 ⇒ 只重排 DOM 节点，不重建）
 *   byCode / segMap = 每行 / 每个分组行的 innerHTML 签名（按 code 比对，与下标无关） */
const rowSig = { struct: "", order: "", byCode: {}, segMap: {}, map: [], lastSeg: null };

/* ========== 工具 ==========
 * 已拆分到 ui_core.js（fmt/cls/esc/marketOf/emSecid/WATCH_KEY/fetchJson）。
 * 经典 script 共享顶层作用域，这里直接可用；改动请去 ui_core.js。 */

/* ========== 以下内容已拆分到 market_data.js ========== */
/* 行情数据层（东财/腾讯降级、分时与日K、近30日走势、美股5日走势） 修改请去 market_data.js，不要在这里补回（会造成重复定义）。 */

let usAlertCfg = loadUSAlerts();
function loadUSAlerts() {
  try {
    const v = JSON.parse(LS.getItem("dsh_usalerts") || "null");
    if (Array.isArray(v) && v.length && v.every(x => x && x.c && typeof x.th === "number")) {
      const arr = v.map(x => Object.assign({ icon: "🚨", link: "", jump: "", tip: "" }, x));
      // 新版本新增的默认预警（如 SK海力士）自动补上，用户自定义项保留
      US_ALERT_DEFAULT.forEach(d => { if (!arr.some(x => x.c === d.c)) arr.push({ ...d }); });
      return arr;
    }
  } catch(e){}
  return US_ALERT_DEFAULT.map(x => ({ ...x }));
}
function saveUSAlerts() { try { LS.setItem("dsh_usalerts", JSON.stringify(usAlertCfg)); } catch(e){} }
function renderUSAlertModal() {
  const box = document.getElementById("alList");
  const rb = document.getElementById("usAlertResetBtn");
  if (rb) rb.textContent = "恢复默认 " + US_ALERT_DEFAULT.length + " 条";
  box.innerHTML = usAlertCfg.map((a, i) =>
    `<div class="witem"><span class="wname">${esc(a.l)}</span><span class="wcode">${a.c}</span><span class="wseg">跌幅 &lt; ${a.th}% 触发</span><span class="wseg" style="flex:1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(a.link || "（未填关联说明）")}</span><button class="wdel" data-act="removeUSAlert" data-arg="[${i}]">移除</button></div>`
  ).join("") || '<div class="wempty">暂无预警，请添加</div>';
}
function addUSAlert() {
  const c = document.getElementById("alAddCode").value.trim();
  const l = document.getElementById("alAddLabel").value.trim();
  const th = parseFloat(document.getElementById("alAddTh").value);
  if (!c || isNaN(th) || th >= 0) return;
  if (usAlertCfg.some(x => x.c === c)) { document.getElementById("alAddCode").value = ""; return; }
  usAlertCfg.push({ c, l: l || c, th, icon: "🚨", link: "", jump: "", tip: "" });
  saveUSAlerts(); renderUSAlertModal(); renderUS();
  document.getElementById("alAddCode").value = ""; document.getElementById("alAddLabel").value = ""; document.getElementById("alAddTh").value = "";
}
function removeUSAlert(i) {
  usAlertCfg.splice(i, 1);
  saveUSAlerts(); renderUSAlertModal(); renderUS();
}
function resetUSAlerts() {
  usAlertCfg = US_ALERT_DEFAULT.map(x => ({ ...x }));
  saveUSAlerts(); renderUSAlertModal(); renderUS();
}
let usMapCode = null, usMapChg = {}, usMapSortMode = "down";   // 映射弹窗状态：当前美股/实时涨跌/排序方向
function toggleUSMapSort() {
  usMapSortMode = usMapSortMode === "down" ? "up" : "down";
  const btn = document.getElementById("usMapSortBtn");
  if (btn) btn.textContent = usMapSortMode === "down" ? "按跌幅 ↓" : "按涨幅 ↑";
  renderUSMap();
}
function renderUSMap() {
  const box = document.getElementById("usMapList");
  const map = US_MAP[usMapCode];
  if (!map) { box.innerHTML = ""; return; }
  const items = map.items.slice();
  items.sort((a, b) => {
    const ca = usMapChg[a[0]] != null ? usMapChg[a[0]] : 999;
    const cb = usMapChg[b[0]] != null ? usMapChg[b[0]] : 999;
    return usMapSortMode === "down" ? ca - cb : cb - ca;
  });
  box.innerHTML = items.map(([code, why, s]) => {
    const st = allStocks().find(x => x.code === code);
    const sb = s === 1 ? '<span class="sbadge s1">高</span>' : '<span class="sbadge s2">中</span>';
    const chg = usMapChg[code];
    const chgHtml = chg != null ? `<span class="c ${cls(chg)}">${fmt(chg, 2, true)}%</span>` : '<span class="flat">—</span>';
    return `<div class="witem" data-act="jumpUS" data-arg="[&quot;${map.p}&quot;,&quot;${code}&quot;]"><span class="wname">${esc(st ? st.name : code)}</span><span class="wcode">${code}</span><span class="wseg">${esc(why)}</span>${sb}${chgHtml}<span class="wadd">→ 查看</span></div>`;
  }).join("");
}
async function openUSMap(c) {
  const w = usWatch.find(x => x.c === c);
  const map = US_MAP[c];
  const box = document.getElementById("usMapList");
  document.getElementById("usMapTitle").textContent = (w ? w.l : c) + "（" + c + "）→ 影响 A 股";
  document.getElementById("usMapMask").style.display = "flex";
  usMapCode = c; usMapChg = {}; usMapSortMode = "down";
  const btn = document.getElementById("usMapSortBtn");
  if (btn) btn.textContent = "按跌幅 ↓";
  if (!map || !map.items || !map.items.length) {
    box.innerHTML = '<div class="fempty">暂无直接映射标的（该股与 A 股联动较弱或无对应标的）</div>';
    return;
  }
  box.innerHTML = '<div class="fempty">加载实时行情…</div>';
  try {
    const secids = map.items.map(x => emSecid(x[0])).join(",");
    const j = await fetchJson("/api/ulist?secids=" + secids, 10000);
    ((j && j.data && j.data.diff) || []).forEach(d => { if (d && d.f12) usMapChg[d.f12] = d.f3 != null ? d.f3 : null; });
  } catch(e) {}
  map.items.forEach(([code]) => { if (usMapChg[code] === undefined && state.map[code] && state.map[code].f3 != null) usMapChg[code] = state.map[code].f3; });
  renderUSMap();
}
/* 趋势列点击：MA5/MA20 走势弹窗 */
function buildMASvg(c, ma5, ma20) {
  const W = 640, H = 240, padL = 56, padR = 16, padT = 16, padB = 26, n = c.length;
  const mn = Math.min(...c), mx = Math.max(...c), span = (mx - mn) || 1;
  const x = i => padL + i / (n - 1) * (W - padL - padR);
  const y = v => padT + (mx - v) / span * (H - padT - padB);
  const line = (arr, color, width) => {
    let pts = "";
    arr.forEach((v, i) => { if (v == null) return; pts += (pts ? " L" : "M") + x(i).toFixed(1) + " " + y(v).toFixed(1); });
    return `<path d="${pts}" fill="none" stroke="${color}" stroke-width="${width}"/>`;
  };
  let grid = "";
  for (let i = 0; i <= 4; i++) {
    const v = mn + (mx - mn) * i / 4;
    grid += `<line x1="${padL}" y1="${y(v).toFixed(1)}" x2="${W - padR}" y2="${y(v).toFixed(1)}" stroke="#232c3b" stroke-width="1"/>`;
    grid += `<text x="${padL - 6}" y="${y(v).toFixed(1)}" fill="#8b949e" font-size="10" text-anchor="end" dominant-baseline="middle">${v.toFixed(1)}</text>`;
  }
  let xlabels = "";
  [0, Math.floor(n / 4), Math.floor(n / 2), Math.floor(n * 3 / 4), n - 1].forEach(i => {
    xlabels += `<text x="${x(i).toFixed(1)}" y="${H - padB + 14}" fill="#8b949e" font-size="10" text-anchor="middle">${i === n - 1 ? "今" : (n - 1 - i) + "日前"}</text>`;
  });
  return `<svg width="100%" viewBox="0 0 ${W} ${H}" style="background:#10151d;border:1px solid var(--line);border-radius:8px;">${grid}${xlabels}${line(c, "#58a6ff", 1.2)}${line(ma5, "#d29922", 1.5)}${line(ma20, "#a371f7", 1.5)}` +
    `<text x="${padL + 8}" y="${padT + 12}" fill="#58a6ff" font-size="11">── 收盘</text>` +
    `<text x="${padL + 78}" y="${padT + 12}" fill="#d29922" font-size="11">── MA5</text>` +
    `<text x="${padL + 148}" y="${padT + 12}" fill="#a371f7" font-size="11">── MA20</text></svg>`;
}
function openMATrend(code) {
  const st = allStocks().find(s => s.code === code);
  const sp = state.spark[code] || null;
  document.getElementById("maTitle").textContent = (st ? st.name : code) + "（" + code + "）· MA5/MA20 走势";
  const box = document.getElementById("maSvg");
  const info = document.getElementById("maInfo");
  if (!sp || !Array.isArray(sp.closes) || sp.closes.length < 20) {
    box.innerHTML = '<div class="fempty">日K数据未就绪（约10分钟内自动更新），请稍后再试</div>';
    info.innerHTML = "";
  } else {
    const c = sp.closes, n = c.length;
    const ma = k => { const arr = []; for (let i = 0; i < n; i++) arr.push(i >= k - 1 ? c.slice(i - k + 1, i + 1).reduce((s, v) => s + v, 0) / k : null); return arr; };
    const ma5 = ma(5), ma20 = ma(20);
    const tr = trendInds(sp);
    info.innerHTML = `现价 <b class="num">${fmt(c[n - 1], 2)}</b> · MA5 <b class="num">${fmt(tr.ma5, 2)}</b> · MA20 <b class="num">${fmt(tr.ma20, 2)}</b> · 趋势 <b class="${tr.trend === "多" ? "up" : tr.trend === "空" ? "down" : "flat"}">${tr.trend === "多" ? "↑多头" : tr.trend === "空" ? "↓空头" : "震荡"}</b>（近30个交易日，前复权）`;
    box.innerHTML = buildMASvg(c, ma5, ma20);
  }
  document.getElementById("maMask").style.display = "flex";
}
function openBrk(g) {  const gr = US_GROUPS.find(x => x.g === g);
  const items = usWatch.filter(x => x.g === g);
  let mcapSum = 0;
  items.forEach(x => { const q = usQuote[x.c]; if (q && q.mcap > 0 && q.pct != null) mcapSum += q.mcap; });
  const rows = [];
  items.forEach(x => {
    const q = usQuote[x.c];
    if (!q || q.pct == null) return;
    const w = mcapSum > 0 && q.mcap > 0 ? q.mcap / mcapSum : 0;
    rows.push({ x, pct: q.pct, w, contrib: w * q.pct });
  });
  rows.sort((a, b) => a.contrib - b.contrib);   // 贡献最负在前（拖累最大）
  document.getElementById("usBrkTitle").textContent = gr.icon + " " + gr.l + " · 涨跌贡献拆解（总市值加权）";
  document.getElementById("usBrkList").innerHTML = rows.map(r =>
    `<div class="witem"><span class="wname">${esc(r.x.l)}</span><span class="wseg">权重 ${(r.w * 100).toFixed(1)}%</span><span class="c ${cls(r.pct)}">${fmt(r.pct, 2, true)}%</span><span class="c ${cls(r.contrib)}" style="min-width:auto;">贡献 ${fmt(r.contrib, 2, true)}pp</span></div>`
  ).join("") || '<div class="wempty">暂无市值/行情数据</div>';
  document.getElementById("usBrkMask").style.display = "flex";
}
function jumpUS(p, code) {
  setPreset(p);
  closeModal();
  setTimeout(() => openChart(code), 150);
}

/* ========== 主刷新 ========== */
async function refresh(forceUs) {
  if (refreshing) return;
  refreshing = true;
  try {
    let map, source;
    try { map = await loadEastmoney(); source = "eastmoney"; }
    catch (e) { map = await loadTencent(); source = "tencent"; }
    state.map = map; state.source = source; state.lastOk = Date.now();
    render();
    loadUSQuotes(forceUs);      // 手动"立即刷新"时 forceUs=true → 汇率也强制刷新
    document.getElementById("errBox").style.display = "none";
  } catch (e) {
    const box = document.getElementById("errBox");
    box.textContent = "⚠ 数据获取失败：" + e.message + "（请检查网络后点击“立即刷新”重试）";
    box.style.display = "block";
  }
  refreshing = false;
  tick();
}

/* ========== 产业链辅助（表格/链级/图表共用） ==========
 * 曾一度随图表代码拆到 chart_view.js，但它被名称列（eventBadges）与链级功能直接调用，
 * 职责上属于通用查询，故留在本文件。 */
/* 跨链重合：某只票同时属于哪些产业链（避免在两条链里把同一只票当成两个机会） */
const CHAIN_OF = {};
Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => {
  (CHAIN_OF[s.code] = CHAIN_OF[s.code] || []).push(k);
}));
function chainNames(code) { return (CHAIN_OF[code] || []).map(k => (PRESETS[k] && PRESETS[k].label) || k); }
function chainTip(code) {
  const l = chainNames(code);
  if (l.length <= 1) return "";
  return "\n⛓ 同时属于 " + l.length + " 条产业链：" + l.join("、");
}
function chainBadge(code) {
  const l = chainNames(code);
  if (l.length < 2) return "";
  const k = l.length >= 4 ? "dweak" : l.length >= 3 ? "drev" : "";
  return `<span class="dbadge chainbdg ${k}" title="⛓ 跨链重合：同时属于 ${l.length} 条产业链 → ${esc(l.join("、"))}（同一只票在不同链里代表不同逻辑，勿重复计入仓位）">⛓${l.length}</span>`;
}
/* 名称列事件徽章（解禁/龙虎榜/调研/预告/融资高） */
function eventBadges(code, compact) {
  if (typeof EVENTS === "undefined" || !EVENTS[code]) return "";
  const e = EVENTS[code];
  const today = todayStr(), y = today.slice(0, 4);
  const dash = today.slice(0, 4) + "-" + today.slice(4, 6) + "-" + today.slice(6, 8);
  const daysAfter = (d, n) => { const t = new Date(dash + "T00:00:00").getTime() + n * 86400000; return new Date(t).toISOString().slice(0, 10); };
  const out = [];
  const jjSoon = (e.jj || []).filter(x => x.d >= dash && x.d <= daysAfter(dash, 30));
  if (jjSoon.length) {
    const x = jjSoon[0];
    const big = x.rt != null && x.rt >= 5;
    out.push(`<span class="dbadge ${big ? "dweak" : "drev"}" title="限售解禁 ${x.d}：${x.mv != null ? (x.mv / 10000).toFixed(1) + " 亿" : ""}${x.rt != null ? "，占流通 " + x.rt.toFixed(2) + "%" : ""}${x.t ? "（" + esc(x.t) + "）" : ""}">${big ? "⚠️解禁" : "解禁"}</span>`);
  }
  const recent = d => (x) => x.d >= d;
  if ((e.lh || []).some(recent(daysAfter(dash, -10)))) out.push(`<span class="dbadge drev" title="近 10 天上龙虎榜">龙虎榜</span>`);
  if ((e.yg || []).some(recent(daysAfter(dash, -30)))) out.push(`<span class="dbadge drev" title="近 30 天发布业绩预告">预告</span>`);
  if ((e.dy || []).some(recent(daysAfter(dash, -10)))) out.push(`<span class="dbadge" title="近 10 天有机构调研">调研</span>`);
  if (compact) return out.slice(0, 2).join("");
  if (e.rz && e.rz.zb != null && e.rz.zb >= 8) out.push(`<span class="dbadge dweak" title="融资余额占流通市值 ${e.rz.zb.toFixed(2)}%（杠杆资金占比高）">融资高</span>`);
  return out.slice(0, 3).join("");
}

/* ========== 以下内容已拆分到 render_table.js ========== */
/* 表格渲染与页面交互（列定义/渲染/差量更新/CSV 导出/UI 记忆/控件）+ A股预警系统。状态声明（state/watch/BASE_COLS/userColsCustom）与排名辅助（riskGrade/riskScore/riskBadge）仍留在 HTML，被多个模块共用 修改请去 render_table.js，不要在这里补回（会造成重复定义）。 */
/* ========== 以下内容已拆分到 positions.js ==========
 * 持仓管理与止损监控（存储/加载/汇总/决策视图/候选/弹窗）
 * 修改请去 positions.js，不要在这里补回代码（会造成重复定义，静态检查会报）。 */

/* ==================== 链级指数与轮动矩阵 ====================
 * 数据来源：本地日线缓存（DAILY_BARS，61 日收盘）+ 实时行情（state.map：涨跌/资金流/市值）
 * 指标：等权与市值加权的 1/5/20/60 日涨跌幅、主力净流入合计、上涨家数占比、轮动象限
 * 象限：强势(5日>0 且 20日>0) / 启动(5日>0 但 20日≤0) / 退潮(5日≤0 但 20日>0) / 弱势(双负) */
function barsCloses(code) {
  const b = (typeof DAILY_BARS !== "undefined" && DAILY_BARS) ? DAILY_BARS[code] : null;
  return (b && Array.isArray(b.c) && b.c.length >= 21) ? b.c : null;
}
function retN(closes, n) {
  const L = closes.length;
  if (L <= n) return null;
  const a = closes[L - 1 - n], b = closes[L - 1];
  if (!a || !b) return null;
  return (b / a - 1) * 100;
}
/* 一组股票的聚合统计（用于产业链 / 链内环节） */
function groupStats(items) {
  const mk = () => ({ sum: 0, n: 0, wsum: 0, w: 0 });
  const A = { d1: mk(), d5: mk(), d20: mk(), d60: mk() };
  const NS = { d1: 1, d5: 5, d20: 20, d60: 60 };
  let flow = 0, flowN = 0, up1 = 0, cnt1 = 0, up20 = 0, cnt20 = 0;
  items.forEach(s => {
    const d = state.map[s.code] || {};
    const mc = (d.f20 != null && d.f20 > 0) ? d.f20 : 0;
    const closes = barsCloses(s.code);
    Object.keys(NS).forEach(k => {
      const r = closes ? retN(closes, NS[k]) : null;
      if (r == null) return;
      const a = A[k];
      a.sum += r; a.n++;
      a.wsum += r * (mc || 1); a.w += (mc || 1);
    });
    if (d.f3 != null) { if (d.f3 > 0) up1++; cnt1++; }
    if (closes) { const r20 = retN(closes, 20); if (r20 != null) { if (r20 > 0) up20++; cnt20++; } }
    if (d.f62 != null) { flow += d.f62; flowN++; }
  });
  const avg = k => A[k].n ? A[k].sum / A[k].n : null;
  const cw = k => A[k].w ? A[k].wsum / A[k].w : null;
  const r5 = avg("d5"), r20 = avg("d20");
  let quad = "—", quadCls = "flat";
  if (r5 != null && r20 != null) {
    if (r5 > 0 && r20 > 0) { quad = "强势"; quadCls = "up"; }
    else if (r5 > 0) { quad = "启动"; quadCls = "up"; }
    else if (r20 > 0) { quad = "退潮"; quadCls = "down"; }
    else { quad = "弱势"; quadCls = "down"; }
  }
  return {
    n: items.length, d1: avg("d1"), d5: r5, d20: r20, d60: avg("d60"),
    cw5: cw("d5"), cw20: cw("d20"), flowN: flowN, flow: flowN ? flow / 1e8 : null,
    up1: cnt1 ? up1 / cnt1 * 100 : null, up20: cnt20 ? up20 / cnt20 * 100 : null, quad: quad, quadCls: quadCls
  };
}
function uniqStocks(arr) {
  const seen = {}, out = [];
  arr.forEach(s => { if (!seen[s.code]) { seen[s.code] = 1; out.push(s); } });
  return out;
}
function chainRows() {
  return Object.keys(PRESETS).map(k => {
    const items = uniqStocks(PRESETS[k].stocks);
    return Object.assign({ key: k, label: PRESETS[k].label || k }, groupStats(items));
  });
}
/* 链内环节强弱（指定产业链） */
function segRowsOf(presetKey) {
  const by = {};
  uniqStocks(((PRESETS[presetKey] || { stocks: [] }).stocks) || []).forEach(s => {
    const g = s.seg || "其它";
    (by[g] = by[g] || []).push(s);
  });
  return Object.keys(by).map(g => Object.assign({ seg: g }, groupStats(by[g])));
}
/* 全产业链综合排名（5 日动量 / 资金流双榜） */
function chainReport() {
  const rows = chainRows();
  const byM = rows.slice().sort((a, b) => (a.d5 == null ? -999 : a.d5) - (b.d5 == null ? -999 : b.d5)).reverse();
  byM.forEach((r, i) => { r.rank5 = i + 1; });
  const byF = rows.slice().sort((a, b) => (a.flow == null ? -1e9 : a.flow) - (b.flow == null ? -1e9 : b.flow)).reverse();
  byF.forEach((r, i) => { r.rankFlow = i + 1; });
  return byM;
}
function renderChainModal() {
  const box = document.getElementById("chainBody");
  if (!box) return;
  const rows = chainReport();
  if (!rows.length) { box.innerHTML = '<div class="fempty">暂无数据</div>'; return; }
  const cl = v => v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat"));
  const q = { "强势": [], "启动": [], "退潮": [], "弱势": [] };
  rows.forEach(r => { if (q[r.quad]) q[r.quad].push(r); });
  const top = (arr, n) => arr.slice(0, n).map(r => esc(r.label.replace(/^[^\u4e00-\u9fa5A-Za-z]+/, ""))).join("、") || "—";
  let h = `<div class="possum">
    <div class="poscard"><div class="k">强势（5日/20日双正）</div><div class="v up">${q["强势"].length} 条</div><div class="code">${top(q["强势"], 4)}</div></div>
    <div class="poscard"><div class="k">启动（5日转正）</div><div class="v up">${q["启动"].length} 条</div><div class="code">${top(q["启动"], 4)}</div></div>
    <div class="poscard"><div class="k">退潮（20日正、5日转负）</div><div class="v down">${q["退潮"].length} 条</div><div class="code">${top(q["退潮"], 4)}</div></div>
    <div class="poscard"><div class="k">弱势（双负）</div><div class="v down">${q["弱势"].length} 条</div><div class="code">${top(q["弱势"], 4)}</div></div>
  </div>`;
  h += `<div class="aasec">产业链轮动榜（按 5 日等权涨幅排序，点击行切换看板）</div>`;
  h += `<table class="postbl"><thead><tr><th>产业链</th><th>只数</th><th>今日</th><th>5日</th><th>20日</th><th>60日</th>
    <th title="按总市值加权的 5 日涨幅">5日(加权)</th><th>主力净流入</th><th title="今日上涨家数占比">今日红盘</th><th title="20日上涨家数占比">20日红盘</th><th>象限</th></tr></thead><tbody>`;
  rows.forEach(r => {
    const cur = r.key === state.preset;
    h += `<tr style="cursor:pointer;${cur ? "background:#1b2534;" : ""}" data-act="@seq" data-arg="[[&quot;setPreset&quot;,[&quot;${r.key}&quot;]],[&quot;closeModal&quot;,[]]]" title="切换到 ${esc(r.label)}">
      <td><b>${esc(r.label)}</b>${cur ? ' <span class="code">当前</span>' : ""}</td>
      <td>${r.n}</td>
      <td class="${cl(r.d1)}">${r.d1 != null ? fmt(r.d1, 2, true) + "%" : "—"}</td>
      <td class="${cl(r.d5)}"><b>${r.d5 != null ? fmt(r.d5, 2, true) + "%" : "—"}</b></td>
      <td class="${cl(r.d20)}">${r.d20 != null ? fmt(r.d20, 2, true) + "%" : "—"}</td>
      <td class="${cl(r.d60)}">${r.d60 != null ? fmt(r.d60, 1, true) + "%" : "—"}</td>
      <td class="${cl(r.cw5)}">${r.cw5 != null ? fmt(r.cw5, 2, true) + "%" : "—"}</td>
      <td class="${cl(r.flow)}">${r.flow != null ? fmt(r.flow, 2, true) + "亿" : "—"}</td>
      <td class="flat">${r.up1 != null ? r.up1.toFixed(0) + "%" : "—"}</td>
      <td class="flat">${r.up20 != null ? r.up20.toFixed(0) + "%" : "—"}</td>
      <td class="${r.quadCls}">${r.quad}</td>
    </tr>`;
  });
  h += `</tbody></table>`;
  const segs = segRowsOf(state.preset).sort((a, b) => (b.d5 == null ? -999 : b.d5) - (a.d5 == null ? -999 : a.d5));
  if (segs.length > 1) {
    h += `<div class="aasec">链内环节强弱（${esc(curPreset().label)}）</div>
      <table class="postbl"><thead><tr><th>环节</th><th>只数</th><th>今日</th><th>5日</th><th>20日</th><th>主力净流入</th><th>今日红盘</th></tr></thead><tbody>`;
    segs.forEach(s => {
      h += `<tr><td>${esc(s.seg)}</td><td>${s.n}</td>
        <td class="${cl(s.d1)}">${s.d1 != null ? fmt(s.d1, 2, true) + "%" : "—"}</td>
        <td class="${cl(s.d5)}"><b>${s.d5 != null ? fmt(s.d5, 2, true) + "%" : "—"}</b></td>
        <td class="${cl(s.d20)}">${s.d20 != null ? fmt(s.d20, 2, true) + "%" : "—"}</td>
        <td class="${cl(s.flow)}">${s.flow != null ? fmt(s.flow, 2, true) + "亿" : "—"}</td>
        <td class="flat">${s.up1 != null ? s.up1.toFixed(0) + "%" : "—"}</td></tr>`;
    });
    h += `</tbody></table>`;
  }
  h += `<div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:10px;">
    · 涨幅为链内成分股<b>等权平均</b>（加权列按总市值加权）；数据来自本地日线缓存 + 当前实时行情<br>
    · <b>象限判读</b>：强势=资金持续做多；启动=新题材轮入（重点跟踪）；退潮=前期活跃降温（考虑止盈）；弱势=回避<br>
    · <b>轮动用法</b>：比较「5日」与「20日」——5日在正、20日为负 = 资金刚开始流入该链；反之为退潮</div>`;
  box.innerHTML = h;
}

/* ==================== 多日对比（今日 vs 上一交易日） ====================
 * 数据：history_recent.js（由 history_export.js 每日收盘后重生成，**按需懒加载**，首屏不背这个包）
 * 口径：全部经 history_core.js 守卫——无效行（price<=0）剔除；partial（覆盖不足/非交易日）不参与排行；
 *       "进出榜"额外要求两日覆盖量级相当（poolStable），避免股票池扩容被误读成"大量新进"
 * 用法：工具栏「📊 多日对比」→ 自动挑最近一对完整截面；也可手动指定"今日/对比日" */
let cmpIndex = null, cmpLoadErr = "", cmpLoading = false;
const CMP_DAYS = 20;
/* 等待同一个数据包的其它调用方（见 loadHistoryPack） */
const histWaiters = [];

/* ---------- history_recent.js（多日快照包）的**唯一懒加载入口** ----------
 * 347KB，首屏不背 ⇒ 按需注入 <script>；**单飞**：并发调用共用一次请求、各自回调。
 * 两个消费方：
 *   ① 工具栏「📊 多日对比」（`loadCompare`）；
 *   ② 工具栏「条件」里的**连续净流入 / 连续净流出** —— 这两类信号完全建立在逐日快照上，
 *      没有这份存档就必然 0 只（那是"数据没到"，不是"今天没有"）⇒ 选中时静默补一次，
 *      不弹窗、不打断（见 `signals_view.js` 的 `sigEnsureHist`）。
 * `cb(err)`：err 为空串 = 成功（此刻 `HISTORY_RECENT` 与 `cmpIndex` 都已就绪）。 */
function loadHistoryPack(cb, force) {
  if (!force && typeof HISTORY_RECENT !== "undefined" && HISTORY_RECENT && HISTORY_RECENT.length) {
    if (!cmpIndex) cmpIndex = cmpNormalize(HISTORY_RECENT);
    if (cb) cb("");
    return;
  }
  if (cb) histWaiters.push(cb);
  if (cmpLoading) return;
  cmpLoading = true;
  cmpLoadErr = "";
  const s = document.createElement("script");
  /* 不要加 `?_=` + Date.now()：URL 每次都变 → ETag/304 永不命中，
   * 347KB 的 history_recent.js 每打开一次都要整份重传。
   * 新鲜度已由两处保证：① sw.js 对 DATA_FILES 走 network-first；
   * ② 服务端带 Cache-Control: no-cache + ETag，会强制重验证、未变则 304。 */
  s.src = "history_recent.js";
  /* 收尾只写一处：置标志 → 记错 → 通知全部等待者（等待者里再调本函数会走快路径） */
  const fin = err => {
    cmpLoading = false;
    cmpLoadErr = err || "";
    if (!err) {
      cmpIndex = cmpNormalize(HISTORY_RECENT);
      /* ★ 多了一包逐日快照 ⇒ **信号索引失效**（`sigIdx` 只按 state.lastOk 缓存，历史变长不改它）。
       *   必须在这里做，不能只在"从条件里补数据"那条路径做：从「📊 多日对比」加载的路径同样要清，
       *   否则会出现"存档明明加载了、连续净流入/净流出还是 0 只"（2026-09-26 探针实测）。
       *   `sigInvalidate` 定义在 signals_view.js ⇒ 用 typeof 守卫（该模块可单独加载/被测试）。 */
      if (typeof sigInvalidate === "function") sigInvalidate();
      if (typeof render === "function") render();
    }
    histWaiters.splice(0).forEach(f => { try { f(cmpLoadErr); } catch (e) { } });
  };
  s.onload = () => {
    /* ⚠ 全局名是 `HistCore`（多一个 ry 就是 undefined —— 见 signals_view.js 顶部那条实测缺陷说明） */
    if (!window.HistCore) return fin("history_core.js 未加载（检查脚本标签与 STATIC_ALLOW 白名单）");
    if (typeof HISTORY_RECENT === "undefined" || !HISTORY_RECENT || !HISTORY_RECENT.length) return fin("数据包为空");
    fin("");
  };
  s.onerror = () => fin("加载失败：请在有服务的环境下打开，或先执行 node history_export.js 生成 history_recent.js");
  document.head.appendChild(s);
}

/* 「📊 多日对比」入口：拉数据（省略 force 时只用已加载的包），再渲染弹窗 */
function loadCompare(force) {
  const box = document.getElementById("cmpBody");
  if (force) cmpIndex = null;
  if (cmpIndex) return renderCompareModal();
  if (box) box.innerHTML = '<div class="fempty">正在加载多日对比数据（history_recent.js）…</div>';
  loadHistoryPack(() => renderCompareModal(), force === true);
}

/* 数据包（紧凑数组）→ history_core 需要的对象形态；pool 取窗口内最大有效行数（用于覆盖判定） */
function cmpNormalize(bundle) {
  const maxCount = bundle.reduce((a, d) => Math.max(a, d.count || 0), 0);
  return bundle.map(d => {
    const stocks = {};
    Object.keys(d.rows || {}).forEach(c => {
      const r = d.rows[c];
      stocks[c] = { name: r[0], price: r[1], chg: r[2], mainFlow: r[3], mainPct: r[4], amount: r[5], bf: r[6] };
    });
    return { date: d.date, stocks: stocks, partial: d.partial === true, coverage: { pool: maxCount }, _backfill: d.backfilled ? {} : null };
  });
}

function renderCompareModal() {
  const box = document.getElementById("cmpBody");
  if (!box) return;
  if (cmpLoadErr) { box.innerHTML = '<div class="fempty">' + esc(cmpLoadErr) + '</div>'; return; }
  /* 没数据就**当场拉**（原先这里停在"正在加载…"，要点弹窗里的「↻ 重载数据」才会真的去请求
   * —— 冷页面点「📊 多日对比」看到的是一句永远不动的"正在加载…"，很多人就以为这功能坏了）。 */
  if (!cmpIndex) { box.innerHTML = '<div class="fempty">正在加载多日对比数据（history_recent.js）…</div>'; loadCompare(false); return; }
  /* ⚠ 名字是 `HistCore`（不是 HistoryCore）—— 见 `signals_view.js` 里那条实测缺陷说明 */
  if (!window.HistCore) { box.innerHTML = '<div class="fempty">history_core.js 未加载（检查脚本标签与 STATIC_ALLOW 白名单）</div>'; return; }
  const index = HistCore.buildIndex(cmpIndex);
  if (index.length < 2) { box.innerHTML = '<div class="fempty">只有 1 天可用存档，暂无法对比（可先运行 node history_backfill.js 补齐历史）</div>'; return; }

  const complete = index.filter(d => !d.partial);
  if (!complete.length) { box.innerHTML = '<div class="fempty">没有完整截面可用于对比（现有 ' + index.length + ' 天都标了 partial）。可先在服务器执行 <b>node history_backfill.js</b> 补齐历史覆盖。</div>'; return; }
  if (complete.length < 2) box.innerHTML = '<div class="fempty">完整截面只有 1 天（其余为 partial）：可先在服务器执行 <b>node history_backfill.js</b> 补齐历史，或等每日快照再积累几天。</div>';
  /* 保留用户已选（重渲染时 select 已被替换，故选值先读出来） */
  const curToday = document.getElementById("cmpToday");
  const curPrev = document.getElementById("cmpPrev");
  const selToday = curToday ? curToday.value : "auto";
  const selPrev = curPrev ? curPrev.value : "auto";
  /* 日期选项：默认只列完整截面；当前选中的若是 partial（手动选择），保留在列表里并标注 */
  const optsOf = cur => {
    let o = "";
    index.forEach((d, i) => {
      if (d.partial && String(i) !== cur) return;
      o += '<option value="' + i + '"' + (String(i) === cur ? ' selected' : '') + '>' + d.date + (d.partial ? '（partial）' : '') + '<\/option>';
    });
    return o;
  };

  let h = '<div class="aasec">对比区间</div>';
  h += '<div class="fbar2"><select id="cmpToday" data-act="renderCompareModal" data-arg="[]" title="选择对比区间的“今天”">' +
    '<option value="auto"' + (selToday === "auto" ? ' selected' : '') + '>今天：自动选最近完整截面</option>' + optsOf(selToday) + '</select>' +
    '<select id="cmpPrev" data-act="renderCompareModal" data-arg="[]" title="选择对比基准日">' +
    '<option value="auto"' + (selPrev === "auto" ? ' selected' : '') + '>对比日：自动选上一完整截面</option>' + optsOf(selPrev) + '</select></div>';

  let iToday, iPrev;
  if (selToday === "auto" || selPrev === "auto") {
    const pair = (typeof HistCore.pickPair === "function") ? HistCore.pickPair(index) : null;
    if (pair) { iToday = pair.today; iPrev = pair.prev; }
    else { iToday = index.length - 1; iPrev = index.length - 2; }
  } else {
    iToday = parseInt(selToday, 10);
    iPrev = parseInt(selPrev, 10);
    if (iToday === iPrev) iPrev = iToday - 1;      // 同一天没意义：自动退一个交易日
  }
  if (!(iToday >= 0 && iToday < index.length)) iToday = index.length - 1;
  if (!(iPrev >= 0 && iPrev < index.length)) iPrev = Math.max(0, iToday - 1);
  if (iToday === iPrev) iPrev = Math.max(0, iToday - 1);
  if (iToday === iPrev) { box.innerHTML = '<div class="fempty">只有 1 天可用存档，暂无法对比</div>'; return; }
  const degraded = index[iToday].partial || index[iPrev].partial;
  const view = HistCore.compare(index, iToday, iPrev, { top: 20, guard: false });
  const note = '<div class="note" style="margin-top:0;">对比日 <b>' + view.prev.date + '</b> → <b>' + view.today.date + '</b>　·　可比标的 <b>' + view.comparable + '</b> 只' +
    '　·　覆盖：' + view.prev.count + ' → ' + view.today.count + (view.today.backfilled || view.prev.backfilled ? '　·　含回填数据' : '') + '</div>';
  box.innerHTML = h + note + cmpReportHtml(view, degraded);
}

/* 报告渲染：区间 + 覆盖行 + 四张榜单 */
function cmpReportHtml(view, degraded) {
  const yi = v => (v == null ? "—" : (v / 1e8).toFixed(2) + "亿");
  const pct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
  const row = (x, cols) => '<tr class="cmpRow" data-act="cmpJump" data-arg="[&quot;' + x.code + '&quot;]" title="点击切到该股所在产业链并搜索它">' + cols + '</tr>';
  const tbl = (title, arr, tds) => {
    if (!arr.length) return '<div class="aasec">' + title + '</div><div class="fempty">（无）</div>';
    return '<div class="aasec">' + title + '（' + arr.length + '）</div><table class="postbl"><thead><tr><th>名称</th><th>代码</th>' + tds.th + '</tr></thead><tbody>' +
      arr.slice(0, 20).map(x => row(x, '<td>' + esc(x.name) + '</td><td class="code">' + x.code + '</td>' + tds.td(x))).join("") +
      '</tbody></table>';
  };
  const t1 = {
    th: "<th>昨日</th><th>今日</th><th>变化</th>",
    td: x => '<td>' + yi(x.prev) + '</td><td class="up">' + yi(x.now) + '</td><td class="up">+' + yi(x.delta) + '</td>'
  };
  const t2 = {
    th: "<th>昨日</th><th>今日</th><th>变化</th>",
    td: x => '<td>' + yi(x.prev) + '</td><td class="down">' + yi(x.now) + '</td><td class="down">' + yi(x.delta) + '</td>'
  };
  const t3 = {
    th: "<th>昨日涨跌</th><th>今日涨跌</th><th>改善</th>",
    td: x => '<td class="' + cls(x.prev) + '">' + pct(x.prev) + '</td><td class="' + cls(x.now) + '">' + pct(x.now) + '</td><td class="' + cls(x.delta) + '">' + (x.delta > 0 ? "+" : "") + x.delta.toFixed(2) + 'pp</td>'
  };

  let h = '';
  const warns = [];
  if (degraded) warns.push("所选日期中有 partial（覆盖不足/非交易日）：结论仅供参考，残缺日不参与自动选择");
  if (view.churnReliable === false) warns.push("两日覆盖量级差异过大（" + view.prev.count + " vs " + view.today.count + "），'新进/掉榜'不代表真实变化，已省略");
  if (warns.length) h += '<div class="hwarn">⚠ ' + warns.map(esc).join('<br>⚠ ') + '</div>';

  h += tbl("资金由流出转净流入 Top", view.turnIn, t1);
  h += tbl("资金由流入转净流出 Top", view.turnOut, t2);
  h += tbl("涨幅改善 Top", view.chgJump, t3);

  if (view.churnReliable !== false) {
    h += '<div class="aasec">进出榜（对比日 → 今日）</div><div class="note" style="margin-top:0;">';
    h += '今日新进有效数据 <b>' + view.entered.length + '</b> 只' + (view.entered.length ? '：' + view.entered.slice(0, 12).map(x => esc(x.name)).join("、") : "") + '<br>';
    h += '今日变为无效/缺失 <b>' + view.left.length + '</b> 只' + (view.left.length ? '：' + view.left.slice(0, 12).map(x => esc(x.name)).join("、") : "") + '</div>';
  }
  h += '<div class="note">💡 用法：<b>资金由流出转净流入</b> = 昨天净流出、今天净流入（且量级 ≥0.2 亿），是"资金刚开始回来"；' +
    '<b>涨幅改善</b>用于发现同链里今天强于昨天的标的。点任意行可切到该股所在产业链并搜索它。' +
    '数据源：每日快照 archive，由 <b>history_export.js</b> 打包、<b>history_core.js</b> 守口径。</div>';
  return h;
}

/* 从榜单跳到表格里的该股（自动切链 + 加自选 + 搜索定位） */
/* 该股属于哪条产业链（presets.js 的成员里没有 preset 字段，必须反查） */
function presetKeyOfCode(code) {
  const keys = Object.keys(PRESETS);
  for (let i = 0; i < keys.length; i++) {
    if (PRESETS[keys[i]].stocks.some(s => s.code === code)) return keys[i];
  }
  return null;
}
/* 从榜单跳到表格里的该股：切链 → 加自选 → 搜索定位
 * ⚠ 顺序很重要：setPreset() 内部会 loadWatch() 重置自选，所以加自选必须放在切链**之后**，
 *   否则新加的代码会被重置掉，表格显示"无匹配标的"（原先就是这样：切链是死代码，
 *   因为 st.preset 字段根本不存在 —— presets.js 里只有 name/code/seg/note/def）。 */
function cmpJump(code) {
  const st = allStocks().filter(s => s.code === code)[0];
  if (!st) { alert("该标的已不在股票池中（" + code + "）"); return; }
  const owner = presetKeyOfCode(code);
  if (owner && state.preset !== owner) setPreset(owner);
  if (!watch.includes(code)) { watch.push(code); saveWatch(); }
  state.search = code;
  const si = document.getElementById("search");
  if (si) si.value = code;
  closeModal();
  render();
}

/* ========== 以下内容已拆分到 signals_view.js ========== */
/* 今日信号面板（全库扫描 + 筛选条 + 徽章 + 清单弹窗） 修改请去 signals_view.js，不要在这里补回（会造成重复定义）。 */

/* ==================== 多端同步（/api/sync → memo.json，按账号隔离） ====================
 * 同步范围：自选（全部链）· 预警阈值 · 列配置 · 字号 · 密度 · 排序/筛选
 * 策略：**localStorage 仍是第一存储**（离线可用、零延迟），服务端只是跨设备副本：
 *   - 启动时 loadSync()：本地为空且服务端有 → 恢复下来；本地有 → 不覆盖本地，等改动时推上去
 *   - 改动时 syncPush(key)：150ms 防抖合并，一次 POST 推整份快照
 *   - 失败静默（无服务端/未登录时行为与旧版一致） */
let syncState = { on: false, lastAt: 0, err: "", keys: {}, remote: null };
let syncTimer = null;
function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }
function syncLocalSnapshot() {
  const watchAll = {};
  Object.keys(PRESETS).forEach(k => {
    const v = LS.getItem("dsh_watch_" + k);
    if (v) watchAll[k] = safeParse(v);
  });
  return {
    watch: watchAll,
    usalerts: safeParse(LS.getItem("dsh_usalerts") || "null"),
    aacfg: safeParse(LS.getItem("dsh_aacfg") || "null"),
    cols: safeParse(LS.getItem("dsh_cols") || "null"),
    ui: safeParse(LS.getItem("dsh_ui_" + state.preset) || "null"),
    fs: safeParse(LS.getItem("dsh_fs") || "null"),
    density: LS.getItem("dsh_density") || null,
    preset: state.preset,
    perm: PERM
  };
}
function syncHasLocal() {
  const snap = syncLocalSnapshot();
  return Object.keys(snap.watch || {}).length > 0 || !!snap.cols || !!snap.aacfg || !!snap.usalerts;
}
async function loadSync() {
  try {
    const j = await fetchJson("/api/sync", 6000);
    if (!j || !j.data) return;
    const d = j.data;
    syncState.on = true;
    syncState.remote = { keys: Object.keys(d), at: Date.now() };
    if (syncHasLocal()) return;      // 本地已有配置：不覆盖，等改动时推上去
    let pulled = 0;
    if (d.watch && typeof d.watch === "object") {
      Object.keys(d.watch).forEach(k => { try { LS.setItem("dsh_watch_" + k, JSON.stringify(d.watch[k])); pulled++; } catch (e) { } });
    }
    if (Array.isArray(d.usalerts)) { try { LS.setItem("dsh_usalerts", JSON.stringify(d.usalerts)); pulled++; } catch (e) { } }
    if (d.aacfg) { try { LS.setItem("dsh_aacfg", JSON.stringify(d.aacfg)); pulled++; } catch (e) { } }
    if (d.cols) { try { LS.setItem("dsh_cols", JSON.stringify(d.cols)); pulled++; } catch (e) { } }
    if (d.fs != null) { try { LS.setItem("dsh_fs", String(d.fs)); pulled++; } catch (e) { } }
    if (d.density != null) { try { LS.setItem("dsh_density", String(d.density)); pulled++; } catch (e) { } }
    if (d.ui) { try { LS.setItem("dsh_ui_" + (d.preset || state.preset), JSON.stringify(d.ui)); pulled++; } catch (e) { } }
    if (d.perm && typeof d.perm === "object") {
      try {
        PERM = { star: d.perm.star !== false, bj: d.perm.bj === true };
        LS.setItem("dsh_perm", JSON.stringify(PERM)); applyPermFilter(); syncPermUI(); pulled++;
      } catch (e) { }
    }
    if (pulled) {
      try {
        state.fsIdx = loadFontIdx(); state.density = loadDensity();
        watch = loadWatch(); state.cols = loadCols(); aaCfg = loadAACfg();
        applyUI(); renderHead(); applyDensity(); applyFont(); render();
      } catch (e) { }
      console.log("[sync] 已从服务端恢复 " + pulled + " 项配置");
    }
  } catch (e) { /* 无服务端或未登录：保持纯本地 */ }
}
/* ★ 2026-09-26 同步减载（P1⑦）：
 *   ① **只推变动的那几个键** —— 服务端 `/api/sync` 本来就是逐键合并
 *      （`Object.keys(patch).forEach(k => mine[k] = patch[k])`），而旧实现每次改排序、
 *      每敲一个搜索字符都推**整包**（含 32 个预设的 watch），`syncState.keys` 记下的
 *      "哪个键变了"完全没用上。
 *   ② **载荷没变就不发**（同一份 JSON 不重复 POST）。
 *   ③ 防抖 150ms → 600ms（排序/搜索都是高频入口）。
 *   ⚠ `preset` 一直随包发（旧行为），它没有独立的 syncPush 调用点，别让它悄悄不同步。 */
const SYNC_DEBOUNCE_MS = 600;
let syncLastSig = "";
function syncPush(key) {
  if (key) syncState.keys[key] = 1;
  if (syncTimer) clearTimeout(syncTimer);
  syncTimer = setTimeout(async () => {
    syncTimer = null;
    try {
      const full = syncLocalSnapshot();
      const want = Object.keys(syncState.keys);
      const use = (want.length ? want : Object.keys(full));
      if (use.indexOf("preset") < 0) use.push("preset");
      const payload = {};
      use.forEach(k => { if (k in full) payload[k] = full[k]; });
      const sig = JSON.stringify(payload);
      if (sig === syncLastSig) { syncState.keys = {}; return; }      /* 没变 → 一次网络都不发 */
      syncLastSig = sig;
      const r = await fetch("/api/sync", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ data: payload })
      });
      if (r && r.ok) { syncState.on = true; syncState.lastAt = Date.now(); syncState.err = ""; syncState.keys = {}; }
      else syncState.err = "HTTP " + (r ? r.status : "?");
    } catch (e) { syncState.err = String(e && e.message || e); }
  }, SYNC_DEBOUNCE_MS);
}

/* ==================== 推送与服务端告警（E4-4 / E2-5） ====================
 * 两层能力：
 *   ① 页面内展示**服务端**产生的告警（/api/alerts）：即使页面开着也不依赖前端的 15s 轮询窗口
 *   ② Web Push 订阅：关掉页面后，跌破止损/主力异动等风险类告警仍能推到手机
 * 说明：前端预警（alerts_core 在浏览器里算）与服务端告警**共用同一个规则引擎**，所以不会出现
 *       "页面上有、推送没有"的漂移；服务端默认只推风险类（down）且范围默认=持仓。 */
let pushInfo = null, alertLog = [], pushBusy = false;
async function loadPush() {
  try {
    const j = await fetchJson("/api/push/key", 8000);
    pushInfo = j || { supported: false };
  } catch (e) { pushInfo = { supported: false, error: String(e && e.message || e) }; }
  return pushInfo;
}
async function loadAlerts(limit) {
  try {
    const j = await fetchJson("/api/alerts", 8000);
    alertLog = (j && j.items) ? j.items.slice(-(limit || 30)).reverse() : [];
  } catch (e) { alertLog = []; }
  return alertLog;
}
async function renderPushModal(refresh) {
  const box = document.getElementById("pushBody");
  if (!box) return;
  box.innerHTML = '<div class="fempty">正在读取推送状态…</div>';
  if (refresh || !pushInfo) await loadPush();
  await loadAlerts(40);
  box.innerHTML = pushHtml();
}
/* 纯渲染（可离线测试） */
function pushHtml() {
  const info = pushInfo || {};
  const sub = window.__pushSub || null;
  const supported = !!(navigator.serviceWorker && "PushManager" in window);
  const perm = (typeof Notification !== "undefined") ? Notification.permission : "unsupported";
  const esc2 = s => esc(String(s == null ? "" : s));
  const badge = (ok, txt) => '<span class="pdtag ' + (ok ? "up" : "warn") + '">' + txt + "</span>";

  let h = '<div class="aasec">推送状态</div><div class="note" style="margin-top:0;">';
  h += "浏览器支持：<b>" + (supported ? "是" : "否（需 HTTPS 或 localhost + 支持 Push 的浏览器）") + "</b>　·　";
  h += "通知权限：<b>" + perm + "</b>　·　";
  h += "服务端订阅数：<b>" + (info.subs == null ? "—" : info.subs) + "</b>　·　";
  h += "本机订阅：" + badge(!!sub, sub ? "已订阅" : "未订阅") + "　·　";
  h += "VAPID 公钥：" + (info.publicKey ? "已生成" : "缺失（push_core 未初始化）");
  h += "</div>";
  h += '<div class="fbar2">' +
    '<button style="width:auto;padding:5px 12px;" data-act="doSubscribe" data-arg="[]" title="在系统层请求通知权限并登记订阅（关掉页面也能收到）">' + (sub ? "↻ 重新订阅" : "🔔 开启推送") + "</button>" +
    '<button style="width:auto;padding:5px 12px;" data-act="doTestPush" data-arg="[]" title="让服务端给所有已登记设备发一条测试通知">🧪 发送测试通知</button>' +
    '<button style="width:auto;padding:5px 12px;" data-act="doUnsubscribe" data-arg="[]" title="在本机取消订阅">🔕 关闭本机推送</button>' +
    "</div>";
  h += '<div class="fnote">' +
    "· 推送需要 <b>HTTPS</b>（本地 127.0.0.1/localhost 例外，浏览器视为安全上下文）<br>" +
    "· iOS 必须「添加到主屏幕」后从桌面图标打开才支持推送（Safari 16.4+）<br>" +
    "· 服务端范围默认 <b>持仓</b>、等级默认 <b>仅风险类</b>：全库扫描一天上百条等于没有告警<br>" +
    "· 想推自选/全库：启动服务时设 <code>ALERT_SCOPE=watch|all</code>；想让机会类也推：<code>ALERT_MIN_LEVEL=all</code><br>" +
    "· Webhook（Server酱/企业微信）：启动时设 <code>ALERT_WEBHOOK=...</code>" +
    "</div>";

  h += '<div class="aasec">服务端告警记录（最近 ' + alertLog.length + " 条）</div>";
  if (!alertLog.length) {
    h += '<div class="fempty">暂无记录。服务端每轮快照后按同一套规则评估一次，触发即写入 <code>alerts_log.json</code>；可用 <code>node alerts_server.js --dry</code> 立刻试算。</div>';
  } else {
    h += '<table class="postbl"><thead><tr><th>时间</th><th>标的</th><th>规则</th><th>说明</th></tr></thead><tbody>';
    alertLog.forEach(x => {
      h += '<tr class="cmpRow" data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + x.code + '&quot;]]]" title="点击查看该股资金流曲线">' +
        "<td>" + esc2(String(x.ts || "").slice(5, 16).replace("T", " ")) + "</td>" +
        "<td><b>" + esc2(x.name) + '</b> <span class="code">' + esc2(x.code) + "</span></td>" +
        '<td class="' + (x.level === "down" ? "down" : "up") + '">' + esc2(x.label) + "</td>" +
        "<td>" + esc2(x.msg) + "</td></tr>";
    });
    h += "</tbody></table>";
  }
  return h;
}
/* VAPID 公钥 base64url → Uint8Array（PushManager.subscribe 要求） */
function urlB64ToUint8(base64) {
  const pad = "=".repeat((4 - base64.length % 4) % 4);
  const s = (base64 + pad).replace(/-/g, "+").replace(/_/g, "/");
  const raw = atob(s);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
async function doSubscribe() {
  const box = document.getElementById("pushBody");
  const msg = t => { if (box) box.innerHTML = '<div class="fempty">' + esc(t) + "</div>"; };
  if (!("serviceWorker" in navigator) || !("PushManager" in window)) return msg("当前浏览器不支持 Web Push（需 HTTPS 且非无痕模式）");
  if (!pushInfo || !pushInfo.publicKey) { await loadPush(); }
  if (!pushInfo || !pushInfo.publicKey) return msg("服务端未生成 VAPID 公钥（push_core.js 未初始化）");
  try {
    const p = await Notification.requestPermission();
    if (p !== "granted") { await renderPushModal(); return; }
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64ToUint8(pushInfo.publicKey) });
    window.__pushSub = sub;
    const r = await fetch("/api/push/subscribe", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ subscription: sub.toJSON(), ua: navigator.userAgent })
    });
    const j = await r.json().catch(() => null);
    await loadPush();
    await renderPushModal();
    if (j && !j.error) alert("已开启推送（服务端登记 " + j.total + " 个设备）" + (j.added ? "" : "，本设备此前已登记（已更新）"));
  } catch (e) {
    msg("订阅失败：" + String(e && e.message || e));
  }
}
async function doUnsubscribe() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription() || window.__pushSub;
    if (!sub) { alert("本机未订阅"); return; }
    await fetch("/api/push/unsubscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
    await sub.unsubscribe();
    window.__pushSub = null;
    await loadPush();
    await renderPushModal();
  } catch (e) { alert("取消订阅失败：" + String(e && e.message || e)); }
}
async function doTestPush() {
  const box = document.getElementById("pushBody");
  if (box) box.innerHTML = '<div class="fempty">正在发送测试通知…（若 10 秒内没收到，检查系统通知权限与 ALERT_WEBHOOK/订阅数）</div>';
  try {
    const r = await fetch("/api/push/test", { method: "POST" });
    const j = await r.json().catch(() => null);
    await renderPushModal();
    alert(j ? ("测试推送结果：" + JSON.stringify(j)) : "测试推送已发起");
  } catch (e) { await renderPushModal(); alert("测试推送失败：" + String(e && e.message || e)); }
}
async function initPushSub() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return;
    const reg = await navigator.serviceWorker.ready;
    window.__pushSub = await reg.pushManager.getSubscription();
  } catch (e) { }
}

/* ==================== 资金纵深（板块资金流 / 两融 / 温度计） ====================
 * 数据：sectors_data.js（fetch_sectors.js 生成；server.js 收盘后自动刷新），按需懒加载（约 90KB）
 * 三块内容：
 *   ① 市场温度计：涨跌家数 / 涨跌停（本地日线算出，零请求）
 *   ② 板块资金流：东财行业+概念板块主力净流入排行 + **链→板块对照**（链内涨幅 vs 同名板块涨幅）
 *   ③ 两融：池内余额合计与日变化 + 增减仓榜 + 杠杆拥挤度（融资余额占流通市值）
 * 北向：个股级自 2024-08 停止披露、总额接口现返回全 0 → 按"不可用"处理，不展示编造数字 */
let secData = null, secErr = "", secLoading = false;
function loadSectors(force) {
  const box = document.getElementById("secBody");
  if (force) secData = null;
  if (secData) return renderSectorsModal();
  if (typeof SECTORS !== "undefined" && SECTORS && !force) { secData = SECTORS; return renderSectorsModal(); }
  if (box) box.innerHTML = '<div class="fempty">正在加载资金纵深数据（sectors_data.js，约 90KB）…</div>';
  if (secLoading) return;
  secLoading = true; secErr = "";
  const s = document.createElement("script");
  s.src = "sectors_data.js";
  s.onload = () => {
    secLoading = false;
    if (typeof SECTORS === "undefined" || !SECTORS) { secErr = "数据为空"; return renderSectorsModal(); }
    secData = SECTORS; renderSectorsModal();
  };
  s.onerror = () => {
    secLoading = false;
    secErr = "加载失败：请在服务器执行 node fetch_sectors.js 生成 sectors_data.js";
    renderSectorsModal();
  };
  document.head.appendChild(s);
}
function renderSectorsModal() {
  const box = document.getElementById("secBody");
  if (!box) return;
  if (secErr) { box.innerHTML = '<div class="fempty">' + esc(secErr) + "</div>"; return; }
  if (!secData) { box.innerHTML = '<div class="fempty">正在加载…</div>'; return; }
  box.innerHTML = sectorsHtml(secData, typeof SECTORS_META !== "undefined" ? SECTORS_META : null);
}
/* 纯渲染（可离线测试） */
function sectorsHtml(S, meta) {
  if (!S) return '<div class="fempty">无数据</div>';
  const pct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
  const yi = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "亿");
  const cl = v => (v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat")));
  let h = "";

  /* ① 市场温度计 */
  if (S.heat) {
    const t = S.heat;
    const tone = t.upRatio == null ? "flat" : (t.upRatio >= 60 ? "up" : t.upRatio <= 40 ? "down" : "flat");
    h += '<div class="aasec">市场温度计<span class="aahint">本地日线算出（零请求）：先定"今天进攻还是防守"的基调</span></div>';
    h += '<div class="possum"><div class="poscard"><div class="k">涨 / 跌 / 平</div><div class="v ' + tone + '">' + t.up + " / " + t.down + " / " + t.flat + "</div></div>" +
      '<div class="poscard"><div class="k">上涨占比</div><div class="v ' + tone + '">' + (t.upRatio == null ? "—" : t.upRatio.toFixed(1) + "%") + "</div></div>" +
      '<div class="poscard"><div class="k">涨停 / 跌停</div><div class="v"><span class="up">' + t.limitUp + '</span> / <span class="down">' + t.limitDown + "</span></div></div>" +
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
    const row = b => '<tr title="' + esc(b.name) + " 主力净流入 " + yi(b.mainFlow) + '">' +
      "<td><b>" + esc(b.name) + "</b></td><td>" + esc(b.code) + '</td><td class="' + cl(b.chg) + '">' + pct(b.chg) +
      '</td><td class="' + cl(b.mainFlow) + '">' + yi(b.mainFlow) + '</td><td class="' + cl(b.mainPct) + '">' + (b.mainPct == null ? "—" : b.mainPct.toFixed(2) + "%") + "</td></tr>";
    const table = (title, arr, hint) => '<div class="aasec">' + title + (hint ? '<span class="aahint">' + hint + "</span>" : "") + "</div>" +
      (arr.length ? '<table class="postbl"><thead><tr><th>板块</th><th>代码</th><th>今日涨跌</th><th>主力净流入</th><th>主力净占比</th></tr></thead><tbody>' +
        arr.map(row).join("") + "</tbody></table>" : '<div class="fempty">（无）</div>');
    h += table("行业板块 · 资金流入前 10", bi.slice(0, 10), "全市场 " + bi.length + " 个行业板块");
    h += table("行业板块 · 资金流出前 10", bi.slice(-10).reverse());
    h += table("概念板块 · 资金流入前 8", bc.slice(0, 8), "全市场 " + bc.length + " 个概念板块");

    const cm = S.chainMatch || {};
    const keys = Object.keys(cm).filter(k => k !== "__unmatched");
    if (keys.length) {
      const chainRows = keys.map(k => {
        const label = (typeof PRESETS !== "undefined" && PRESETS[k]) ? PRESETS[k].label : k;
        const m = cm[k];
        const rows = (typeof PRESETS !== "undefined" && PRESETS[k]) ? PRESETS[k].stocks.map(s => trendInds(state.spark[s.code] || null)) : [];
        const vals = rows.map(r => (r && r.chg20 != null) ? r.chg20 : null).filter(v => v != null);
        const chain20 = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
        return { label: label, board: m.board, boardChg: m.chg, boardFlow: m.mainFlow, chain20: chain20 };
      }).sort((a, b) => (b.boardFlow == null ? -1e9 : b.boardFlow) - (a.boardFlow == null ? -1e9 : a.boardFlow));
      h += '<div class="aasec">链 → 板块对照<span class="aahint">板块涨幅=全市场口径，链内 20 日=你的池子口径；背离大说明池子不代表该板块</span></div>' +
        '<table class="postbl"><thead><tr><th>产业链</th><th>匹配板块</th><th>板块今日</th><th>板块主力净流入</th><th>链内 20 日等权</th></tr></thead><tbody>' +
        chainRows.slice(0, 20).map(r => '<tr><td>' + esc(r.label) + "</td><td>" + esc(r.board) + '</td><td class="' + cl(r.boardChg) + '">' + pct(r.boardChg) +
          '</td><td class="' + cl(r.boardFlow) + '">' + yi(r.boardFlow) + '</td><td class="' + cl(r.chain20) + '">' + pct(r.chain20) + "</td></tr>").join("") +
        "</tbody></table>";
      const un = (cm.__unmatched || []);
      if (un.length) h += '<div class="fnote">未匹配到板块的链（未硬凑）：' + esc(un.join("、")) + '　·　可在目录放 <code>sectors_match.json</code> 手工指定</div>';
    }
  } else {
    h += '<div class="aasec">板块资金流</div><div class="fempty">未取到（东财接口限流或改版）。可重跑：<code>node fetch_sectors.js --only boards</code></div>';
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
      (arr && arr.length ? '<table class="postbl"><thead><tr><th>名称</th><th>代码</th><th>融资余额</th><th>日增额</th><th>日增幅</th><th>占流通市值</th></tr></thead><tbody>' +
        arr.map((x, i) => mgRow(x, i + 1)).join("") + "</tbody></table>" : '<div class="fempty">（无）</div>');
    h += mgTable("融资加仓前 10", (mg.top || []).slice(0, 10), "余额单日增幅最大");
    h += mgTable("融资减仓前 10", (mg.bottom || []).slice(0, 10), "余额单日降幅最大（杠杆撤离）");
    h += mgTable("杠杆拥挤度前 10", (mg.crowded || []).slice(0, 10), "融资余额占流通市值越高，回撤时越容易踩踏");
  } else {
    h += '<div class="aasec">两融</div><div class="fempty">未取到（可重跑 node fetch_sectors.js --only margin）</div>';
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
  h += '<div class="note">💡 用法：先看<b>温度计</b>定基调（上涨占比高=进攻），再看<b>板块资金流</b>找钱流向哪，' +
    "用<b>链→板块对照</b>检查自己的池子是否跟着板块走；<b>两融加仓榜</b>是杠杆在加的地方（也是回撤时最容易踩踏的地方）。" +
    (meta ? "　数据生成于 " + esc(String(meta.gen || "").slice(0, 16).replace("T", " ")) + "。" : "") + "</div>";
  return h;
}

/* ==================== 信号体检（历史回放） ====================
 * 数据：backtest_data.js（backtest_core.js 生成；server.js 收盘后自动刷新），按需懒加载（约 3KB）
 * 口径：逐日回放 daily_bars 61 日序列，用 signals_core 的同一套规则 → 记录之后 5/10/20 日收益，
 *       与"全部股票-日"基线对比。局限在面板里逐条写明，不展示"看起来很美"的数字。 */
let btData = null, btErr = "", btLoading = false;
function loadBacktest(force) {
  const box = document.getElementById("btBody");
  if (force) btData = null;
  if (btData) return renderBacktestModal();
  if (typeof BACKTEST !== "undefined" && BACKTEST && !force) { btData = BACKTEST; return renderBacktestModal(); }
  if (box) box.innerHTML = '<div class="fempty">正在加载回测结果（backtest_data.js）…</div>';
  if (btLoading) return;
  btLoading = true; btErr = "";
  const s = document.createElement("script");
  s.src = "backtest_data.js";
  s.onload = () => {
    btLoading = false;
    if (typeof BACKTEST === "undefined" || !BACKTEST) { btErr = "回测数据为空"; return renderBacktestModal(); }
    btData = BACKTEST; renderBacktestModal();
  };
  s.onerror = () => {
    btLoading = false;
    btErr = "加载失败：请先在服务器执行 node backtest_core.js --export 生成 backtest_data.js";
    renderBacktestModal();
  };
  document.head.appendChild(s);
}
function renderBacktestModal() {
  const box = document.getElementById("btBody");
  if (!box) return;
  if (btErr) { box.innerHTML = '<div class="fempty">' + esc(btErr) + "</div>"; return; }
  if (!btData) { box.innerHTML = '<div class="fempty">正在加载…</div>'; return; }
  box.innerHTML = backtestHtml(btData);
}
/* 纯渲染（可离线测试）：返回完整 HTML 字符串 */
function backtestHtml(B) {
  if (!B || !B.meta || !B.signals) return '<div class="fempty">回测数据格式不正确</div>';
  const m = B.meta;
  const pct = v => (v == null ? "—" : (v > 0 ? "+" : "") + v.toFixed(2) + "%");
  const vCls = v => (v == null ? "flat" : (v > 0 ? "up" : (v < 0 ? "down" : "flat")));
  const horizonKeys = (m.horizons || []).map(String);
  const base = m.baseline || {};
  const minSample = m.minSample || 20;

  let h = '<div class="note" style="margin-top:0;">回放窗口 <b>' + m.window + "</b> 个交易日 · 标的 <b>" + m.stocks +
    "</b> 只 · 前瞻 <b>" + horizonKeys.join("/") + " 日</b> · 样本门槛 <b>" + minSample + "</b> · 生成于 " + esc(String(m.gen || "").slice(0, 16).replace("T", " ")) + "</div>";
  h += '<div class="aasec">基准（窗口内全部股票-日的同期收益）</div><table class="postbl"><thead><tr><th>前瞻</th>';
  horizonKeys.forEach(k => { h += "<th>" + k + " 日</th>"; });
  h += "</tr></thead><tbody><tr><td>平均收益 / 胜率 / 样本</td>";
  horizonKeys.forEach(k => {
    const b = base[k] || {};
    h += '<td class="' + vCls(b.mean) + '">' + pct(b.mean) + " / " + (b.win == null ? "—" : b.win.toFixed(1) + "%") + " / n=" + (b.n || 0) + "</td>";
  });
  h += "</tr></tbody></table>";
  h += '<div class="aasec">各信号（看"超额"列 = 相对基准）</div><table class="postbl"><thead><tr><th>信号</th><th>触发</th>';
  horizonKeys.forEach(k => { h += "<th>" + k + " 日 均值/胜率/超额/样本</th>"; });
  h += "<th>结论</th></tr></thead><tbody>";
  Signals.ORDER.forEach(k => {
    const row = B.signals[k];
    if (!row) return;
    const hs = row.horizons || {};
    const first = hs[horizonKeys[0]] || {};
    /* ★ 前视标记：某条信号的口径本身不可信时，**结论那一格不许干干净净地显示"有效"**。
     *   起因：股性升温此前以 +7.21%/20日、胜率 80% 显示为"有效"，而那是"用今天的股性
     *   给 40 天前的股价打分"造出来的；真正的 point-in-time 复核是负的（roadmap §一百〇六·E）。 */
    const bias = row.fwdBias === true;
    h += '<tr><td><b>' + esc(row.label) + "</b>" + (bias ? ' <span class="warnc">⚠前视</span>' : "") +
      (row.note ? '<div class="aahint">' + esc(row.note) + "</div>" : "") + "</td>" +
      "<td>" + (row.firings || 0) + "</td>";
    horizonKeys.forEach(hk => {
      const x = hs[hk] || {};
      if (!x.n) { h += '<td class="aahint">无样本</td>'; return; }
      const cell = pct(x.mean) + " / " + (x.win == null ? "—" : x.win.toFixed(0) + "%") + ' / <b class="' + vCls(x.excess) + '">' +
        (x.excess == null ? "—" : (x.excess > 0 ? "+" : "") + x.excess.toFixed(2) + "%") + "</b> / " + x.n;
      h += bias ? '<td class="aahint" style="opacity:.65;">' + cell + "（不可作证据）</td>" : "<td>" + cell + "</td>";
    });
    const vd = first.verdict || "—";
    const vdCls = bias ? "warnc" : (vd === "有效" ? "up" : (vd === "未见优势" ? "down" : "warnc"));
    h += '<td class="' + vdCls + '">' + esc(bias ? "口径不可信" : vd) + "</td></tr>";
  });
  h += "</tbody></table>";
  h += '<div class="hwarn">⚠ 读这些数字前必须知道的四条局限<br>' +
    "① <b>股性口径 = " + esc(m.heatPit || "snapshot") + "</b>：" +
    (m.heatPit === "point-in-time"
      ? "本次已按回放日**逐日重建** s30/s60 与排名（真 point-in-time）<br>"
      : "<b>前视</b> —— 股性用<b>当前</b> character_data 快照，等于用今天的股性给 40 天前的股价打分。" +
        "**61 根日线窗口算不出 30/60 日股性**，所以「股性升温」那一行已标 ⚠前视、结论写作「口径不可信」。<br>" +
        "　真 point-in-time 复核（长历史 640 根，272 次触发/559 天）：1/3/5 日次日开盘池内超额 " +
        "<b>−0.59% / −1.70% / −2.24%</b>（负）—— 重跑 <code>node _heat_study.js</code>，或本页加 <code>--long</code> 导出<br>") +
    "② <b>质量动量仍用当前评级</b>（同一类前视，尚未做成 point-in-time）<br>" +
    "③ <b>幸存者偏差</b>：股票池是今天筛出来的（已含涨跌结果）<br>" +
    "④ <b>未计交易成本</b>与滑点，也未处理涨跌停不可成交；<b>连续资金流两条没有回测</b>（无逐日快照存档）</div>";
  h += '<div class="note">💡 怎么用：<b>结论=有效</b> 才值得放进日常规则；<b>未见优势</b> 的降级成观察项或调参后再验；' +
    "样本 n 小于门槛的一律不能下结论（数字再漂亮也是噪声）。重跑：<code>node backtest_core.js --export</code>" +
    "（加 <code>--long</code> 可用长历史把股性做成真 point-in-time；server.js 收盘后自动刷新）。</div>";
  return h;
}

/* ==================== 消息面（E0 并列层，只读弹窗） ====================
 * 数据源：/api/ai/news-board（news_archive.boardPayload，轻量只读，不触发选股上下文）。
 * 展示：累计/存档台账 + 最新交易日的 up/down/watch 调整名单 + 全部消息明细（按日期倒序）。
 * 纪律：消息面是 E0 —— 不进记分卡、不改分、不改榜；这里只把它并列展示给人看。 */
async function renderNewsModal() {
  const box = document.getElementById("newsBody");
  if (!box) return;
  box.innerHTML = '<div class="fempty">加载消息面…</div>';
  let d;
  try { d = await fetchJson("/api/ai/news-board", 8000); }
  catch (e) { box.innerHTML = '<div class="fempty">加载失败：' + esc(String((e && e.message) || e)) + '</div>'; return; }
  if (!d || !Array.isArray(d.items)) { box.innerHTML = '<div class="fempty">消息面数据格式异常</div>'; return; }
  const ar = d.archive || {};
  const adj = d.adjustment || { up: [], down: [], watch: [] };
  const up = adj.up || [], down = adj.down || [], watch = adj.watch || [];
  const sCls = s => s === "bull" ? "up" : (s === "bear" ? "down" : "flat");
  const sTxt = s => s === "bull" ? "看多" : (s === "bear" ? "看空" : "中性");
  const iTxt = i => i === "high" ? "强" : (i === "mid" ? "中" : "弱");
  const nm = x => esc(x.name || "") + '<span class="code">' + esc(String(x.code || "")) + "</span>";
  let h = '<div class="possum">'
    + '<div class="poscard"><div class="k">消息面累计</div><div class="v">' + (d.count || 0) + ' 条</div><div class="code">最新 ' + (d.latestDate || "—") + "</div></div>"
    + '<div class="poscard"><div class="k">逐日存档</div><div class="v">' + (ar.days || 0) + " 天</div><div class=\"code\">" + (ar.canReplay ? "已可回放" : "需 ≥" + (ar.gate || 60) + " 天") + "</div></div>"
    + '<div class="poscard"><div class="k">调整名单</div><div class="v">' + up.length + "↑ / " + down.length + "↓ / " + watch.length + "⊙</div><div class=\"code\">最新交易日</div></div>"
    + "</div>";
  h += '<div class="aasec">📰 消息面调整名单（' + (d.latestDate || "—") + "，E0 只观察）</div>";
  const adjBlock = (title, arr, clsName) => {
    if (!arr.length) return '<div class="fempty">' + title + "：无</div>";
    let s = '<table class="postbl"><thead><tr><th>' + title + "</th><th>方向</th><th>要点</th></tr></thead><tbody>";
    arr.slice(0, 20).forEach(x => {
      s += '<tr data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + esc(String(x.code || "")) + '&quot;]]]" style="cursor:pointer"><td>' + nm(x) + "</td>"
        + '<td class="' + clsName + '">' + (clsName === "up" ? "偏多" : (clsName === "down" ? "偏空" : "观察")) + "</td>"
        + "<td>" + esc((x.title || "").slice(0, 60)) + "</td></tr>";
    });
    return s + "</tbody></table>";
  };
  h += adjBlock("偏多观察", up, "up");
  h += adjBlock("偏空观察", down, "down");
  h += adjBlock("观察/多空并存", watch, "flat");
  h += '<div class="aasec">🗞 消息明细（共 ' + d.items.length + " 条）</div>";
  const byDate = {};
  d.items.forEach(x => { (byDate[x.date] = byDate[x.date] || []).push(x); });
  const dates = Object.keys(byDate).sort().reverse();
  if (!dates.length) h += '<div class="fempty">暂无消息面（AI 写入后自动出现在这里）</div>';
  dates.forEach(dt => {
    h += '<div class="aasec" style="font-size:12px">' + dt + "（" + byDate[dt].length + " 条）</div>";
    h += '<table class="postbl"><thead><tr><th>股票</th><th>类型</th><th>方向</th><th>标题</th></tr></thead><tbody>';
    byDate[dt].forEach(x => {
      h += '<tr data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;' + esc(String(x.code || "")) + '&quot;]]]" style="cursor:pointer"><td>' + nm(x) + "</td>"
        + '<td class="flat">' + esc(x.kind || "news") + "</td>"
        + '<td class="' + sCls(x.sentiment) + '">' + sTxt(x.sentiment) + "/" + iTxt(x.impact) + "</td>"
        + '<td>' + esc(x.title || "") + (x.note ? '<div style="font-size:11px;color:#8a94a6;margin-top:3px;line-height:1.5;">' + esc(x.note) + "</div>" : "") + "</td></tr>";
    });
    h += "</tbody></table>";
  });
  h += '<div class="hwarn">⚠ 消息面是 <b>E0</b>（没进过本项目回测）：这里<b>只并列展示、不进分、不改榜</b>。它能不能当因子，要等逐日存档攒够 60 个交易日后走「先测量、再上线」。</div>';
  box.innerHTML = h;
}

let evScope = "chain";   // chain=当前产业链 / all=全库
function toggleEventScope() {
  evScope = evScope === "chain" ? "all" : "chain";
  renderEventsModal();
}
function renderEventsModal() {
  const box = document.getElementById("evBody");
  if (!box) return;
  if (typeof EVENTS === "undefined" || !EVENTS) { box.innerHTML = '<div class="fempty">暂无事件数据（在服务器执行 node events_fetch.js 生成 events_data.js）</div>'; return; }
  const b = document.getElementById("evScopeBtn");
  if (b) b.textContent = "范围：" + (evScope === "chain" ? "当前链" : "全库");
  const pool = (evScope === "chain" ? uniqStocks(curPreset().stocks) : allStocks());
  const inPool = {};
  pool.forEach(s => { inPool[s.code] = s.name; });
  const dash = todayStr();
  const dstr = dash.slice(0, 4) + "-" + dash.slice(4, 6) + "-" + dash.slice(6, 8);
  const dayShift = n => new Date(new Date(dstr + "T00:00:00").getTime() + n * 86400000).toISOString().slice(0, 10);
  const n60 = dayShift(60), p10 = dayShift(-10), p30 = dayShift(-30);
  const wk = d => { const w = "日一二三四五六"[new Date(d + "T00:00:00").getDay()]; return d.slice(5) + "(" + w + ")"; };

  /* ① 未来事件：解禁 + 预约披露 */
  const fut = [], jjAll = [];
  Object.keys(EVENTS).forEach(c => {
    if (!inPool[c]) return;
    const e = EVENTS[c];
    (e.jj || []).forEach(x => {
      if (x.d >= dstr && x.d <= n60) {
        fut.push({ d: x.d, code: c, kind: "解禁", big: (x.rt != null && x.rt >= 5), txt: (x.mv != null ? (x.mv / 10000).toFixed(1) + "亿" : "—") + " 占流通 " + (x.rt != null ? x.rt.toFixed(2) + "%" : "—") + (x.t ? " · " + x.t : "") });
        jjAll.push(x.rt || 0);
      }
    });
    (e.cb || []).forEach(x => { if (!x.done && x.d >= dstr && x.d <= n60) fut.push({ d: x.d, code: c, kind: "披露", big: false, txt: "定期报告 " + (x.rd || "").slice(0, 10) + " 预约披露" }); });
  });
  fut.sort((a, b) => (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));

  /* ② 近期动态 */
  const rec = { lh: [], dz: [], dy: [], yg: [] };
  Object.keys(EVENTS).forEach(c => {
    if (!inPool[c]) return;
    const e = EVENTS[c];
    (e.lh || []).forEach(x => { if (x.d >= p30) rec.lh.push({ d: x.d, code: c, txt: fmt(x.chg, 2, true) + "% · " + (x.exp || "") }); });
    (e.dz || []).forEach(x => { if (x.d >= p30) rec.dz.push({ d: x.d, code: c, txt: (x.p != null ? x.p + "元" : "") + " 溢价 " + (x.pm != null ? fmt(x.pm, 2) : "—") + "% · " + (x.amt != null ? x.amt.toFixed(2) + "亿" : "—"), neg: (x.pm != null && x.pm < 0) }); });
    (e.dy || []).forEach(x => { if (x.d >= p10) rec.dy.push({ d: x.d, code: c, txt: (x.obj || "机构").slice(0, 26) }); });
    (e.yg || []).forEach(x => { if (x.d >= p30) rec.yg.push({ d: x.d, code: c, txt: (x.t || "") + " " + (x.lo != null ? fmt(x.lo, 0, true) : "?") + "~" + (x.hi != null ? fmt(x.hi, 0, true) : "?") + "%" + (x.rd ? " " + x.rd.slice(5) : "") }); });
  });

  /* ③ 融资余额榜 */
  const rzRows = Object.keys(EVENTS).filter(c => inPool[c] && EVENTS[c].rz).map(c => Object.assign({ code: c }, EVENTS[c].rz));
  const rzTopYe = rzRows.slice().sort((a, b) => (b.ye || 0) - (a.ye || 0)).slice(0, 12);
  const rzTopZb = rzRows.filter(r => r.zb != null).sort((a, b) => b.zb - a.zb).slice(0, 12);

  const nm = c => esc(inPool[c] || c) + '<span class="code">' + c + "</span>";
  const li = (d, code, kind, txt, klass) =>
    `<tr data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;${code}&quot;]]]" style="cursor:pointer"><td>${wk(d)}</td><td>${nm(code)}</td><td class="${klass || "flat"}">${kind}</td><td>${esc(txt)}</td></tr>`;

  let h = `<div class="possum">
    <div class="poscard"><div class="k">未来 60 天解禁</div><div class="v">${jjAll.length} 条</div><div class="code">${jjAll.filter(v => v >= 5).length} 条占流通 ≥5%</div></div>
    <div class="poscard"><div class="k">近 30 天龙虎榜</div><div class="v">${rec.lh.length} 次</div><div class="code">${[...new Set(rec.lh.map(x => x.code))].length} 只</div></div>
    <div class="poscard"><div class="k">近 30 天业绩预告</div><div class="v">${rec.yg.length} 条</div><div class="code">${[...new Set(rec.yg.map(x => x.code))].length} 只</div></div>
    <div class="poscard"><div class="k">近 10 天机构调研</div><div class="v">${rec.dy.length} 次</div><div class="code">${[...new Set(rec.dy.map(x => x.code))].length} 只</div></div>
  </div>`;
  h += `<div class="aasec">📅 未来事件（解禁 / 预约披露，60 天内）</div>`;
  if (fut.length) {
    h += `<table class="postbl"><thead><tr><th>日期</th><th>股票</th><th>类型</th><th>说明</th></tr></thead><tbody>`;
    fut.slice(0, 40).forEach(x => { h += li(x.d, x.code, x.kind, x.txt, x.big ? "down" : ""); });
    h += `</tbody></table>` + (fut.length > 40 ? `<div class="fnote">…还有 ${fut.length - 40} 条</div>` : "");
  } else {
    h += `<div class="fempty">未来 60 天无解禁/披露事件${evScope === "chain" ? "（可切换为全库）" : ""}</div>`;
  }
  h += `<div class="aasec">⚡ 近期动态（近 30 天）</div>`;
  const dyn = [].concat(
    rec.lh.slice(0, 12).map(x => ({ d: x.d, code: x.code, kind: "龙虎榜", txt: x.txt, k: "up" })),
    rec.yg.slice(0, 10).map(x => ({ d: x.d, code: x.code, kind: "业绩预告", txt: x.txt, k: "" })),
    rec.dz.slice(0, 10).map(x => ({ d: x.d, code: x.code, kind: "大宗交易", txt: x.txt, k: x.neg ? "down" : "up" })),
    rec.dy.slice(0, 10).map(x => ({ d: x.d, code: x.code, kind: "机构调研", txt: x.txt, k: "" }))
  ).sort((a, b) => (a.d < b.d ? 1 : -1));
  if (dyn.length) {
    h += `<table class="postbl"><thead><tr><th>日期</th><th>股票</th><th>事件</th><th>说明</th></tr></thead><tbody>`;
    dyn.forEach(x => { h += li(x.d, x.code, x.kind, x.txt, x.k); });
    h += `</tbody></table>`;
  } else h += `<div class="fempty">近期无动态</div>`;

  const rzDate = (typeof EVENTS_META !== "undefined" && EVENTS_META.rzDate) || "—";
  const evFrom = (typeof EVENTS_META !== "undefined" && EVENTS_META.from) || "";
  const evTo = (typeof EVENTS_META !== "undefined" && EVENTS_META.to) || "";
  h += `<div class="aasec">💰 融资余额榜（截至 ${esc(rzDate)}）</div>
    <table class="postbl"><thead><tr><th>股票</th><th>融资余额</th><th>占流通市值</th><th>当日融资买入</th></tr></thead><tbody>`;
  rzTopYe.forEach(r => { h += `<tr data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;${r.code}&quot;]]]" style="cursor:pointer"><td>${nm(r.code)}</td><td>${r.ye != null ? r.ye.toFixed(2) + "亿" : "—"}</td><td class="flat">${r.zb != null ? r.zb.toFixed(2) + "%" : "—"}</td><td class="${cls(r.mre)}">${r.mre != null ? r.mre.toFixed(2) + "亿" : "—"}</td></tr>`; });
  h += `</tbody></table>`;
  h += `<div class="aasec">🔥 融资余额占流通市值最高（杠杆拥挤度高，注意回调风险）</div>
    <table class="postbl"><thead><tr><th>股票</th><th>占流通市值</th><th>融资余额</th><th>当日买入</th></tr></thead><tbody>`;
  rzTopZb.forEach(r => { h += `<tr data-act="@seq" data-arg="[[&quot;closeModal&quot;,[]],[&quot;openChart&quot;,[&quot;${r.code}&quot;]]]" style="cursor:pointer"><td>${nm(r.code)}</td><td class="${r.zb >= 8 ? "down" : "flat"}"><b>${r.zb.toFixed(2)}%</b></td><td>${r.ye != null ? r.ye.toFixed(2) + "亿" : "—"}</td><td>${r.mre != null ? r.mre.toFixed(2) + "亿" : "—"}</td></tr>`; });
  h += `</tbody></table>`;
  h += `<div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:10px;">
    · 数据来源：东财 datacenter（<code>node events_fetch.js</code> 生成 events_data.js；窗口 ${esc(evFrom)} ~ ${esc(evTo)}）<br>
    · 解禁「占流通」≥5% 标红（抛压较大）；下一期定期报告（三季报）预约披露日通常 9 月下旬公布，届时重跑脚本自动补上<br>
    · 点击任意行可直接打开该股资金流图</div>`;
  box.innerHTML = h;
}

/* ==================== 账号：登录态、改密、用户管理（管理员） ==================== */
let me = null;
async function loadMe() {
  try {
    const r = await fetch("/api/auth/me", { cache: "no-store" });
    if (r.status === 401) { location.href = "/login?next=" + encodeURIComponent(location.pathname); return null; }
    const j = await r.json();
    me = j.user || null;
    if (me) setUser(me.name);   // 兜底：同步 XHR 失败时这里仍能把配置切到当前用户命名空间
    const nm = document.getElementById("userName");
    if (nm && me) nm.textContent = me.name + (me.role === "admin" ? "（管理员）" : "");
    const ab = document.getElementById("userAdminBtn");
    if (ab) ab.style.display = (j.admin ? "" : "none");
    // 默认口令未改 → 强制提示
    const q = new URLSearchParams(location.search);
    if ((me && me.mustChange) || q.get("pw") === "1") setTimeout(openPassModal, 600);
    return me;
  } catch (e) { return null; }
}
async function doLogout() {
  if (!confirm("确认退出登录？")) return;
  try { await fetch("/api/auth/logout", { method: "POST" }); } catch (e) { }
  location.href = "/login";
}
function openPassModal() {
  const box = document.getElementById("passBody");
  if (!box) return;
  box.innerHTML =
    `<label class="aarow"><span class="aalab">原密码</span><input type="password" id="pwOld" style="flex:1; padding:7px 10px; background:#0d1117; color:#dbe4ee; border:1px solid var(--line); border-radius:8px;"></label>` +
    `<label class="aarow"><span class="aalab">新密码</span><input type="password" id="pwNew" placeholder="至少 8 位，别用纯数字/常见弱口令" style="flex:1; padding:7px 10px; background:#0d1117; color:#dbe4ee; border:1px solid var(--line); border-radius:8px;"></label>` +
    `<label class="aarow"><span class="aalab">确认新密码</span><input type="password" id="pwNew2" style="flex:1; padding:7px 10px; background:#0d1117; color:#dbe4ee; border:1px solid var(--line); border-radius:8px;"></label>` +
    `<div class="aafoot"><button data-act="doChangePass" data-arg="[]" style="padding:7px 16px;">保存</button><span class="aastat" id="pwMsg"></span></div>` +
    (me && me.mustChange ? `<div class="fnote" style="margin-top:10px; border:1px solid #e3b34166; border-radius:8px; color:#e3b341;">⚠️ 你正在使用系统默认口令 admin/admin，请立即修改，否则任何人都能打开你的持仓数据。</div>` : "") +
    /* 登录设备（会话台账）：与本弹窗同一处入口（工具栏「改密」），内容异步填 */
    `<div id="sessBox" style="margin-top:16px; border-top:1px solid var(--line); padding-top:12px; color:var(--sub); font-size:calc(12.5px * var(--fs));">🔐 登录设备加载中…</div>`;
  openModal("passMask");
  loadSessions();
}
async function doChangePass() {
  const oldp = document.getElementById("pwOld").value, np = document.getElementById("pwNew").value, np2 = document.getElementById("pwNew2").value;
  const m = document.getElementById("pwMsg");
  /* 口令策略：**前端唯一实现**在 `pw_policy.js`（本页在 dashboard_app.js 之前加载），
   * 与服务端 `auth_core.weakReason` 是同一套规则（test_auth 用同一批向量对拍，防漂移）。
   * 这里先本地判一次给即时提示，服务端仍会再判一次 —— 判定权在服务端。 */
  const weak = (typeof weakReason === "function") ? weakReason(np, me && me.name) : null;
  if (weak) { m.textContent = weak; m.style.color = "#ffa198"; return; }
  if (np !== np2) { m.textContent = "两次输入不一致"; m.style.color = "#ffa198"; return; }
  m.textContent = "提交中…"; m.style.color = "";
  try {
    const r = await fetch("/api/auth/pass", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ old: oldp, pass: np }) });
    const j = await r.json();
    if (r.ok && j.ok) { m.textContent = "已修改 ✓"; m.style.color = "#3fb950"; if (me) me.mustChange = false; loadSessions(); setTimeout(closeModal, 800); }
    else { m.textContent = j.error || "修改失败"; m.style.color = "#ffa198"; }
  } catch (e) { m.textContent = "网络错误：" + e.message; m.style.color = "#ffa198"; }
}
/* ---------- 登录设备（会话台账） ----------
 * 服务端只回 `sid = sha1(token) 前 16 位`：够用来"踢掉这台设备"，但拿不到凭证。
 * 列表**只含本人会话**（管理员也看不到别人的设备）；改密码同样会自动踢掉其它设备。 */
function shortUA(ua) {
  const s = String(ua || "");
  if (!s) return "未知客户端";
  const os = /Windows/i.test(s) ? "Windows" : /Android/i.test(s) ? "Android" : /iPhone|iPad|iOS/i.test(s) ? "iOS"
    : /Mac OS X|Macintosh/i.test(s) ? "macOS" : /Linux/i.test(s) ? "Linux" : "";
  const br = /Edg\//i.test(s) ? "Edge" : /OPR\//i.test(s) ? "Opera" : /Chrome\//i.test(s) ? "Chrome"
    : /Firefox\//i.test(s) ? "Firefox" : /Safari\//i.test(s) ? "Safari" : "";
  const r = [os, br].filter(Boolean).join(" · ");
  return r || s.slice(0, 28);
}
function fmtSessTime(ms) {
  if (!ms) return "-";
  const d = new Date(ms), p = n => (n < 10 ? "0" : "") + n;
  return (d.getMonth() + 1) + "-" + p(d.getDate()) + " " + p(d.getHours()) + ":" + p(d.getMinutes());
}
async function loadSessions() {
  const box = document.getElementById("sessBox");
  if (!box) return;
  box.innerHTML = "🔐 登录设备加载中…";
  try {
    const r = await fetch("/api/auth/sessions", { cache: "no-store" });
    const j = await r.json();
    if (!r.ok) { box.textContent = "🔐 登录设备：" + (j.error || "加载失败"); return; }
    const rows = (j.sessions || []).map(s => `<tr>
        <td>${s.current ? '<span class="code">当前设备</span>' : "其它设备"}</td>
        <td class="flat">${esc(shortUA(s.ua))}</td>
        <td class="flat">${esc(s.ip || "-")}</td>
        <td class="flat">${fmtSessTime(s.seen)}</td>
        <td class="flat">${fmtSessTime(s.exp)}${s.idle ? ' <span class="code" title="超过空闲窗（默认 14 天）没有任何请求即失效">长期未用</span>' : ""}</td>
        <td style="white-space:nowrap;">${s.current ? "" :
          `<button data-act="revokeSession" data-arg="[&quot;${esc(s.sid)}&quot;]" style="padding:3px 9px; font-size:calc(12px * var(--fs)); color:#ffa198;">退出该设备</button>`}</td>
      </tr>`).join("");
    box.innerHTML =
      `<div style="font-weight:600; color:var(--txt); margin-bottom:6px;">🔐 登录设备（${j.count}）</div>` +
      `<table class="postbl"><thead><tr><th>设备</th><th>客户端</th><th>IP</th><th>最近活动</th><th>失效时间</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table>` +
      `<div class="aafoot"><button data-act="revokeOthers" data-arg="[]" style="padding:6px 14px;"${j.count > 1 ? "" : " disabled"}>退出其它所有设备</button><span class="aastat" id="sessMsg"></span></div>` +
      `<div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:8px;">` +
      `· 列表里只有<b>设备标识</b>（会话编号），凭证不会回传；<b>只显示你自己的</b>设备<br>` +
      `· 在别人电脑/手机上登录后忘了退出、或怀疑账号被盗 → 一键「退出其它所有设备」<br>` +
      `· 修改密码会<b>自动</b>踢掉其它设备；不勾「记住我」的会话 7 天失效、勾了 30 天；` +
      `<b>超过 14 天没有任何请求</b>的设备也会自动失效（一直在用就会顺延）</div>`;
  } catch (e) { box.textContent = "🔐 登录设备：网络错误 " + e.message; }
}
async function revokeOthers() {
  if (!confirm("确认退出除当前设备以外的所有登录设备？")) return;
  const m = document.getElementById("sessMsg");
  if (m) { m.textContent = "处理中…"; m.style.color = ""; }
  try {
    const r = await fetch("/api/auth/sessions/revoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ others: true }) });
    const j = await r.json();
    if (!r.ok || !j.ok) { if (m) { m.textContent = j.error || "操作失败"; m.style.color = "#ffa198"; } return; }
    if (m) { m.textContent = j.revoked ? ("已退出 " + j.revoked + " 台设备") : "没有其它设备"; m.style.color = "#3fb950"; }
    loadSessions();
  } catch (e) { if (m) { m.textContent = "网络错误：" + e.message; m.style.color = "#ffa198"; } }
}
async function revokeSession(sid) {
  if (!confirm("确认让这台设备退出登录？（它下次操作会被要求重新登录）")) return;
  const m = document.getElementById("sessMsg");
  if (m) { m.textContent = "处理中…"; m.style.color = ""; }
  try {
    const r = await fetch("/api/auth/sessions/revoke", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sid: sid }) });
    const j = await r.json();
    if (!r.ok || !j.ok) { if (m) { m.textContent = j.error || "操作失败"; m.style.color = "#ffa198"; } return; }
    if (m) { m.textContent = "已退出该设备"; m.style.color = "#3fb950"; }
    loadSessions();
  } catch (e) { if (m) { m.textContent = "网络错误：" + e.message; m.style.color = "#ffa198"; } }
}
async function openUsersModal() {
  const box = document.getElementById("usersBody");
  if (!box) return;
  openModal("usersMask");
  box.innerHTML = "加载中…";
  try {
    const r = await fetch("/api/users", { cache: "no-store" });
    const j = await r.json();
    if (!r.ok) { box.innerHTML = '<div class="fempty">' + esc(j.error || "加载失败") + "</div>"; return; }
    const rows = j.users.map(u => {
      const isMe = me && u.name === me.name;
      return `<tr>
        <td><b>${esc(u.name)}</b>${isMe ? ' <span class="code">当前</span>' : ""}</td>
        <td class="${u.role === "admin" ? "up" : "flat"}">${u.role === "admin" ? "管理员" : "普通用户"}</td>
        <td class="flat">${u.lastLogin ? u.lastLogin.slice(0, 16).replace("T", " ") : "从未登录"}</td>
        <td class="flat">${(u.created || "").slice(0, 10)}</td>
        <td>${u.mustChange ? '<span class="dbadge dweak">默认口令未改</span>' : ""}</td>
        <td style="white-space:nowrap;">
          <button data-act="userReset" data-arg="[&quot;${esc(u.name)}&quot;]" style="padding:3px 9px; font-size:calc(12px * var(--fs));">重置密码</button>
          <button data-act="actUserRole" data-arg="[&quot;@this&quot;]" data-name="${esc(u.name)}" data-role="${u.role === "admin" ? "user" : "admin"}" style="padding:3px 9px; font-size:calc(12px * var(--fs));">${u.role === "admin" ? "降为用户" : "升为管理员"}</button>
          ${isMe ? "" : `<button data-act="userDel" data-arg="[&quot;${esc(u.name)}&quot;]" style="padding:3px 9px; font-size:calc(12px * var(--fs)); color:#ffa198;">删除</button>`}
        </td></tr>`;
    }).join("");
    box.innerHTML = `<div class="possum">
        <div class="poscard"><div class="k">账号总数</div><div class="v">${j.users.length}</div></div>
        <div class="poscard"><div class="k">当前在线会话</div><div class="v">${j.online}</div></div>
        <div class="poscard"><div class="k">管理员</div><div class="v">${j.users.filter(x => x.role === "admin").length}</div></div>
      </div>
      <table class="postbl"><thead><tr><th>用户名</th><th>角色</th><th>最近登录</th><th>创建时间</th><th>状态</th><th>操作</th></tr></thead><tbody>${rows}</tbody></table>
      <div class="fnote" style="border:1px solid var(--line); border-radius:8px; margin-top:10px;">
        · 每个账号的<b>持仓、自选、预警阈值</b>互相独立（自选/预警存在浏览器本地，持仓存服务器 <code>positions.json</code> 按账号分区）<br>
        · <b>重置密码</b>会把对方密码改成一个新口令（不填则生成 12 位随机强口令，弹窗显示），并强制其下次登录后修改；同时踢出其现有会话<br>
        · 密码以 scrypt 加盐哈希存储，服务端不保存明文</div>`;
  } catch (e) { box.innerHTML = '<div class="fempty">网络错误：' + esc(e.message) + "</div>"; }
}
async function userReset(name) {
  const np = prompt("为「" + name + "」设置新密码（留空则由系统生成随机强口令）：", "");
  if (np === null) return;
  const r = await fetch("/api/users/reset", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name, pass: np }) });
  const j = await r.json();
  alert(r.ok && j.ok ? "已重置为：" + j.pass + "（请转告对方并让其登录后修改）" : (j.error || "重置失败"));
  openUsersModal();
}
/* P2 #9：账号「升/降角色」按钮的具名收口。用户名放在 `data-name`（属性值走 `esc`），
 * 不再塞进 data-arg 的 JSON —— 用户名里若含引号，JSON 会被撑破（旧的
 * `onclick="userRole('${esc(u.name)}',…)"` 同样撑破，只是错在别处）。 */
function actUserRole(el) {
  userRole(el.getAttribute("data-name"), el.getAttribute("data-role"));
}
async function userRole(name, role) {
  if (!confirm("确认把「" + name + "」设为" + (role === "admin" ? "管理员" : "普通用户") + "？")) return;
  const r = await fetch("/api/users/role", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name, role: role }) });
  const j = await r.json();
  if (!r.ok || !j.ok) alert(j.error || "操作失败");
  openUsersModal();
}
async function userDel(name) {
  if (!confirm("确认删除账号「" + name + "」？其持仓数据将一并删除，不可恢复。")) return;
  const r = await fetch("/api/users/delete", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name }) });
  const j = await r.json();
  if (!r.ok || !j.ok) alert(j.error || "删除失败");
  openUsersModal();
}


/* ========== 以下内容已拆分到 chart_view.js ========== */
/* 分时资金流弹窗 + 个股事件块 + Canvas 绘图（含图表状态与缓存）。chainNames/chainTip/chainBadge/eventBadges 仍留在 HTML（表格与手机端复用） 修改请去 chart_view.js，不要在这里补回（会造成重复定义）。 */

/* ========== 初始化 ========== */
document.getElementById("freqSel").addEventListener("change", e => setFreq(e.target.value));
document.getElementById("refreshBtn").addEventListener("click", () => { refresh(true); loadUSSpark(true); });
/* 搜索：150ms 防抖（与手机端一致）。原先每敲一个键就 saveUI + syncPush + 全表重建（约 790 行 innerHTML），
 * 中文输入法连打时明显卡顿；桌面端反而比手机端更慢。 */
let searchTimer = null;
document.getElementById("search").addEventListener("input", e => {
  state.search = e.target.value;
  saveUI();                                  // 记住关键词要即时
  if (searchTimer) clearTimeout(searchTimer);
  searchTimer = setTimeout(() => { searchTimer = null; render(); }, 150);
});
/* ★ 回写下拉并**校验**（P0④，2026-09-26）：`sel.value = next` 在 next 不在选项里时**静默失败**
 *   —— select 与 state 脱钩：用户看到的是"没生效"，而 state 已经变了（下次刷新名次会莫名跳动）。
 *   这里赋值后比对一次，不符就退回 seg 并**明说**，不制造"看不见的分叉"。 */
function applySortToSelect(key) {
  const sel = document.getElementById("sortSel");
  if (!sel) return key;
  const want = key || "seg";
  sel.value = want;
  if (sel.value === want) return want;
  state.sort = "seg";
  sel.value = "seg";
  const sn = document.getElementById("sortNow");
  if (sn) sn.textContent = "排序：" + SortReg.labelOf("seg") + "（" + want + " 不在下拉里，已退回）";
  return "seg";
}
document.getElementById("sortSel").addEventListener("change", e => { state.sort = e.target.value; saveUI(); render(); });
document.getElementById("tbl").addEventListener("click", e => {
  const th = e.target.closest("th");
  if (!th) return;
  const k = th.dataset.k;
  if (!k) return;   // 业绩列/趋势列不可排序
  /* ★ 2026-09-26：列 → 排序键的映射由 `sort_registry.js`（唯一真相源）给，不再在这里抄一份。
   *   旧表里 `cyqk`/`cyqtw5` 点不到（落回 seg = 等于不排序），且与另外 4 张表已经漂了。 */
  const base = SortReg.baseOfColumn(k);
  const dirs = SortReg.directionsOf(base);
  const cur = state.sort;
  let next;
  if (base === "seg" || !dirs.length) next = "seg";
  /* 单方向键（risk / cyqtw5）**不许翻**，也不产生下拉里不存在的值（P0④ 的一半） */
  else if (dirs.length === 1) next = base + dirs[0];
  else if (cur === base + "D") next = base + "A";
  else if (cur === base + "A") next = base + "D";
  else next = (k === "pe" && dirs.indexOf("A") >= 0) ? base + "A" : base + "D";   // PE 首次点击升序(低PE优先)，其余降序
  state.sort = next;
  saveUI();
  applySortToSelect(next);     // ★ 回写下拉并**校验**（P0④）
  render();
});
document.getElementById("presetSel").addEventListener("change", e => setPreset(e.target.value));
document.getElementById("presetSel").innerHTML = Object.keys(PRESETS).map(k => `<option value="${k}">${esc(PRESETS[k].label)}</option>`).join("");
document.getElementById("presetSel").value = state.preset;
/* ★ 排序选项的**唯一来源**（public/js/sort_registry.js）：必须在 applyUI() 之前填好，
 *   否则 applyUI 的 `ss.value = state.sort` 会因为选项还不存在而静默失败。 */
SortReg.fillSelect(document.getElementById("sortSel"));
applyUI();
renderHead();
const sf = document.getElementById("showFin");
if (sf) {
  sf.checked = state.showFin;
  sf.addEventListener("change", e => {
    state.showFin = e.target.checked;
    try { LS.setItem("dsh_showFin", state.showFin ? "1" : "0"); } catch(err){}
    render();
  });
}
const ro = document.getElementById("riskOnly");
if (ro) {
  ro.checked = state.riskOnly;
  ro.addEventListener("change", e => {
    state.riskOnly = e.target.checked;
    try { LS.setItem("dsh_riskOnly", state.riskOnly ? "1" : "0"); } catch(err){}
    render();
  });
}
const to = document.getElementById("trendOnly");
if (to) {
  to.checked = state.trendOnly;
  to.addEventListener("change", e => {
    state.trendOnly = e.target.checked;
    try { LS.setItem("dsh_trendOnly", state.trendOnly ? "1" : "0"); } catch(err){}
    render();
  });
}
const qo = document.getElementById("qsOnly");
if (qo) {
  qo.checked = state.qsOnly;
  qo.addEventListener("change", e => {
    state.qsOnly = e.target.checked;
    try { LS.setItem("dsh_qsOnly", state.qsOnly ? "1" : "0"); } catch(err){}
    render();
  });
}
renderChips();
applyDensity();
applyFont();
applyHC();
applyTheme();
const po = document.getElementById("posOnly");
if (po) {
  po.checked = state.posOnly;
  po.addEventListener("change", e => togglePosOnly(e.target.checked));
}
syncPermUI();
refresh();
loadSparks();
setInterval(loadSparks, 600000);   // 每 10 分钟刷新一次近30日走势（服务端另有 5 分钟缓存）
loadUSSpark();
setInterval(loadUSSpark, 300000);  // 每 5 分钟刷新一次美股 5 日走势（服务端另有 10 分钟缓存）

/* ==================== 数据健康横幅 ====================
 * 消费 /api/health（server.js）+ snapshot_health.js 的判定：
 *   快照失败 / 只走降级源 / 快照过期 / 日线缓存陈旧 / 历史存档覆盖不足
 * 注意：healthBox 由 render() 之外独立刷新，避免每次行情刷新都重排布局 */
function renderHealth(h) {
  const box = document.getElementById("healthBox");
  if (!box) return;
  const v = (window.SnapHealth && SnapHealth.assess(h)) || { level: "warn", headline: "健康判定模块未加载", items: [] };
  state.health = v;
  /* ★ 休市态（服务端唯一判定，含法定节假日）→ 立刻重画徽章：它 60 秒才刷新一次，不能等下一次行情轮询 */
  if (h && h.session) { state.session = h.session; renderMkt(); }
  const detail = v.items.map(x => x.text).join("\n");
  const bad = v.items.filter(x => x.level !== "ok");
  box.className = "hb lv-" + v.level;
  box.title = detail || "数据健康：正常";
  box.innerHTML = `<button class="hbx" data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;@hideParent&quot;,[]]]" title="收起（刷新后重新检查）">✕</button>` +
    `<span class="hbt">${v.level === "ok" ? "✅" : v.level === "error" ? "⛔" : "⚠️"} ${esc(v.headline)}</span>` +
    (bad.length > 1 ? `<span class="hbd">悬停看全部 ${v.items.length} 项</span>` : "");
  /* ok 且只有 1 条时不打扰；有真问题才占据页面位置 */
  if (v.level === "ok" && bad.length === 0) { box.style.display = "none"; return; }
  box.style.display = "";
}
async function loadHealth() {
  try {
    const j = (window.SnapHealth && SnapHealth.fetchHealth) ? await SnapHealth.fetchHealth("/api/health", 8000) : null;
    if (j) renderHealth(j);
    else if (window.SnapHealth) renderHealth({ serverOk: false });
  } catch (e) { /* 健康检查失败不影响看板主流程 */ }
}
loadHealth();
setInterval(loadHealth, 60000);
loadMe();     // 登录态：显示用户名/管理员入口/默认口令提示（配置隔离的用户名在更早的同步 XHR 里已就位）
loadSync();   // 多端同步：本地为空时从服务端恢复自选/配置（无服务端则静默跳过）
initPushSub(); // 若本机已订阅推送，记住订阅对象用于「关闭本机推送」
/* 服务端告警：页面开着时每 60 秒拉一次，命中就并入顶部预警条（与前端规则同一套，不会重复刷屏） */
async function pollServerAlerts() {
  if (document.hidden) return;
  try {
    const j = await fetchJson("/api/alerts", 6000);
    if (!j || !j.items || !j.items.length) return;
    const recent = j.items.filter(x => Date.now() - Date.parse(x.ts) < 30 * 60000);
    if (!recent.length) return;
    window.__srvAlerts = recent;
    renderPosChip();
  } catch (e) { }
}
pollServerAlerts();
setInterval(pollServerAlerts, 60000);
/* 视口跨越 900px 时切换精简/全部列（用户自定义过列则不打扰） */
let __rzT = null;
window.addEventListener("resize", () => {
  clearTimeout(__rzT);
  __rzT = setTimeout(() => {
    if (userColsCustom) return;
    const cols = defaultColsForViewport();
    if (JSON.stringify(cols) !== JSON.stringify(state.cols)) {
      state.cols = cols;
      renderHead();
      render();
    }
  }, 300);
});
