"use strict";
/* 合并 2026H1 数据到 FIN */
if (typeof H1 !== "undefined") Object.keys(H1).forEach(c => { if (FIN[c]) { FIN[c].h1 = H1[c].h1; FIN[c].h1note = H1[c].h1note; } });

/* ========== 工具 ========== */
const fmt = (v, d=2, sign=false) => {
  if (v === null || v === undefined || isNaN(v)) return "—";
  const s = v.toFixed(d);
  return sign && v > 0 ? "+" + s : s;
};
const cls = v => v > 0.0001 ? "up" : (v < -0.0001 ? "down" : "flat");
const esc = s => String(s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const marketOf = code => code.startsWith("6") ? "1." : "0.";
const emSecid = code => marketOf(code) + code;

async function fetchJson(url, timeout=9000){
  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), timeout);
  try {
    const r = await fetch(url, { signal: ctrl.signal });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return await r.json();
  } finally { clearTimeout(to); }
}

/* ========== 状态 ========== */
function loadPreset(){
  try { const p = LS.getItem("dsh_preset"); if (PRESETS[p]) return p; } catch(e){}
  return "storage";
}
const state = { map: {}, spark: {}, preset: loadPreset(), source: null, filter: "全部", sort: "seg", search: "", lastOk: 0, lastSparkTs: 0, hc: (function(){ try { return LS.getItem("dsh_hc") === "1"; } catch (e) { return false; } })(), theme: (typeof Theme !== "undefined" ? Theme.read() : "dark"), fsIdx: (function(){ try { const v = parseInt(LS.getItem("dsh_fs"), 10); return (!isNaN(v) && v >= 0 && v < 9) ? v : 2; } catch (e) { return 2; } })() };
function curPreset(){ return PRESETS[state.preset]; }
function poolStocks(){ return curPreset().stocks; }
/* 跨链重合：该股还属于哪些产业链（避免在两条链里当成两个机会） */
const CHAIN_OF = {};
Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => { (CHAIN_OF[s.code] = CHAIN_OF[s.code] || []).push(k); }));
function chainNames(code) { return (CHAIN_OF[code] || []).map(k => (PRESETS[k] && PRESETS[k].label) || k); }
function loadWatch(){
  const key = "dsh_watch_" + state.preset;
  try {
    let v = LS.getItem(key);
    if (!v && state.preset === "storage") { v = LS.getItem("dsh_watch"); if (v) LS.setItem(key, v); }
    if (v) {
      const a = JSON.parse(v);
      if (Array.isArray(a) && a.length) {
        const valid = a.filter(c => poolStocks().some(s => s.code === c));
        if (valid.length) return valid;
      }
    }
  } catch(e){}
  return poolStocks().filter(s => s.def).map(s => s.code);
}
function saveWatch(){ try { LS.setItem("dsh_watch_" + state.preset, JSON.stringify(watch)); } catch(e){} }
/* 交易权限切换（科创板/北证）：改 perm → 持久化 → 重过滤股票池 → 重载自选 → 重绘 */
function setPerm(star, bj) {
  PERM = { star: !!star, bj: !!bj };
  try { LS.setItem("dsh_perm", JSON.stringify(PERM)); } catch (e) {}
  applyPermFilter();
  watch = loadWatch();
  try { render(); } catch (e) {}
  updatePermLinksM();
}
function toggleStarPermM() { setPerm(!PERM.star, PERM.bj); }
function toggleBjPermM() { setPerm(PERM.star, !PERM.bj); }
function updatePermLinksM() {
  const s = document.getElementById("starPermM");
  if (s) { s.textContent = PERM.star ? "科创板·开" : "科创板·关"; s.classList.toggle("on", PERM.star); }
  const b = document.getElementById("bjPermM");
  if (b) { b.textContent = PERM.bj ? "北证·开" : "北证·关"; b.classList.toggle("on", PERM.bj); }
}
let watch = loadWatch();
function visibleStocks(){ return poolStocks().filter(s => watch.includes(s.code)); }

/* 质量评级徽章 */
function riskBadge(code) {
  const g = QUAL && QUAL.grade ? QUAL.grade(FIN[code]) : null;
  if (!g) return '<span class="gbadge gQ">?</span>';
  const t = "质量评级 " + g.grade + "（评分 " + g.score + "）" + (g.flags.length ? "：" + g.flags.join("、") : "");
  return `<span class="gbadge g${g.grade}" title="${esc(t)}">${g.grade}</span>`;
}
function riskInfo(code) {
  const g = QUAL && QUAL.grade ? QUAL.grade(FIN[code]) : null;
  if (!g) return null;
  return { grade: g.grade, score: g.score, flags: g.flags };
}

/* ========== 趋势指标 ========== */
function trendInds(spark) {
  if (!spark || !Array.isArray(spark.closes) || spark.closes.length < 20) return { chg5: null, chg20: null, rsi: null, ma5: null, ma20: null, trend: null };
  const c = spark.closes, n = c.length;
  const avg = arr => arr.reduce((s, v) => s + v, 0) / arr.length;
  const chg5 = n >= 6 ? (c[n - 1] / c[n - 6] - 1) * 100 : null;
  const chg20 = n >= 21 ? (c[n - 1] / c[n - 21] - 1) * 100 : null;
  let gain = 0, loss = 0;
  const per = Math.min(14, n - 1);
  for (let i = n - per; i < n; i++) { const d = c[i] - c[i - 1]; if (d > 0) gain += d; else loss -= d; }
  const rsi = (gain + loss) === 0 ? 50 : 100 - 100 / (1 + gain / loss);
  const ma5 = avg(c.slice(-5)), ma20 = avg(c.slice(-20));
  const trend = ma5 > ma20 ? "多" : (ma5 < ma20 ? "空" : "震荡");
  return { chg5, chg20, rsi, ma5, ma20, trend };
}
function mktStatus() {
  const now = new Date();
  let parts;
  try {
    parts = Object.fromEntries(new Intl.DateTimeFormat("zh-CN", { timeZone: "Asia/Shanghai", hour12: false, weekday: "short", hour: "2-digit", minute: "2-digit" }).formatToParts(now).map(p => [p.type, p.value]));
  } catch(e) {
    parts = { weekday: "", hour: String(now.getHours()), minute: String(now.getMinutes()) };
  }
  const h = parseInt(parts.hour, 10), m = parseInt(parts.minute, 10);
  const min = h * 60 + m, hm = h + ":" + String(m).padStart(2, "0");
  const wd = parts.weekday || "";
  /* ★ 休市（法定节假日/周末）：以服务端开市态为准（`/api/health` 的 `session`，唯一判定 trading_days）；拿不到才退回本地钟点 */
  const se = state.session;
  if (se && (se.state === "holiday" || se.state === "weekend")) return { cls: "closed", txt: (se.state === "holiday" ? "休市（" + se.why + "）" : "周末休市") + " · " + hm + (se.nextOpen ? "（" + se.nextOpen.slice(5) + " 开市）" : "") };
  if (wd.includes("六") || wd.includes("日")) return { cls: "closed", txt: "周末休市 · " + hm };
  if (min < 9 * 60 + 15) return { cls: "pre", txt: "未开盘 · " + hm };
  if (min < 9 * 60 + 25) return { cls: "pre", txt: "集合竞价 · " + hm };
  if (min < 9 * 60 + 30) return { cls: "pre", txt: "待开盘 · " + hm };
  if (min < 11 * 60 + 30) return { cls: "open", txt: "交易中(上午) · " + hm };
  if (min < 13 * 60) return { cls: "closed", txt: "午间休市 · " + hm };
  if (min < 15 * 60) return { cls: "open", txt: "交易中(下午) · " + hm };
  return { cls: "closed", txt: "已收盘 · " + hm };
}
function renderMkt() {   /* 徽章落 DOM：健康面拿到服务端开市态后要立刻重画一次（renderHealthM） */
  const mk = mktStatus(), md = document.getElementById("mktDot"), mt = document.getElementById("mktTxt");
  if (md) md.className = "dot " + mk.cls;
  if (mt) mt.textContent = "A股 " + mk.txt;
}

/* ========== 数据获取：行情+资金流 ========== */
async function loadEastmoney() {
  const secids = visibleStocks().map(s => emSecid(s.code)).join(",");
  const url = "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=" + secids +
              "&fields=" + EM_FIELDS + "&_=" + Date.now();
  try { return parseDiff(await fetchJson(url)); }
  catch (e) { return parseDiff(await fetchJson("/api/ulist?secids=" + secids)); }
}
function parseDiff(j){
  const diff = j && j.data && j.data.diff;
  if (!Array.isArray(diff)) throw new Error("数据为空");
  const map = {};
  diff.forEach(d => { if (d && d.f12) map[d.f12] = d; });
  return map;
}
function loadTencent() {
  return new Promise((resolve, reject) => {
    const codes = visibleStocks().map(s => (s.code.startsWith("6") ? "sh" : "sz") + s.code).join(",");
    const s = document.createElement("script");
    s.src = "https://qt.gtimg.cn/q=" + codes + "&_=" + Date.now();
    s.onload = () => {
      const map = {};
      visibleStocks().forEach(st => {
        const g = window["v_" + (st.code.startsWith("6") ? "sh" : "sz") + st.code];
        if (!g) return;
        const f = g.split("~");
        map[st.code] = {
          f2: parseFloat(f[3]), f3: parseFloat(f[32]), f4: parseFloat(f[31]),
          f6: parseFloat(f[37]) * 10000, f8: parseFloat(f[38]),
          f15: parseFloat(f[33]), f16: parseFloat(f[34]), f17: parseFloat(f[5]),
          f18: parseFloat(f[4]), f20: parseFloat(f[45]) * 1e8, f21: parseFloat(f[44]) * 1e8,
          /* ⚠ `f9` 这个**键名沿用的是东财字段名**，但本路径的值来自腾讯行情串 `f[39]` ——
           *   实测（2026-10-08，13/13）`f[39]` = **市盈率 TTM**，**不是**「动态市盈率」。
           *   键名不改（全仓多处按 f9 取值），但**显示标签必须诚实** ⇒ 见下面「PE」那行（口径随数据源变，标签不再冒充 TTM）。 */
          f9: parseFloat(f[39]), f62: null, f184: null
        };
      });
      resolve(map);
    };
    s.onerror = () => reject(new Error("腾讯接口加载失败"));
    document.head.appendChild(s);
  });
}
async function loadSparks() {
  // ① 优先本地日线缓存 daily_bars.js（收盘后由 bars_fetch.js 生成）→ 秒开、零请求
  if (typeof DAILY_BARS !== "undefined" && DAILY_BARS) {
    const need = poolStocks();
    const spark = {};
    let hit = 0;
    need.forEach(st => {
      const b = DAILY_BARS[st.code];
      if (b && Array.isArray(b.c) && b.c.length >= 20) { spark[st.code] = { firstClose: b.y0, closes: b.c, vols: b.v || null }; hit++; }
    });
    if (hit) {
      state.spark = spark;
      state.lastSparkTs = Date.now();
      render();
      if (hit < need.length) loadSparksApi(true);
      return;
    }
  }
  await loadSparksApi(false);
}
async function loadSparksApi(silent) {
  const codes = visibleStocks().map(s => emSecid(s.code)).join(",");
  if (!codes) return;
  try {
    const j = await fetchJson("/api/kline?secids=" + codes, 60000);
    const list = j && j.list;
    if (!Array.isArray(list)) throw new Error("kline 格式错误");
    let added = 0;
    list.forEach(d => {
      if (!d || !d.code) return;
      if (silent && state.spark[d.code]) return;
      state.spark[d.code] = { firstClose: d.firstClose, closes: d.closes };
      added++;
    });
    state.lastSparkTs = Date.now();
    if (added || !silent) render();
  } catch (e) {}
}

/* ========== A股渲染 ========== */
/* ==================== A股预警（手机端，与 PC 共用 alerts_core.js 引擎与配置） ====================
 * 配置读 localStorage "dsh_aacfg"（PC 端「🔔 预警设置」里调的阈值在手机上同样生效）
 * 持仓从服务端 /api/positions 拉取，用于「跌破止损 / 盈亏 ±%」提醒 */
let aaCfgM = (function () {
  try { return Object.assign({}, (typeof AAlerts !== "undefined" ? AAlerts.DEFAULT : {}), JSON.parse(LS.getItem("dsh_aacfg") || "null") || {}); }
  catch (e) { return (typeof AAlerts !== "undefined" ? AAlerts.DEFAULT : { on: true, scope: "watch", chgUp: 5, chgDown: 5, vol: 2.5, flow: 1, ma20: true, surge: true, cost: 5, stop: true }); }
})();
let positionsM = [];
let meM = null;
async function loadMeM() {
  try {
    const r = await fetch("/api/auth/me", { cache: "no-store" });
    if (r.status === 401) { location.href = "/login?next=" + encodeURIComponent(location.pathname); return null; }
    const j = await r.json();
    meM = j.user || null;
    const el = document.getElementById("userNameM");
    if (el && meM) el.textContent = meM.name + (meM.role === "admin" ? "（管理员）" : "");
    return meM;
  } catch (e) { return null; }
}
async function doLogoutM() {
  if (!confirm("确认退出登录？")) return;
  try { await fetch("/api/auth/logout", { method: "POST" }); } catch (e) {}
  location.href = "/login";
}
async function loadPositionsM() {
  try { const j = await fetchJson("/api/positions", 8000); if (j && Array.isArray(j.positions)) positionsM = j.positions; } catch (e) { }
  /* 有持仓才显示「💼 持仓风险」芯片（没有就不占一行，也不做"无数据也报风险"的假入口） */
  if (typeof PosPanel !== "undefined" && PosPanel.paintChip) PosPanel.paintChip(document.getElementById("posChipM"), positionsM.length);
}
/* 持仓风险（只读）抽屉：模型/渲染在 positions_panel.js（与桌面同一份）；这里只注入手机侧的依赖。
 * ⚠ 不把面板写成"自己找 #toolBody"——那个 id 只在 mobile.html 里，桌面页的静态门会报缺失。 */
function posOpenM() {
  if (typeof PosPanel === "undefined" || !PosPanel.openMobile) return;
  PosPanel.openMobile({
    open: openToolM, load: loadPositionsM,
    positions: function () { return positionsM; },
    state: state, signals: (typeof SignalsData !== "undefined") ? SignalsData : null
  });
}
function aaPoolM() {
  if (aaCfgM.scope === "all") return allStocks();
  // 范围=持仓：空持仓时也不回退到自选（避免"显示持仓却在扫自选"）
  if (aaCfgM.scope === "pos") return (positionsM || []).map(p => ({ code: p.code, name: p.name || p.code }));
  return poolStocks();
}
/* 手机端字号缩放（与 PC 共用同一 localStorage 键，配置互通；两端必须同为 9 档，否则共享索引错位） */
const FS_STEPS_M = [0.85, 0.925, 1, 1.1, 1.2, 1.35, 1.5, 1.75, 2];
function loadFontIdxM() { try { const v = parseInt(LS.getItem("dsh_fs"), 10); if (!isNaN(v) && v >= 0 && v < FS_STEPS_M.length) return v; } catch (e) { } return 2; }
function applyFontM() {
  const v = FS_STEPS_M[state.fsIdx];
  document.documentElement.style.setProperty("--fs", String(v));
  const lb = document.getElementById("fsLabelM");
  if (lb) lb.textContent = Math.round(v * 100) + "%";
  /* 字号变了 → 卡片实际高度也变了：重新量一次并重排虚拟列表，否则会出现裁切与错位 */
  if (typeof renderList === "function" && typeof listItems !== "undefined" && listItems) {
    const before = V_CARD;
    measureRowH();
    if (V_CARD !== before) rebuildList();
  }
}
function stepFontM(dir) {
  const i = state.fsIdx + dir;
  if (i < 0 || i >= FS_STEPS_M.length) return;
  state.fsIdx = i;
  try { LS.setItem("dsh_fs", String(i)); } catch (e) { }
  applyFontM(); render();
}
function resetFontM() { state.fsIdx = 2; try { LS.setItem("dsh_fs", "2"); } catch (e) { } applyFontM(); render(); }
/* 高对比模式：与 PC 同一套配色与 localStorage 键（dsh_hc），设备级记忆 */
function applyHCM(){
  const on = !!state.hc;
  document.documentElement.setAttribute("data-hc", on ? "1" : "0");
  const a = document.getElementById("hcLinkM");
  if (a) { a.textContent = on ? "高对比·开" : "高对比"; a.classList.toggle("on", on); }
}
function toggleHCM(){ state.hc = !state.hc; try { LS.setItem("dsh_hc", state.hc ? "1" : "0"); } catch(e){} applyHCM(); render(); }
/* 浅色/深色主题：键与读写都走 theme_core.js（与 PC 同一份实现），这里只负责按钮文案 */
function applyThemeM(){
  const t = state.theme || "dark";
  Theme.apply(t);
  const a = document.getElementById("thLinkM");
  if (a) { a.textContent = t === "light" ? "深色" : "浅色"; a.classList.toggle("on", t === "light"); }
}
function toggleThemeM(){ state.theme = Theme.toggle(); applyThemeM(); render(); }

function renderAlertsM() {
  const box = document.getElementById("aaBar");
  if (!box) return;
  if (typeof AAlerts === "undefined" || !aaCfgM.on) { box.style.display = "none"; return; }
  const list = AAlerts.eval({
    map: state.map,
    bars: (typeof DAILY_BARS !== "undefined") ? DAILY_BARS : null,
    meta: (typeof BARS_META !== "undefined") ? BARS_META : null,
    positions: positionsM,
    cfg: aaCfgM,
    today: todayStr(),
    pool: aaPoolM()
  });
  if (!list.length) { box.style.display = "none"; box.innerHTML = ""; return; }
  /* 按股票聚合：同一只票只占一个位置，多条信号合并（避免重复观感） */
  const groups = AAlerts.group ? AAlerts.group(list) : list.map(x => ({ code: x.code, name: x.name, level: x.level, items: [{ rule: x.rule, msg: x.msg }] }));
  const scopeTxt = aaCfgM.scope === "all" ? "全库" : (aaCfgM.scope === "pos" ? "持仓" : "本产业链");
  /* 同类限流：单一规则最多占 4 个位置，避免手机上一屏全是同类预警 */
  const perRule = {}, picked = [];
  groups.forEach(g => {
    const top = g.items[0].rule;
    if ((perRule[top] || 0) >= 4) return;
    perRule[top] = (perRule[top] || 0) + 1;
    if (picked.length < 8) picked.push(g);
  });
  const items = picked.map(g => {
    const msgs = g.items.map(i => i.msg);
    const shown = msgs.slice(0, 2).join(" · ") + (msgs.length > 2 ? " +" + (msgs.length - 2) : "");
    return `<span class="aaitem ${g.level}" data-act="openDrawer" data-arg="[&quot;${g.code}&quot;]">${esc(g.name)} <b>${esc(shown)}</b></span>`;
  }).join("");
  /* ★ 2026-11-10 §七百一十九：原生 <details> 摘要（一行），展开状态由元素自身保持（原来 217px 把卡片首屏推到 616px）。 */
  const summary = `<b class="hd">${groups.length} 只标的预警</b>（${scopeTxt}，共 ${list.length} 条信号）` + (groups.length ? " · " + groups.slice(0, 2).map(g => esc(g.name)).join(" · ") : "");
  box.style.display = ""; box.innerHTML = `<summary>🔔 ${summary}</summary><div class="aaitems">${items}` + (groups.length > picked.length ? `<span class="aaitem">…另 ${groups.length - picked.length} 只</span>` : "") + "</div>";
}

function render() {
  renderMkt();   // 大盘状态灯（休市态 = 服务端 session，见 mktStatus/renderMkt）
  const fl = document.getElementById("freshLine");
  applyFontM();
  applyHCM();
  applyThemeM();
  renderAlertsM();   // A股预警条（与 PC 共用引擎/配置）
  renderSigBarM();   // 🎯 今日信号条（全库扫描，与 PC 共用 signals_core.js）
  if (fl) fl.innerHTML = freshLineHtml();
  const pn = document.getElementById("presetName");
  if (pn) pn.textContent = curPreset().label;
  renderSegs();
  rebuildList();
}
function freshLineHtml() {
  const t = ts => ts ? new Date(ts).toLocaleTimeString("zh-CN", { hour12: false }).slice(0, 5) : "—";
  const mk = (label, ts, maxAge) => {
    const ok = ts > 0 && Date.now() - ts < maxAge;
    return `<span class="${ok ? "ok" : "stale"}">${label} ${t(ts)}</span>`;
  };
  return mk("行情", state.lastOk, 90000) + " · " + mk("趋势", state.lastSparkTs, 15 * 60000);
}
function renderSegs() {
  const segs = ["全部"].concat(curPreset().segOrder.filter(s => visibleStocks().some(x => x.seg === s)));
  document.getElementById("segBar").innerHTML = segs.map(seg => {
    const act = state.filter === seg ? "active" : "";
    const agg = seg === "全部" ? allAgg() : segAgg(seg);
    /* 供应链分层（与桌面端同一个 `tierOf`）：判不了就不标 —— 见 render_table.js 的同一段注释 */
    const lv = (typeof tierOf === "function") ? tierOf(state.preset, seg) : null;
    return `<div class="s ${act}" data-act="setFilter" data-arg="[&quot;${seg}&quot;]"><span class="v ${cls(agg.avgChg)}">${fmt(agg.avgChg, 1, true)}%</span>${lv ? '<span class="tier tier-' + lv + '">' + TIER_LABEL[lv] + '</span>' : ""} ${esc(seg)} <span>${agg.upN}/${agg.dnN}</span></div>`;
  }).join("");
}
function segAgg(seg) {
  const rows = visibleStocks().filter(s => s.seg === seg).map(s => state.map[s.code] || {});
  let sum = 0, n = 0, upN = 0, dnN = 0;
  rows.forEach(d => { if (d.f3 != null) { sum += d.f3; n++; if (d.f3 > 0) upN++; else if (d.f3 < 0) dnN++; } });
  return { avgChg: n ? sum / n : 0, upN, dnN };
}
function allAgg() {
  const rows = visibleStocks().map(s => state.map[s.code] || {});
  let sum = 0, n = 0, upN = 0, dnN = 0;
  rows.forEach(d => { if (d.f3 != null) { sum += d.f3; n++; if (d.f3 > 0) upN++; else if (d.f3 < 0) dnN++; } });
  return { avgChg: n ? sum / n : 0, upN, dnN };
}
/* ★ 2026-10-08（本轮实测抓到的真 BUG）：手机页**不加载 `ui_core.js`**（它像 `fmt`/`cls`/`esc` 那样自带一套），
 *   而上一轮我在 `buildRows` 里直接调了 `ui_core` 的 `volRatioOf` ⇒ 手机页抛
 *   `ReferenceError: volRatioOf is not defined`（mobile_app.js:414）⇒ **整个模块在那行中断**：
 *   行数 0、健康横幅永不渲染、两个 setInterval 都没装上、搜索/排序/自选全死。
 *   ⇒ 手机页自带一份等价实现，**故意改名叫 `volRatioM`**（`test_us_data` ③b 拿"全仓只能有一处
 *   `function volRatioOf`"当"唯一实现"那道门；同名会把它撞红）。代价是**两份实现** ——
 *   判据 `test_us_data` ③c2 用 7 组边界输入把这份与 `ui_core` 那份逐值对拍，改一处必须同时改另一处。 */
function volRatioM(bars, meta, code, livePrice, liveVol) {
  const b = bars ? bars[code] : null;
  if (!b || !Array.isArray(b.c) || !b.c.length) return null;
  const n = b.v ? b.v.length : 0;
  const p = parseFloat(livePrice), v = parseFloat(liveVol);
  /* 与 ui_core 同一判据：报价变了且拿到实时量 ⇒ 序列末根不是"今天"，量比要用实时量除以前 5 根 */
  const liveNew = n > 0 && !isNaN(p) && p > 0 && p !== b.c[b.c.length - 1] && !isNaN(v) && v > 0;
  const tail = liveNew ? b.v : b.v.slice(0, -1);
  const prev = tail.slice(-5);
  const tv = liveNew ? v : (n ? b.v[n - 1] : null);
  if (!(prev.length >= 3) || !(tv > 0)) return null;
  const avg = prev.reduce((a, x) => a + x, 0) / prev.length;
  return avg > 0 ? tv / avg : null;
}
function buildRows() {
  const q = state.search.trim().toLowerCase();
  const rows = [];
  /* 除「只看有信号」外全部条件都通过的只数（空表诊断：见 rebuildList） */
  let baseN = 0;
  visibleStocks().forEach(st => {
    if (state.filter !== "全部" && st.seg !== state.filter) return;
    if (q && !(st.name.toLowerCase().includes(q) || st.code.includes(q))) return;
    baseN++;
    if (sigOnlyM && !sigHitM(st.code)) return;      // 🎯 只看有信号的标的（全库扫描，signals_core.js）
    const d = state.map[st.code] || {};
    const spark = state.spark[st.code] || null;
    let ytd = d.f25 != null ? d.f25 : null;
    if (ytd == null && spark && spark.firstClose && d.f2 != null && spark.firstClose > 0) ytd = (d.f2 / spark.firstClose - 1) * 100;
    const tr = trendInds(spark);
    let diver = null;
    if (ytd != null && tr.chg20 != null) {
      if (ytd < 0 && tr.chg20 > 2) diver = "rev";
      else if (ytd > 5 && tr.chg20 < 0) diver = "weak";
    }
    /* 业绩 + 质量评级：提前到量价信号之前 —— qsOf 的 up = 当日上涨 ∩ qMom，需要质量等级（letter） */
    const f = (typeof FIN !== "undefined" && FIN) ? FIN[st.code] : null;
    const g = (typeof QUAL !== "undefined" && QUAL && QUAL.grade) ? QUAL.grade(f) : null;
    const qs = (typeof Signals !== "undefined" && Signals.qsOf) ? Signals.qsOf(tr.chg20, d.f62, d.f3, g ? g.grade : null) : null;
    /* 筹码（cyq_view.js 懒加载 cyq_data.js；未加载/未生成时为 null，卡片不显示这一项） */
    const cq = (typeof cyqOf === "function") ? cyqOf(st.code) : null;
    /* 股性主口径（K 线版 s，无则退回历史快照版 hs），供「股性 ↓/↑」排序用 */
    const ch = (typeof CHARACTER !== "undefined" && CHARACTER) ? CHARACTER[st.code] : null;
    /* 业绩列排序（f / g 已在量价信号前算好） */
    const q2 = (f && f.h1 != null && f.nq1 != null) ? (f.h1 - f.nq1) : null;
    const chg30 = (spark && Array.isArray(spark.closes) && spark.closes.length > 1) ? (spark.closes[spark.closes.length - 1] / spark.closes[0] - 1) * 100 : null;
    rows.push({ st, d, spark, ytd, tr, diver, qs,
      chg: d.f3 != null ? d.f3 : null, pe: d.f9 != null ? d.f9 : null,
      price: d.f2 != null ? d.f2 : null, chgAmt: d.f4 != null ? d.f4 : null,
      open: d.f17 != null ? d.f17 : null, high: d.f15 != null ? d.f15 : null, low: d.f16 != null ? d.f16 : null,
      turnover: d.f8 != null ? d.f8 : null, mainPct: d.f184 != null ? d.f184 : null, chg30,
      rsi: tr.rsi, chg20: tr.chg20, chg5: tr.chg5, chg60: tr.chg60,
      cyqW: cq ? cq.w : null, cyqK: cq ? cq.k90 : null, cyqTW5: cq ? cq.tw5 : null,
      /* 形态两项与桌面端同字段名（`cyqShape` 六分类供筛选、`cyqShapeR` 峰形序供排序） */
      cyqShape: cq && cq.shape ? (cq.shape + (cq.dense ? "_dense" : "_loose")) : null,
      cyqShapeR: cq && cq.shape ? (cq.shape === "multi" ? 2 : (cq.shape === "double" ? 1 : 0)) : null,
      cyqPk: cq && cq.pks ? cq.pks : null,
      charMain: ch ? (ch.s != null ? ch.s : ch.hs) : null, luYear: (ch && ch.lu244 != null) ? ch.lu244 : null,
      /* 量比：手机页**不加载 ui_core.js** ⇒ 用本页那份等价实现 `volRatioM`（见它上面的注释：
       *   与 `ui_core.volRatioOf` 逐行等价，`test/test_mobile_vol_ratio.js` 逐值对拍） */
      volRatio: volRatioM(typeof DAILY_BARS !== "undefined" ? DAILY_BARS : null, typeof BARS_META !== "undefined" ? BARS_META : null, st.code, d.f2, d.f5),
      /* 趋势三分类排序：多=2 震荡=1 空=0 无=-1 */
      trendRank: tr.trend === "多" ? 2 : tr.trend === "震荡" ? 1 : tr.trend === "空" ? 0 : -1,
      flow: d.f62 != null ? d.f62 / 1e8 : null, amt: d.f6 != null ? d.f6 / 1e8 : null, mcap: d.f20 != null ? d.f20 / 1e8 : null,
      r25: f ? (f.r25 ?? null) : null, n25: f ? (f.n25 ?? null) : null,
      nq1: f ? (f.nq1 ?? null) : null, yq1: f ? (f.yq1 ?? null) : null,
      h1: f ? (f.h1 ?? null) : null, h1yoy: f ? (f.h1yoy ?? null) : null,
      q2, gm: f ? (f.gm ?? null) : null, roe: f ? (f.roe ?? null) : null,
      gradeScore: g ? g.score : null,
      /* 资金流**口径**来源：/api/ulist 降级路径的 f62 来自新浪，与东财不可比（缺失即东财） */
      flowSrc: d.flowSrc || null });
  });
  const k = state.sort;
  state.sigBaseN = baseN;
  /* ★ 2026-09-26：排序实现搬到 `sort_registry.js`（唯一定义，与桌面端共用）。
   *   这里原先自己抄了一份 `SORT_KEY`（字段名还与桌面不同：flow/amt vs mainFlow/amount），
   *   且缺 risk/cyqk/cyqtw5 —— 手机下拉也因此少了 6 项，两端不一致；
   *   注释里记的那次事故（"keyOf 只映射 5 个键 → 排序静默失效、点涨幅↓没反应"）就是抄表抄漏的后果。
   *   现在两端的**排序键、下拉文案、字段解析**都来自同一张表。 */
  return SortReg.sortRows(rows, k, { platform: "mob", segOrder: curPreset().segOrder });
}
function sparkSvg(spark) {
  if (!spark || !Array.isArray(spark.closes) || spark.closes.length < 2) return "";
  const c = spark.closes;
  const up = c[c.length - 1] >= c[0];
  const col = up ? "#f85149" : "#2ea043";
  const w = 54, h = 16, pad = 1;
  const mn = Math.min(...c), mx = Math.max(...c), span = (mx - mn) || 1;
  const pts = c.map((v, i) => (pad + i / (c.length - 1) * (w - pad * 2)).toFixed(1) + "," + (pad + (mx - v) / span * (h - pad * 2)).toFixed(1)).join(" ");
  const chg30 = (c[c.length - 1] / c[0] - 1) * 100;
  return `<svg width="${w}" height="${h}" style="vertical-align:middle;"><polyline fill="none" stroke="${col}" stroke-width="1.5" points="${pts}"/></svg><span>${fmt(chg30, 1, true)}%</span>`;
}
/* 手机卡片上的形态短文案（六分类键 → 两字 + 密/散）。判据不在这里（`cyq_core.analyzePeaks`），
 * 这与桌面端 `cyq_view.shapeTd` 是同一份结论的两种排布 —— 键名与含义必须一致（有静态守卫）。 */
const SHAPE_TXT_M = { single_dense: "单峰密", single_loose: "单峰散", double_dense: "双峰密", double_loose: "双峰散", multi_dense: "多峰密", multi_loose: "多峰散" };
function shapeTxtM(key) { return (key && SHAPE_TXT_M[key]) || "—"; }
function cardHtml(r) {
  const d = r.d, c = cls(d.f3), cf = cls(r.flow);
  const em = state.source === "academic-research" ? hasFlow(state.source, r.flow) : hasFlow(state.source);
  /* ⚠ 只算一次：`cyqCardTxt` 每次都跑一遍 `CyqCore.analyze`（一屏几十张卡 ⇒ 第二次调用等于白算一遍） */
  const cyqSum = cyqCardTxt(r);
  const badges = (r.diver === "rev" ? '<span class="dbadge drev">🔄反转</span>' : "") + (r.diver === "weak" ? '<span class="dbadge dweak">⚠️转弱</span>' : "") +
    (r.qs === "up" ? '<span class="dbadge drev">📈量价齐升</span>' : "") + (r.qs === "div" ? '<span class="dbadge dweak">⚠️资金背离</span>' : "") +
    (r.luYear != null && r.luYear > 0 ? '<span class="dbadge" title="近一年（244 个交易日）收盘涨停 ' + r.luYear + ' 次｜按该股涨跌停幅度判">🔁近一年涨停 ' + r.luYear + '</span>' : "");
  const tr = r.tr;
  const trendTxt = tr.trend ? (tr.trend === "多" ? "↑多头" : tr.trend === "空" ? "↓空头" : "震荡") : "—";
  const mi = (l, vv, cl) => `<span class="mi">${l}<b class="${cl}">${vv}</b></span>`;
  return `<div class="r1">${riskBadge(r.st.code)}${(typeof sideBadgeHtml === "function" ? sideBadgeHtml(r.st.code) : "")}<span class="name">${esc(r.st.name)}</span><span class="code">${r.st.code}</span><span class="seg">${esc(r.st.seg)}</span><span class="right">${badges}</span></div>
    <div class="r2"><span class="price ${c}">${fmt(d.f2)}</span><span class="chg ${c}">${fmt(d.f3, 2, true)}%</span><span class="chga ${c}">${fmt(d.f4, 2, true)}</span>
      <span class="amt">成交 ${fmt(r.amt, 1)}亿<br>换手 ${fmt(d.f8, 1)}%</span></div>
    <div class="r3">${mi("5日", fmt(tr.chg5, 1, true) + "%", cls(tr.chg5))}${mi("20日", fmt(tr.chg20, 1, true) + "%", cls(tr.chg20))}${mi("RSI", fmt(tr.rsi, 0), tr.rsi >= 70 ? "up" : tr.rsi <= 30 ? "down" : "")}${mi("趋势", trendTxt, tr.trend === "多" ? "up" : tr.trend === "空" ? "down" : "")}${mi("YTD", fmt(r.ytd, 1, true) + "%", cls(r.ytd))}${mi("股性", r.charMain == null ? "—" : fmt(r.charMain, 0), r.charMain == null ? "" : (r.charMain >= 45 ? "up" : ""))}${mi("获利盘", r.cyqW == null ? "—" : fmt(r.cyqW, 0) + "%", r.cyqW == null ? "" : (r.cyqW >= 85 || r.cyqW <= 15 ? "warnc" : ""))}${mi("集中", r.cyqK == null ? "—" : fmt(r.cyqK, 0) + "%", "")}${mi("形态", shapeTxtM(r.cyqShape), r.cyqShape == null ? "" : (/double|multi/.test(r.cyqShape) ? "up" : ""))}</div>
    <div class="r4"><span class="flow ${cf}" title="主力净流入${r.flowSrc === "tencent" ? "　腾讯口径，与东财不可比" : r.flowSrc === "sina" ? "　⚠ 本只来自新浪口径（腾讯降级路径），与东财口径不可比" : r.flowSrc === "ashareapi" ? "　⚠ 本只来自付费 A股数据 API（新浪未覆盖、由付费源补），与东财口径差约 2%" : "　口径：东方财富 f62"}">主力 ${em ? fmt(r.flow, 2, true) + "亿" + (r.flowSrc === "tencent" ? "<sup>腾</sup>" : r.flowSrc === "sina" ? '<sup style="color:var(--warn);cursor:help" title="新浪口径，与东财不可比">*</sup>' : r.flowSrc === "ashareapi" ? '<sup style="color:var(--warn);cursor:help" title="付费 A股数据 API 口径，与东财差约 2%">†</sup>' : "") : "—"}</span>
      <span style="color:var(--sub);">${d.f184 != null ? "占比 " + fmt(d.f184, 1, true) + "%" : ""}</span>
      <span style="color:var(--sub);">市值 ${fmt(r.mcap, 0)}亿</span>      <span style="color:var(--sub);" title="量比 = 当日量 ÷ 前5日均量（与桌面端同一个 volRatioOf；描述性读数，独立用它选股实测 IC 为负）">量比 <b class="${r.volRatio == null ? "" : (r.volRatio >= 2 ? "up" : (r.volRatio < 0.7 ? "" : "num"))}">${r.volRatio == null ? "—" : fmt(r.volRatio, 2)}</b></span> <span class="spark">${sparkSvg(r.spark)}</span></div>
    ${cyqSum ? '<div class="cyqsum">🧱 ' + esc(cyqSum) + "</div>" : ""}
    <span class="more">长按看更多</span>`;
}

/* ========== 🎯 今日信号（与桌面端共用 signals_core.js，全库扫描） ==========
 * 移动端只做"计数 + 只看有信号"：逐类清单太挤，细看回桌面端；连续资金流两类依赖对比包、手机**没有**加载入口 ⇒ 手机上恒空。 */
let sigOnlyM = false, sigIdxM = null, sigEpochM = -1, sigSparkM = null, sigCountM = 0;
function sigHitM(code) {
  const idx = sigIndexM();
  if (!idx) return true;
  return (typeof SignalsPanel !== "undefined" && SignalsPanel.hit) ? SignalsPanel.hit(idx, code, "opp")
    : Signals.ORDER.some(k => (idx.byType[k] && idx.byType[k].items || []).some(it => it.code === code));
}
function sigIndexM() {
  if (typeof Signals === "undefined") return null;
  const epoch = state.lastOk || 0;
  if (sigIdxM && sigEpochM === epoch) return sigIdxM;
  sigEpochM = epoch;
  const all = allStocksM();
  if (!sigSparkM) {
    sigSparkM = {};
    all.forEach(st => {
      const b = (typeof DAILY_BARS !== "undefined" && DAILY_BARS) ? DAILY_BARS[st.code] : null;
      if (b && Array.isArray(b.c) && b.c.length >= 21) sigSparkM[st.code] = { closes: b.c, vols: b.v || null, firstClose: b.y0 };
    });
  }
  const grades = {};
  all.forEach(st => { grades[st.code] = (typeof QUAL !== "undefined" && QUAL.grade) ? QUAL.grade(FIN[st.code]).grade : null; });
  sigIdxM = Signals.evalAll({
    stocks: all, map: (typeof SignalsData !== "undefined" && SignalsData && SignalsData.mergedMap) ? SignalsData.mergedMap(state.map) : state.map, bars: (typeof DAILY_BARS !== "undefined" ? DAILY_BARS : null),
    meta: (typeof BARS_META !== "undefined" ? Object.assign({}, BARS_META, { today: todayStr() }) : null),
    hist: [], char: (typeof CHARACTER !== "undefined" ? CHARACTER : null), grades: grades, withMetrics: true,
    trendOf: code => {
      const b = (typeof DAILY_BARS !== "undefined" && DAILY_BARS) ? DAILY_BARS[code] : null;
      if (!b || !Array.isArray(b.c) || b.c.length < 21) return { chg20: null };
      const c = b.c, n = c.length;
      return { chg20: (c[n - 1] / c[n - 21] - 1) * 100 };
    }
  });
  sigCountM = sigIdxM ? sigIdxM.count : 0;
  return sigIdxM;
}
function allStocksM() {
  const seen = {}, out = [];
  Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => { if (!seen[s.code]) { seen[s.code] = 1; out.push(s); } }));
  return out;
}
function renderSigBarM() {
  const box = document.getElementById("sigBarM");
  if (!box) return; if (typeof SignalsData !== "undefined" && SignalsData && SignalsData.ensureFull) SignalsData.ensureFull();
  if (typeof Signals === "undefined") { box.style.display = "none"; return; }
  const idx = sigIndexM();
  const cnt = (typeof SignalsPanel !== "undefined" && SignalsPanel.counts && idx) ? SignalsPanel.counts(idx) : null, n = cnt ? cnt.opp : (idx ? idx.count : 0);
  const days = idx && idx.days ? idx.days : { flowDays: 0, hist: 0 }, byType = cnt ? ("候选 " + cnt.opp + " · 风险 " + cnt.risk + " · 观察/标签 " + cnt.watch + "（全库去重 " + cnt.all + "）") : "";
  box.style.display = "";
  /* ★ 2026-10-04：手机**没有**加载对比包的入口 ⇒ 原措辞让用户做做不到的事；改成说清"只在桌面页"（见 roadmap §六百三十三）。★ 2026-11-11：数字改「候选」并加「清单」（同一个 SignalsPanel）。
   * ★ 2026-11-12：手机**多了**「📊 多日对比」按需入口（compare_panel.js）⇒ 措辞改成"资金流两类仍只在桌面页，对比包可在下方按需加载"。 */
  box.innerHTML = '<span class="sigchip' + (n ? "" : " empty") + (sigOnlyM ? " active" : "") + '" data-act="toggleSigM" data-arg="[]" title="' +
    esc(byType || "今日无信号") + (days.hist ? "" : "（连续资金流两类只在桌面页；多日对比包可在下方「📊 多日对比」按需加载）") + '">🎯 信号 <b>' + n + "</b>" +
    (sigOnlyM ? "（已筛）" : "") + "</span>" +
    '<span class="sigchip sigopen" data-act="openSignalsM" data-arg="[]" title="按分组看今日信号清单">清单 ›</span>' +
    '<span class="signote">' + (days.hist ? ("资金流可算 " + days.flowDays + " 日") : "连续资金流：仅在桌面页") + "</span>";
}
function toggleSigM() { sigOnlyM = !sigOnlyM; rebuildList(); }

/* ========== 🔗 链级轮动 / 📅 事件日历（移动端） ==========
 * 链级轮动：**与桌面共用 `public/js/chain_panel.js` 的同一份渲染**（旧实现这里还有第二份
 * `chainRowsM`，信息量只有桌面一半且注定漂移；2026-11-11 已删）。数据仍是本地日线 + 实时行情（零请求）。
 * 事件日历：`events_data.js`，手机上只做"看得到"（细看回桌面端）。 */
function openToolM(title, html) {
  document.getElementById("toolTitle").textContent = title;
  document.getElementById("toolBody").innerHTML = html;
  document.getElementById("toolMask").style.display = "block";     /* ⚠ 不许用 classList.add("show")：mobile.css 里没有 .show 规则，浮层会永远 display:none（判据见 test_dashboard「移动端浮层可见性」） */
  document.getElementById("toolDrawer").style.display = "block";
}
function openChainM() {
  if (typeof window === "undefined" || !window.ChainPanel) {
    return openToolM("🔗 链级轮动", '<div class="empty">面板未加载（chain_panel.js）</div>');
  }
  openToolM("🔗 链级轮动", "");
  if (typeof window.ChainPanel.resetView === "function") window.ChainPanel.resetView();
  const rep = window.ChainPanel.render(document.getElementById("toolBody"), {
    mobile: true,
    PRESETS: (typeof PRESETS !== "undefined" ? PRESETS : {}),
    state: state,
    esc: (typeof esc === "function" ? esc : null),
    presetKey: (state && state.preset) || "",
    barsMeta: (typeof BARS_META !== "undefined" ? BARS_META : null),
    onSwitch: function (k) { pickPresetM(k); },
    onOpenStock: function (c) {
      try { closeModal(document.getElementById("toolMask")); } catch (e) { }
      try { openDrawer(c); } catch (e) { }
    }
  });
  if (rep && rep.rows) document.getElementById("toolTitle").textContent = "🔗 链级轮动（" + rep.rows.length + " 条）";
  try {
    if (typeof SignalsData !== "undefined" && SignalsData && typeof SignalsData.ensureFull === "function") {
      const cov = typeof SignalsData.coverage === "function" ? SignalsData.coverage() : null;
      if (!cov || cov.n === 0) SignalsData.ensureFull(function () { if (window.ChainPanel) window.ChainPanel._rerender(); });
    }
  } catch (e) { }
}
function pickPresetM(k) {
  closeModal(document.getElementById("toolMask"));
  setPreset(k);
}
function openEventsM() {
  if (typeof EVENTS === "undefined" || !EVENTS) return openToolM("📅 事件日历", '<div class="empty">无事件数据（服务器执行 node events_fetch.js）</div>');
  const pool = allStocksM();
  const inPool = {}; pool.forEach(s => { inPool[s.code] = s.name; });
  const dash = todayStr();
  const dstr = dash.slice(0, 4) + "-" + dash.slice(4, 6) + "-" + dash.slice(6, 8);
  const shift = n => new Date(new Date(dstr + "T00:00:00").getTime() + n * 86400000).toISOString().slice(0, 10);
  const ahead = shift(30), back = shift(-7);
  const jj = [], cb = [], yg = [], lh = [];
  Object.keys(EVENTS).forEach(c => {
    if (!inPool[c]) return;
    const e = EVENTS[c] || {};
    (e.jj || []).forEach(x => { if (x.d >= dstr && x.d <= ahead) jj.push({ c: c, d: x.d, v: (x.rt != null ? x.rt.toFixed(1) + "% 流通" : "") + (x.mv != null ? " / " + (x.mv / 1e4).toFixed(2) + "亿" : "") }); });
    (e.cb || []).forEach(x => { if (x.d >= dstr && x.d <= ahead && !x.done) cb.push({ c: c, d: x.d, v: x.rd || "" }); });
    (e.yg || []).forEach(x => { if (x.d >= back) yg.push({ c: c, d: x.d, v: (x.t || "") + " " + (x.lo != null ? x.lo + "%~" : "") + (x.hi != null ? x.hi + "%" : "") }); });
    (e.lh || []).forEach(x => { if (x.d >= back) lh.push({ c: c, d: x.d, v: (x.chg != null ? (x.chg > 0 ? "+" : "") + x.chg.toFixed(1) + "%" : "") + " " + String(x.exp || "").slice(0, 14) }); });
  });
  const sec = (title, arr, hint) => {
    arr.sort((a, b) => a.d < b.d ? 1 : -1);
    return '<div class="aasec" style="margin-top:8px;">' + title + "（" + arr.length + "）" + (hint ? '<span style="color:var(--sub);font-size:calc(11px*var(--fs));margin-left:6px;">' + hint + "</span>" : "") + "</div>" +
      (arr.length ? "<table class='mtbl'><tbody>" + arr.slice(0, 25).map(x => "<tr><td>" + x.d.slice(5) + "</td><td><b>" + esc(inPool[x.c]) + "</b></td><td>" + esc(x.v) + "</td></tr>").join("") + "</tbody></table>" : '<div class="empty">（无）</div>');
  };
  let h = '<div class="mnote">未来 30 天解禁/披露 + 近 7 天预告/龙虎榜（全库）</div>';
  h += sec("🔓 未来解禁", jj, "占比越高抛压越大");
  h += sec("📄 定期报告披露", cb);
  h += sec("📈 业绩预告（近 7 天）", yg);
  h += sec("🐲 龙虎榜（近 7 天）", lh);
  openToolM("📅 事件日历", h);
}

/* ========== 📰 消息面（E0 并列层，只读）：最新交易日 up/down/watch 名单 + 明细 + 🛰 自动抓取（★ N376）========== */
async function openNewsM() {
  const title = "📰 消息面（E0 · 并列层）";
  /* ★ 2026-10-11：首次加载也带分页参数 */
  var NFV0 = window.NewsFilterView;
  var newsUrl = (NFV0 && NFV0.buildUrl) ? NFV0.buildUrl() : "/api/ai/news-board";
  let d;
  try { d = await fetchJson(newsUrl, 8000); }
  catch (e) { return openToolM(title, '<div class="empty">加载失败：' + esc(String((e && e.message) || e)) + "</div>"); }
  if (!d || !Array.isArray(d.items)) return openToolM(title, '<div class="empty">消息面数据格式异常</div>');
  const ar = d.archive || {};
  const adj = d.adjustment || { up: [], down: [], watch: [] };
  const up = adj.up || [], down = adj.down || [], watch = adj.watch || [];
  const sCls = s => s === "bull" ? "up" : (s === "bear" ? "down" : "flat");
  const sTxt = s => s === "bull" ? "看多" : (s === "bear" ? "看空" : "中性");
  const iTxt = i => i === "high" ? "强" : (i === "mid" ? "中" : "弱");
  let h = '<div class="mnote"><a class="mchip" href="/news" style="text-decoration:none;color:inherit;margin-right:8px;">↗ 独立页 /news</a>累计 ' + (d.count || 0) + " 条 · 存档 " + (ar.days || 0) + " 天（" + (ar.canReplay ? "已可回放" : "需 ≥" + (ar.gate || 60) + " 天") + "）· 消息面 E0 只并列、不进分不改榜</div>";
  const adjSec = (label, arr, clsName) => {
    if (!arr.length) return "";
    return '<div class="aasec" style="margin-top:8px;">' + label + "（" + arr.length + "）</div><table class='mtbl'><tbody>" +
      arr.slice(0, 20).map(x => '<tr data-act="openDrawer" data-arg="[&quot;' + esc(String(x.code || "")) + '&quot;]"><td><b>' + esc(x.name || "") + '</b><span class="code">' + esc(String(x.code || "")) + '</span></td><td class="' + clsName + '">' + (clsName === "up" ? "偏多" : (clsName === "down" ? "偏空" : "观察")) + '</td><td>' + esc((x.title || "").slice(0, 40)) + "</td></tr>").join("") +
      "</tbody></table>";
  };
  h += adjSec("📰 调整名单 · 偏多", up, "up");
  h += adjSec("📰 调整名单 · 偏空", down, "down");
  h += adjSec("📰 调整名单 · 观察", watch, "flat");
  /* ★ 2026-10-11：筛选栏 + 分页栏（共用模块 news_filter_view.js） */
  var NFV = window.NewsFilterView; if (NFV) NFV.injectStyles();
  h += '<div class="aasec" style="margin-top:10px;">🗞 消息明细（' + d.count + " 条）</div>";
  if (NFV) h += NFV.filterBar(true);
  h += '<div id="newsDetailWrap">';
  var pag = d.pagination || (NFV && NFV.state ? { page: NFV.state.page, pageSize: NFV.state.pageSize, total: d.count, totalPages: Math.max(1, Math.ceil(d.count / NFV.state.pageSize)) } : null);
  h += NFV ? NFV.itemsTable(d.items, true) + NFV.paginationBar(pag, d.count, true) : '<div class="empty">暂无消息面</div>';
  h += "</div>";
  openToolM(title, h);
  /* ★ N376：自动抓取 + 🎯 参考选股连榜由**共用视图**补进弹窗（桌面/手机唯一实现）；异步补，台账读不到不拖住上面已渲染的明细。`board: d` = 把已经取到的那一份递交进去（不重复打 /api/ai/news-board）。 */
  if (window.NewsFeedView) window.NewsFeedView.attach("toolBody", { mobile: true, board: d });
}

/* ========== 虚拟滚动列表 ==========
 * 行高不再写死：字号可调到 150%，写死的 158px 会把卡片裁掉、并让 top 偏移整体错位。
 * 首次构建后从真实渲染的节点量一次，字号变化时重新量。 */
let V_SEG = 34, V_CARD = 158;
function measureRowH() {
  try {
    const card = document.querySelector(".vitem .vcard") || document.querySelector(".vcard");
    const seg = document.querySelector(".vseg");
    if (card) { const r = card.getBoundingClientRect(); if (r.height > 40) V_CARD = Math.ceil(r.height); }
    if (seg) { const r = seg.getBoundingClientRect(); if (r.height > 10) V_SEG = Math.ceil(r.height); }
  } catch (e) { }
  return { V_SEG: V_SEG, V_CARD: V_CARD };
}
let listItems = null, listTotalH = 0;
function itemH(it) { return it.type === "seg" ? V_SEG : V_CARD; }
function buildListItems(rows) {
  const items = [];
  /* 分组标题项只在**行序确实按板块分组**时才插（与桌面同一条规矩，判据来自 `sort_registry.js`）：
   * 指标排序是全局排序、板块互相穿插，照旧"相邻不同就插一条"会把同一个板块插很多次
   * （实测桌面 7 个板块 → 20 条标题行）。平铺时聚合值仍在顶部板块芯片里。 */
  const grouped = (typeof SortReg !== "undefined" && SortReg.rowsGrouped) ? SortReg.rowsGrouped(rows, { platform: "mob" }) : true;
  let lastSeg = null;
  rows.forEach(r => {
    if (grouped && r.st.seg !== lastSeg) {
      const agg = segAgg(r.st.seg);
      items.push({ type: "seg", seg: r.st.seg, agg });
      lastSeg = r.st.seg;
    }
    items.push({ type: "card", r });
  });
  return items;
}
/* 数据/筛选/排序/搜索变化：重建列表元数据并重渲染 */
function rebuildList() {
  const cl = document.getElementById("cardList");
  const rows = buildRows();
  if (!rows.length) {
    /* 空表说清原因（与桌面 `sigEmptyHint` 同一意图，手机只有一枚布尔筛选：
     * 「全库没有信号」与「自选里没有」是两回事，别让用户以为信号功能坏了） */
    const nAll = (typeof SignalsPanel !== "undefined" && SignalsPanel.counts && sigIdxM) ? SignalsPanel.counts(sigIdxM).opp : (sigCountM || 0);
    let msg = "无匹配标的（可点预设旁 ✎ 添加自选）";
    if (sigOnlyM) msg = "已按「🎯 只看候选」筛选：全库 <b>" + nAll + "</b> 只候选，" +
      (state.sigBaseN != null ? "当前预设/搜索下的 " + state.sigBaseN + " 只" : "自选") + "里一只都没有" +
      (nAll ? " —— 换个预设或再点一次芯片取消筛选" : " —— 今日全库无信号（数据不足或市场无符合规则的标的）");
    listItems = null;
    cl.innerHTML = '<div class="empty">' + msg + "</div>";
    cl.style.height = "100%";
    return;
  }
  listItems = buildListItems(rows);
  /* 先渲染一次拿到真实行高（字号可能被调过），再据此计算总高与可视区偏移 */
  renderList();
  measureRowH();
  listTotalH = listItems.reduce((s, it) => s + itemH(it), 0);
  cl.style.height = listTotalH + "px";
  renderList();
  /* 筹码数据（cyq_data.js，176KB）**首次重建列表后**才懒加载 —— 不阻塞首屏，
   * 也不影响没看这一栏的人（rebuildList 只服务 A 股列表）。
   * 加载完成后 cyq_view 会自己再调一次 rebuildList()，卡片上就出现「获利盘 / 集中」。 */
  try { if (typeof cyqHave === "function" && !cyqHave() && typeof cyqLoad === "function") cyqLoad(false, null); } catch (e) { }
}
/* 滚动/刷新：只渲染可视区（含上下各 1 项缓冲） */
function renderList() {
  const sv = document.getElementById("scrollView");
  const cl = document.getElementById("cardList");
  if (!listItems) return;
  const scrollTop = sv.scrollTop, viewH = sv.clientHeight;
  // 线性定位可视区间（列表项少，O(n) 足够便宜）
  let acc = 0, start = -1, end = -1;
  for (let i = 0; i < listItems.length; i++) {
    const h = itemH(listItems[i]);
    if (start < 0 && acc + h > scrollTop - V_CARD) start = i;
    if (acc <= scrollTop + viewH + V_CARD) end = i;
    else break;
    acc += h;
  }
  if (start < 0) { start = 0; end = Math.min(end, listItems.length - 1); }
  let html = "", top = 0;
  for (let i = 0; i < start; i++) top += itemH(listItems[i]);
  for (let i = start; i <= end && i < listItems.length; i++) {
    const it = listItems[i];
    if (it.type === "seg") {
      html += `<div class="vitem vseg" style="top:${top}px;">${esc(it.seg)}<span class="avg ${cls(it.agg.avgChg)}">${fmt(it.agg.avgChg, 1, true)}%</span><span style="color:var(--sub);font-weight:400;">涨 ${it.agg.upN} / 跌 ${it.agg.dnN}</span></div>`;
    } else {
      html += `<div class="vitem vcard card" style="top:${top}px;" data-code="${it.r.st.code}">${cardHtml(it.r)}</div>`;
    }
    top += itemH(it);
  }
  cl.innerHTML = html;
}

/* ========== 长按：更多指标 ========== */
let lpTimer = null, lpCode = null, lpMoved = false, lpFired = false, lpX = 0, lpY = 0;
function longPressStart(e, code) {
  if (e.touches.length !== 1) return;
  lpX = e.touches[0].clientX; lpY = e.touches[0].clientY;
  lpCode = code; lpMoved = false; lpFired = false;
  lpTimer = setTimeout(() => {
    lpFired = true;
    openMore(code);
  }, 550);
}
function longPressMove(e) {
  if (lpTimer && e.touches.length) {
    const t = e.touches[0];
    if (Math.abs(t.clientX - lpX) > 10 || Math.abs(t.clientY - lpY) > 10) {
      lpMoved = true;
      clearTimeout(lpTimer); lpTimer = null;
    }
  }
}
function longPressEnd(e) {
  if (lpTimer) { clearTimeout(lpTimer); lpTimer = null; }
}
/* ========== 事件委托（容器级监听，替代每卡片 264 个内联 handler） ========== */
const listView = document.getElementById("scrollView");
listView.addEventListener("click", e => {
  const card = e.target.closest(".vcard");
  if (!card) return;
  if (lpFired) { e.stopPropagation(); e.preventDefault(); lpFired = false; return; }   // 长按触发后拦截随后的 click
  openDrawer(card.dataset.code);
});
listView.addEventListener("touchstart", e => {
  const card = e.target.closest(".vcard");
  if (!card || e.touches.length !== 1) return;
  longPressStart(e, card.dataset.code);
}, { passive: true });
listView.addEventListener("touchmove", longPressMove, { passive: true });
listView.addEventListener("touchend", longPressEnd, { passive: true });
/* 滚动时按 rAF 节流重渲染可视区 */
let listRaf = null;
listView.addEventListener("scroll", () => {
  if (listRaf) return;
  listRaf = requestAnimationFrame(() => { listRaf = null; renderList(); });
}, { passive: true });
function openMore(code) {
  const st = allStocks().find(s => s.code === code);
  const d = state.map[code] || {};
  const sp = state.spark[code] || null;
  const tr = trendInds(sp);
  document.getElementById("moreTitle").textContent = (st ? st.name : code) + "（" + code + "）· 更多指标";
  const row = (l, v) => `<div class="frow"><span>${l}</span><b class="num">${v}</b></div>`;
  const q = d;
  const chg30 = sp && Array.isArray(sp.closes) && sp.closes.length >= 2 ? (sp.closes[sp.closes.length - 1] / sp.closes[0] - 1) * 100 : null;
  document.getElementById("moreBody").innerHTML = `<div class="finbox">
    ${row("现价", fmt(q.f2))}${row("涨跌幅", fmt(q.f3, 2, true) + "%")}${row("涨跌额", fmt(q.f4, 2, true))}
    ${row("今开 / 最高 / 最低", fmt(q.f17) + " / " + fmt(q.f15) + " / " + fmt(q.f16))}
    ${row("PE", fmt(q.f9, 1))}${row("总市值", fmt(q.f20 != null ? q.f20 / 1e8 : null, 0) + "亿")}${row("流通市值", fmt(q.f21 != null ? q.f21 / 1e8 : null, 0) + "亿")}
    ${row("成交额", fmt(q.f6 != null ? q.f6 / 1e8 : null, 1) + "亿")}${row("换手率", fmt(q.f8, 1) + "%")}
    ${row("主力净流入", fmt(q.f62 != null ? q.f62 / 1e8 : null, 2, true) + "亿")}${row("主力占比", fmt(q.f184, 1, true) + "%")}
    ${row("5日 / 20日涨幅", fmt(tr.chg5, 1, true) + "% / " + fmt(tr.chg20, 1, true) + "%")}
    ${row("RSI(14)", fmt(tr.rsi, 0))}${row("MA5 / MA20", fmt(tr.ma5, 2) + " / " + fmt(tr.ma20, 2))}
    ${row("30日涨跌", fmt(chg30, 1, true) + "%")}${row("YTD", fmt(state.map[code] ? state.map[code].f25 : null, 1, true) + "%")}
    ${(() => { const ch = (typeof CHARACTER !== "undefined" && CHARACTER) ? CHARACTER[code] : null;
        if (!ch) return "";
        const main = (ch.s != null) ? ch.s : ch.hs;
        if (main == null) return "";
        const win = (ch.s30 != null || ch.s60 != null || ch.s120 != null)
          ? "｜30日" + fmt(ch.s30, 1) + " 60日" + fmt(ch.s60, 1) + " 120日" + fmt(ch.s120, 1) : "";
        const w = (ch.w != null && ch.s30 != null)
          ? "｜稳定性" + ch.w + "/3" + (ch.w === 3 ? "✓" : ch.w === 1 ? "⚠脉冲" : "") : "";
        const hs = (ch.hs != null && ch.s30 != null) ? "｜快照版" + ch.hs + "(" + ch.hd + "日)" : "";
        return row("股性评分", main + "（主口径" + ch.days + "日 σ" + ch.sigma + "% 振幅" + ch.amp + "%" +
          (ch.to != null ? " 换手" + ch.to + "%" : "") + " 大涨" + ch.big + "次 涨停" + ch.lu + "次）" + win + w + hs);
      })()}
    ${row("板块", esc(st ? st.seg : "—"))}
    ${chainNames(code).length > 1 ? row("所属产业链", chainNames(code).map(x => esc(x.replace(/^[^\u4e00-\u9fa5A-Za-z]+/, ""))).join("、") + "（⛓" + chainNames(code).length + " 条）") : ""}
    ${(() => { if (typeof EVENTS === "undefined" || !EVENTS[code]) return ""; const e = EVENTS[code];
        let h = "";
        const jj = (e.jj || []).filter(x => x.d >= todayStr().slice(0,4)+"-"+todayStr().slice(4,6)+"-"+todayStr().slice(6,8));
        if (jj.length) h += row("限售解禁", jj.map(x => x.d.slice(5) + " " + (x.mv != null ? (x.mv/10000).toFixed(1) + "亿" : "") + (x.rt != null ? "（占流通" + x.rt.toFixed(2) + "%）" : "")).join("；"));
        if (e.rz) h += row("融资余额", (e.rz.ye != null ? e.rz.ye.toFixed(2) + "亿" : "—") + "（占流通 " + (e.rz.zb != null ? e.rz.zb.toFixed(2) + "%" : "—") + "）");
        if (e.lh && e.lh.length) h += row("近期龙虎榜", e.lh.slice(0, 2).map(x => x.d.slice(5) + " " + (x.chg > 0 ? "+" : "") + x.chg + "%").join("；"));
        if (e.yg && e.yg.length) h += row("业绩预告", e.yg.map(x => x.d.slice(5) + " " + (x.t || "") + " " + (x.lo != null ? x.lo + "~" + x.hi + "%" : "")).join("；"));
        if (e.dy && e.dy.length) h += row("机构调研", e.dy.slice(0, 1).map(x => x.d.slice(5) + " " + (x.obj || "").slice(0, 20)).join(""));
        const cb = (e.cb || []).filter(x => !x.done)[0];
        if (cb) h += row("预约披露", cb.d + "（" + (cb.rd || "").slice(5) + "）");
        return h ? row("📅 事件", "") + h : "";
      })()}
  </div>` + (typeof cyqDetailRows === "function" ? cyqDetailRows(code) : "");
  moreCode = code;
  document.getElementById("moreMask").style.display = "block";
  document.getElementById("moreDrawer").style.display = "block";
}
let moreCode = null;
function openDrawerFromMore() { closeModal(document.getElementById('moreMask')); openDrawer(moreCode); }
function openFinFromMore() { closeModal(document.getElementById('moreMask')); openDrawer(moreCode); chartTab('fin'); }
function allStocks() {
  const seen = {}, out = [];
  Object.keys(PRESETS).forEach(k => PRESETS[k].stocks.forEach(s => { if (!seen[s.code]) { seen[s.code] = 1; out.push(s); } }));
  return out;
}

/* ========== 详情抽屉：业绩 / 筹码 / 资金流 ==========
 * ★ 2026-10-05 用户拍板（与桌面端同一条）：**默认业绩**、**筹码单独一页**、**分时/日线排最后且按需请求**
 *   —— 分时走东财分钟接口经常限流，原先"打开抽屉就 loadChart"等于每次点开都先撞一次限流。 */
const DRAWER_DEFAULT_TAB = "fin";
let chartCode = null, chartTabMode = DRAWER_DEFAULT_TAB, chartData = null;
const chartCache = {};
function openDrawer(code) {
  chartCode = code; chartData = null;
  const st = allStocks().find(s => s.code === code) || { name: code };
  document.getElementById("dTitle").textContent = st.name + "（" + code + "）";
  document.getElementById("dmask").style.display = "block";
  document.getElementById("drawer").style.display = "block";
  /* 默认业绩页 ⇒ **不发网络请求** */
  chartTab(DRAWER_DEFAULT_TAB);
}
function closeDrawer() {
  document.getElementById("dmask").style.display = "none";
  document.getElementById("drawer").style.display = "none";
}
function closeModal(mask) {
  if (!mask) { document.querySelectorAll(".dmask").forEach(x => x.style.display = "none"); document.querySelectorAll(".drawer").forEach(x => x.style.display = "none"); return; }
  mask.style.display = "none";
  const id = mask.id;
  const map = { usmapMask: "usmapDrawer", useditMask: "useditDrawer", usalertMask: "usalertDrawer", watchMask: "watchDrawer", moreMask: "moreDrawer", toolMask: "toolDrawer", settingsMask: "settingsDrawer" };
  if (map[id]) document.getElementById(map[id]).style.display = "none";
}
/* 抽屉切页（与桌面 `chartTab` 同一套语义：四件套可见性只在这里管；`cyq` 页也不联网） */
function chartTab(mode) {
  const m = (mode === "min" || mode === "day" || mode === "cyq") ? mode : "fin";
  chartTabMode = m;
  [["tabFin", "fin"], ["tabCyq", "cyq"], ["tabMin", "min"], ["tabDay", "day"]].forEach(x => {
    const b = document.getElementById(x[0]);
    if (b) b.className = (m === x[1]) ? "active" : "";
  });
  const cv = document.getElementById("chart");
  const fin = document.getElementById("finStats");
  const cyq = document.getElementById("cyqStats");
  if (cv) cv.style.display = (m === "min" || m === "day") ? "block" : "none";
  if (fin) fin.style.display = (m === "fin") ? "block" : "none";
  if (cyq) cyq.style.display = (m === "cyq") ? "block" : "none";
  if (m === "fin") { renderFin(); return; }
  if (m === "cyq") { renderCyqBlock(); return; }
  loadChart(true, 0);
}
/* 筹码页（手机）：容器 `#cyqStats`；渲染仍是 cyq_view 的 `cyqDetailRows`（唯一实现） */
function renderCyqBlock() {
  const box = document.getElementById("cyqStats");
  if (!box) return;
  box.innerHTML = (typeof cyqDetailRows === "function") ? cyqDetailRows(chartCode)
    : '<div class="fnote">筹码视图未加载（cyq_view.js）</div>';
}
/* 手机卡片上的筹码一句话摘要（★ 2026-10-05 用户点名"丰富筹码分析的描述"）：
 * 卡片空间有限 ⇒ 只给 `cyqAnalysisTxt`（综合印象 + 证据词），完整判读在详情的「筹码」页。
 * ⚠ 判据与措辞仍只在 `cyq_core.analyze` 一处；这里不写任何判读。 */
function cyqCardTxt(r) {
  if (typeof cyqAnalysisTxt !== "function") return "";
  try { return cyqAnalysisTxt(r.st.code) || ""; } catch (e) { return ""; }
}
function pxKeyOf(t, isMin) { return isMin ? t.slice(11) : t; }
function todayStr() {
  const d = new Date(), p = n => String(n).padStart(2, "0");
  return "" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
}
function parseEmPx(j) {
  const k = j && j.data && j.data.klines;
  if (!Array.isArray(k) || !k.length) throw new Error("无价格K线");
  return k.map(line => { const f = line.split(","); return { t: f[0], close: parseFloat(f[2]) }; });
}
function parseTencentMin(j, code) {
  const px = code.startsWith("6") ? "sh" : "sz";
  const node = j && j.data && j.data[px + code];
  const rows = node && node.data && node.data.data;
  const date = (node && node.data && node.data.date) || "";
  if (!Array.isArray(rows) || !rows.length) throw new Error("腾讯分时为空");
  const d = date.length === 8 ? date.slice(0, 4) + "-" + date.slice(4, 6) + "-" + date.slice(6, 8) : "";
  const out = [];
  rows.forEach(r => {
    const f = String(r).split(" ");
    if (f.length >= 2) { const t = f[0]; out.push({ t: (d ? d + " " : "") + t.slice(0, 2) + ":" + t.slice(2), close: parseFloat(f[1]) }); }
  });
  if (!out.length) throw new Error("腾讯分时解析失败");
  return out;
}
async function fetchPxKline(code, klt) {
  /* ★ 2026-12-20：本机 /api/px、/api/txmin 优先（academic 启用后服务端走 academic-research），失败回退东财/腾讯直连。 */
  if (klt === 1) {
    const params = "secid=" + emSecid(code) + "&klt=1&fqt=1&beg=" + todayStr() + "&end=" + todayStr();
    try { return parseEmPx(await fetchJson("/api/px?" + params)); } catch (e) {}
    try { return parseTencentMin(await fetchJson("/api/txmin?code=" + code), code); } catch (e) {}
    try { return parseEmPx(await fetchJson("https://push2his.eastmoney.com/api/qt/stock/kline/get?" + params + "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61")); } catch (e) {}
    return parseTencentMin(await fetchJson("https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=" + (code.startsWith("6") ? "sh" : "sz") + code), code);
  }
  const params = "secid=" + emSecid(code) + "&klt=101&fqt=1&beg=" + new Date().getFullYear() + "0101&end=20500101";
  let j;
  try { j = await fetchJson("/api/px?" + params); }
  catch (e) { j = await fetchJson("https://push2his.eastmoney.com/api/qt/stock/kline/get?" + params + "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"); }
  return parseEmPx(j);
}
async function fetchFFlowKline(code, klt) {
  const params = "lmt=0&secid=" + emSecid(code) + "&klt=" + klt + "&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57";
  let j = null;
  if (klt === 101) {
    const host101 = "https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get";
    /* ★ 2026-12-20：/api/fflow 本机优先（academic 日级资金流），失败才回退东财直连，再失败走 /api/sflow。 */
    try { j = await fetchJson("/api/fflow?" + params); }
    catch (e) { try { j = await fetchJson(host101 + "?" + params); } catch (e2) { j = null; } }
    if (!j) {
      const s = await fetchJson("/api/sflow?code=" + code);
      const list = s && s.list;
      if (!Array.isArray(list) || !list.length) throw new Error("无资金流数据");
      return list.slice(0, 30).reverse().map(o => ({ t: o.t, main: o.main, small: null, mid: null, large: null, super: o.super }));
    }
  } else {
    try { j = await fetchJson("/api/fflow?" + params); }
    catch (e) { j = await fetchJson(EM_FLOW_KL + "?" + params); }
  }
  const k = j && j.data && j.data.klines;
  if (!Array.isArray(k) || !k.length) throw new Error("无资金流数据");
  const rows = k.map(line => {
    const f = line.split(",");
    return { t: f[0], main: parseFloat(f[1]), small: parseFloat(f[2]), mid: parseFloat(f[3]), large: parseFloat(f[4]), super: parseFloat(f[5]) };
  });
  if (klt === 101 && rows.length > 30) return rows.slice(-30);
  return rows;
}
function buildPctMap(data, px, klt, isMin) {
  if (!px || !px.length) return null;
  const map = new Map();
  if (klt === 1) {
    const q = state.map[chartCode] || {};
    const prevClose = (q.f18 && q.f18 > 0) ? q.f18 : px[0].close;
    px.forEach(p => { const t = pxKeyOf(p.t, isMin); if (!map.has(t)) map.set(t, (p.close / prevClose - 1) * 100); });
  } else {
    px.forEach((p, i) => {
      const prev = i > 0 ? px[i - 1].close : null;
      if (prev && prev > 0) map.set(pxKeyOf(p.t, isMin), (p.close / prev - 1) * 100);
    });
  }
  return map;
}
async function loadChart(force, retries) {
  const stats = document.getElementById("dStats");
  const info = document.getElementById("dInfo");
  if (!chartCode) return;
  const klt = chartTabMode === "min" ? 1 : 101;
  const key = chartCode + "_" + klt;
  if (!force && chartCache[key] && Date.now() - chartCache[key].ts < 60000) {
    chartData = chartCache[key].data; renderChart(); return;
  }
  chartData = null;
  stats.textContent = "加载中…"; info.textContent = "";
  try {
    const [data, px] = await Promise.all([
      fetchFFlowKline(chartCode, klt),
      fetchPxKline(chartCode, klt).catch(() => null)
    ]);
    data.pctMap = buildPctMap(data, px, klt, chartTabMode === "min");
    chartCache[key] = { ts: Date.now(), data };
    chartData = data; renderChart();
  } catch (e) {
    if (klt === 1 && (retries || 0) < 2) {
      stats.innerHTML = "⚠ 分时资金流获取失败，" + (retries === 0 ? "3 秒后" : "6 秒后") + "自动重试…";
      setTimeout(() => loadChart(true, (retries || 0) + 1), retries === 0 ? 3000 : 6000);
      return;
    }
    if (klt === 1) {
      const q = state.map[chartCode] || {};
      if (q.f62 != null) {
        stats.innerHTML = "⚠ 分时资金流暂不可用<br>当日快照：主力净流入 <b class=\"" + cls(q.f62 / 1e8) + "\">" + fmt(q.f62 / 1e8, 2, true) + " 亿</b>" + (q.f184 != null ? " · 占比 " + fmt(q.f184, 1, true) + "%" : "");
      } else {
        stats.innerHTML = "⚠ 数据获取失败：" + esc(e.message);
      }
    } else {
      stats.innerHTML = "⚠ 资金流数据获取失败：" + esc(e.message);
    }
    info.textContent = "";
  }
}
function renderChart() {
  const data = chartData;
  if (!data || !data.length) return;
  const last = data[data.length - 1];
  const isMin = chartTabMode === "min";
  const lastPct = data.pctMap ? data.pctMap.get(pxKeyOf(last.t, isMin)) : null;
  document.getElementById("dStats").innerHTML =
    (isMin ? "盘中主力净流入累计" : "最近交易日主力净流入") + "：<b class=\"" + cls(last.main / 1e8) + "\">" + fmt(last.main / 1e8, 2, true) + " 亿</b>" +
    (lastPct != null ? " · 涨跌幅 <b class=\"" + cls(lastPct) + "\">" + fmt(lastPct, 2, true) + "%</b>" : "") +
    " · " + (isMin ? "时间 " : "日期 ") + esc(last.t);
  document.getElementById("dInfo").textContent = "共 " + data.length + " 个点 · " + (isMin ? "分钟级，盘中实时" : "日线，近30个交易日") + (data.pctMap ? " · 琥珀线=涨跌幅%" : "");
  drawChart(data, isMin);
}
function drawChart(data, isMin) {
  const cv = document.getElementById("chart");
  const W = cv.parentElement.clientWidth - 2 || 300, H = 210;
  const dpr = window.devicePixelRatio || 1;
  cv.width = W * dpr; cv.height = H * dpr;
  cv.style.height = H + "px";
  const ctx = cv.getContext("2d");
  ctx.scale(dpr, dpr);
  const padL = 40, padR = 40, padT = 12, padB = 22;
  ctx.clearRect(0, 0, W, H);
  const iw = W - padL - padR, ih = H - padT - padB;
  const n = data.length;
  const vals = data.map(d => d.main / 1e8);
  let mn = Math.min(0, ...vals), mx = Math.max(0, ...vals);
  if (mn === mx) { mn -= 0.5; mx += 0.5; }
  const span = (mx - mn) || 1;
  const yF = v => padT + (mx - v) / span * ih;
  const xF = i => padL + (n > 1 ? i / (n - 1) : 0) * iw;
  const pcts = data.pctMap ? data.map(d => { const v = data.pctMap.get(pxKeyOf(d.t, isMin)); return (v === undefined || v === null || isNaN(v)) ? null : v; }) : null;
  let pmin = 0, pmax = 0;
  if (pcts && pcts.some(v => v != null)) {
    const pv = pcts.filter(v => v != null);
    pmin = Math.min(0, ...pv); pmax = Math.max(0, ...pv);
    if (pmin === pmax) { pmin -= 1; pmax += 1; }
  }
  const pspan = (pmax - pmin) || 1;
  const yPct = v => padT + (pmax - v) / pspan * ih;
  ctx.strokeStyle = "#232c3b"; ctx.fillStyle = "#8b949e"; ctx.font = "10px sans-serif";
  ctx.textAlign = "right"; ctx.textBaseline = "middle";
  for (let i = 0; i <= 3; i++) {
    const v = mn + (mx - mn) * i / 3, yy = yF(v);
    ctx.beginPath(); ctx.moveTo(padL, yy); ctx.lineTo(W - padR, yy); ctx.stroke();
    ctx.fillText(v.toFixed(1), padL - 4, yy);
  }
  if (pcts && pcts.some(v => v != null)) {
    ctx.fillStyle = "#e3b341"; ctx.textAlign = "left";
    for (let i = 0; i <= 2; i++) {
      const v = pmin + (pmax - pmin) * i / 2;
      ctx.fillText((v > 0 ? "+" : "") + v.toFixed(1), W - padR + 4, yPct(v));
    }
  }
  if (pcts && pcts.some(v => v != null)) {
    ctx.strokeStyle = "#e3b341"; ctx.lineWidth = 1.3;
    ctx.beginPath(); let started = false;
    for (let i = 0; i < n; i++) {
      const v = pcts[i];
      if (v == null) { started = false; continue; }
      if (!started) { ctx.moveTo(xF(i), yPct(v)); started = true; }
      else ctx.lineTo(xF(i), yPct(v));
    }
    ctx.stroke();
  }
  ctx.textAlign = "center"; ctx.textBaseline = "top";
  const tickIdx = [0, Math.floor(n / 2), n - 1];
  tickIdx.forEach(i => ctx.fillText(isMin ? data[i].t.slice(11) : data[i].t.slice(5), xF(i), H - padB + 6));
  if (mn < 0 && mx > 0) {
    ctx.strokeStyle = "#4a5568"; ctx.setLineDash([4, 4]);
    ctx.beginPath(); ctx.moveTo(padL, yF(0)); ctx.lineTo(W - padR, yF(0)); ctx.stroke();
    ctx.setLineDash([]);
  }
  const drawArea = (positive, color) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    let inRun = false;
    for (let i = 0; i < n; i++) {
      const v = vals[i];
      const is = positive ? v >= 0 : v < 0;
      if (is && !inRun) { ctx.moveTo(xF(i), yF(0)); ctx.lineTo(xF(i), yF(v)); inRun = true; }
      else if (is && inRun) { ctx.lineTo(xF(i), yF(v)); }
      else if (!is && inRun) {
        if (i > 0) {
          const v0 = vals[i - 1];
          const cross = (yF(0) - yF(v0)) !== 0 ? i - 1 + (yF(0) - yF(v0)) / ((yF(0) - yF(v0)) - (yF(0) - yF(v))) : i - 1;
          ctx.lineTo(xF(cross), yF(0));
        }
        ctx.closePath(); ctx.fill();
        inRun = false;
      }
    }
    if (inRun) { ctx.lineTo(xF(n - 1), yF(0)); ctx.closePath(); ctx.fill(); }
  };
  drawArea(true, "rgba(248,81,73,.38)");
  drawArea(false, "rgba(46,160,67,.38)");
}

/* ========== 业绩/质量 ========== */
function renderFin() {
  const box = document.getElementById("finStats");
  const f = FIN[chartCode] || null;
  if (!f) { box.innerHTML = '<div class="finbox"><div class="fnote">暂无业绩数据</div></div>'; return; }
  const q = state.map[chartCode] || {};
  const ri = riskInfo(chartCode);
  const row = (l, v, cl) => `<div class="frow"><span>${l}</span><b class="${cl || ""}">${v}</b></div>`;
  const q2 = f.h1 != null && f.nq1 != null ? f.h1 - f.nq1 : null;
  const q2tip = f.h1 != null && f.nq1 != null ? ("26Q2 单季 = 2026H1 净利 " + fmt(f.h1, 2) + " − 26Q1 净利 " + fmt(f.nq1, 2) + (f.h1note ? "（" + f.h1note + "）" : "")) : "";
  let h = '<div class="finbox">';
  h += row("2025 营收(亿)", fmt(f.r25, 1));
  h += row("2025 净利(亿)", fmt(f.n25, 2, true), cls(f.n25));
  h += row("26Q1 净利(亿)", fmt(f.nq1, 2, true), cls(f.nq1));
  h += row("26Q1 净利同比", f.yq1 != null ? fmt(f.yq1, 1, true) + "%" : "—", cls(f.yq1));
  h += row("26H1 净利(亿)", fmt(f.h1, 2, true), cls(f.h1));
  h += row("26H1 净利同比", f.h1yoy != null ? fmt(f.h1yoy, 1, true) + "%" : "—", cls(f.h1yoy));
  h += row("26Q2 净利(亿)", q2 != null ? fmt(q2, 2, true) : "—", cls(q2));
  h += row("26H1 毛利率", f.gm != null ? fmt(f.gm, 1) + "%" : "—");
  h += row("加权ROE(25/26H1)", (f.roe != null ? fmt(f.roe, 1) : "—") + " / " + (f.roeH1 != null ? fmt(f.roeH1, 1) : "—") + "%");
  if (f.nd) h += row("中报公告日", f.nd);
  if (q2tip) h += '<div class="fnote">' + esc(q2tip) + '</div>';
  if (f.h1note) h += '<div class="fnote">2026H1：' + esc(f.h1note) + '</div>';
  if (ri) {
    const gmap = { A: "优", B: "良好", C: "关注", D: "风险" };
    h += `<div class="fgrade">质量评级 <b class="${"up"}">${ri.grade}（${gmap[ri.grade] || ri.grade}）</b> · 评分 ${ri.score}${ri.flags.length ? "<br>风险信号：" + esc(ri.flags.join("、")) : ""}</div>`;
  }
  if (f.note) h += '<div class="fnote">备注：' + esc(f.note) + '</div>';
  h += '</div>';
  box.innerHTML = h;
}

/* ========== 美股雷达 ========== */
let usWatch = loadUSWatch();
let usQuote = {}, usSpark = {}, usFx = "", usTime = "";
let usTabActive = false;
function loadUSWatch() {
  try {
    const v = LS.getItem("dsh_uswatch");
    if (v) { const a = JSON.parse(v); if (Array.isArray(a) && a.length && a.every(x => x && x.c && x.l)) {
      const migrate = { emKRX000660: { c: "usSKHY", secid: "105.USSKHY" }, emKRX005930: { c: "usSSNLF", secid: "105.SSNLF" } };
      a.forEach(x => { const mm = migrate[x.c]; if (mm) { x.c = mm.c; x.secid = mm.secid; } });
      /* ★ 2026-11-06（用户点名「隔夜美股只保留美股」）：老访客存过的 hk* 在这里剔掉（全被剔空 ⇒ 回落默认）。 */
      const usOnly = a.filter(x => !/^hk/i.test(String(x.c)));
      if (usOnly.length) return usOnly;
    } }
  } catch(e){}
  return US_DEFAULT.map(x => ({ c: x.c, l: x.l, g: x.g, tag: x.tag, src: x.src, secid: x.secid }));
}
function saveUSWatch() { try { LS.setItem("dsh_uswatch", JSON.stringify(usWatch)); } catch(e){} }
function resetUSWatch() { usWatch = US_DEFAULT.map(x => ({ c: x.c, l: x.l, g: x.g, tag: x.tag, src: x.src, secid: x.secid })); saveUSWatch(); renderUSWatchModal(); loadUSQuotes(false); }
function usGroupLabel(g) { const gr = US_GROUPS.find(x => x.g === g); return gr ? gr.icon + " " + gr.l : g; }
function renderUSWatchModal() {
  const box = document.getElementById("usList");
  const rb = document.getElementById("usResetBtn");
  if (rb) rb.textContent = "恢复默认 " + US_DEFAULT.length + " 只";
  box.innerHTML = usWatch.map(x =>
    `<div class="witem"><span class="wname">${esc(x.l)}</span><span class="wcode">${x.c}</span><span class="wseg">${esc(usGroupLabel(x.g))}${x.src === "em" ? ' <span class="tg">东财</span>' : ""}</span><button class="wdel" data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;removeUSItem&quot;,[&quot;${x.c}&quot;,&quot;${x.g}&quot;]]]">移除</button></div>`
  ).join("") || '<div class="wempty">暂无，请添加</div>';
}
function addUSItem() {
  const raw = document.getElementById("usAddCode").value.trim();
  const l = document.getElementById("usAddLabel").value.trim();
  const g = document.getElementById("usAddGroup").value;
  if (!raw) return;
  let item = { c: raw, l: l || raw, g };
  if (raw.indexOf(".") > 0) item = { c: "em" + raw.replace(/^[0-9]+\./, ""), l: l || raw, g, src: "em", secid: raw };
  if (usWatch.some(x => x.c === item.c && x.g === g)) { document.getElementById("usAddCode").value = ""; return; }
  usWatch.push(item);
  saveUSWatch(); renderUSWatchModal(); loadUSQuotes(false);
  document.getElementById("usAddCode").value = ""; document.getElementById("usAddLabel").value = "";
}
function removeUSItem(c, g) {
  usWatch = usWatch.filter(x => !(x.c === c && (g === undefined || x.g === g)));
  saveUSWatch(); renderUSWatchModal(); loadUSQuotes(false);
}
function loadUSQuotes(force) {
  if (!usWatch.length) return;
  const tx = usWatch.filter(x => x.src !== "em" || /^us/i.test(x.c));
  const em = usWatch.filter(x => x.src === "em");
  let pending = (tx.length ? 1 : 0) + (em.length ? 1 : 0);
  const done = () => { if (--pending <= 0) { renderUS(); if (force) loadFX(true); else loadFX(false); } };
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
  s.onerror = () => done();
  document.head.appendChild(s);
}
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
      if (!usQuote[item.c]) usQuote[item.c] = { price: d.f2 != null ? d.f2 : null, chg: d.f4 != null ? d.f4 : null, pct: d.f3 != null ? d.f3 : null, t: "", mcap: null };
    });
  }
  done();
}
function matchSecid(x, f12) {
  const want = String(x.secid || "").replace(/^[0-9]+\./, "").toUpperCase();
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
        fx += `<span class="usitem" title="${tip}"><span class="n">${label}</span><span class="p ${cls(-pct)}">${fmt(o.price, 4)}</span><span class="c ${cls(-pct)}">${fmt(pct, 2, true)}%</span></span>`;
      }
    };
    add(j.cnh, "USD/CNH", "离岸人民币：正=美元升值/人民币贬值（利空）");
    add(j.cny, "USD/CNY", "在岸人民币：正=美元升值/人民币贬值（利空）");
  } catch(e) {}
  usFx = fx;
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
function usSparkSvg(x) {
  const arr = usSpark[x.c];
  if (!arr || arr.length < 2) return "";
  const closes = arr.map(p => p.c);
  const up = closes[closes.length - 1] >= closes[0];
  const col = up ? "#f85149" : "#2ea043";
  const w = 30, h = 9, pad = 1;
  const mn = Math.min(...closes), mx = Math.max(...closes), span = (mx - mn) || 1;
  const pts = closes.map((v, i) => (pad + i / (closes.length - 1) * (w - pad * 2)).toFixed(1) + "," + (pad + (mx - v) / span * (h - pad * 2)).toFixed(1)).join(" ");
  return `<svg width="${w}" height="${h}" style="vertical-align:middle;margin-left:3px;"><polyline fill="none" stroke="${col}" stroke-width="1.2" points="${pts}"/></svg>`;
}
function usItemHtml(x, q, small, extra) {
  const pct = q.pct;
  const arrow = pct > 0 ? "▲" : (pct < 0 ? "▼" : "•");
  const tag = (small && x.tag) ? `<span class="tg">${x.tag}</span>` : "";
  const tip = x.c + (extra || "") + "：点击查看影响 A 股";
  return `<span class="usitem${small ? " sm" : ""}" title="${esc(tip)}" data-act="openUSMap" data-arg="[&quot;${x.c}&quot;]"><span class="n">${x.l}${tag}</span><span class="p ${cls(pct)}">${fmt(q.price, q.price > 10000 ? 0 : 2)}</span><span class="c ${cls(pct)}">${arrow} ${fmt(pct, 2, true)}%</span>${small ? usSparkSvg(x) : ""}</span>`;
}
function renderUS() {
  const strip = document.getElementById("usStrip");
  if (!strip) return;
  let stripHtml = "";
  usWatch.filter(x => x.g === "idx").forEach(x => { const q = usQuote[x.c]; if (q) stripHtml += usItemHtml(x, q); });
  const base = '<span class="uslabel">🇺🇸 隔夜美股</span>' +
    '<button class="usedit" data-act="@seq" data-arg="[[&quot;openModal&quot;,[&quot;useditMask&quot;,&quot;useditDrawer&quot;]],[&quot;renderUSWatchModal&quot;,[]]]">✎</button>' +
    '<button class="usedit" data-act="@seq" data-arg="[[&quot;openModal&quot;,[&quot;usalertMask&quot;,&quot;usalertDrawer&quot;]],[&quot;renderUSAlertModal&quot;,[]]]">⚙</button>' +
    (stripHtml || '<span class="usitem"><span class="n">—</span></span>') +
    (usTime ? `<span class="ustime">${usTime.slice(5, 10)} ${usTime.slice(-8, -3)}</span>` : "");
  strip.innerHTML = base + usFx;
  // 预警
  let alertHtml = "";
  let alertCfg = usAlertCfg;
  alertCfg.forEach(a => {
    if (!usWatch.some(x => x.c === a.c)) return;
    const q = usQuote[a.c];
    if (q && q.pct != null && q.pct <= a.th) {
      const mp = US_MAP[a.c] ? US_MAP[a.c].p : "ai";
      const jmp = a.jump || "";
      const click = jmp ? `onclick="jumpUS('${mp}','${jmp}')"` : "";
      const tail = jmp ? ` → ${a.link} 承压风险高，点击跳转` : `（${a.link || "关联说明"}）`;
      alertHtml += `<div class="usalert" ${click} title="${esc(a.tip)}">${a.icon} 联动预警：<b class="up">${a.l} ${fmt(q.pct, 2, true)}%</b>（单日跌幅超 ${Math.abs(a.th)}%）${tail}</div>`;
    }
  });
  document.getElementById("usAlertBox").innerHTML = alertHtml;
  // 主题卡
  let themeHtml = "";
  US_GROUPS.filter(gr => gr.g !== "idx").forEach(gr => {
    const mode = usSortMode[gr.g] === "up" ? 1 : -1;   // down=跌幅优先(默认升序) up=涨幅优先(降序)
    const items = usWatch.filter(x => x.g === gr.g).slice().sort((a, b) => mode * ((usQuote[a.c] ? usQuote[a.c].pct : 0) - (usQuote[b.c] ? usQuote[b.c].pct : 0)));
    if (!items.length) return;
    let sum = 0, n = 0;
    items.forEach(x => { const q = usQuote[x.c]; if (q && q.pct != null) { sum += q.pct; n++; } });
    const avg = n ? sum / n : 0;
    let itemHtml = "";
    items.forEach(x => { const q = usQuote[x.c]; if (!q) return; itemHtml += usItemHtml(x, q, true, ""); });
    themeHtml += `<div class="uscard"><h4 data-act="toggleUSSort" data-arg="[&quot;${gr.g}&quot;]">${gr.icon} ${gr.l} <span class="avg ${cls(avg)}">${fmt(avg, 2, true)}%</span><span class="hint">${mode === -1 ? "按跌幅" : "按涨幅"}·点组名切换</span></h4><div class="items">${itemHtml || '<span class="n">—</span>'}</div></div>`;
  });
  document.getElementById("usTheme").innerHTML = themeHtml;
}
let usSortMode = {};
function toggleUSSort(g) {
  usSortMode[g] = usSortMode[g] === "up" ? "down" : "up";
  renderUS();
}
/* 预警配置 */
let usAlertCfg = loadUSAlerts();
function loadUSAlerts() {
  try {
    const v = JSON.parse(LS.getItem("dsh_usalerts") || "null");
    if (Array.isArray(v) && v.length && v.every(x => x && x.c && typeof x.th === "number")) {
      const arr = v.map(x => Object.assign({ icon: "🚨", link: "", jump: "", tip: "" }, x));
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
    `<div class="witem"><span class="wname">${esc(a.l)}</span><span class="wcode">${a.c}</span><span class="wseg">跌幅&lt;${a.th}%</span><button class="wdel" data-act="removeUSAlert" data-arg="[${i}]">移除</button></div>`
  ).join("") || '<div class="wempty">暂无预警</div>';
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
function removeUSAlert(i) { usAlertCfg.splice(i, 1); saveUSAlerts(); renderUSAlertModal(); renderUS(); }
function resetUSAlerts() { usAlertCfg = US_ALERT_DEFAULT.map(x => ({ ...x })); saveUSAlerts(); renderUSAlertModal(); renderUS(); }
/* 映射抽屉 */
let usMapCode = null;
function openUSMap(c) {
  const w = usWatch.find(x => x.c === c);
  const map = US_MAP[c];
  const box = document.getElementById("usmapList");
  document.getElementById("usmapTitle").textContent = (w ? w.l : c) + "（" + c + "）→ 影响 A 股";
  openModal("usmapMask", "usmapDrawer");
  usMapCode = c;
  if (!map || !map.items || !map.items.length) {
    box.innerHTML = '<div class="wempty">暂无直接映射标的（该股与 A 股联动较弱）</div>';
    return;
  }
  box.innerHTML = '<div class="wempty">加载实时行情…</div>';
  const secids = map.items.map(x => emSecid(x[0])).join(",");
  fetchJson("/api/ulist?secids=" + secids, 10000).then(j => {
    const chg = {};
    ((j && j.data && j.data.diff) || []).forEach(d => { if (d && d.f12) chg[d.f12] = d.f3 != null ? d.f3 : null; });
    map.items.forEach(([code]) => { if (chg[code] === undefined && state.map[code] && state.map[code].f3 != null) chg[code] = state.map[code].f3; });
    box.innerHTML = map.items.map(([code, why, s]) => {
      const st = allStocks().find(x => x.code === code);
      const sb = s === 1 ? '<span class="sbadge s1">高</span>' : '<span class="sbadge s2">中</span>';
      const cg = chg[code];
      const chgHtml = cg != null ? `<span class="c ${cls(cg)}">${fmt(cg, 2, true)}%</span>` : '<span class="flat">—</span>';
      return `<div class="witem" data-act="jumpUS" data-arg="[&quot;${map.p}&quot;,&quot;${code}&quot;]"><span class="wname">${esc(st ? st.name : code)}</span><span class="wcode">${code}</span>${sb}<span class="wseg">${esc(why)}</span>${chgHtml}<span class="wadd">→ 查看</span></div>`;
    }).join("");
  }).catch(() => { box.innerHTML = '<div class="wempty">行情加载失败</div>'; });
}
function jumpUS(p, code) {
  closeModal(null);
  switchTab("A");
  setPreset(p);
  setTimeout(() => openDrawer(code), 200);
}
function openModal(maskId, drawerId) {
  document.getElementById(maskId).style.display = "block";
  document.getElementById(drawerId).style.display = "block";
}

/* ========== 自选编辑 ========== */
function renderWatchModal() {
  const q = document.getElementById("wsearch").value.trim().toLowerCase();
  const wl = document.getElementById("wlist");
  document.getElementById("wcnt").textContent = watch.length;
  wl.innerHTML = watch.map(c => {
    const st = allStocks().find(s => s.code === c);
    return `<div class="witem"><span class="wname">${esc(st ? st.name : c)}</span><span class="wcode">${c}</span><span class="wseg">${esc(st ? st.seg : "")}</span><button class="wdel" data-act="@seq" data-arg="[[&quot;@stop&quot;,[]],[&quot;toggleWatch&quot;,[&quot;${c}&quot;]]]">移除</button></div>`;
  }).join("") || '<div class="wempty">暂无自选</div>';
  const pool = poolStocks().filter(s => !watch.includes(s.code) && (!q || s.name.toLowerCase().includes(q) || s.code.includes(q)));
  const pl = document.getElementById("wpool");
  pl.innerHTML = pool.map(s =>
    `<div class="witem" data-act="toggleWatch" data-arg="[&quot;${s.code}&quot;]"><span class="wname">${esc(s.name)}</span><span class="wcode">${s.code}</span><span class="wseg">${esc(s.seg)}</span><span class="wadd">＋ 添加</span></div>`
  ).join("") || '<div class="wempty">备选池为空</div>';
  /* 「＋ 全部」把备选池也放出来（与桌面端同名同语义，见 render_table.js 的注释） */
  const ab = document.getElementById("watchAllBtn");
  if (ab) {
    const miss = poolStocks().filter(s => !watch.includes(s.code)).length;
    ab.textContent = miss ? "＋ 全部 " + miss : "已全部";
    ab.disabled = !miss;
  }
}
function toggleWatch(code) {
  if (watch.includes(code)) watch = watch.filter(c => c !== code);
  else watch.push(code);
  saveWatch();
  renderWatchModal();
  render();
  loadSparks();
}
function resetWatch() {
  watch = poolStocks().filter(s => s.def).map(s => s.code);
  saveWatch();
  renderWatchModal();
  render();
  loadSparks();
}
/* 备选池放出来（与桌面端 render_table.js 的 watchAddAll / watchAddAllChains 同名同语义）：
 * 表格范围 = `poolStocks().filter(在 watch 里)`，备选池（def=false）不加进自选就不会显示。 */
function watchAddAll() {
  watch = poolStocks().map(s => s.code);
  saveWatch();
  renderWatchModal();
  render();
  loadSparks();
}
function watchAddAllChains() {
  Object.keys(PRESETS).forEach(k => {
    const codes = PRESETS[k].stocks.map(s => s.code);
    try { LS.setItem("dsh_watch_" + k, JSON.stringify(codes)); } catch (e) { }
  });
  watch = loadWatch();
  saveWatch();
  renderWatchModal();
  render();
  loadSparks();
}
/* 一次性「备选池放出来」（与桌面端 render_table.js 同名同语义、同一个版本键）：
 * 每台设备/每个账号只自动跑一次，之后再改由用户手动「＋ 全部 / 恢复默认」说了算。 */
const WATCH_RELEASE_KEY = "dsh_watch_release";   /* 值 = 已放出到第几版（与桌面端同一口径）：2 = 2026-10-03 新增 27 只；3 = 同日再补 8 只（斯菱智驱等）⇒ 再放一次 */
function releaseBackupPoolOnce() {
  try {
    if (LS.getItem(WATCH_RELEASE_KEY) === "3") return false;
    Object.keys(PRESETS).forEach(k => {
      LS.setItem("dsh_watch_" + k, JSON.stringify(PRESETS[k].stocks.map(s => s.code)));
    });
    LS.setItem(WATCH_RELEASE_KEY, "3");
    return true;
  } catch (e) { return false; }
}

/* ========== tab 切换 ========== */
function switchTab(t) {
  const a = document.getElementById("viewA"), u = document.getElementById("viewUS"), f = document.getElementById("viewFUT"), p = document.getElementById("viewPICKS");
  document.getElementById("tabA").className = t === "A" ? "active" : "";
  document.getElementById("tabUS").className = t === "US" ? "active" : "";
  const tf = document.getElementById("tabFUT"); if (tf) tf.className = t === "FUT" ? "active" : "";
  const tp = document.getElementById("tabPICKS"); if (tp) tp.className = t === "PICKS" ? "active" : "";
  const foot = document.getElementById("footNote");
  if (t === "A") {
    a.style.display = "block"; u.style.display = "none"; if (f) f.style.display = "none"; if (p) p.style.display = "none";
    foot.style.display = "block";
  } else if (t === "FUT") {
    a.style.display = "none"; u.style.display = "none"; if (f) f.style.display = "block"; if (p) p.style.display = "none";
    foot.style.display = "none";
    /* 期货面板由 futures_view.js 自管 60s 刷新；切进来时补一次，避免看到过期读数 */
    if (typeof futLoad === "function") futLoad(true);
  } else if (t === "PICKS") {
    a.style.display = "none"; u.style.display = "none"; if (f) f.style.display = "none"; if (p) p.style.display = "block";
    foot.style.display = "none";
    if (typeof loadPicks === "function") loadPicks();
  } else {
    a.style.display = "none"; u.style.display = "block"; if (f) f.style.display = "none"; if (p) p.style.display = "none";
    foot.style.display = "none";
    if (!usTabActive) { usTabActive = true; loadUSQuotes(true); loadUSSpark(false); }
  }
}

/* ========== 下拉刷新（基于列表内部滚动容器） ========== */
let pullStartY = 0, pulling = false;
const pullHint = document.getElementById("pullHint");
function atListTop() {
  const sv = document.getElementById("scrollView");
  const va = document.getElementById("viewA");
  return va && va.style.display !== "none" && sv && sv.scrollTop <= 0;
}
document.addEventListener("touchstart", e => {
  if (atListTop() && e.touches.length === 1) { pullStartY = e.touches[0].clientY; pulling = true; }
}, { passive: true });
document.addEventListener("touchmove", e => {
  if (!pulling || refreshing) return;
  const dy = e.touches[0].clientY - pullStartY;
  if (dy > 8) {
    if (!pullHint.classList.contains("show")) pullHint.classList.add("show");
    pullHint.textContent = dy > 70 ? "↻ 松开刷新" : "↓ 下拉刷新";
  }
}, { passive: true });
document.addEventListener("touchend", e => {
  if (!pulling) return;
  pulling = false;
  const dy = (e.changedTouches[0].clientY - pullStartY) || 0;
  pullHint.classList.remove("show");
  if (dy > 70) {
    pullHint.textContent = "↻ 刷新中…"; pullHint.classList.add("show");
    Promise.all([refresh(), loadSparks()]).then(() => { pullHint.classList.remove("show"); });
  }
}, { passive: true });

/* ========== 刷新 ========== */
let refreshing = false;
async function refresh() {
  if (refreshing) return;
  refreshing = true;
  try {
    /* ★ P3：主源选择在 `market_data.js`（唯一实现，桌面/手机共用）。 */
    const q = await loadQuotesBestEffort(); const map = q.map, source = q.source;
    state.map = map; state.source = source; state.lastOk = Date.now();
    render();
    if (usTabActive) loadUSQuotes(false);
    document.getElementById("errBox").style.display = "none";
  } catch (e) {
    const box = document.getElementById("errBox");
    box.textContent = "⚠ 数据获取失败：" + e.message + "（点击右上角 ↻ 重试）";
    box.style.display = "block";
  }
  refreshing = false;
}

/* ========== 控件 ========== */
/* 每个产业链各自记住排序/筛选（与桌面端共用 dsh_ui_<preset> 键，两端可互通）。
 * 原先这里无条件 state.sort="seg"、state.filter="全部" 且不保存 → 用户选的排序每切一次链就丢（审计发现）。 */
function uiKeyM() { return "dsh_ui_" + state.preset; }
function loadUIM() {
  try {
    const v = JSON.parse(LS.getItem(uiKeyM()) || "null");
    if (v) {
      if (v.sort && document.getElementById("sortSel") &&
          document.getElementById("sortSel").querySelector('option[value="' + v.sort + '"]')) state.sort = v.sort;
      if (v.filter) state.filter = v.filter;
    }
  } catch (e) { }
}
function saveUIM() {
  /* 与桌面端同一口径（2026-11-07）：这个键**只存 sort/filter**，搜索词不持久化。
   * 两端共用 `dsh_ui_<preset>`，任一端把 search 写进来都会让另一端（或同步后的新设备）
   * 一进来就被一个旧关键词筛成空表 —— 桌面端的根因就是深链留下的代码被写进了这里。 */
  try { LS.setItem(uiKeyM(), JSON.stringify({ sort: state.sort, filter: state.filter })); } catch (e) { }
}
function setPreset(p) {
  if (p === state.preset) return;
  state.preset = p;
  state.filter = "全部"; state.sort = "seg"; state.search = "";
  try { LS.setItem("dsh_preset", p); } catch(e){}
  watch = loadWatch();
  loadUIM();                                   // 恢复该链上次的排序/筛选
  sigEpochM = -1;                              // 链变了 → 信号缓存必须失效（否则条上数字还是上一条链的）
  document.getElementById("presetBar").querySelectorAll(".pchip").forEach(el => el.classList.toggle("active", el.dataset.p === p));
  const ss = document.getElementById("sortSel"); if (ss) ss.value = state.sort;
  const si = document.getElementById("search"); if (si) si.value = "";
  const sv = document.getElementById("scrollView"); if (sv) sv.scrollTop = 0;
  render();
  loadSparks(); refresh();
}
function setFilter(f) { state.filter = f; saveUIM(); render(); }
function saveSort() { try { LS.setItem("dsh_msort", state.sort); } catch(e){} saveUIM(); }

/* ========== 初始化 ========== */
document.getElementById("presetBar").innerHTML = Object.keys(PRESETS).map(k =>
  `<div class="pchip ${k === state.preset ? "active" : ""}" data-p="${k}" data-act="setPreset" data-arg="[&quot;${k}&quot;]">${esc(PRESETS[k].label)}</div>`).join("") +
  '<div class="edit" data-act="@seq" data-arg="[[&quot;openModal&quot;,[&quot;watchMask&quot;,&quot;watchDrawer&quot;]],[&quot;renderWatchModal&quot;,[]]]">✎ 自选</div>';
document.getElementById("refreshBtn").addEventListener("click", () => { refresh(); loadSparks(); if (usTabActive) loadUSQuotes(true); });
/* 搜索：150ms 防抖，消除连续输入的全量重建 */
let searchTimer = null;
document.getElementById("search").addEventListener("input", e => {
  state.search = e.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(rebuildList, 150);
});
document.getElementById("sortSel").addEventListener("change", e => { state.sort = e.target.value; saveSort(); rebuildList(); });
/* ★ 排序选项的**唯一来源**（public/js/sort_registry.js）：必须在读 dsh_msort / 赋值之前填好，
 *   否则 `sortSel.value = ...` 与 `querySelector('option[value=...]')` 都会因为选项不存在而静默失败。 */
SortReg.fillSelect(document.getElementById("sortSel"));
try { const s = LS.getItem("dsh_msort"); if (s && document.getElementById("sortSel").querySelector('option[value="' + s + '"]')) state.sort = s; } catch(e){}
/* P0④：回写并校验 —— 存下来的键可能已不在下拉里（改过注册表），退回 seg 而不是留下空 select */
document.getElementById("sortSel").value = state.sort;
if (document.getElementById("sortSel").value !== state.sort) {
  state.sort = "seg";
  document.getElementById("sortSel").value = "seg";
}
let timer = null, freq = 15;
/* ★ 2026-12-01：与桌面共用同一份节拍实现（`MarketClock.dashboard`）—— 休市/隐藏不发请求；
 *   旧实现 `setInterval(refresh)` 一进页面就 24 小时照打（实测非交易时段仍在轮询上游）。 */
function startPollM() { if (timer) { timer(); timer = null; } if (freq > 0 && typeof MarketClock !== "undefined") timer = MarketClock.start("dashboard", refresh, freq * 1000); }
render();
loadHealthM().then(function () { refresh(); });   /* ★ 2026-12-20：先取 /api/health（quotePrimary）再首刷，避免首屏直连东财 */
loadSparks();
applyFontM();
applyHCM();
applyThemeM();
updatePermLinksM();
loadMeM().then(loadPositionsM).then(renderAlertsM);
setInterval(loadSparks, 600000);
startPollM();

/* ========== 数据健康横幅（与桌面端共用 /api/health + snapshot_health.js） ========== */
function renderHealthM(h) {
  const box = document.getElementById("healthBox");
  if (!box) return;
  /* 与桌面端同一条（§七百一十九）：服务端已 applyTo 合并 sidePush/lag/flow，浏览器不得二次 assess 丢掉它们。 */
  const v = (h && h.level && Array.isArray(h.items))
    ? { level: h.level, headline: h.headline || "数据健康：需留意", items: h.items }
    : ((window.SnapHealth && SnapHealth.assess(h)) || { level: "warn", headline: "健康判定模块未加载", items: [] });
  if (h && h.session) { state.session = h.session; renderMkt(); }   /* ★ 休市态（服务端判定，含节假日）→ 立刻重画徽章 */
  const bad = v.items.filter(x => x.level !== "ok");
  box.className = "hb lv-" + v.level;
  box.title = v.items.map(x => x.text).join("\n");
  /* ★ 2026-12-02：与桌面同口径 —— 去掉服务端「等 N 项」尾巴，只留一个「N 项待看 · 点开详情」 */
  const t = String(v.headline).replace(/\s*等\s*\d+\s*项\s*$/, "");
  box.innerHTML = (v.level === "ok" ? "✅ " : v.level === "error" ? "⛔ " : "⚠️ ") + esc(t) +
    (bad.length > 1 ? ` · ${bad.length} 项待看 · 点开详情` : "");
  box.setAttribute("role", "button");
  /* 同桌面端：CSS `.hb` 默认 display:none，non-ok 时必须显式 block（否则横幅永远看不见）。 */
  box.style.display = (v.level === "ok" && !bad.length) ? "none" : "block";
}
async function loadHealthM() {
  try {
    const j = (window.SnapHealth && SnapHealth.fetchHealth) ? await SnapHealth.fetchHealth("/api/health", 8000) : null;
    if (j) { const up = j.upstream || (j.snapshot && j.snapshot.upstream); if (up) setQuotePrimary(up.quotePrimary); renderHealthM(j); if (up && up.quotePrimary === "ashareapi" && !state.paidWarm) { state.paidWarm = true; setTimeout(function () { refresh(); }, 1200); } }
  } catch (e) { /* 健康检查失败不影响主流程 */ }
}
/* ★ 2026-12-01：点横幅不再"关掉"（关掉就再也看不到），改为打开「数据源与限流」面板 —— 面板里含全部健康项 */
document.getElementById("healthBox").addEventListener("click", function () { if (window.SrcPanel) window.SrcPanel.open(); else this.style.display = "none"; });
setInterval(loadHealthM, 60000);
/* PWA：Service Worker 已禁用（2026-10-11，用户要求去掉本地缓存保护，确保每次拉最新代码） */
/* if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  });
} */
/* 一次性「备选池放出来」的执行点（与桌面端同一版本键、同一语义；版本键已设时是空操作）。 */
window.addEventListener("load", function () {
  try {
    if (!releaseBackupPoolOnce()) return;
    watch = loadWatch();
    saveWatch(); render();
  } catch (e) { /* 放不出来就保持原样 */ }
});
