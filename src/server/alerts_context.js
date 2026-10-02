/* =============================================================================
 * alerts_context.js — 告警**上下文**（把数据根里的几份产物拼成 `alerts_core.eval` 需要的形状）
 *
 * 为什么单列（★ 2026-10-02）：修两条真缺陷必然给 `alerts_server.js` 加行，而它是**长度棘轮热点**
 *   （基线 452，容差 5）——本仓纪律是"热点文件只许拆分、不许加长"，所以把"读盘 + 拼 ctx"这一整块
 *   （原 `buildContext` / `readPresets` / `readFuturesData`，≈100 行）搬到这里，宿主只留装配。
 *
 * 两条本轮修掉的缺陷**都住在这里**（判据与来历见各自行内注释）：
 *   ① 日线走 `FR.freshRequire` —— 裸 `require` 的模块缓存活整个进程，长驻服务里那份日线永远停在
 *      **进程启动那一刻** ⇒ MA20 与"放量"两条规则用旧 K 线判定（静默假报/漏报）。
 *      实测探针：`archive/dev-scripts/_alerts_stale_probe.js`。
 *   ② `scope` 口径 = **显式 `ALERT_SCOPE` > `memo.aacfg.scope`（用户「⚙ 预警设置」选的）> 内置默认**。
 *      原来那句 `{ scope: CFG.scope }` 把它一律盖成默认 "pos"：生产 memo 写着 watch、池子却只有 1 只。
 *
 * 注入面（`init(dir, opts)`）：`Stores`（`market_latest.json` / `memo.json` 的唯一读实现）与
 *   `POS_STORE`（持仓的唯一读实现）。**不许 require `alerts_server`**（会成环），`scope` 的兜底值
 *   由调用方通过 `defaultScope` 传进来。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const FR = require("../shared/fresh_require.js");

let DIR = "";
let Stores = null, POS_STORE = null, defaultScope = "pos";
function init(dir, opts) {
  const o = opts || {};
  if (dir) DIR = dir;
  if (o.stores) Stores = o.stores;
  if (o.positions) POS_STORE = o.positions;
  if (o.defaultScope) defaultScope = o.defaultScope;
  return module.exports;
}

function readPresets(dir) {
  try {
    const vm = require("vm");
    const sb = {}; vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(dir || DIR, "presets.js"), "utf8") + "; this.__R = PRESETS;", sb);
    return sb.__R;
  } catch (e) { return null; }
}

/* 期货看板配置（分组/默认清单/期货→A股联动表）。与 readPresets 同法读取，
 * 这样服务端不依赖前端是否加载过 futures_data.js。 */
function readFuturesData(dir) {
  try {
    const vm = require("vm");
    const sb = {}; vm.createContext(sb);
    vm.runInContext(fs.readFileSync(path.join(dir || DIR, "futures_data.js"), "utf8") +
      "; this.__R = { FUT_MAP: (typeof FUT_MAP!=='undefined'?FUT_MAP:null), FUT_DEFAULT: (typeof FUT_DEFAULT!=='undefined'?FUT_DEFAULT:null) };", sb);
    return sb.__R;
  } catch (e) { return null; }
}

/** 拼 ctx（同进程"先写后读"的那一份必须新鲜，见文件头 ①）。 */
function build(dir, opts) {
  const d = dir || DIR, o = opts || {};
  const cfgDefaultScope = o.defaultScope || defaultScope;
  const AAlerts = require("../core/alerts_core.js");
  const snap = Stores.read("market_latest.json", null).store;
  if (!snap || !snap.stocks) return { error: "market_latest.json 缺失" };
  /* ⚠ 读不出来（缺文件/语法坏）必须退回 null 当作"没有日线"（放量/MA20 跳过），**不许把整条告警链抛穿** */
  const barsFile = path.join(d, "daily_bars.js");
  let barsMod = null;
  try { barsMod = FR.freshRequire(barsFile); } catch (e) { barsMod = null; }
  const bars = barsMod ? barsMod.DAILY_BARS : null;
  const meta = barsMod ? barsMod.BARS_META : null;
  const presets = readPresets(d);
  if (!presets) return { error: "presets.js 解析失败" };

  const map = {};                       // code → {f2,f3,f5,f62}（与前端同构）
  Object.keys(snap.stocks).forEach(c => {
    const sd = snap.stocks[c];
    map[c] = { f2: sd.price, f3: sd.chg, f5: sd.vol, f62: sd.mainFlow };
  });
  const all = [];
  const seen = {};
  Object.keys(presets).forEach(k => (presets[k].stocks || []).forEach(s => { if (!seen[s.code]) { seen[s.code] = 1; all.push({ code: s.code, name: s.name, preset: k }); } }));

  /* 预警配置：优先用多端同步存下来的 aacfg（用户在前端调过的阈值），否则用引擎默认。
   * ★ 2026-10-02：`scope` 三档（显式环境变量 > 用户同步的配置 > 内置默认）—— 此前是 `{ scope: CFG.scope }`，
   *   把 memo 里用户选的 `scope`（以及任何 `ALERT_SCOPE=`）一律盖成内置 "pos"：实测生产
   *   `memo.aacfg.scope="watch"`（33 条链 968 个代码）却只扫到 **1** 只（= 那一条持仓），而「⚙ 预警设置」
   *   里选什么、`ALERT_SCOPE=all` 都**无效**（与文件头说明、`futCfg`/`pickCfg` 的环境变量优先口径自相矛盾）。 */
  const memo = Stores.read("memo.json", null).store;
  const fromMemo = memo && memo.accounts ? memo.accounts : {};
  let aacfg = null;
  Object.keys(fromMemo).forEach(u => { if (!aacfg && fromMemo[u] && fromMemo[u].aacfg) aacfg = fromMemo[u].aacfg; });
  const envScope = process.env.ALERT_SCOPE || "";
  const cfg = Object.assign({}, AAlerts.DEFAULT, aacfg || {}, { scope: envScope || (aacfg && aacfg.scope) || cfgDefaultScope });

  /* 自选：把所有账号的 watch 合并（服务端视角"你最关心的池子"） */
  const watchCodes = {};
  Object.keys(fromMemo).forEach(u => {
    const w = fromMemo[u] && fromMemo[u].watch;
    if (w && typeof w === "object") Object.keys(w).forEach(k => (w[k] || []).forEach(c => { watchCodes[c] = 1; }));
  });
  /* 持仓：全账号合并（服务端不知道你此刻在看哪个账号）。★ N302：走**唯一实现**读（只读、不写回），
   * 这样"形状不对/损坏"的口径与 `/api/positions` 完全一致，不再各读一份。 */
  const positions = [];
  const pr = POS_STORE.read();
  const posAccts = (pr.ok && pr.store && pr.store.accounts) || {};
  Object.keys(posAccts).forEach(u => (posAccts[u] || []).forEach(p => positions.push(p)));
  const mine = {}; Object.keys(watchCodes).forEach(c => { if (c) mine[c] = 1; }); positions.forEach(p => { if (p && p.code) mine[p.code] = 1; });   /* ★ N368：用户自己的池子 = 自选 ∪ 持仓（**与 `cfg.scope` 无关**）—— 只给 `alerts_side` 做展示层的点名，不参与任何判定 */

  let pool;
  if (cfg.scope === "all") pool = all;
  else if (cfg.scope === "pos") pool = positions.map(p => ({ code: p.code, name: p.name }));
  else {
    /* watch：自选优先；没同步过自选就退化为"持仓 + 默认自选" */
    const picked = all.filter(s => watchCodes[s.code]);
    const base = picked.length ? picked : all.filter(s => seen[s.code] && (s.preset === "storage" || (presets[s.preset] || {}).stocks.some(x => x.code === s.code && x.def)));
    pool = base.concat(positions.map(p => ({ code: p.code, name: p.name })));
    const uniq = {}, out = [];
    pool.forEach(s => { if (!uniq[s.code]) { uniq[s.code] = 1; out.push(s); } });
    pool = out;
  }
  return { AAlerts: AAlerts, map: map, bars: bars, meta: meta, positions: positions, cfg: cfg, pool: pool, mine: mine,
    /* ★ 2026-09-26：优先用**行情自带的交易日** `snap.date`（snapshot_core 按各票报价日期多数票定出），
     *   `snap.ts` 只是文件写入时间 —— 休市日照样刷新，用它会把休市日当成"今天"
     *   （消费者 `prevAvgVol` 已改走 `Signals.liveBarState`（唯一定义），这里是第二道口径）。 */
    today: String((snap.date || snap.ts) || "").slice(0, 10).replace(/-/g, ""), snapTs: snap.ts,
    snapDay: snap.date || null, snapDaySrc: snap.dateSrc || null };
}

module.exports = { init: init, build: build, readPresets: readPresets, readFuturesData: readFuturesData };
