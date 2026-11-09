#!/usr/bin/env node
/* =============================================================================
 * chain_fill.js — 「当日涨停板 / 龙虎榜里**不在任何产业链**的票」自动补进产业链（2026-11-06 用户点名）
 *
 * 用户指令（原话）：
 *   ① 「把涨停板和龙虎榜没有加入产业链的股票加入产业链，避免有缺失」；
 *   ② 「每天更新涨停板和龙虎榜的时候都要把缺失的股票加入产业链」。
 *   追问拍板：**保留 30 个交易日、自动过期**（只删本工具加的，手工条目永不删）· 新条目进 **备选池 `def:false`**。
 *
 * 为什么是这样（而不是再建一条「监控池」）：2026-11-06 用户已拍板删掉两条非产业链池
 *   （`limitup` / `monitor`）并按**东财行业**并入当时的 37 条链（`tools/presets_merge.js`）。本条只是把
 *   那次「一次性并入」变成**每天自动跑一次**，落点规则仍然是同一张表 `src/core/ind_map.js`。
 *
 * 三条纪律：
 *   ① **不编行业**：行业取东财 `f100`（`push2/ulist`），链/环节取 `ind_map.js` 的显式表；
 *      取不到行业或表里没有 ⇒ 这一只**跳过并点名**，绝不猜（`unmapped` / `noInd` 会印出来）。
 *   ② **可逆 + 幂等**：只做两种文本手术（追加整行 / 删除整行）；写前备份到 `backups/`；
 *      已在**任何**链里的代码一律跳过；同日重跑结果相同（有 `chain_fill.json` 的日内守卫）。
 *   ③ **写完自证**：重新 parse 一遍，逐条验「新条目在目标链、旧条目已消失、唯一数恰好 +N−M、
 *      seg 都在 segOrder、链内无重复、SEG_TIER 覆盖」——任一不过 ⇒ **不写盘**。
 *   ④ **一天一次的口径是「收盘后跑过一次」**（状态里的 `closeDay`），不是「今天跑过」（`doneOn`）：
 *      凌晨/盘中的修复跑（含 `--force`）**不许**把当天 15:05 那次挡掉 —— 2026-11-06 实测踩过：
 *      凌晨 03:40 修数据时跑过一次 ⇒ `doneOn=今天` ⇒ **当天收盘跑被自己挡掉**，当天的涨停板一只都没进池。
 *
 * 落点（时间上的取舍，写在这里免得以后当 bug 查）：
 *   · 收盘链**第一步**（`close_chain.js` 的 `chainfill`）：只有排在 `character`/`bars` 之前，
 *     当天补进来的新代码才会被同一条链的日线/股性/筹码/选股覆盖 ⇒ `test_dashboard` 的
 *     「产物覆盖全池（缺 ≤2）」才不会红。
 *   · 因此它看到的是：**今天的涨停池**（15:00 定盘后即为最终值）+ **最近一个已发布的龙虎榜**
 *     （龙虎榜 18:00 左右才发布 ⇒ 15:05 那次用的是上一交易日，`lhbDay` 会如实点名）。
 *     今天的龙虎榜由**明天**那次补上 —— 数据不丢，只滞后一天。
 *
 * 用法：
 *   node src/server/chain_fill.js                # dry-run：打印将要补/过期/刷新的条目
 *   node src/server/chain_fill.js --apply        # 真写 data/presets.js（先备份）
 *   node src/server/chain_fill.js --json         # 机器面（dry-run 与 --apply 都可用）
 *   node src/server/chain_fill.js --day=2026-11-05   # 指定数据日（补跑用）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), https = require("https");
const ROOT = path.join(__dirname, "../..");
const { DATA } = require("../../data_root.js");
const PE = require("../shared/presets_edit.js");
const IND = require("../core/ind_map.js");
const TD = require("../shared/trading_days.js");
const LHB = require("../fetch/lhb_live.js");
const BARSF = require("../fetch/bars_fetch.js");   /* 单只取日线（判「新股历史够不够 21 根」）—— 同一份实现，不另抄 */

const KEEP_DAYS = 30;          /* 自动补链条目保留的**交易日**数（用户 2026-11-06 拍板） */
const MAX_ADD = 150;           /* 单次上限：超过就**拒绝写盘**（异常放量要人看，不许静默灌池） */
const MARK = "chainfill";      /* `auto:"chainfill"` —— 只删带这个标记的条目（手工条目永不删） */
const STATE_FILE = "chain_fill.json";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";

const pad2 = n => String(n).padStart(2, "0");
const ymdDash = d => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
const yi = v => (v == null || !isFinite(v)) ? "—" : (v / 1e8).toFixed(2) + "亿";
const num = v => { const n = Number(v); return isFinite(n) ? n : null; };

function getJson(url) {
  return new Promise((res, rej) => {
    const r = https.get(url, { headers: { "User-Agent": UA, Referer: "https://quote.eastmoney.com/" }, timeout: 20000 }, x => {
      let d = ""; x.setEncoding("utf8"); x.on("data", c => d += c);
      x.on("end", () => {
        if (x.statusCode !== 200) return rej(new Error("HTTP " + x.statusCode));
        try { res(JSON.parse(d)); } catch (e) { rej(new Error("JSON 解析失败（" + d.length + " 字节）")); }
      });
    });
    r.on("error", rej); r.on("timeout", () => { r.destroy(); rej(new Error("timeout")); });
  });
}

/* ---------------- 取数 ---------------- */
/** 涨停池：从 `from` 往前找**第一个有行**的交易日（周末/节假日自然跳过；不回退到"空池=没涨停"）
 *  ⚠ 必须信**响应里的 `qdate`**（`parsePool` 的 `day`），不能信"我问的是今天"：
 *    实测 2026-11-06 03:15 问 `date=20261106`，上游照样回 **11-05** 的 84 行（盘前没有今天的池）——
 *    只看 `rows.length` 就会把上一交易日的数据标成今天（那正是本仓最忌讳的"静默错标）。 */
async function findZtDay(from, back) {
  const d = new Date(from.getTime());
  for (let i = 0; i < (back || 8); i++) {
    const day = ymdDash(d);
    try {
      const p = await LHB._fetch.fetchPool(day, "zt");
      const q = String(p.day || "").replace(/\D/g, "");
      if (p.rows.length && q.length === 8 && q.slice(0, 4) + "-" + q.slice(4, 6) + "-" + q.slice(6, 8) !== day) {
        return { day: q.slice(0, 4) + "-" + q.slice(4, 6) + "-" + q.slice(6, 8), rows: p.rows, tried: i + 1, realigned: day };
      }
      if (p.rows.length) return { day: day, rows: p.rows, tried: i + 1 };
    } catch (e) { /* 换前一天 */ }
    d.setDate(d.getDate() - 1);
  }
  return { day: null, rows: [], tried: back || 8 };
}
/** 龙虎榜：从 `day` 往前找最近一个**已发布**的交易日（最多回溯 6 天，与 `lhb_live` 同口径） */
async function findLhbDay(day, back) {
  const d = new Date(day + "T00:00:00");
  for (let i = 0; i < (back || 6); i++) {
    const x = ymdDash(d);
    try {
      const r = await LHB._fetch.fetchLhb(x);
      if (r.rows.length) return { day: x, rows: r.rows, tried: i + 1 };
    } catch (e) { /* 换前一天 */ }
    d.setDate(d.getDate() - 1);
  }
  return { day: null, rows: [], tried: back || 6 };
}
/** 批量取东财行业 `f100`（`ulist.np`，一次 300 只实测可通；取不到的 code 不进返回） */
async function fetchInd(codes) {
  const out = {};
  for (let i = 0; i < codes.length; i += 200) {
    const chunk = codes.slice(i, i + 200);
    const ids = chunk.map(c => (/^6/.test(c) ? "1." : "0.") + c).join(",");
    const j = await getJson("https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f12,f14,f100,f20&secids=" + ids);
    ((j.data || {}).diff || []).forEach(x => { out[String(x.f12)] = { ind: String(x.f100 || ""), name: String(x.f14 || ""), mc: num(x.f20) }; });
  }
  return out;
}

/* ---------------- 纯函数（夹具可测） ---------------- */
/** 代码能不能进池：6 位数字、非 B 股、非退市（ST **允许** —— 池里本来就有） */
function codeVerdict(code, name) {
  const c = String(code || "");
  if (!/^\d{6}$/.test(c)) return { ok: false, why: "非 6 位代码" };
  if (/^900|^200/.test(c)) return { ok: false, why: "B 股（不看板）" };
  if (/退/.test(String(name || ""))) return { ok: false, why: "退市整理" };
  return { ok: true };
}
/** 候选合并：涨停优先（更强的异动信号），同一只票两类都上榜时在 note 里点名 */
function mergeCandidates(ztRows, lhbRows, zbRows) {
  const by = {};
  (ztRows || []).forEach(r => { by[r.code] = { code: r.code, name: r.name, src: "zt", board: r.board, zt: r, lhb: null, zb: null }; });
  (lhbRows || []).forEach(r => {
    const o = by[r.code];
    if (o) { o.lhb = r; if (r.name && !o.name) o.name = r.name; return; }
    by[r.code] = { code: r.code, name: r.name, src: "lhb", board: r.board, zt: null, lhb: r, zb: null };
  });
  /* ★ 2026-11-08：炸板池独有的票也纳入补链（涨停优先 > 龙虎榜 > 炸板） */
  (zbRows || []).forEach(r => {
    const o = by[r.code];
    if (o) { o.zb = r; return; }
    by[r.code] = { code: r.code, name: r.name, src: "zb", board: r.board, zt: null, lhb: null, zb: r };
  });
  return Object.keys(by).sort().map(k => by[k]);
}
/** 一条候选的 note（**只写有据可查的字段**：来自哪张榜、什么数值、哪个行业、哪一天） */
function noteOf(cand, ind, day, lhbDay) {
  const t = [];
  if (cand.zt) {
    const r = cand.zt;
    t.push((r.lbc > 1 ? r.lbc + "连板" : "涨停") + " · 封单" + yi(r.fund) + " · 成交" + yi(r.amount) + " · " + (r.pct > 0 ? "+" : "") + num(r.pct).toFixed(2) + "%");
  }
  if (cand.lhb) {
    const r = cand.lhb;
    t.push("龙虎榜净买" + yi(r.net) + (r.buy != null || r.sell != null ? "（买" + yi(r.buy) + "/卖" + yi(r.sell) + "）" : "") + " · 当日" + (r.pct > 0 ? "+" : "") + (num(r.pct) == null ? "—" : num(r.pct).toFixed(2)) + "%");
  }
  if (cand.zb && !cand.zt) {
    const r = cand.zb;
    t.push("炸板 · 成交" + yi(r.amount) + " · " + (r.pct > 0 ? "+" : "") + num(r.pct).toFixed(2) + "%" + (r.breakCnt ? " · 炸板" + r.breakCnt + "次" : ""));
  }
  t.push("东财行业 " + ind);
  const srcLabel = cand.src === "zb" ? " 炸板池" : (cand.src === "lhb" && lhbDay && lhbDay !== day ? " 龙虎榜" + lhbDay : "");
  return t.join(" · ") + "（自动补链 " + day + srcLabel + "）";
}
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
  const i = Math.max(0, dates.length - (keepDays || KEEP_DAYS));
  return dates[i] || null;
}

/* ---------------- 主流程 ---------------- */
function statePath(dir) { return path.join(dir, STATE_FILE); }
function readState(dir) { try { return JSON.parse(fs.readFileSync(statePath(dir), "utf8")); } catch (e) { return null; } }
/** `daily_bars.js` 里已有的代码（判「这只票的日线取不取得到」的本地快照）。
 *  读不到 ⇒ `null`（**判不了**：这时不拿"不在名单里"当成"没数据"）。 */
function readBarsKeys(dir) {
  try {
    const sb = {}; require("vm").createContext(sb);
    require("vm").runInContext(fs.readFileSync(path.join(dir, "daily_bars.js"), "utf8") + "\n; this.__B = DAILY_BARS;", sb);
    return new Set(Object.keys(sb.__B || {}));
  } catch (e) { return null; }
}
/** 这只票**日线管道看得到吗**：在 daily_bars 里 ⇒ true；不在 ⇒ 实取一次（≥21 根才算看得到）。
 *  ⚠ 判据与 `bars_fetch.fetchOne` 完全同一份 —— 新股只有十几根时 bars_fetch 会判失败、
 *  产物里就没有它，覆盖率判据（缺 ≤2）必红 ⇒ 补链**不能把它收进来**（2026-11-06 实测 4 只）。 */
async function barsUsable(code, barsKeys) {
  if (!barsKeys) return null;
  if (barsKeys.has(code)) return true;
  try {
    const got = await BARSF.fetchOne(code);
    return !!(got && got.rows && got.rows.length >= 21);
  } catch (e) { return null; }
}

function deployPath() { return path.join(ROOT, "docs", "deploy.md"); }
const DEPLOY_RE = /(\d+)(\s*套\s*\/\s*)(\d+)(\s*条记录\s*\/\s*)(\d+)(\s*只唯一标的)/;
/** 把 deploy.md 里那三个「可核数字」换成实测值（**只在与实测本来就一致时**才换：
 *  文档本来漂着 ⇒ 不动它、只报告 —— 那是人的活，不是自动补链该悄悄盖掉的）。 */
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

async function refresh(dir, opts) {
  const o = opts || {};
  const root = path.resolve(dir || DATA);
  const now = (o.now instanceof Date) ? o.now : new Date();
  const today = ymdDash(now);
  const mins = now.getHours() * 60 + now.getMinutes();
  const out = { ok: true, day: today, added: [], touched: [], expired: [], unmapped: [], rejected: [], warnings: [] };

  /* ① 收盘窗口：与 bars/events 同一口径（<15:05 的链触发很多，不能拿半天的涨停池补链） */
  if (!o.force && mins < 15 * 60 + 5) return Object.assign(out, { skipped: true, reason: "未到收盘时间（< 15:05）" });
  /* ② 日内守卫：**按「收盘后跑过的那一天」判**，不是按「今天跑过」判。
   *   ⚠ 2026-11-06 实测踩到：凌晨做数据修复时用 `--force` 跑过一次 ⇒ 状态里 `doneOn=今天` ⇒
   *   **当天 15:05 那次收盘跑被自己挡掉了**（`doneOn` 是日历日，与"这次该处理哪天的榜"无关）。
   *   现在只认 `closeDay`：它只在**本地 ≥15:05 的成功跑**里写。凌晨/盘中的跑（含 --force 的修复）
   *   不会把当天的收盘跑挡掉，而收盘跑过之后同一天的每 5 分钟触发仍会被挡（不打上游）。 */
  const st = readState(root);
  const afterClose = mins >= 15 * 60 + 5;
  /* `--drop-only` 是维护动作，**不许**把“今天已补链”写进 closeDay（否则当晚正常补链会跳过） */
  const closeDayNext = o.dropOnly ? ((st && st.closeDay) || null) : (afterClose ? today : ((st && st.closeDay) || null));
  if (!o.force && st && st.ok && st.closeDay === today) {
    return Object.assign(out, { skipped: true, reason: "今日收盘已补（" + st.closeDay + "：+ " + st.added + " / − " + st.expired + " / 刷新 " + st.touched + "）" });
  }

  const pf = path.join(root, "presets.js");
  let raw;
  try { raw = fs.readFileSync(pf, "utf8"); } catch (e) { return Object.assign(out, { ok: false, error: "读不到 presets.js：" + e.message }); }
  let P;
  try { P = PE.readPresets(raw).P; } catch (e) { return Object.assign(out, { ok: false, error: "presets.js 解析失败：" + e.message }); }
  const beforeC = PE.counts(P);
  const inChain = {};
  Object.keys(P).forEach(k => (P[k].stocks || []).forEach(s => { (inChain[s.code] = inChain[s.code] || []).push(k); }));

  /* ③ 取数：涨停池（数据日）+ 炸板池（同日）+ 龙虎榜（最近已发布） */
  const ztDay = o.day ? { day: o.day, rows: await LHB._fetch.fetchPool(o.day, "zt").then(r => r.rows) } : await findZtDay(now, 8);
  const zbDay = ztDay.day ? { day: ztDay.day, rows: await LHB._fetch.fetchPool(ztDay.day, "zb").then(r => r.rows) } : { day: null, rows: [] };
  const lhb = ztDay.day ? await findLhbDay(ztDay.day, 6) : { day: null, rows: [] };
  if (!ztDay.day && !lhb.rows.length) return Object.assign(out, { ok: false, error: "涨停池与龙虎榜都取不到 ⇒ 不写任何东西" });
  const dataDay = ztDay.day || lhb.day;
  out.day = dataDay;
  out.ztDay = ztDay.day;
  out.lhbDay = lhb.day;
  out.ztCount = (ztDay.rows || []).length;
  out.lhbCount = (lhb.rows || []).length;
  out.zbCount = (zbDay.rows || []).length;

  /* ④ 三张榜 → 一行一只（涨停 > 龙虎榜 > 炸板）。分两拨：
   *   · `cands` = **不在任何链**的票 ⇒ 要新增；
   *   · `again` = 今天又上榜、且盘上已经是本工具补进来的条目 ⇒ **续期**（刷新 added + note），
   *     否则它会在满 30 天后被过期移出、次日又被加回来（平白缺一天）。 */
  const todayRows = mergeCandidates(ztDay.rows, lhb.rows, zbDay.rows);
  const autoRows0 = scanAuto(raw);
  const autoByCode = {};
  autoRows0.forEach(r => { autoByCode[r.code] = r; });
  const drop = new Set((o.drop || []).map(x => String(x).trim()).filter(Boolean));
  const againCodes = {};
  todayRows.forEach(c => { if (autoByCode[c.code]) againCodes[c.code] = 1; });
  const cands = o.dropOnly ? [] : todayRows.filter(c => !drop.has(c.code) && !(inChain[c.code] && inChain[c.code].length));
  const barsKeys = readBarsKeys(root);
  const elig = [], rejected = [];
  for (const c of cands) {
    const v = codeVerdict(c.code, c.name);
    if (!v.ok) { rejected.push(c.code + " " + c.name + "（" + v.why + "）"); continue; }
    /* 新股/取不到日线的不收：`daily_bars` 里没有、实取也 <21 根 ⇒ bars 那一步永远不会产出它，
     * 收进来就是**每天**让「产物覆盖全池（缺 ≤2）」红一次。判不了（null）照收 —— 不拿"判不了"当"不合格"。 */
    const u = await barsUsable(c.code, barsKeys);
    if (u === false) { rejected.push(c.code + " " + c.name + "（新股历史不足 21 根 / 日线取不到）"); continue; }
    elig.push(c);
  }

  /* ⑤ 行业（东财 f100）→ 链/环节（`ind_map` 的显式表）。续期的那些也要行业（note 里要写） */
  let inds = {};
  const needInd = elig.map(c => c.code).concat(Object.keys(againCodes)).filter((v, i, a) => a.indexOf(v) === i);
  if (needInd.length) {
    try { inds = await fetchInd(needInd); }
    catch (e) { out.warnings.push("行业取数失败：" + e.message + " ⇒ 本轮不写盘"); }
  }
  if (rejected.length) out.rejected = rejected;
  const add = {};   /* chain -> [entry] */
  const addCodes = {};
  elig.forEach(c => {
    const meta = inds[c.code];
    if (!meta || !meta.ind) { out.unmapped.push(c.code + " " + c.name + "（取不到东财行业）"); return; }
    const r = IND.resolve(meta.ind);
    if (!r) { out.unmapped.push(c.code + " " + c.name + "（行业「" + meta.ind + "」不在 ind_map）"); return; }
    if (!P[r.chain]) { out.unmapped.push(c.code + " " + c.name + "（映射到不存在的链 " + r.chain + "）"); return; }
    if ((P[r.chain].segOrder || []).indexOf(r.seg) < 0) { out.unmapped.push(c.code + " " + c.name + "（" + r.chain + "/" + r.seg + " 不在 segOrder）"); return; }
    const e = { name: c.name || meta.name, code: c.code, seg: r.seg, board: c.board,
      note: noteOf(c, meta.ind, dataDay, lhb.day), def: false, auto: MARK, added: dataDay };
    addCodes[c.code] = 1;
    (add[r.chain] = add[r.chain] || []).push(e);
  });
  const addN = Object.keys(add).reduce((a, k) => a + add[k].length, 0);

  /* ⑥ 过期 / 续期：只碰带 `auto:"chainfill"` 的行（**手工条目永不删**） */
  const dates = o.dates || TD.dates(root);
  const cutoff = cutoffOf(dates, KEEP_DAYS);
  if (!cutoff) out.warnings.push("交易日历不可用 ⇒ 本轮**不做过期**（宁可不删，不许乱删）");
  autoRows0.forEach(r => {
    if (drop.has(r.code)) { out.expired.push(Object.assign({}, r, { why: "手工指定移除" })); return; }
    if (againCodes[r.code]) { out.touched.push(r); return; }              /* 今天又上榜 ⇒ 续期 */
    if (cutoff && r.added < cutoff) out.expired.push(r);                  /* 超期且今天没上榜 ⇒ 走 */
  });
  /* ★ 2026-11-06：自动补进来的条目若**日线管道根本看不到**（新股只有十几根 / 数据源没有它），
   *   必须移出 —— 否则「产物覆盖全池（缺 ≤2）」会天天红，而补链本身什么都没做错。
   *   （实测当天进来的 301569/920196/920157/920296 就是这种：腾讯/新浪都只有 12–20 根，
   *    `bars_fetch` 的 `fetchOne` 判 <21 根 ⇒ 产物里不会有它们。） */
  const autoForCheck = autoRows0.filter(r => !addCodes[r.code] && !out.expired.some(x => x.code === r.code));
  for (const r of autoForCheck) {
    const u = await barsUsable(r.code, barsKeys);
    if (u === false) out.expired.push(Object.assign({}, r, { why: "日线取不到" }));
  }
  /* 被判出局的条目不能再走「续期」（否则同一行先删又找不着 ⇒ 会留一条误导性 warning） */
  out.touched = out.touched.filter(r => !out.expired.some(x => x.code === r.code));

  if (!addN && !out.touched.length && !out.expired.length) {
    writeState(root, { doneOn: today, closeDay: closeDayNext, day: dataDay, added: 0, expired: 0, touched: 0, ok: true, at: new Date().toISOString() });
    return Object.assign(out, { skipped: true, reason: "无事可做（候选 " + elig.length + " 只都已在链内/未映射；过期 0 条）" });
  }
  if (addN > MAX_ADD) return Object.assign(out, { ok: false, error: "本轮要补 " + addN + " 条 > 上限 " + MAX_ADD + " ⇒ 拒绝写盘（异常放量要人看）" });

  /* ⑦ 组装新文本：先删过期行，再整行替换「续期」的行，最后逐链追加新条目。
   *   ⚠ 删行会让下标位移 ⇒ 续期用「旧行文本 → 新行文本」的**内容替换**（旧行里带 code+added，唯一）。 */
  let next = PE.dropLines(raw, out.expired.map(r => ({ s: r.s, e: r.e })));
  out.touched.forEach(r => {
    const cand = todayRows.filter(c => c.code === r.code)[0];
    if (!cand) return;
    const meta = inds[r.code];
    const chain = (inChain[r.code] || [])[0];
    const cur = chain && P[chain] ? (P[chain].stocks || []).filter(s => s.code === r.code)[0] : null;
    if (!chain || !cur) { out.warnings.push(r.code + " 盘上是自动条目但找不到所在链 ⇒ 跳过续期"); return; }
    const e = { name: cand.name || (meta && meta.name) || cur.name, code: r.code, seg: cur.seg,
      note: noteOf(cand, meta ? (meta.ind || "") : "", dataDay, lhb.day), def: false, auto: MARK, added: dataDay, board: cur.board };
    if (!e.name) { out.warnings.push(r.code + " 没有名称 ⇒ 跳过续期（不写空名）"); return; }
    if (next.indexOf(r.line) < 0) { out.warnings.push(r.code + " 的旧行在文本里找不到 ⇒ 跳过续期"); return; }
    /* ⚠ 替换必须保住**行首缩进**与**行尾逗号**：原行 `{…},` 那个逗号是分隔符，丢了就是语法错（本轮实测踩过）。 */
    const indent = (r.line.match(/^\s*/) || [""])[0];
    const tail = /,\s*$/.test(r.line) ? "," : "";
    r.newLine = indent + PE.entryLine(e) + tail;
    next = next.replace(r.line, r.newLine);
  });
  Object.keys(add).forEach(chain => { next = PE.appendStocks(next, chain, add[chain].map(PE.entryLine)); });
  /* 组装后与盘上**逐字节相同** ⇒ 不写盘（续期内容与原来一致时会发生；免得每天白改一次文件 + 白备份） */
  if (next === raw) {
    writeState(root, { doneOn: today, closeDay: closeDayNext, day: dataDay, added: 0, expired: 0, touched: out.touched.length, ok: true, at: new Date().toISOString() });
    return Object.assign(out, { skipped: true, reason: "名单无变化（" + out.touched.length + " 条续期内容与盘上一致）" });
  }

  /* ⑧ 写前自证（parse 一遍 + 逐条判） */
  let NP, NT;
  try { const r = PE.readPresets(next); NP = r.P; NT = r.T; }
  catch (e) { return Object.assign(out, { ok: false, error: "新文本解析失败 ⇒ 不写盘：" + e.message }); }
  const afterC = PE.counts(NP);
  const problems = [];
  const expectUnique = beforeC.unique + Object.keys(addCodes).length - out.expired.length;
  if (afterC.unique !== expectUnique) problems.push("唯一标的 " + afterC.unique + " ≠ 预期 " + expectUnique);
  if (afterC.chains !== beforeC.chains) problems.push("链数 " + afterC.chains + " ≠ " + beforeC.chains);
  if (afterC.entries !== beforeC.entries + addN - out.expired.length) {
    problems.push("条目数 " + afterC.entries + " ≠ 预期 " + (beforeC.entries + addN - out.expired.length));
  }
  Object.keys(add).forEach(chain => add[chain].forEach(e => {
    const hit = (NP[chain].stocks || []).filter(s => s.code === e.code)[0];
    if (!hit) problems.push(e.code + " 没进 " + chain);
    else if (hit.seg !== e.seg) problems.push(e.code + " 落在 " + hit.seg + " ≠ " + e.seg);
  }));
  out.expired.forEach(r => {
    const still = Object.keys(NP).some(k => (NP[k].stocks || []).some(s => s.code === r.code && s.auto === MARK));
    if (still) problems.push(r.code + " 过期了却还在");
  });
  out.touched.forEach(r => {
    const still = Object.keys(NP).some(k => (NP[k].stocks || []).some(s => s.code === r.code && s.auto === MARK && s.added === dataDay));
    if (!still) problems.push(r.code + " 续期后 added 不是 " + dataDay);
  });
  Object.keys(NP).forEach(k => {
    const seen = {};
    (NP[k].stocks || []).forEach(s => {
      if (seen[s.code]) problems.push("链内重复 " + k + "/" + s.code);
      seen[s.code] = 1;
      if ((NP[k].segOrder || []).indexOf(s.seg) < 0) problems.push("seg 不在 segOrder " + k + "/" + s.code);
      if (!NT || !NT[k] || !(s.seg in NT[k])) problems.push("SEG_TIER 缺段 " + k + "/" + s.seg);
    });
  });
  if (problems.length) return Object.assign(out, { ok: false, error: "自证失败 ⇒ 不写盘：" + problems.slice(0, 5).join("；") });

  /* ⑨ deploy.md 的「链数/条目/唯一数」跟着改（只在它本来就等于实测时才动，见 syncDeploy） */
  let docText = null, docNext = null;
  try { docText = fs.readFileSync(deployPath(), "utf8"); } catch (e) { out.warnings.push("读不到 docs/deploy.md（跳过同步）"); }
  if (docText) {
    const s = syncDeploy(docText, beforeC, afterC);
    if (s.ok) { docNext = s.text; out.deploy = { was: s.was, now: s.now }; }
    else out.warnings.push("deploy.md 未同步：" + s.why);
  }

  out.before = beforeC; out.after = afterC;
  if (!o.apply) {
    out.applied = false;
    Object.keys(add).forEach(k => add[k].forEach(e => out.added.push(k + " / " + e.code + " " + e.name + " · " + e.seg)));
    return out;
  }

  /* ⑩ 备份 + 写盘 */
  const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
  const bk = path.join(ROOT, "backups", "presets-" + stamp + "-pre-chainfill.js");
  try { fs.mkdirSync(path.dirname(bk), { recursive: true }); } catch (e) { /* 已有 */ }
  fs.writeFileSync(bk, raw, "utf8");
  fs.writeFileSync(pf, next, "utf8");
  if (docNext) fs.writeFileSync(deployPath(), docNext, "utf8");
  writeState(root, { doneOn: today, closeDay: closeDayNext, day: dataDay, added: addN, expired: out.expired.length, touched: out.touched.length, ok: true, at: new Date().toISOString() });
  out.applied = true; out.backup = path.relative(ROOT, bk);
  Object.keys(add).forEach(k => add[k].forEach(e => out.added.push(k + " / " + e.code + " " + e.name + " · " + e.seg)));
  return out;
}

function writeState(dir, o) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(statePath(dir), JSON.stringify(o, null, 1), "utf8");
  } catch (e) { /* 状态文件写不成不影响本次结果（只是明天可能重跑一次） */ }
}

/* ---------------- CLI ---------------- */
if (require.main === module) {
  const CF = require("../shared/cli_flags.js");
  const g = CF.apply(process.argv.slice(2), ["--apply", "--json", "--day", "--force", "--drop", "--drop-only"],
    "用法：node src/server/chain_fill.js [--apply] [--json] [--day=YYYY-MM-DD] [--force] [--drop=CODE[,CODE]] [--drop-only]");
  if (g.exit !== null) process.exit(g.exit);
  const args = process.argv.slice(2);
  const opt = (n, d) => { const a = args.find(x => x.indexOf("--" + n + "=") === 0); return a ? a.slice(n.length + 3) : d; };
  const APPLY = args.indexOf("--apply") >= 0, JSONOUT = args.indexOf("--json") >= 0;
  refresh(DATA, { apply: APPLY, force: args.indexOf("--force") >= 0, day: opt("day", ""),
    dropOnly: args.indexOf("--drop-only") >= 0,
    drop: String(opt("drop", "")).split(",").map(x => x.trim()).filter(Boolean) }).then(r => {
    if (JSONOUT) console.log(JSON.stringify(r, null, 1));
    else {
      console.log("=== 补链（" + (APPLY ? "APPLY" : "dry-run") + "）· 数据日 " + (r.day || "—") + " ===");
      console.log("涨停池日 " + (r.ztDay || "—") + "（" + (r.ztCount || 0) + " 只）· 龙虎榜日 " + (r.lhbDay || "—") + "（" + (r.lhbCount || 0) + " 只）");
      if (r.error) console.log("✗ " + r.error);
      if (r.skipped) console.log("跳过：" + r.reason);
      if (r.added && r.added.length) { console.log("补进 " + r.added.length + " 条："); r.added.slice(0, 25).forEach(x => console.log("  + " + x)); if (r.added.length > 25) console.log("  … 其余 " + (r.added.length - 25) + " 条见 --json"); }
      if (r.touched && r.touched.length) console.log("续期（今天又上榜）" + r.touched.length + " 条：" + r.touched.slice(0, 10).map(x => x.code).join(","));
      if (r.expired && r.expired.length) console.log("过期移出 " + r.expired.length + " 条：" + r.expired.slice(0, 10).map(x => x.code + "(" + x.added + ")").join(","));
      if (r.unmapped && r.unmapped.length) console.log("⚠ 未映射（**没写进去**，要人看）" + r.unmapped.length + " 只：\n  " + r.unmapped.slice(0, 15).join("\n  "));
      if (r.before) console.log("池：" + r.before.chains + " 链 / " + r.before.entries + " 条 / " + r.before.unique + " 只 → " + r.after.chains + " 链 / " + r.after.entries + " 条 / " + r.after.unique + " 只");
      (r.warnings || []).forEach(w => console.log("⚠ " + w));
      if (!APPLY && !r.skipped && !r.error) console.log("\n（dry-run：没写盘。加 --apply 执行）");
      if (r.backup) console.log("已写盘（备份 → " + r.backup + "）");
    }
    process.exit(r.ok === false ? 1 : 0);
  }).catch(e => { console.error("失败：" + (e && e.message || e)); process.exit(1); });
}

module.exports = { refresh: refresh, _pure: { codeVerdict: codeVerdict, mergeCandidates: mergeCandidates,
  noteOf: noteOf, scanAuto: scanAuto, cutoffOf: cutoffOf, syncDeploy: syncDeploy, DEPLOY_RE: DEPLOY_RE },
  KEEP_DAYS: KEEP_DAYS, MAX_ADD: MAX_ADD, MARK: MARK };
