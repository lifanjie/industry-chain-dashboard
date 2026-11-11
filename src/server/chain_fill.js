#!/usr/bin/env node
/* =============================================================================
 * chain_fill.js — 「当日涨停板 / 龙虎榜里**不在任何产业链**的票」自动补进产业链
 *
 * 用户指令（2026-11-06，2026-11-11 扩）：
 *   ① 「把涨停板和龙虎榜没有加入产业链的股票加入产业链，避免有缺失」；
 *   ② 「每天更新涨停板和龙虎榜的时候都要把缺失的股票加入产业链」；
 *   ③ （2026-11-11）「**必须确保每天**涨停榜和龙虎榜的股票可以进入产业链股票池，**如果没有产业链，就新增产业链**」。
 *
 * 三条纪律：
 *   ① **不编行业**：行业取东财 `f100`（`push2/ulist`），链/环节取 `ind_map.js` 的显式表；
 *      取不到行业 ⇒ 这一只**跳过并点名**（没行业就无从命名产业链，绝不猜）。
 *   ② **可逆 + 幂等**：只做文本手术（追加整行 / 删整行 / 增删链）；写前备份到 `backups/`；
 *      已在**任何**链里的代码一律跳过；同日重跑结果相同（`chain_fill.json` 的 `closeDay` 守卫）。
 *   ③ **写完自证**：重新 parse 一遍，逐条验「新条目在目标链、旧条目已消失、唯一数恰好 +N−M、
 *      seg 都在 segOrder、链内无重复、SEG_TIER 覆盖、没有空段」——任一不过 ⇒ **不写盘**。
 *
 * ★ 2026-11-11 三块新能力（用户拍板）：
 *   · **T-1 补漏**：15:05 那次的涨停池可能还没定稿（实测 11-10 有 3 只老股在快照之后才上榜）。
 *     每天那次跑完再读 **前一交易日的最终存档**（`src/server/chain_fill_catchup.js`），把尾巴补进来；
 *     它排在当天产物之前 ⇒ 当天 bars/cyq/picks 就覆盖。龙虎榜本身 18:00 才发布，天然滞后一天。
 *   · **未映射行业自动建链**：`ind_map` 查不到（或映射到的链/段已不存在）⇒ 新建
 *     `🧩 <东财行业>（自动）` 链（单段、`SEG_TIER=null`，key=`auto_<sha1>`）；30 个交易日后一只不剩
 *     ⇒ 整链删除。单次最多新建 10 条（异常放量要人看）。
 *   · **次新立即入池**：日线不足 21 根的新股不再一律拒收 —— 上市未超 60 天且 <21 根 ⇒ 收进池，
 *     同时写 `<数据根>/pool_pending.json`（含上市日/到日期）。覆盖判据用这份**有据可查**的名单豁免
 *     （上限 40 只、过期未清会判负），不伪装成"有数据"。
 *
 * 用法：
 *   node src/server/chain_fill.js                # dry-run：打印将要补/过期/刷新的条目
 *   node src/server/chain_fill.js --apply        # 真写 data/presets.js（先备份）
 *   node src/server/chain_fill.js --json         # 机器面（dry-run 与 --apply 都可用）
 *   node src/server/chain_fill.js --day=2026-11-05   # 指定数据日（走实时接口补跑）
 *   node src/server/chain_fill.js --archive=2026-10-19,2026-10-20 --apply --force
 *                                                 # 只读 T 日的**最终存档**（回填用；不联网取榜单）
 *   node src/server/chain_fill.js --no-catchup    # 关掉 T-1 补漏（维护/排查用）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), https = require("https");
const ROOT = path.join(__dirname, "../..");
const { DATA } = require("../../data_root.js");
const PE = require("../shared/presets_edit.js");
const PC = require("../shared/presets_chain.js");
const PLAN = require("./chain_fill_plan.js");
const CATCH = require("./chain_fill_catchup.js");
const TD = require("../shared/trading_days.js");
const LHB = require("../fetch/lhb_live.js");
const BARSF = require("../fetch/bars_fetch.js");

const KEEP_DAYS = 30;          /* 自动补链条目保留的**交易日**数（用户 2026-11-06 拍板） */
const MAX_ADD = 150;           /* 单次上限：超过就**拒绝写盘**（异常放量要人看，不许静默灌池） */
const MARK = "chainfill";      /* `auto:"chainfill"` —— 只删带这个标记的条目（手工条目永不删） */
const STATE_FILE = "chain_fill.json";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126 Safari/537.36";

const pad2 = n => String(n).padStart(2, "0");
const ymdDash = d => d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate());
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
/** 批量取东财行业 `f100` + 上市日 `f26`（`ulist.np`，一次 200 只实测可通；取不到的 code 不进返回） */
async function fetchInd(codes) {
  const out = {};
  for (let i = 0; i < codes.length; i += 200) {
    const chunk = codes.slice(i, i + 200);
    const ids = chunk.map(c => (/^6/.test(c) ? "1." : "0.") + c).join(",");
    const j = await getJson("https://push2.eastmoney.com/api/qt/ulist.np/get?fltt=2&invt=2&fields=f12,f14,f100,f20,f26&secids=" + ids);
    ((j.data || {}).diff || []).forEach(x => {
      const d = String(x.f26 || "");
      out[String(x.f12)] = { ind: String(x.f100 || ""), name: String(x.f14 || ""), mc: num(x.f20),
        list: /^\d{8}$/.test(d) ? (d.slice(0, 4) + "-" + d.slice(4, 6) + "-" + d.slice(6, 8)) : null };
    });
  }
  return out;
}

/* ---------------- 日线可见性 ---------------- */
/** `daily_bars.js` 里已有的代码（判「这只票的日线取不取得到」的本地快照）。
 *  读不到 ⇒ `null`（**判不了**：这时不拿"不在名单里"当成"没数据"）。 */
function readBarsKeys(dir) {
  try {
    const sb = {}; require("vm").createContext(sb);
    require("vm").runInContext(fs.readFileSync(path.join(dir, "daily_bars.js"), "utf8") + "\n; this.__B = DAILY_BARS;", sb);
    return new Set(Object.keys(sb.__B || {}));
  } catch (e) { return null; }
}
/** 日线管道看得到吗：在 daily_bars 里 ⇒ `{usable:true}`；否则实取一次（<21 根 ⇒ `{usable:false}`）。
 *  ⚠ 判据与 `bars_fetch.fetchOne` 完全同一份 —— 新股只有十几根时产物里就没有它，
 *  覆盖率判据必红 ⇒ 只能收进「待日线」名单，**不能假装它有数据**。 */
async function barsProbe(code, barsKeys) {
  if (!barsKeys) return { usable: null };
  if (barsKeys.has(code)) return { usable: true };
  try {
    const got = await BARSF.fetchOne(code);
    return { usable: !!(got && got.rows && got.rows.length >= PLAN.MIN_BARS) };
  } catch (e) { return { usable: null }; }
}

/* ---------------- 状态 / 文档 ---------------- */
function statePath(dir) { return path.join(dir, STATE_FILE); }
function readState(dir) { try { return JSON.parse(fs.readFileSync(statePath(dir), "utf8")); } catch (e) { return null; } }
function writeState(dir, o) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(statePath(dir), JSON.stringify(o, null, 1), "utf8");
  } catch (e) { /* 状态文件写不成不影响本次结果（只是明天可能重跑一次） */ }
}
function deployPath() { return path.join(ROOT, "docs", "deploy.md"); }

/* ---------------- 主流程 ---------------- */
async function refresh(dir, opts) {
  const o = opts || {};
  const root = path.resolve(dir || DATA);
  const now = (o.now instanceof Date) ? o.now : new Date();
  const today = ymdDash(now);
  const mins = now.getHours() * 60 + now.getMinutes();
  const out = { ok: true, day: today, added: [], touched: [], expired: [], unmapped: [], rejected: [], warnings: [] };

  /* ① 收盘窗口：除了显式的 `--archive`（回填/补跑，调用方自带 `--force`）与维护动作，仍要求 ≥15:05 */
  const archiveMode = Array.isArray(o.archives) && o.archives.length > 0;
  if (!o.force && !archiveMode && mins < 15 * 60 + 5) return Object.assign(out, { skipped: true, reason: "未到收盘时间（< 15:05）" });
  /* ② 日内守卫：**按「收盘后跑过的那一天」判**（`closeDay`），不是按「今天跑过」判（`--force` 的凌晨修复跑不许挡掉当天收盘跑） */
  const st = readState(root);
  const afterClose = mins >= 15 * 60 + 5;
  const closeDayNext = o.dropOnly ? ((st && st.closeDay) || null) : (archiveMode ? ((st && st.closeDay) || null) : (afterClose ? today : ((st && st.closeDay) || null)));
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

  /* ③ 取数：--archive（只读存档）> --day（实时单日）> 实时 + T-1 补漏 */
  const groups = [];           /* [{day, rows:[…], catchup:false|true}] —— 今日在前，补漏在后 */
  if (archiveMode) {
    const ars = CATCH.archivesOf(root, o.archives);
    const missing = (o.archives || []).filter(d => !ars.some(a => a.day === d));
    if (!ars.length) return Object.assign(out, { ok: false, error: "--archive 指定的日子一个都读不到 ⇒ 不写任何东西（缺：" + missing.join("、") + "）" });
    out.archives = ars.map(a => ({ day: a.day, zt: (a.zt && a.zt.rows || []).length, zb: (a.zb && a.zb.rows || []).length, lhb: (a.lhb && a.lhb.rows || []).length }));
    if (missing.length) out.warnings.push("--archive 里这些日子没有最终存档（已跳过）：" + missing.join("、"));
    ars.forEach(a => groups.push({ day: a.day, rows: PLAN.mergeCandidates(a.zt && a.zt.rows, a.lhb && a.lhb.rows, a.zb && a.zb.rows)
      .map(c => Object.assign(c, { srcDay: a.day, lhbDay: a.lhb ? a.lhb.day : null, catchup: false })) }));
    out.ztDay = ars[ars.length - 1].day; out.lhbDay = null;
    out.ztCount = ars.reduce((n, a) => n + ((a.zt && a.zt.rows || []).length), 0);
    out.zbCount = ars.reduce((n, a) => n + ((a.zb && a.zb.rows || []).length), 0);
    out.lhbCount = ars.reduce((n, a) => n + ((a.lhb && a.lhb.rows || []).length), 0);
    out.day = ars[ars.length - 1].day;
  } else {
    const ztDay = o.day ? { day: o.day, rows: await LHB._fetch.fetchPool(o.day, "zt").then(r => r.rows) } : await findZtDay(now, 8);
    const zbDay = ztDay.day ? { day: ztDay.day, rows: await LHB._fetch.fetchPool(ztDay.day, "zb").then(r => r.rows) } : { day: null, rows: [] };
    const lhb = ztDay.day ? await findLhbDay(ztDay.day, 6) : { day: null, rows: [] };
    if (!ztDay.day && !lhb.rows.length) return Object.assign(out, { ok: false, error: "涨停池与龙虎榜都取不到 ⇒ 不写任何东西" });
    const dataDay = ztDay.day || lhb.day;
    out.day = dataDay; out.ztDay = ztDay.day; out.lhbDay = lhb.day;
    out.ztCount = (ztDay.rows || []).length; out.lhbCount = (lhb.rows || []).length; out.zbCount = (zbDay.rows || []).length;
    groups.push({ day: dataDay, rows: PLAN.mergeCandidates(ztDay.rows, lhb.rows, zbDay.rows)
      .map(c => Object.assign(c, { srcDay: dataDay, lhbDay: lhb.day, catchup: false })) });

    /* ★ T-1 补漏：优先读前一交易日的**最终存档**；缺档就用同一套取数对 T-1 实取一次兜底 */
    if (!o.day && !o.noCatchup) {
      const pr = CATCH.prevArchive(root, today);
      let rows = null;
      if (pr.archive) rows = PLAN.mergeCandidates(pr.archive.zt && pr.archive.zt.rows, pr.archive.lhb && pr.archive.lhb.rows, pr.archive.zb && pr.archive.zb.rows);
      else if (pr.day) {
        try {
          const z = await LHB._fetch.fetchPool(pr.day, "zt"), b = await LHB._fetch.fetchPool(pr.day, "zb"), l = await LHB._fetch.fetchLhb(pr.day);
          rows = PLAN.mergeCandidates(z.rows, l.rows, b.rows);
        } catch (e) { out.warnings.push("前一日补漏实取失败：" + e.message); }
      }
      if (rows && rows.length) {
        groups.push({ day: pr.day, rows: rows.map(c => Object.assign(c, { srcDay: pr.day, lhbDay: pr.archive && pr.archive.lhb ? pr.archive.lhb.day : null, catchup: true })) });
        out.catchup = { day: pr.day, rows: rows.length, source: pr.archive ? "archive" : "live" };
      } else {
        out.catchup = { day: pr.day, rows: 0, source: pr.archive ? "archive" : "none", why: pr.why };
        out.warnings.push("前一日补漏没有可用的榜（" + (pr.why || "实取失败") + "）⇒ 本轮只处理今日");
      }
    }
  }

  /* ④ 三张榜 → 一行一只（今日优先；同一代码在补漏里只补缺的那一侧） */
  const seen = {}, todayRows = [];
  groups.forEach(g => (g.rows || []).forEach(c => {
    const had = seen[c.code];
    if (!had) { seen[c.code] = c; todayRows.push(c); return; }
    if (c.zt && !had.zt) had.zt = c.zt;
    if (c.lhb && !had.lhb) had.lhb = c.lhb;
    if (c.zb && !had.zb) had.zb = c.zb;
  }));

  const autoRows0 = PLAN.scanAuto(raw);
  const autoByCode = {};
  autoRows0.forEach(r => { autoByCode[r.code] = r; });
  const drop = new Set((o.drop || []).map(x => String(x).trim()).filter(Boolean));
  const againCodes = {};
  todayRows.forEach(c => { if (autoByCode[c.code]) againCodes[c.code] = 1; });
  const cands = o.dropOnly ? [] : todayRows.filter(c => !drop.has(c.code) && !(inChain[c.code] && inChain[c.code].length));
  const barsKeys = readBarsKeys(root);

  /* ⑤ 行业（东财 f100）先取：判「是否次新」要用上市日 f26 */
  let inds = {};
  const needInd = cands.map(c => c.code).concat(Object.keys(againCodes)).filter((v, i, a) => a.indexOf(v) === i);
  if (needInd.length) {
    try { inds = await fetchInd(needInd); }
    catch (e) { return Object.assign(out, { ok: false, error: "行业取数失败：" + e.message + " ⇒ 本轮不写盘（不改名单，等下一次）" }); }
  }

  /* ⑥ 准入 + 次新判定：日线 <21 根的老股仍拒收；**上市 ≤60 天的次新**收进池并记入待日线名单 */
  const elig = [], rejected = [], pendingAdd = {};
  for (const c of cands) {
    const v = PLAN.codeVerdict(c.code, c.name);
    if (!v.ok) { rejected.push(c.code + " " + c.name + "（" + v.why + "）"); continue; }
    const probe = await barsProbe(c.code, barsKeys);
    if (probe.usable === false) {
      const meta = inds[c.code] || {};
      const pd = PLAN.pendingDecide({ list: meta.list }, now, { root: root, dates: o.dates || TD.dates(root) });
      if (!pd.pending) { rejected.push(c.code + " " + c.name + "（新股历史不足 21 根：" + pd.why + "）"); continue; }
      c._pending = pd;
      pendingAdd[c.code] = { name: c.name || meta.name || "", list: meta.list, days: pd.days, until: pd.until, added: c.srcDay };
    }
    elig.push(c);
  }
  if (rejected.length) out.rejected = rejected;

  /* ⑦ 落点：已映射 → 段缺失 → 自动链（`planPlacements` 是纯函数、夹具可测） */
  const plan = PLAN.planPlacements(elig, inds, P);
  if (plan.error) return Object.assign(out, { ok: false, error: plan.error });
  out.unmapped = plan.unmapped;
  out.segAdded = plan.segAdds.map(x => x.chain + "/" + x.seg);
  out.newChains = Object.keys(plan.newChains).map(k => plan.newChains[k].label);
  const add = {}, addCodes = {};
  plan.items.forEach(it => {
    const meta = inds[it.cand.code] || {};
    const e = { name: it.cand.name || meta.name, code: it.cand.code, seg: it.seg, board: it.cand.board,
      note: PLAN.noteOf(it.cand, it.ind, it.cand.srcDay || out.day, it.cand.lhbDay || null),
      def: false, auto: MARK, added: it.cand.srcDay || out.day };
    addCodes[it.cand.code] = 1;
    (add[it.chain] = add[it.chain] || []).push(e);
  });
  const addN = Object.keys(add).reduce((a, k) => a + add[k].length, 0);

  /* ⑧ 过期 / 续期：只碰带 `auto:"chainfill"` 的行（**手工条目永不删**） */
  const dates = o.dates || TD.dates(root);
  const cutoff = PLAN.cutoffOf(dates, KEEP_DAYS);
  if (!cutoff) out.warnings.push("交易日历不可用 ⇒ 本轮**不做过期**（宁可不删，不许乱删）");
  autoRows0.forEach(r => {
    if (drop.has(r.code)) { out.expired.push(Object.assign({}, r, { why: "手工指定移除" })); return; }
    if (againCodes[r.code]) { out.touched.push(r); return; }
    if (cutoff && r.added < cutoff) out.expired.push(r);
  });
  /* ⑨ 待日线名单：旧条目复查（已覆盖/已不在池 ⇒ 移出）+ 本次新增 */
  const pend0 = PLAN.loadPending(root);
  const pendingNext = {};
  Object.keys(pend0.pending || {}).forEach(code => {
    if (!inChain[code]) return;                                  /* 已不在池 ⇒ 移出 */
    pendingNext[code] = Object.assign({}, pend0.pending[code]);
  });
  Object.keys(pendingAdd).forEach(code => { pendingNext[code] = pendingAdd[code]; });
  const expiredCodes = new Set(out.expired.map(r => r.code));
  for (const code of Object.keys(pendingNext)) {
    if (expiredCodes.has(code)) { delete pendingNext[code]; continue; }   /* 本轮刚被过期移出 */
    if (pendingAdd[code]) continue;                                       /* 本轮刚判过（上面已实取过一次，不重复打上游） */
    const probe = await barsProbe(code, barsKeys);
    if (probe.usable === true) { delete pendingNext[code]; continue; }    /* 已够 21 根 ⇒ 不再是"待日线" */
    const pd = PLAN.pendingDecide({ list: pendingNext[code].list }, now, { root: root, dates: dates });
    if (pd.pending) pendingNext[code] = Object.assign(pendingNext[code], { days: pd.days, until: pd.until || pendingNext[code].until });
  }
  /* ⑩ 日线复查：本工具加的旧条目若**日线管道根本看不到**（新股/数据源没有）⇒ 移出；
   *   ⚠ 在待日线名单里的**不许**按这条移出（它们是被显式豁免的次新）。 */
  const pendCodes = new Set(Object.keys(pendingNext));
  const autoForCheck = autoRows0.filter(r => !addCodes[r.code] && !out.expired.some(x => x.code === r.code) && !pendCodes.has(r.code));
  for (const r of autoForCheck) {
    const probe = await barsProbe(r.code, barsKeys);
    if (probe.usable === false) { out.expired.push(Object.assign({}, r, { why: "日线取不到" })); expiredCodes.add(r.code); }
  }
  out.touched = out.touched.filter(r => !out.expired.some(x => x.code === r.code));
  out.pending = Object.keys(pendingNext).map(c => c + " " + (pendingNext[c].name || "") + "（等到 " + (pendingNext[c].until || "—") + "）");

  if (!addN && !out.touched.length && !out.expired.length && !out.segAdded.length && !out.newChains.length && !Object.keys(pendingNext).length && !Object.keys(pend0.pending || {}).length) {
    writeState(root, { doneOn: today, closeDay: closeDayNext, day: out.day, added: 0, expired: 0, touched: 0, ok: true, at: new Date().toISOString() });
    return Object.assign(out, { skipped: true, reason: "无事可做（候选 " + elig.length + " 只都已在链内/未映射；过期 0 条）" });
  }
  if (addN > MAX_ADD) return Object.assign(out, { ok: false, error: "本轮要补 " + addN + " 条 > 上限 " + MAX_ADD + " ⇒ 拒绝写盘（异常放量要人看）" });
  if (Object.keys(pendingNext).length > PLAN.PENDING_CAP) out.warnings.push("待日线 " + Object.keys(pendingNext).length + " 只 > 上限 " + PLAN.PENDING_CAP + "（覆盖判据会判负，要人看）");

  /* ⑪ 组装新文本：先删过期行（下标会位移），再整行替换「续期」，再补段 / 建链 / 追加条目，最后清空自动链 */
  let next = PE.dropLines(raw, out.expired.map(r => ({ s: r.s, e: r.e })));
  out.touched.forEach(r => {
    const cand = todayRows.filter(c => c.code === r.code)[0];
    if (!cand) return;
    const meta = inds[r.code];
    const chain = (inChain[r.code] || [])[0];
    const cur = chain && P[chain] ? (P[chain].stocks || []).filter(s => s.code === r.code)[0] : null;
    if (!chain || !cur) { out.warnings.push(r.code + " 盘上是自动条目但找不到所在链 ⇒ 跳过续期"); return; }
    const e = { name: cand.name || (meta && meta.name) || cur.name, code: r.code, seg: cur.seg,
      note: PLAN.noteOf(cand, meta ? (meta.ind || "") : "", cand.srcDay || out.day, cand.lhbDay || null),
      def: false, auto: MARK, added: cand.srcDay || out.day, board: cur.board };
    if (!e.name) { out.warnings.push(r.code + " 没有名称 ⇒ 跳过续期（不写空名）"); return; }
    if (next.indexOf(r.line) < 0) { out.warnings.push(r.code + " 的旧行在文本里找不到 ⇒ 跳过续期"); return; }
    const indent = (r.line.match(/^\s*/) || [""])[0];
    const tail = /,\s*$/.test(r.line) ? "," : "";
    r.newLine = indent + PE.entryLine(e) + tail;
    next = next.replace(r.line, r.newLine);
  });
  plan.segAdds.forEach(s => { next = PC.appendSeg(next, s.chain, s.seg); });
  Object.keys(plan.newChains).forEach(key => {
    const nc = plan.newChains[key];
    next = PC.appendChain(next, key, { label: nc.label, seg: nc.seg, lines: (add[key] || []).map(PE.entryLine) });
  });
  const newKeys = new Set(Object.keys(plan.newChains));
  Object.keys(add).forEach(chain => { if (!newKeys.has(chain)) next = PE.appendStocks(next, chain, add[chain].map(PE.entryLine)); });

  /* ⑫ 空自动链清理：全部条目都到期、且本轮没收新票/没续期 ⇒ 整条删（否则 segOrder 空段会红） */
  const addChains = new Set(Object.keys(add));
  const touchedChains = new Set(out.touched.map(r => (inChain[r.code] || [])[0]).filter(Boolean));
  const autoDrop = PLAN.emptyAutoChains(P, expiredCodes, againCodes).filter(k => !addChains.has(k) && !touchedChains.has(k));
  autoDrop.forEach(k => { const r = PC.dropChain(next, k); if (r.dropped) next = r.text; });
  out.droppedChains = autoDrop;

  const pendingChanged = JSON.stringify(pendingNext) !== JSON.stringify(pend0.pending || {});
  if (next === raw && !pendingChanged) {
    writeState(root, { doneOn: today, closeDay: closeDayNext, day: out.day, added: 0, expired: 0, touched: 0, ok: true, at: new Date().toISOString() });
    return Object.assign(out, { skipped: true, reason: "名单无变化（续期内容与盘上一致）" });
  }

  /* ⑬ 写前自证 */
  let NP, NT;
  try { const r = PE.readPresets(next); NP = r.P; NT = r.T; }
  catch (e) { return Object.assign(out, { ok: false, error: "新文本解析失败 ⇒ 不写盘：" + e.message }); }
  const afterC = PE.counts(NP);
  const problems = [];
  const expectChains = beforeC.chains + Object.keys(plan.newChains).length - autoDrop.length;
  const expectUnique = beforeC.unique + Object.keys(addCodes).length - out.expired.length;
  if (afterC.chains !== expectChains) problems.push("链数 " + afterC.chains + " ≠ 预期 " + expectChains);
  if (afterC.unique !== expectUnique) problems.push("唯一标的 " + afterC.unique + " ≠ 预期 " + expectUnique);
  if (afterC.entries !== beforeC.entries + addN - out.expired.length) {
    problems.push("条目数 " + afterC.entries + " ≠ 预期 " + (beforeC.entries + addN - out.expired.length));
  }
  Object.keys(plan.newChains).forEach(k => {
    const nc = plan.newChains[k];
    if (!NP[k]) { problems.push("新链没建起来 " + k); return; }
    if (NP[k].label !== nc.label) problems.push("新链 label 不对 " + k);
    if ((NP[k].segOrder || []).length !== 1 || NP[k].segOrder[0] !== nc.seg) problems.push("新链 segOrder 不对 " + k);
    if (!NT || !NT[k] || !(nc.seg in NT[k])) problems.push("新链 SEG_TIER 缺段 " + k);
  });
  autoDrop.forEach(k => { if (NP[k]) problems.push("空自动链没删掉 " + k); if (NT && NT[k]) problems.push("空自动链的 SEG_TIER 没删 " + k); });
  plan.segAdds.forEach(s => {
    if (!NP[s.chain] || (NP[s.chain].segOrder || []).indexOf(s.seg) < 0) problems.push("段没加进去 " + s.chain + "/" + s.seg);
    else if (!NT || !NT[s.chain] || NT[s.chain][s.seg] === undefined) problems.push("新段没登记 SEG_TIER " + s.chain + "/" + s.seg);
  });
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
    const expAdded = (todayRows.filter(c => c.code === r.code)[0] || {}).srcDay || out.day;
    const still = Object.keys(NP).some(k => (NP[k].stocks || []).some(s => s.code === r.code && s.auto === MARK && s.added === expAdded));
    if (!still) problems.push(r.code + " 续期后 added 不是 " + expAdded);
  });
  Object.keys(NP).forEach(k => {
    const seenC = {}, used = new Set();
    (NP[k].stocks || []).forEach(s => {
      if (seenC[s.code]) problems.push("链内重复 " + k + "/" + s.code);
      seenC[s.code] = 1;
      used.add(s.seg);
      if ((NP[k].segOrder || []).indexOf(s.seg) < 0) problems.push("seg 不在 segOrder " + k + "/" + s.code);
      if (!NT || !NT[k] || !(s.seg in NT[k])) problems.push("SEG_TIER 缺段 " + k + "/" + s.code);
    });
    (NP[k].segOrder || []).forEach(sg => { if (!used.has(sg)) problems.push("空段 " + k + "/" + sg); });   /* 写盘前先挡 test_presets_integrity ② */
  });
  Object.keys(pendingNext).forEach(code => {
    const hit = Object.keys(NP).some(k => (NP[k].stocks || []).some(s => s.code === code));
    if (!hit) problems.push("待日线 " + code + " 不在池里");
  });
  if (problems.length) return Object.assign(out, { ok: false, error: "自证失败 ⇒ 不写盘：" + problems.slice(0, 5).join("；") });

  /* ⑭ deploy.md 的「链数/条目/唯一数」跟着改（只在它本来就等于实测时才动） */
  let docText = null, docNext = null;
  try { docText = fs.readFileSync(deployPath(), "utf8"); } catch (e) { out.warnings.push("读不到 docs/deploy.md（跳过同步）"); }
  if (docText) {
    const s = PLAN.syncDeploy(docText, beforeC, afterC);
    if (s.ok) { docNext = s.text; out.deploy = { was: s.was, now: s.now }; }
    else out.warnings.push("deploy.md 未同步：" + s.why);
  }
  out.reason = "补链 +" + addN + " / 续期 " + out.touched.length + " / 过期 −" + out.expired.length +
    (Object.keys(plan.newChains).length ? " / 新建链 " + Object.keys(plan.newChains).length : "") +
    (autoDrop.length ? " / 删空链 " + autoDrop.length : "") +
    (out.segAdded.length ? " / 补段 " + out.segAdded.length : "") +
    (Object.keys(pendingNext).length ? " / 待日线 " + Object.keys(pendingNext).length : "") +
    (out.catchup && out.catchup.rows ? " / 前一日补漏 " + out.catchup.rows : "") +
    (out.unmapped.length ? " / ⚠未映射 " + out.unmapped.length : "");
  out.before = beforeC; out.after = afterC;
  if (!o.apply) {
    out.applied = false;
    Object.keys(add).forEach(k => add[k].forEach(e => out.added.push(k + " / " + e.code + " " + e.name + " · " + e.seg)));
    return out;
  }

  /* ⑮ 备份 + 写盘（presets + deploy + 待日线名单）；名单没变时**不重写 presets、不留备份** */
  let bk = null;
  if (next !== raw) {
    const stamp = new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14);
    bk = path.join(ROOT, "backups", "presets-" + stamp + "-pre-chainfill.js");
    try { fs.mkdirSync(path.dirname(bk), { recursive: true }); } catch (e) { /* 已有 */ }
    fs.writeFileSync(bk, raw, "utf8");
    fs.writeFileSync(pf, next, "utf8");
    if (docNext) fs.writeFileSync(deployPath(), docNext, "utf8");
  } else {
    out.warnings.push("presets 名单未变（本轮只更新待日线名单）");
  }
  try {
    fs.writeFileSync(path.join(root, PLAN.PENDING_FILE), JSON.stringify({ schema: 1, at: new Date().toISOString(), day: out.day, pending: pendingNext }, null, 1), "utf8");
  } catch (e) { out.warnings.push("待日线名单没写成：" + e.message); }
  writeState(root, { doneOn: today, closeDay: closeDayNext, day: out.day, added: addN, expired: out.expired.length, touched: out.touched.length,
    newChains: Object.keys(plan.newChains).length, droppedChains: autoDrop.length, pending: Object.keys(pendingNext).length, ok: true, at: new Date().toISOString() });
  out.applied = true; if (bk) out.backup = path.relative(ROOT, bk);
  Object.keys(add).forEach(k => add[k].forEach(e => out.added.push(k + " / " + e.code + " " + e.name + " · " + e.seg)));
  return out;
}

/* ---------------- CLI ---------------- */
/* 入口在 chain_fill_cli.js（--drop / --drop-only / --archive / --no-catchup 在那边解析） */
if (require.main === module) { const CF = require("../shared/cli_flags.js"), KNOWN = ["--apply","--json","--day","--archive","--force","--drop","--drop-only","--no-catchup"]; const g = CF.apply(process.argv.slice(2), KNOWN, "用法：node src/server/chain_fill.js [--apply] [--json] [--day=YYYY-MM-DD] [--archive=d1,d2] [--force] [--no-catchup] [--drop=CODE[,CODE]] [--drop-only]"); if (g.exit !== null) process.exit(g.exit); require("./chain_fill_cli.js").run(refresh, process.argv.slice(2)); }

module.exports = { refresh: refresh, _pure: PLAN._pure,
  KEEP_DAYS: KEEP_DAYS, MAX_ADD: MAX_ADD, MARK: MARK };
