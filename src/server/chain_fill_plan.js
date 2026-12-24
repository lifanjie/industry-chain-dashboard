/* =============================================================================
 * chain_fill_plan.js — 补链的**纯函数层**（准入 / 行业落点 / 待日线名单 / 过期 / 文档同步）
 *
 * 为什么单开（2026-11-11）：`chain_fill.js` 贴死长度棘轮（478 行基线 + 容差 5），而本轮要加
 *   「未映射行业自动建链 + T-1 补漏 + 次新待日线名单」三块逻辑 ⇒ 按本仓纪律**搬出纯函数、不加长热点文件**。
 *   `chain_fill.js` 继续 re-export `_pure`（`test_lhb` §7 的既有断言一条不改）。
 *
 * 这里**没有任何 IO 之外的东西**：除 `loadPending` 读一个小 JSON 外，其余都是「输入 → 输出」。
 *   - 准入 `codeVerdict`：★ 2026-11-11 补拒**可转债 / 基金 / ETF**（实测近 17 个交易日有 15 只转债上榜；
 *     它们此前只因为"行业不在 ind_map"才没进池 —— 一旦允许自动建链就会把它们当股票收进来）；
 *   - 落点 `resolvePlacement`：已映射 → 段缺失 → 自动链（`auto_<sha1>`）三级；
 *   - 待日线 `pendingDecide/pendingExempt`：次新股（日线不足 21 根）**立即入池**，但覆盖判据必须
 *     看得出「它是已知未就绪」而不是「数据丢了」——名单本身有上限、有到日期、有校验；
 *   - 端口 `syncDeploy`：只在文档本来就等于实测时才回写（原样搬自 `chain_fill.js`）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const IND = require("../core/ind_map.js");
const PC = require("../shared/presets_chain.js");
const TD = require("../shared/trading_days.js");

const MIN_BARS = 21;            /* 与 `bars_fetch` 的「< 21 根 ⇒ null」同一条口径（唯一判据在那边） */
const MAX_NEW_CHAINS = 10;      /* 单次最多新建几条自动链：异常放量（行业分类整体漂移）要人看 */
const PENDING_CAP = 40;         /* 待日线名单上限：超过就判负（提醒人看 IPO/取数是否异常） */
const PENDING_DAYS = 60;        /* 上市超过 60 个自然日仍取不到 21 根 ⇒ 不再是"次新"，按现状拒收 */
const PENDING_STALE = 15;       /* `until` 过期超过 15 天仍在名单里 ⇒ 判负（提醒补链没在跑） */

/* ---------------- 准入 ---------------- */
/** 代码能不能进池：6 位数字、非 B 股、非转债/基金/ETF、非退市（ST **允许** —— 池里本来就有） */
function codeVerdict(code, name) {
  const c = String(code || "");
  if (!/^\d{6}$/.test(c)) return { ok: false, why: "非 6 位代码" };
  if (/^(900|200)/.test(c)) return { ok: false, why: "B 股（不看板）" };
  /* ★ 2026-11-11：可转债（110/111/113/118/123/127/128…）与基金/ETF（15x/16x/18x/5xxxxx）不是股票。
   *   它们会出现在涨停/龙虎榜的原始行里（实测 17 个交易日 15 只转债），此前靠"行业查不到"被挡在门外；
   *   一旦允许自动建链，这个"巧合守卫"就没了 ⇒ 必须在这里显式拒。 */
  if (/^(1[1-8]\d{4}|5\d{5})$/.test(c)) return { ok: false, why: "非股票代码（可转债/基金/ETF）" };
  if (/退/.test(String(name || ""))) return { ok: false, why: "退市整理" };
  return { ok: true };
}

/* ---------------- 候选合并 ---------------- */
/** 候选合并：涨停优先（更强的异动信号），同一只票两类都上榜时在 note 里点名。
 *  `srcDay` = 这条候选**上榜的那一天**（T-1 补漏时与 `dataDay` 不同，note/过期都以它为准）。 */
function mergeCandidates(ztRows, lhbRows, zbRows) {
  const by = {};
  (ztRows || []).forEach(r => { by[r.code] = { code: r.code, name: r.name, src: "zt", board: r.board, zt: r, lhb: null, zb: null }; });
  (lhbRows || []).forEach(r => {
    const o = by[r.code];
    if (o) { o.lhb = r; if (r.name && !o.name) o.name = r.name; return; }
    by[r.code] = { code: r.code, name: r.name, src: "lhb", board: r.board, zt: null, lhb: r, zb: null };
  });
  (zbRows || []).forEach(r => {
    const o = by[r.code];
    if (o) { o.zb = r; return; }
    by[r.code] = { code: r.code, name: r.name, src: "zb", board: r.board, zt: null, lhb: null, zb: r };
  });
  return Object.keys(by).sort().map(k => by[k]);
}

/* ---------------- note ---------------- */
const yiOf = v => (v == null || !isFinite(v)) ? "—" : (v / 1e8).toFixed(2) + "亿";
const numOf = v => { const n = Number(v); return isFinite(n) ? n : null; };
/** 一条候选的 note（**只写有据可查的字段**：来自哪张榜、什么数值、哪个行业、哪一天） */
function noteOf(cand, ind, day, lhbDay) {
  const t = [];
  if (cand.zt) {
    const r = cand.zt;
    t.push((r.lbc > 1 ? r.lbc + "连板" : "涨停") + " · 封单" + yiOf(r.fund) + " · 成交" + yiOf(r.amount) + " · " + (r.pct > 0 ? "+" : "") + numOf(r.pct).toFixed(2) + "%");
  }
  if (cand.lhb) {
    const r = cand.lhb;
    t.push("龙虎榜净买" + yiOf(r.net) + (r.buy != null || r.sell != null ? "（买" + yiOf(r.buy) + "/卖" + yiOf(r.sell) + "）" : "") + " · 当日" + (r.pct > 0 ? "+" : "") + (numOf(r.pct) == null ? "—" : numOf(r.pct).toFixed(2)) + "%");
  }
  if (cand.zb && !cand.zt) {
    const r = cand.zb;
    t.push("炸板 · 成交" + yiOf(r.amount) + " · " + (r.pct > 0 ? "+" : "") + numOf(r.pct).toFixed(2) + "%" + (r.breakCnt ? " · 炸板" + r.breakCnt + "次" : ""));
  }
  t.push("东财行业 " + ind);
  const srcLabel = cand.src === "zb" ? " 炸板池" : (cand.src === "lhb" && lhbDay && lhbDay !== day ? " 龙虎榜" + lhbDay : "");
  return t.join(" · ") + "（自动补链 " + day + srcLabel + (cand.catchup ? " · 前一日补漏" : "") + "）";
}

/* ---------------- 行业 → 落点 ---------------- */
/** 已映射且段在 → chain；链在段不在 → segAdd（追加段）；否则 → newChain（自动链） */
function resolvePlacement(ind, P) {
  const r = IND.resolve(ind);
  if (r) {
    if (!P[r.chain]) return { kind: "newChain", key: PC.autoKey(ind), label: PC.autoLabel(ind) };
    if ((P[r.chain].segOrder || []).indexOf(r.seg) >= 0) return { kind: "chain", chain: r.chain, seg: r.seg };
    return { kind: "segAdd", chain: r.chain, seg: r.seg };
  }
  const key = PC.autoKey(ind);
  if (P[key]) {
    const segs = P[key].segOrder || [];
    if (segs.indexOf(ind) >= 0) return { kind: "chain", chain: key, seg: ind };
    return { kind: "segAdd", chain: key, seg: ind };
  }
  return { kind: "newChain", key: key, label: PC.autoLabel(ind) };
}

/** 一批候选 → 落点计划。`newChains` 超上限 ⇒ `error`（调用方拒写盘，绝不静默灌池） */
function planPlacements(cands, inds, P) {
  const items = [], newChains = {}, segAdds = {}, unmapped = [];
  let error = null;
  (cands || []).forEach(c => {
    if (error) return;
    const meta = (inds || {})[c.code];
    if (!meta || !meta.ind) { unmapped.push(c.code + " " + (c.name || "") + "（取不到东财行业）"); return; }
    const r = resolvePlacement(meta.ind, P);
    if (r.kind === "newChain") {
      if (!newChains[r.key]) {
        if (Object.keys(newChains).length >= MAX_NEW_CHAINS) {
          error = "本轮要新建 " + (Object.keys(newChains).length + 1) + " 条产业链 > 上限 " + MAX_NEW_CHAINS +
            "（行业分类疑似整体漂移 ⇒ 拒绝写盘，要人看）";
          return;
        }
        newChains[r.key] = { key: r.key, industry: meta.ind, label: r.label, seg: meta.ind };
      }
      items.push({ cand: c, chain: r.key, seg: meta.ind, kind: "newChain", ind: meta.ind });
      return;
    }
    if (r.kind === "segAdd") segAdds[r.chain + "\u0000" + r.seg] = { chain: r.chain, seg: r.seg };
    items.push({ cand: c, chain: r.chain, seg: r.seg, kind: r.kind, ind: meta.ind });
  });
  return { items: items, newChains: newChains, segAdds: Object.keys(segAdds).map(k => segAdds[k]), unmapped: unmapped, error: error };
}

/* ---------------- 待日线（次新）名单 ---------------- */
/** 用交易日历数「上市至今有几个交易日」；日历读不到 ⇒ null（判不了，不许当成 0） */
function tradingDaysSince(list, today, dates) {
  const ds = dates || [];
  const l = String(list || ""), t = String(today || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(l) || !/^\d{4}-\d{2}-\d{2}$/.test(t)) return null;
  if (l > t) return null;
  return ds.filter(d => d >= l && d <= t).length;
}

/** 次新股判定：日线 <21 根（由调用方的 `fetchOne === null` 证明）+ 上市未超过 60 个自然日 ⇒ 收进"待日线"名单 */
function pendingDecide(x, now, opts) {
  const o = opts || {};
  const list = String((x && x.list) || "");
  const ld = Date.parse(list + "T12:00:00");
  const at = (now instanceof Date) ? now : Date.now();
  if (!isFinite(ld)) return { pending: false, why: "取不到上市日" };
  const days = Math.round((at - ld) / 86400000);
  if (days < 0) return { pending: false, why: "上市日不在过去" };
  if (days > PENDING_DAYS) return { pending: false, why: "上市已 " + days + " 天（非次新：停牌/数据源无日线）" };
  const today = o.today || (new Date(at).getFullYear() + "-" + String(new Date(at).getMonth() + 1).padStart(2, "0") + "-" + String(new Date(at).getDate()).padStart(2, "0"));
  const dates = o.dates || TD.dates(o.root);
  const seen = tradingDaysSince(list, today, dates);
  if (seen != null && seen >= MIN_BARS) return { pending: false, why: "交易日历显示已满 " + MIN_BARS + " 个交易日（仍取不到日线 ⇒ 不是次新问题）" };
  /* `until` = 还差几天够 21 根：从今天起往后数（日历对**未来**用星期+节假日外推，判不了就 null） */
  const need = Math.max(1, MIN_BARS - (seen == null ? 0 : seen));
  let d = new Date(at), until = null, ok = true;
  for (let i = 0; i < need; i++) {
    let n = null;
    try { n = (o.nextOpen || (x => TD.nextOpen(x, o.root)))(d); } catch (e) { n = null; }
    if (!n) {
      /* 官方日历只到年末时不能把“预计”写成 null（会让有效次新被覆盖门误判违例）；工作日外推，仅作预计日。 */
      const f = new Date(d); do { f.setDate(f.getDate() + 1); } while (f.getDay() === 0 || f.getDay() === 6);
      n = f.getFullYear() + "-" + String(f.getMonth() + 1).padStart(2, "0") + "-" + String(f.getDate()).padStart(2, "0");
    }
    d = new Date(n + "T12:00:00"); until = n;
  }
  return { pending: true, list: list, days: days, tradingDays: seen, until: ok ? until : null };
}

/** 待日线名单的**校验 + 豁免计数**（唯一实现：`test_dashboard` 的覆盖判据与 `pool_guard` 都用它）。
 *  返回 `{n, pending, bad}`：`n` = 扣掉名单后仍缺的只数；`bad` 非空 ⇒ 判负（名单本身可疑）。 */
function pendingExempt(poolCodes, miss, pendingMap, now) {
  /* 第三个参数可以是**名单对象**、也可以是**数据目录**（读 `<dir>/pool_pending.json`）；都不给就按默认数据根读。
   * ⚠ 早期版本直接调用（`pendingExempt(CODES, miss)`）时拿到空名单 ⇒ 9 只待日线里只免 0 只 ⇒ 假红；
   *   现在"不给就自己读"，与 `pool_guard` 走同一份文件。 */
  let map = {};
  try {
    if (typeof pendingMap === "string") map = loadPending(pendingMap).pending || {};
    else if (pendingMap && typeof pendingMap === "object") map = pendingMap;
    else map = loadPending(require("../../data_root.js").DATA).pending || {};
  } catch (e) { map = {}; }
  const pool = new Set(poolCodes || []);
  const at = (now instanceof Date) ? now.getTime() : Date.now();
  const keys = Object.keys(map);
  const bad = [];
  if (keys.length > PENDING_CAP) bad.push("待日线 " + keys.length + " 只 > 上限 " + PENDING_CAP);
  keys.forEach(code => {
    const e = map[code] || {};
    if (!pool.has(code)) { bad.push(code + " 已不在股票池"); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(e.list || ""))) { bad.push(code + " 上市日缺失/格式错"); return; }
    if (!(Number(e.days) >= 0)) { bad.push(code + " 缺 days（证据不足）"); return; }
    if (Number(e.days) > PENDING_DAYS) bad.push(code + " 上市已 " + e.days + " 天（不该在名单里）");
    const u = Date.parse(String(e.until || "") + "T12:00:00");
    if (!isFinite(u)) bad.push(code + " 缺 until（预计进池日）");
    else if (at - u > PENDING_STALE * 86400000) bad.push(code + " 的 until " + e.until + " 已过 " + PENDING_STALE + " 天（补链没在跑？）");
  });
  const m = new Set(miss || []);
  const exempted = keys.filter(c => m.has(c));
  return { n: (miss || []).length - exempted.length, pending: exempted.length, bad: bad };
}

const PENDING_FILE = "pool_pending.json";
/** 读待日线名单；文件不存在 ⇒ 空名单（**不是错误**：还没跑过新补链的机器就是这个状态） */
function loadPending(dir) {
  const p = path.join(dir, PENDING_FILE);
  let j;
  try { j = JSON.parse(fs.readFileSync(p, "utf8")); } catch (e) { return { pending: {}, at: null, ok: true, missing: true }; }
  if (!j || typeof j !== "object" || !j.pending || typeof j.pending !== "object") {
    return { pending: {}, at: null, ok: false, why: "pool_pending.json 形状不对（应是 {pending:{code:{…}}}）" };
  }
  return { pending: j.pending, at: j.at || null, ok: true, missing: false };
}

/* ---------------- 过期 / 空自动链 ---------------- */
/** 扫盘上文本：本工具写过的那一行（判据 = `auto:"chainfill"` **且** 有 `added:"YYYY-MM-DD"`） */
function scanAuto(raw) {
  const out = [];
  const re = /\{name:"((?:[^"\\]|\\.)*)", code:"(\d{6})", seg:"((?:[^"\\]|\\.)*)", note:"((?:[^"\\]|\\.)*)"[^}]*?\bauto:"chainfill"[^}]*?\badded:"(\d{4}-\d{2}-\d{2})"[^}]*?\}/g;
  let m;
  while ((m = re.exec(raw))) {
    const at = m.index;
    const lineStart = raw.lastIndexOf("\n", at) + 1;
    let lineEnd = raw.indexOf("\n", at);
    if (lineEnd < 0) lineEnd = raw.length;
    out.push({ code: m[2], seg: m[3], note: m[4], added: m[5], line: raw.slice(lineStart, lineEnd), s: lineStart, e: lineEnd });
  }
  return out;
}
/** 过期判据：`added` 早于「交易日历倒数第 KEEP_DAYS 个交易日」⇒ 该走（判不了返回 null = 一个都不删） */
function cutoffOf(dates, keepDays) {
  if (!dates || !dates.length) return null;
  const i = Math.max(0, dates.length - (keepDays || 30));
  return dates[i] || null;
}
/** 全部条目都是本工具加的、且都到了过期日 ⇒ 这条自动链该整条删掉（否则 segOrder 空段会红） */
function emptyAutoChains(P, expiredCodes, againCodes) {
  /* `expiredCodes` 既可能是 Set 也可能是对象（调用方口径不同）；两种都认，别让"永不为真"静默退化成"永不删空链" */
  const gone = (x, c) => !!x && (typeof x.has === "function" ? x.has(c) : !!x[c]);
  return Object.keys(P || {}).filter(k => {
    if (!PC.isAutoKey(k)) return false;
    const st = (P[k] && P[k].stocks) || [];
    return st.length > 0 && st.every(s => s && s.auto === "chainfill" && gone(expiredCodes, s.code) && !(againCodes || {})[s.code]);
  });
}

/* ---------------- deploy.md 同步 ---------------- */
const DEPLOY_RE = /(\d+)(\s*套\s*\/\s*)(\d+)(\s*条记录\s*\/\s*)(\d+)(\s*只唯一标的)/;
function syncDeploy(docText, beforeC, afterC) {
  const m = DEPLOY_RE.exec(docText);
  if (!m) return { ok: false, why: "deploy.md 里没找到「N 套 / N 条记录 / N 只唯一标的」那一段" };
  if ((docText.match(new RegExp(DEPLOY_RE.source, "g")) || []).length !== 1) return { ok: false, why: "那一段出现不止一次，不敢猜" };
  const now = [+m[1], +m[3], +m[5]];
  if (now[0] !== beforeC.chains || now[1] !== beforeC.entries || now[2] !== beforeC.unique) {
    return { ok: false, why: "文档里的 " + now.join("/") + " 与实测（补链前）" + [beforeC.chains, beforeC.entries, beforeC.unique].join("/") + " 不一致 ⇒ 不动它（本来就漂着，请人改）" };
  }
  const next = docText.slice(0, m.index) + afterC.chains + m[2] + afterC.entries + m[4] + afterC.unique + m[6] + docText.slice(m.index + m[0].length);
  return { ok: true, text: next, was: now, now: [afterC.chains, afterC.entries, afterC.unique] };
}

module.exports = {
  MIN_BARS: MIN_BARS, MAX_NEW_CHAINS: MAX_NEW_CHAINS, PENDING_CAP: PENDING_CAP,
  PENDING_DAYS: PENDING_DAYS, PENDING_STALE: PENDING_STALE, PENDING_FILE: PENDING_FILE,
  codeVerdict: codeVerdict, mergeCandidates: mergeCandidates, noteOf: noteOf,
  resolvePlacement: resolvePlacement, planPlacements: planPlacements,
  tradingDaysSince: tradingDaysSince, pendingDecide: pendingDecide, pendingExempt: pendingExempt, loadPending: loadPending,
  scanAuto: scanAuto, cutoffOf: cutoffOf, emptyAutoChains: emptyAutoChains,
  syncDeploy: syncDeploy, DEPLOY_RE: DEPLOY_RE,
  _pure: { codeVerdict: codeVerdict, mergeCandidates: mergeCandidates, noteOf: noteOf, scanAuto: scanAuto,
    cutoffOf: cutoffOf, syncDeploy: syncDeploy, DEPLOY_RE: DEPLOY_RE, resolvePlacement: resolvePlacement,
    planPlacements: planPlacements, pendingDecide: pendingDecide, pendingExempt: pendingExempt, emptyAutoChains: emptyAutoChains }
};
