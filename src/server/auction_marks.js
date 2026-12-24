/* =============================================================================
 * auction_marks.js — 「候选级竞价轨迹」产物的唯一实现（★ 2026-11-17，用户拍板：pro 只接候选级）
 *
 * 节拍：交易日 **≥09:26 一天一次**（竞价结束后取当日完整轨迹；窗口判定是纯函数 + 注入日历，
 *   与 intraday_marks 同纪律：closedDay 判不了（null）⇒ **不做**，不猜）。
 * 候选 = 最近一份 intraday_marks 四块 codes ∪ 持仓（positions_store）去重 —— 几十只/日，预算闸内。
 *   ⚠ 全池（--all）只是**手动入口**：池数 > 当日预算闸余量 ⇒ **拒执行**（调 ASHARE_MAX_CALLS_PER_DAY 先问人，
 *   不自动调闸；用户 2026-11-17 拍板本轮预算闸 2000/日不动）。
 * 产物 data/auction_marks.json（动态小产物走 GET /api/auction-marks，与 intraday-marks 同一条路：
 *   不必在 STATIC_ALLOW / sw.js DATA_FILES / pack_deploy 三处登记）。逐笔行并入 auction_history/ 的 pro 段。
 *
 * 口径红线：summary **纯描述性**（价/量/触及涨跌停），不产生买卖信号；把竞价量接进选股评分属方法论
 *   证伪（预注册+留出检验），本轮不做（用户点名「不许直接接线」）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const TZ = require("../shared/tz.js");
const DK = require("../shared/day_key.js");
const AF = require("../fetch/auction_fetch.js");
const AA = require("./auction_archive.js");
const IM = require("./intraday_marks.js");
const AVR = require("./auction_vol_ratio.js");
const OUT_NAME = "auction_marks.json";
const FETCH_MIN = 9 * 60 + 26;

/** 该不该取（纯函数）：closedDay 必须**明确**返回 false（交易日）才做；判不了/休市/未到点/已做过 ⇒ null。 */
function dueFetch(now, o) {
  const c = o || {}, d = now || new Date();
  if (typeof c.closedDay !== "function" || c.closedDay(d) !== false) return null;
  const m = d.getHours() * 60 + d.getMinutes();
  if (m < FETCH_MIN) return null;
  const day = DK.ymdLocal(d);
  if (c.lastDay === day) return null;
  return { day: day };
}
function dueReason(now, closedDay, lastDay) {
  const d = now || new Date();
  const cd = typeof closedDay === "function" ? closedDay(d) : null;
  if (cd === true) return "休市（周末/节假日）不取";
  if (cd !== false) return "交易日历判不了 ⇒ 不取（不猜）";
  const m = d.getHours() * 60 + d.getMinutes();
  if (m < FETCH_MIN) return "未到 09:26（竞价尚未结束）";
  if (lastDay === DK.ymdLocal(d)) return "今天已取过";
  return "不在取数条件内";
}

/** 候选 = 盘中名单四块 ∪ 持仓 ∪ 竞价关注池（所有账号），去重。
 * 持仓/竞价关注池台账读不出来 ⇒ 只用名单并如实注记（不阻断）。 */
function candidates(dir) {
  const set = {}, names = {};
  const add = (c, n) => { const k = String(typeof c === "string" ? c : (c && c.code) || ""); if (!k) return; set[k] = 1; if (n) names[k] = n; };
  const marks = IM.read(dir);
  if (marks && marks.plans) ["short", "mid", "left", "right"].forEach(k => {
    const p = marks.plans[k];
    if (!p) return;
    (Array.isArray(p.rows) ? p.rows : []).forEach(r => add(r && r.code, r && r.name));
    (Array.isArray(p.codes) ? p.codes : []).forEach(c => add(c));
  });
  let posNote = null;
  try {
    const r = require("./positions_store.js").create(dir).read();
    if (r.ok && r.store && r.store.accounts) Object.keys(r.store.accounts).forEach(a => {
      const v = r.store.accounts[a];
      const list = Array.isArray(v) ? v : (v && Array.isArray(v.list) ? v.list : []);
      list.forEach(p => add(p && p.code, p && p.name));
    });
    if (!r.ok) posNote = "持仓台账读不出来（" + r.error + "）⇒ 候选只来自盘中名单";
  } catch (e) { posNote = "持仓读取异常：" + (e && e.message || e); }
  /* ★ 2026-11-18：竞价关注池（auctionWatch）合并进候选 —— 用户加的票即使不在盘中名单里也能取到竞价轨迹。
   *   memo.json 读不出来不阻断（与 positions 同纪律），只追加注记。 */
  let aucNote = null;
  try {
    const mp = path.join(dir, "memo.json");
    const mj = JSON.parse(fs.readFileSync(mp, "utf8"));
    if (mj && mj.accounts) {
      let aucN = 0;
      Object.keys(mj.accounts).forEach(a => {
        const aw = mj.accounts[a] && mj.accounts[a].auctionWatch;
        if (Array.isArray(aw)) aw.forEach(c => { add(c); aucN++; });
      });
      if (aucN > 0) aucNote = "竞价关注池 " + aucN + " 只已合并";
    }
  } catch (e) { aucNote = "竞价关注池读不出来：" + (e && e.message || e); }
  const note = [posNote, aucNote].filter(Boolean).join("；") || null;
  return { codes: Object.keys(set), names: names, posNote: note };
}

/** 全池手动入口的预算闸守卫（纯函数，可单测）：超余量/台账读不出 ⇒ 拒；闸关（max<=0）⇒ 放行。 */
function allGuard(n, env) {
  const AS = require("../fetch/ashare_source.js");
  const max = AS.maxPerDayOf(env);
  if (!(max > 0)) return { ok: true, headroom: null };
  const u = AS.readUsage(AS.usageFile(env));
  if (u === null) return { ok: false, reason: "预算台账读不出来 ⇒ 拒绝全池（fail-closed，避免静默超支）" };
  const headroom = max - u.used;
  if (n > headroom) return { ok: false, reason: "全池 " + n + " 只 > 当日余量 " + headroom + "（闸 " + max + "/日，已用 " + u.used + "）⇒ 拒执行；调 ASHARE_MAX_CALLS_PER_DAY 须先问人" };
  return { ok: true, headroom: headroom };
}

let lastDay = null;
function reset() { lastDay = null; }   /* 手工/测试复位（生产路径不调） */

/** 一轮：判窗口 + 取候选 + 逐只取轨迹 + 写产物 + 并存档。opts._fetch 仅测试注入（省网络）。 */
const refresh = require("./job_guard.js").guardFinal(refreshOnce);
async function refreshOnce(dir, opts) {
  const o = opts || {};
  const TD = require("../shared/trading_days.js");
  const now = o.now || new Date();
  const closedDay = d => { const st = TD.dayStateOf(d, dir).state; return st === "holiday" || st === "weekend" ? true : (st === "trading" ? false : null); };
  const day = o.date || DK.ymdLocal(now);
  const due = (o.force || o.partial) ? { day: day } : dueFetch(now, { closedDay: closedDay, lastDay: lastDay });
  if (!due) return { saved: false, reason: dueReason(now, closedDay, lastDay) };
  let codes = o.codes, names = {};
  if (!codes) { const c = candidates(dir); codes = c.codes; names = c.names; }
  if (!codes.length) return { saved: false, reason: "候选 0 只（盘中名单未生成且无持仓）" };
  if (!o.force && !o.partial) {
    const prev = read(dir);
    if (prev.date === due.day && prev.partial === false && prev.mode === (o.mode || "stock") &&
        prev.n === codes.length && prev.requested === prev.n && Array.isArray(prev.candidates)) {
      const done = new Set(prev.candidates.filter(c => c && Array.isArray(c.rows) && c.rows.length).map(c => c.code));
      if (codes.every(c => done.has(c))) {
        lastDay = due.day;
        return {saved:false, reason:"当日同一候选池已有完整竞价轨迹"};
      }
    }
  }
  const fetcher = o._fetch || AF.fetchMany;
  const res = await fetcher(codes, { mode: o.mode || "stock", date: o.date });
  const okList = res.filter(r => r.ok);
  const failed = res.filter(r => !r.ok).map(r => ({ code: r.code, reason: r.reason, state: r.state }));
  const rawEntries = okList.map(r => ({ code: r.code, name: names[r.code] || null, summary: r.summary, rows: r.rows }));
  const enriched = AVR.enrich(rawEntries, dir, due.day);
  const out = {
    gen: TZ.isoLocal(), date: due.day, source: "ashareapi /v1/auction", mode: o.mode || "stock", partial: !!o.partial, captureAt: o.captureAt || null,
    n: okList.length, requested: codes.length,
    candidates: enriched,
    failed: failed,
    disclaimer: "纯描述性竞价轨迹（价/量/触及涨跌停），非买卖信号；规则改动须预注册+留出检验。"
  };
  const p = path.join(dir, OUT_NAME), tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(out));
  fs.renameSync(tmp, p);
  if (!o.partial) { try { AA.appendPro(dir, due.day, rawEntries); } catch (e) { out.archiveError = String(e && e.message || e); } }   /* 进行中快照不写归档（只有最终快照才是当日依据） */
  if (!o.force && !o.partial) lastDay = due.day;   /* 进行中快照不许占掉「今天已取过」 */
  return { saved: true, path: p, n: out.n, requested: out.requested, failed: failed.length, date: due.day };
}

/** 读产物：缺失/坏 ⇒ {missing:true, why}（「还没有」不是错误）。 */
function read(dir) {
  const p = path.join(dir, OUT_NAME);
  try { const j = JSON.parse(fs.readFileSync(p, "utf8")); if (!j || !j.candidates) return { missing: true, why: "形状不像（缺 candidates）" }; return j; }
  catch (e) { return { missing: true, why: e.message }; }
}

/** server.js 挂钩：调度全在 `auction_marks_sched.js`（1 分钟 tick；交易日 09:16–09:24 进行中快照 + ≥09:26 最终快照）。
 *  AUCTION_MARKS_OFF=1 / AUCTION_INTRADAY_OFF=1 / AUCTION_INTRADAY_MINUTES 三个开关都在那边。 */
function start(dir, log) { return require("./auction_marks_sched.js").start(dir, log, { refresh: refresh, candidates: candidates }); }

/* ---------- CLI：--show / --fetch / --all / --date=（入参闸门唯一实现 cli_flags） ---------- */
if (require.main === module) {
  const KNOWN = ["--show", "--fetch", "--all", "--date", "--help", "-h"];
  const g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/auction_marks.js [--show [--date=YYYY-MM-DD]] [--fetch] [--all]（--all 全池手动，超预算闸余量拒执行）");
  if (g.exit !== null) process.exit(g.exit);
  const args = process.argv.slice(2);
  const DATA = require("../../data_root.js").DATA;
  const dateArg = (args.find(a => a.indexOf("--date=") === 0) || "").slice(7);
  if (args.indexOf("--show") >= 0) {
    if (dateArg) { console.log(JSON.stringify(AA.readDay(DATA, dateArg), null, 1)); process.exit(0); }
    const j = read(DATA);
    console.log(JSON.stringify(j.missing ? j : { gen: j.gen, date: j.date, n: j.n, requested: j.requested, failed: j.failed, candidates: j.candidates.map(c => ({ code: c.code, name: c.name, summary: c.summary })) }, null, 1));
    process.exit(0);
  }
  if (args.indexOf("--all") >= 0) {
    const codes = require("./snapshot_core.js").loadCodes().map(x => x.code);
    const guard = allGuard(codes.length);
    if (!guard.ok) { console.error("✗ " + guard.reason); process.exit(1); }
    refresh(DATA, { codes: codes, force: true, date: dateArg || undefined }).then(r => { console.log(JSON.stringify(r)); process.exit(r.saved ? 0 : 1); });
  } else if (args.indexOf("--fetch") >= 0) {
    refresh(DATA, { force: true, date: dateArg || undefined }).then(r => { console.log(JSON.stringify(r)); process.exit(r.saved ? 0 : 1); });
  } else {
    const j = read(DATA);
    console.log(j.missing ? "（还没有产物：" + j.why + "）" : "产物 " + j.date + " · 候选 " + j.n + "/" + j.requested + " · 失败 " + (j.failed || []).length + " · --show 看明细");
    process.exit(0);
  }
}

module.exports = { dueFetch, dueReason, candidates, allGuard, refresh, read, start, reset, OUT_NAME, FETCH_MIN };
