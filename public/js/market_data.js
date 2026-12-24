/* =============================================================================
 * market_data.js — 行情数据层（从 storage_dashboard.html 内联脚本拆出）
 *
 * 职责：把"取数据"和"画界面"分开。本文件只有取数与解析，不碰 DOM（唯一例外是
 *       loadTencent 用 <script> 注入做 JSONP 取腾讯行情，以及取到后调 render()）。
 *
 * 内容：
 *   · 实时行情：loadEastmoney（东财 push2 → 失败回退 /api/ulist）、parseDiff、loadTencent（腾讯 JSONP）
 *   · 分时/日级资金流：fetchFFlowKline  · 价格K线：fetchPxKline / parseEmPx / parseTencentMin / buildPctMap
 *   · 近30日走势：sparksFromBars（本地 daily_bars.js 缓存，零请求）、loadSparks、loadSparksApi
 *   · 美股5日走势：loadUSSpark
 *
 * 依赖（都在**先加载**的文件里；经典 script 共享同一个顶层作用域）：
 *   ui_core.js   ：fetchJson / emSecid
 *   presets.js   ：EM_FIELDS / EM_FLOW_KL
 *   daily_bars.js：DAILY_BARS
 *   内联段        ：state、visibleStocks()、curPreset()、allStocks()、chartCode、render()
 *                   —— 都是**运行时**才用到，脚本加载顺序不影响。
 *
 * 登记点（见 deploy.md）：HTML <script src> → sw.js SHELL → server.js STATIC_ALLOW
 *   → pack_deploy.js FRONTEND → test_dashboard.js FRONTEND_JS（第 5 处最隐蔽）。
 * 拆完务必：node test_dashboard.js + node test_split_modules.js <端口>
 * ==========================================================================*/
"use strict";

/* ========== 数据获取：行情+资金流 ========== */
async function loadEastmoney() {
  const secids = visibleStocks().map(s => emSecid(s.code)).join(",");
  const url = "https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&secids=" + secids +
              "&fields=" + EM_FIELDS + "&_=" + Date.now();
  try { return parseDiff(await fetchJson(url)); }
  catch (e) { return parseDiff(await fetchJson("/api/ulist?secids=" + secids)); }
}
/* ★ P3：**「这一轮行情从哪儿取」的唯一实现搬到了 `quote_source.js`**（桌面/手机共用，
 *   那边有完整来历）。本文件保持"取数与解析"这一层的既有语义不变。 */
function parseDiff(j){
  const diff = j && j.data && j.data.diff;
  if (!Array.isArray(diff)) throw new Error("数据为空");
  const map = {};
  diff.forEach(d => { if (d && d.f12) map[d.f12] = d; });
  return map;
}
function loadTencent() {
  return new Promise((resolve, reject) => {
    const codes = visibleStocks().map(s => pxPrefix(s.code) + s.code).join(",");
    const s = document.createElement("script");
    s.src = "https://qt.gtimg.cn/q=" + codes + "&_=" + Date.now();
    s.onload = () => {
      const map = {};
      visibleStocks().forEach(st => {
        const g = window["v_" + pxPrefix(st.code) + st.code];
        if (!g) return;
        const f = g.split("~");
        map[st.code] = {
          f2: parseFloat(f[3]), f3: parseFloat(f[32]), f4: parseFloat(f[31]),
          f6: parseFloat(f[37]) * 10000, f8: parseFloat(f[38]),
          f15: parseFloat(f[33]), f16: parseFloat(f[34]), f17: parseFloat(f[5]),
          f18: parseFloat(f[4]), f20: parseFloat(f[45]) * 1e8, f21: parseFloat(f[44]) * 1e8,
          f9: parseFloat(f[39]),   // 腾讯 PE
          f62: null, f184: null, f66: null, f72: null, f84: null
        };
      });
      resolve(map);
    };
    s.onerror = () => reject(new Error("腾讯接口加载失败"));
    document.head.appendChild(s);
  });
}

/* ========== 数据获取：分时/日级资金流 ========== */
async function fetchFFlowKline(code, klt) {
  const params = "lmt=0&secid=" + emSecid(code) + "&klt=" + klt + "&fields1=f1,f2,f3,f7&fields2=f51,f52,f53,f54,f55,f56,f57";
  // 分钟级(klt=1)走 push2，日级(klt=101)走 push2his（两者数据源不同，用错主机拿不到数据）
  let j = null;
  if (klt === 101) {
    const host101 = "https://push2his.eastmoney.com/api/qt/stock/fflow/kline/get";
    /* ★ 2026-12-20：/api/fflow 本机优先（academic 日级资金流），失败才回退东财直连，再失败走 /api/sflow。 */
    try { j = await fetchJson("/api/fflow?" + params); }
    catch (e) { try { j = await fetchJson(host101 + "?" + params); } catch (e2) { j = null; } }
    if (!j) {
      // 东财限流时的新浪日级资金流兜底（新→旧，取近30天并反转为旧→新）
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
  // 日级接口会返回年初至今全部交易日，按标签页语义截取最近 30 个
  if (klt === 101 && rows.length > 30) return rows.slice(-30);
  return rows;
}

/* ========== 数据获取：价格K线（供曲线叠加涨跌幅线） ========== */
function todayStr() {
  const d = new Date(), p = n => String(n).padStart(2, "0");
  return "" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate());
}
function pxKeyOf(t, isMin) { return isMin ? t.slice(11) : t; }
/* 市场前缀：北证（920xxx/8xxxxx/4xxxxx）必须用 bj，否则实时行情静默空白（原先一律 sz） */
function pxPrefix(code) { return String(code).startsWith("6") ? "sh" : /^([48]\d{5}|920)/.test(String(code)) ? "bj" : "sz"; }
function parseEmPx(j) {
  const k = j && j.data && j.data.klines;
  if (!Array.isArray(k) || !k.length) throw new Error("无价格K线");
  return k.map(line => { const f = line.split(","); return { t: f[0], close: parseFloat(f[2]) }; });
}
function parseTencentMin(j, code) {
  const node = j && j.data && j.data[pxPrefix(code) + code];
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
  if (klt === 1) {
    /* ★ 2026-12-20：本机 /api/txmin（分时→academic minute 或腾讯代理）与 /api/px（academic minute / 东财代理）优先；
     *   失败才回退东财/腾讯直连（原顺序保留为兜底；academic 启用后浏览器不再直连东财取图线）。 */
    const params = "secid=" + emSecid(code) + "&klt=1&fqt=1&beg=" + todayStr() + "&end=" + todayStr();
    try { return parseEmPx(await fetchJson("/api/px?" + params)); } catch (e) {}
    try { return parseTencentMin(await fetchJson("/api/txmin?code=" + code), code); } catch (e) {}
    try {
      return parseEmPx(await fetchJson("https://push2his.eastmoney.com/api/qt/stock/kline/get?" + params +
        "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61"));
    } catch (e) {}
    return parseTencentMin(await fetchJson("https://web.ifzq.gtimg.cn/appstock/app/minute/query?code=" + pxPrefix(code) + code), code);
  }
  /* 日级价格：本机 /api/px 优先（academic 启用时只有最近 30 个交易日，正好对应日级资金流图 30 日叠加窗口），失败回退东财直连。 */
  const params = "secid=" + emSecid(code) + "&klt=101&fqt=1&beg=" + new Date().getFullYear() + "0101&end=20500101";
  let j;
  try { j = await fetchJson("/api/px?" + params); }
  catch (e) {
    j = await fetchJson("https://push2his.eastmoney.com/api/qt/stock/kline/get?" + params +
      "&fields1=f1,f2,f3,f4,f5,f6&fields2=f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61");
  }
  return parseEmPx(j);
}
function buildPctMap(data, px, klt, isMin) {
  if (!px || !px.length) return null;
  const map = new Map();
  if (klt === 1) {
    // 分时：每分钟涨跌幅 = 该分钟收盘价 / 昨收 - 1
    const q = state.map[chartCode] || {};
    const prevClose = (q.f18 && q.f18 > 0) ? q.f18 : px[0].close;
    px.forEach(p => { const t = pxKeyOf(p.t, isMin); if (!map.has(t)) map.set(t, (p.close / prevClose - 1) * 100); });
  } else {
    // 日线：当日涨跌幅 = 当日收盘 / 上一交易日收盘 - 1
    px.forEach((p, i) => {
      const prev = i > 0 ? px[i - 1].close : null;
      if (prev && prev > 0) map.set(pxKeyOf(p.t, isMin), (p.close / prev - 1) * 100);
    });
  }
  return map;
}

/* ========== 数据获取：近30日K线（优先本地日线缓存 daily_bars.js → 秒开；缺失才回退 /api/kline） ==========
 * 本地缓存由 bars_fetch.js 收盘后生成：c=最近61日收盘 / v=最近21日成交量(手) / y0=年初首个交易日收盘 */
function sparksFromBars() {
  if (typeof DAILY_BARS === "undefined" || !DAILY_BARS) return null;
  const cp = curPreset();
  const need = (cp && cp.stocks) ? cp.stocks : allStocks();
  const out = {};
  let hit = 0;
  need.forEach(st => {
    const b = DAILY_BARS[st.code];
    if (b && Array.isArray(b.c) && b.c.length >= 20) {
      out[st.code] = { firstClose: b.y0, closes: b.c, vols: b.v || null, close60: null };
      hit++;
    }
  });
  if (!hit) return null;
  return { spark: out, hit: hit, total: need.length };
}
async function loadSparks() {
  // ① 优先本地日线缓存（零请求、秒出）
  const fromBars = sparksFromBars();
  if (fromBars) {
    state.spark = fromBars.spark;
    state.lastSparkTs = Date.now();
    state.sparkSrc = "bars";
    state.barsCoverage = fromBars.hit + "/" + fromBars.total;
    render();
    // 缓存里没有的标的（新股/新入池）再走一次 API 补齐，不阻塞首屏
    if (fromBars.hit < fromBars.total) loadSparksApi(true);
    return;
  }
  // ② 回退：实时抓（无缓存文件的旧部署 / 首次使用）
  await loadSparksApi(false);
}
async function loadSparksApi(silent) {
  const codes = visibleStocks().map(s => emSecid(s.code)).join(",");
  if (!codes) { if (!silent) { state.spark = {}; render(); } return; }
  try {
    const j = await fetchJson("/api/kline?secids=" + codes, 60000);
    const list = j && j.list;
    if (!Array.isArray(list)) throw new Error("kline 格式错误");
    let added = 0;
    list.forEach(d => {
      if (!d || !d.code) return;
      if (silent && state.spark[d.code]) return;    // 已有本地缓存的跳过
      state.spark[d.code] = { firstClose: d.firstClose, closes: d.closes, close60: d.close60 || null };
      added++;
    });
    state.lastSparkTs = Date.now();
    if (!state.sparkSrc) state.sparkSrc = "api";
    if (added || !silent) render();
  } catch (e) { /* 无本地服务或网络失败时，走势列显示 —（YTD 仍可用 f25） */ }
}
