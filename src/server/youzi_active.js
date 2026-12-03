/* =============================================================================
 * youzi_active.js — 「高频活跃席位」的挖掘与标签（★ 2026-12-03，免费补充）
 *
 * 为什么要有它：公开的游资名单是**冻结快照**（2026-06-24），新面孔进不来；接口直出的「是不是游资」
 *   是机构版专属（¥199/月）。但我们自己的 `data/lhb/seats/` 每天都在攒席位明细（实测 13 个交易日
 *   1482 个席位），足以挖出**行为层面**的「高频活跃席位」。
 *
 * ⚠ 口径红线：**不指认游资**。标签是 `cats:["active"] · conf:"C" · tag:"高频活跃"`，只证明
 *   「这些天它反复大额上榜」，不证明身份；面板只放**低置信区**、不进 A/B 排序。
 *
 * 规则（可配置，默认实测值）：
 *   · 窗口 = 最近 20 个交易日的席位档；`days ≥ 5` 且 `net ≥ 1 亿`；
 *   · 剔除 `股通专用 / 机构专用 / 总部 / 分公司 / 中小投资者 / 证券自营 / 资产管理`（实测这类会霸榜：
 *     深股通 13 天/118 亿、沪股通 20 亿，混进来会把"游资"栏变成北向榜）；
 *   · 已在公开名单（A/B/C）的席位不重复收（名单优先）。
 *
 * 判据：node test/test_lhb_youzi.js（临时目录 + 假席位档，零网络）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const LHB_SEATS = require("../fetch/lhb_seats.js");
const YS = require("../shared/youzi_seats.js");
const YSC = require("../shared/youzi_seats_c.js");

const EXCLUDE = /(股通专用|机构专用|总部|分公司$|中小投资者|证券自营|资产管理)/;
const RULE = { days: 20, minDays: 5, minNet: 1e8 };
const TTL_MS = 60 * 60 * 1000;
let _map = null, _at = 0, _day = null;

const num = v => { const n = Number(v); return isFinite(n) ? n : 0; };
const keyOf = n => LHB_SEATS._pure.normName(n);
const fileOf = (dir, day) => path.join(dir, "youzi", "active_" + String(day || "").replace(/-/g, "") + ".json");
const todayYmd = () => { const d = new Date(); return d.getFullYear() + "-" + ("0" + (d.getMonth() + 1)).slice(-2) + "-" + ("0" + d.getDate()).slice(-2); };

/** 公开名单里的全名集合（A/B + C 都算"已覆盖"）。 */
function knownSet() {
  const s = new Set();
  Object.keys((YS && YS.seats) || {}).forEach(n => s.add(keyOf(n)));
  Object.keys((YSC && YSC.seats) || {}).forEach(n => s.add(keyOf(n)));
  return s;
}

/** 挖一天窗口：返回 {ok, day, rule, seats, n, why}。纯读盘，无网络。 */
function mine(dir, opts) {
  const o = opts || {};
  const days = o.days || RULE.days, minDays = o.minDays || RULE.minDays, minNet = o.minNet || RULE.minNet;
  const sdir = path.join(dir, "lhb", "seats");
  let files = [];
  try { files = fs.readdirSync(sdir).filter(f => /^\d{8}\.json$/.test(f)).sort().slice(-days); } catch (e) { return { ok: false, why: "席位档目录读不到：" + e.message, seats: {}, n: 0 }; }
  if (files.length < 3) return { ok: false, why: "席位档不足（" + files.length + " 天 < 3）⇒ 不挖，不猜", seats: {}, n: 0 };
  const agg = {};
  files.forEach(f => {
    let j = null;
    try { j = JSON.parse(fs.readFileSync(path.join(sdir, f), "utf8")); } catch (e) { return; }
    const day = j && j.day, k2 = day || f.slice(0, 8);
    ["buy", "sell"].forEach(side => (j[side] || []).forEach(r => {
      if (!r || !r.name) return;
      const k = keyOf(r.name), e = agg[k] || (agg[k] = { name: r.name, days: {}, buy: 0, sell: 0, stocks: {}, last: "" });
      e.days[k2] = 1; e.buy += num(r.buy); e.sell += num(r.sell);
      if (r.stock) e.stocks[String(r.stock)] = 1;
      if (k2 > e.last) e.last = k2;
    }));
  });
  const known = knownSet(), out = {};
  Object.keys(agg).forEach(k => {
    const e = agg[k], d = Object.keys(e.days).length, net = e.buy - e.sell;
    if (d < minDays || net < minNet) return;
    if (EXCLUDE.test(e.name) || known.has(k)) return;
    out[k] = { name: e.name, days: d, buy: e.buy, sell: e.sell, net: net, stocks: Object.keys(e.stocks).length, last: e.last };
  });
  return { ok: true, day: todayYmd(), window: files.length, rule: { days: days, minDays: minDays, minNet: minNet }, seats: out, n: Object.keys(out).length };
}

/** 原子写档（`data/youzi/active_YYYYMMDD.json`）。 */
function write(dir, out) {
  const p = fileOf(dir, out.day || todayYmd()), tmp = p + ".tmp";
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify({ day: out.day, generatedAt: new Date().toISOString(), rule: out.rule, window: out.window, n: out.n, seats: out.seats }));
  fs.renameSync(tmp, p);
  _map = out.seats; _at = Date.now(); _day = out.day;
  return p;
}

/** 读最新一份档（没有 ⇒ {}，不抛）。 */
function load(dir) {
  try {
    const d = path.join(dir, "youzi");
    const f = fs.readdirSync(d).filter(x => /^active_\d{8}\.json$/.test(x)).sort().pop();
    if (!f) return {};
    const j = JSON.parse(fs.readFileSync(path.join(d, f), "utf8"));
    return (j && j.seats) || {};
  } catch (e) { return {}; }
}

/** 惰性刷新：档不是今天的就挖一次（失败不抛；供 `/api/lhb` 挂钩）。 */
function ensureFresh(dir, opts) {
  const t = todayYmd();
  if (_map && _day === t && (Date.now() - _at) < TTL_MS) return { ok: true, cached: true, n: Object.keys(_map).length };
  const p = fileOf(dir, t);
  if (fs.existsSync(p)) { try { const j = JSON.parse(fs.readFileSync(p, "utf8")); _map = (j && j.seats) || {}; _at = Date.now(); _day = t; return { ok: true, cached: true, n: Object.keys(_map).length }; } catch (e) { /* 坏档 ⇒ 重挖 */ } }
  const m = mine(dir, opts);
  if (!m.ok) return m;
  write(dir, m);
  return { ok: true, wrote: true, n: m.n };
}

/** 未在公开名单的席位 → 「高频活跃」标签（C-低，不指认游资）。命中才返回对象。 */
function tagOf(name, dir) {
  const map = _map || load(dir || require("../../data_root.js").DATA);
  const hit = map[keyOf(name)];
  return hit ? { cats: ["active"], alias: null, conf: "C", tag: "高频活跃", version: "active", days: hit.days, net: hit.net, stocks: hit.stocks } : null;
}

/* ---------- CLI ---------- */
if (require.main === module) {
  const KNOWN = ["--days", "--min-days", "--min-net", "--write", "--json", "--list", "--help", "-h"];
  const g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/youzi_active.js [--days=20] [--min-days=5] [--min-net=1e8] [--write] [--json] [--list]");
  if (g.exit !== null) process.exit(g.exit);
  const args = process.argv.slice(2), opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
  const DATA = require("../../data_root.js").DATA;
  const out = mine(DATA, { days: parseInt(opt("days", String(RULE.days)), 10) || RULE.days, minDays: parseInt(opt("min-days", String(RULE.minDays)), 10) || RULE.minDays, minNet: Number(opt("min-net", String(RULE.minNet))) || RULE.minNet });
  if (!out.ok) { console.error("✗ " + out.why); process.exit(1); }
  if (args.indexOf("--write") >= 0) console.log("✓ 已写 " + write(DATA, out) + "（" + out.n + " 席 / 窗口 " + out.window + " 天）");
  if (args.indexOf("--json") >= 0) console.log(JSON.stringify({ day: out.day, n: out.n, window: out.window, rule: out.rule, top: Object.values(out.seats).sort((a, b) => b.net - a.net).slice(0, 10) }, null, 1));
  else if (args.indexOf("--list") >= 0) Object.values(out.seats).sort((a, b) => b.net - a.net).forEach(s => console.log("  " + s.name + " · " + s.days + " 天 · 净买 " + (s.net / 1e8).toFixed(2) + " 亿 · " + s.stocks + " 只"));
}

module.exports = { mine, write, load, ensureFresh, tagOf, knownSet, fileOf, EXCLUDE, RULE, _reset: () => { _map = null; _at = 0; _day = null; } };
