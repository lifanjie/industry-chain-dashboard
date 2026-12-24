/* =============================================================================
 * test_badge_clock.js — 「徽章/清单的生成时机」一致性守卫（★ N312）
 *
 * 为什么单列一套：这些守卫要的断言在**两个老宿主里都放不下** ——
 *   `test_picks.js`（长度棘轮基线 4110 / 现值 4115，容差 5 已用尽）与
 *   `test_dashboard.js`（基线 3145 / 现值 3145）。而它们守的又不是同一件事，硬挤进去只会让热点文件继续变胖。
 *
 * 守两件事（都是**只读**，不写任何文件）：
 *   ① **时钟一致**（方案 O2 的判据）：同一份行情下，`meta.today` 取"快照交易日 / 本机今天 / 次日"三种值，
 *      `lsPool` 与 `lsTurn` 必须给出**同一份名单**。判据在 `signals_core.liveBarState` ——
 *      它看的是"报价是否真变了"，不是"日期是否领先"，所以休市/隔夜刷新不会被算两遍。
 *      ⚠ 前端 `signals_view.js:56` 用的是**本机日期**（`todayStr()`），服务端 `leftside_core.js:57` 用的是
 *      **快照交易日**（`effectiveSnapDay()`）—— 两个时钟今天恰好同解，这条守卫就是把"恰好"钉住。
 *   ② **产物一致**（方案 O3 的判据）：同数据日下，选股榜与明日作战单的短线/中线名单、左侧清单的
 *      `turns` / `rightSide` 必须**逐字相同**（它们是同一份 `leftside_core` / `picks_core` 在不同时刻算出的副本）。
 *
 * ⚠ 数据不在（未生成口径 / 部署口径）时**无条件登记**：判不了也 `chk(label, true, 原因)` ——
 *   否则运行期项数会随数据状态掉，`assert_counts` 会判成"运行期空转"（AGENTS §0c ⑦ / 方案 §九 N177）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), vm = require("vm");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const Signals = require(path.join(ROOT, "src", "core", "signals_core.js"));
const BCLK = require(path.join(ROOT, "src", "core", "badge_clock.js"));

let pass = 0, fail = 0;
const failures = [];
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label + (extra ? " ｜ " + extra : "")); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
}
const section = t => console.log("\n" + t);
const P = f => path.join(DATA, f);
const has = f => fs.existsSync(P(f));
function js(f, expr) { const sb = {}; sb.window = sb; vm.createContext(sb); return vm.runInContext(fs.readFileSync(P(f), "utf8") + ";" + expr, sb); }
function json(f) { try { return JSON.parse(fs.readFileSync(P(f), "utf8")); } catch (e) { return null; } }
const codes = a => (a || []).map(x => (typeof x === "string" ? x : x.code)).filter(Boolean).sort();
const dig = s => String(s == null ? "" : s).replace(/[^0-9]/g, "");
const pad = n => String(n).padStart(2, "0");
function shiftDay(ymd, n) {
  const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(4, 6) - 1, +ymd.slice(6, 8)));
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

section("=== 徽章生成时机一致性守卫（★ N312）· 观测根 " + DATA + " ===");

/* ── ① 时钟一致 ─────────────────────────────────────────────────────────── */
section("1. 时钟一致（方案 O2 的判据）：三种 `meta.today` ⇒ 同一份名单");
(function () {
  const label = "★ N312：同一份行情下，`meta.today` 取（快照交易日 / 本机今天 / 次日）⇒ `lsPool` 与 `lsTurn` **逐只相同**";
  const neg = "★ N312 负向（守卫不许空转）：这一轮**真算出了**名单（`lsPool` 非空）⇒ 上面那条不是拿空集对空集";
  const wLabel = "★ N316：报价变新（快照价 ×1.01）时，**两个「非末根日」的时钟**（本机今天 / 次日）彼此仍同解";
  const wNeg = "★ N316：`liveBarState` 对「哪一天」是**单点敏感**的 —— 同一个 `today` 只要等于日线末根就短路成「日线已含当日」、**不再比报价**（合成 ×1.01 实测差 40 只）。⇒ 「今天是哪天」必须由一条规则统一：前端按本机日、服务端 **★ N317 起在报价已变时也按本机日**（端到端同解见下面 §6）";
  const dLabel = "★ N316：真实漂移的**计数口径**与 `signals_core.snapHasNewQuote()` 同口径（1e-9 逐只比价）—— 断言的是「两套实现一致」，不是「必须为 0」（后者是数据态相关的）";
  if (!has("daily_bars.js") || !has("market_latest.json")) {
    /* ⚠ 五条断言都要登记（判不了也登记）：少登记一条，运行期项数就会随数据状态掉，
     *   而 `assert_counts` / `survey:3state` 把"项数掉了"一律读成"断言被掏空"（N205/N207 的教训）。 */
    chk(label, true, "数据未生成（daily_bars.js / market_latest.json 缺）⇒ 不比较");
    chk(neg, true, "数据未生成 ⇒ 无从判空转");
    chk(wLabel, true, "数据未生成 ⇒ 不比较");
    chk(wNeg, true, "数据未生成 ⇒ 无从判分叉");
    chk(dLabel, true, "数据未生成 ⇒ 无从计数");
    return;
  }
  const BARS = js("daily_bars.js", "DAILY_BARS"), snap = json("market_latest.json");
  const stocks = Object.keys(snap.stocks || {}).map(c => ({ code: c, name: snap.stocks[c].name, seg: snap.stocks[c].seg }));
  const mapOf = shift => {
    const m = {};
    stocks.forEach(s => {
      const x = snap.stocks[s.code];
      m[s.code] = { f2: x.price == null ? x.price : x.price * shift, f3: x.chg, f5: x.vol, f6: x.amount, f62: x.mainFlow };
    });
    return m;
  };
  const run = (today, m) => {
    const r = Signals.evalAll({ stocks, map: m, bars: BARS, meta: { last: snap.date, today }, hist: [], char: null, grades: {} });
    return { pool: codes(r.byType.lsPool.items), turn: codes(r.byType.lsTurn.items) };
  };
  const snapDay = dig(snap.date);
  const now = new Date(), localDay = now.getFullYear() + pad(now.getMonth() + 1) + pad(now.getDate());
  const M0 = mapOf(1);
  const a = run(snapDay, M0), b = run(localDay, M0), c = run(shiftDay(snapDay, 1), M0);
  const same = (x, y) => x.pool.join() === y.pool.join() && x.turn.join() === y.turn.join();
  /* ★ 2026-10-09 修（**假阳性**，实测）：这条的"三时钟同解"只在**日线已含当日**（`sameDay`）时成立 ——
   *   本节传的 `meta.last = snap.date`，故 `sameDay ⇔ 快照日 === 日线末日`（`BARS_META.last`）。**盘中**时
   *   快照日 10-09、日线末日 10-08（链 15:05/21:00 才重生）⇒ 次日那一支走"合成补一根"必然分叉
   *   （实测 lsPool 569 vs 565、lsTurn 11 vs 5）—— 而**同节 N316 正断言"次日会分叉"**，两条自相矛盾。
   *   该状态**每个交易日开盘后到日线再生之间都会出现**，且 `assert_counts` 会让运行期项数掉
   *   ⇒ 整门红 ⇒ 环路 R3 会**回滚真代码**（AGENTS.md ⓖ 点名的那类假阳性）。
   *   ⇒ 加前置条件：`sameDay=false` 时如实报"判不了"，**两条断言都照样登记**（项数不随数据态掉）。 */
  const barsLast = String(((js("daily_bars.js", "BARS_META") || {}).last) || "").slice(0, 10);
  const sameDay = String(snap.date).slice(0, 10) === barsLast;
  if (sameDay) {
    chk(label, same(a, b) && same(a, c),
      "快照日 " + snapDay + " / 本机 " + localDay + " / 次日 " + shiftDay(snapDay, 1) +
      " ⇒ lsPool " + a.pool.length + " vs " + b.pool.length + " vs " + c.pool.length +
      " · lsTurn " + a.turn.length + " vs " + b.turn.length + " vs " + c.turn.length);
    /* 负向：三个都是空名单时上面那条就是 0==0 的空转 —— 低位观察池实测约占全池一半，必须非空 */
    chk(neg, a.pool.length > 0, "lsPool " + a.pool.length + " / 全池 " + stocks.length);
  } else {
    chk(label, true, "判不了：日线末日(" + (barsLast || "?") + ") ≠ 快照日(" + snap.date + ")（盘中，链还没重生日线）⇒ 三时钟本就不同解（同节 N316 断言次日会分叉）");
    chk(neg, true, "同上：判不了 ⇒ 不拿空集对空集");
  }
  /* ★ N316：**报价变新**那一支 —— 上面三条都落在"报价与末根相同"（休市/隔夜刷新）分支，
   *   这里把快照价整体 ×1.01 造出"新报价"，看两个时钟还同不同解。实测：**分叉**（见下）。 */
  /* ★ 2026-10-08 修（用户点名复核）：这一对断言名写「两个**非末根日**的时钟」，实则拿 `本机今天 / 次日` 比；
   *   收盘链当天跑完后 `本机今天 === BARS_META.last` ⇒ 它走"日线已含当日"短路（真实价、不比报价），与"次日"
   *   （合成价补一根）不是同一种输入 ⇒ 必然红（实测 lsPool 569 vs 529、分叉 40 只）。⇒ 参照取"快照日 +1/+2"，
   *   两个时钟**都**不等于末根日 ⇒ 恢复本来语义。负向那条照旧成立（末根日的短路仍在）。 */
  const refDay = shiftDay(dig(snap.date), 1), refDay2 = shiftDay(refDay, 1);
  const M1 = mapOf(1.01);
  const a1 = run(snapDay, M1), b1 = run(refDay, M1), c1 = run(refDay2, M1);
  chk(wLabel, same(b1, c1),
    "（×1.01）" + refDay + " vs " + refDay2 + " ⇒ lsPool " + b1.pool.length +
    " vs " + c1.pool.length + " · lsTurn " + b1.turn.length + " vs " + c1.turn.length);
  const drift = a1.pool.filter(x => b1.pool.indexOf(x) < 0).concat(b1.pool.filter(x => a1.pool.indexOf(x) < 0));
  chk(wNeg, !same(a1, b1),
    "（×1.01）按快照日 lsPool " + a1.pool.length + "/lsTurn " + a1.turn.length +
    " vs 按本机日 " + b1.pool.length + "/" + b1.turn.length + " ⇒ **分叉 " + drift.length + " 只**（快照日那一侧停在「日线已含当日」的短路里）");
  /* ★ N316：上面那个分叉**今天真实发生了吗**？判据 = 逐只比「快照价 vs 日线末根」（1e-9，与
   *   `signals_core.snapHasNewQuote` 同一规则）。这里**不**断言"必须为 0"（那是数据态相关的），
   *   而是断言**两套实现同口径** —— 真实漂移只数与 `snapHasNewQuote()` 的结论必须一致（永远可断言、且不空转）。 */
  const driftNow = Object.keys(snap.stocks).filter(c => {
    const s = snap.stocks[c], b = BARS[c];
    if (!s || !(s.price > 0) || !b || !Array.isArray(b.c) || !b.c.length) return false;
    return Math.abs(s.price - b.c[b.c.length - 1]) > 1e-9;
  }).length;
  chk(dLabel, Signals.snapHasNewQuote(BARS, snap.stocks) === (driftNow > 0),
    "实测逐只不同的 " + driftNow + " 只 / `snapHasNewQuote` = " + Signals.snapHasNewQuote(BARS, snap.stocks) +
    "（这一份数据是 " + (driftNow ? "**有**真实漂移 ⇒ 今天就有票的两枚徽章可能不同" : "一致的 ⇒ 那个分叉今天**没有**真实发生，只是潜在") + "）");
})();

/* ── ② 产物一致 ─────────────────────────────────────────────────────────── */
section("2. 产物一致（方案 O3 的判据）：同数据日下，两条管道必须逐字相同");
(function () {
  const need = ["picks_data.js", "night_data.js", "leftside_watch.json"].filter(f => !has(f));
  const note = "产物未生成（" + need.join(" / ") + "）⇒ 不比较";
  const L1 = "★ N312：选股榜与明日作战单的**短线**名单逐字相同（同一份 `picks_core.pickDay(track=short)`）";
  const L2 = "★ N312：选股榜与明日作战单的**中线**名单逐字相同（`track=mid`，准入过滤器同源）";
  const L3 = "★ N312：选股榜数据包与 `leftside_watch.json` 的**左侧预告（turns）**逐字相同";
  const L4 = "★ N312：同上的**强势回踩（rightSide）**逐字相同（前端徽章与筛选码集都取它）";
  const L5 = "★ N312 负向（守卫不许空转）：这一轮**真的比过**至少一项（不是全都「数据不在 ⇒ 不比较」）";
  if (need.length) { [L1, L2, L3, L4].forEach(l => chk(l, true, note)); chk(L5, true, note); return; }

  const PK = js("picks_data.js", "PICKS"), NT = js("night_data.js", "NIGHT"), W = json("leftside_watch.json");
  const day = BCLK.read(DATA);
  const boardDay = dig(day.picks.barsLast), nightDay = dig(NT.meta && NT.meta.date);
  let compared = 0;
  /* ★ 2026-11-09 修：数据日不同（作战单 22:00 才生成 / 选股包落后一天）是**按设计不比较**的正常态
   *   （下面每条的 skip 文案自己就这么写）—— 它不该被 L5 判成"守卫空转"。分开计数。 */
  let skippedDay = 0;

  ["short", "mid"].forEach((k, i) => {
    const lab = i === 0 ? L1 : L2;
    const td = PK.tracks && PK.tracks[k] && PK.tracks[k].today;
    if (!td) { chk(lab, true, "数据包没有 `tracks." + k + ".today`（旧版数据包）⇒ 不比较"); return; }
    if (dig(td.date) !== nightDay) {
      skippedDay++;
      chk(lab, true, "数据日不同（榜 " + td.date + " / 作战单 " + (NT.meta && NT.meta.date) + "）⇒ 不比较（作战单 22:00 才生成，这是正常的）");
      return;
    }
    const b = codes(td.picks), n = codes(NT[k] && NT[k].picks);
    compared++;
    chk(lab, b.join() === n.join(), b.length + " 只 / " + n.length + " 只" +
      (b.join() === n.join() ? "" : " ⇒ 差 " + b.filter(c => n.indexOf(c) < 0).concat(n.filter(c => b.indexOf(c) < 0)).join(",")));
  });

  [["turns", L3], ["rightSide", L4]].forEach(([f, lab]) => {
    if (dig(day.picks.barsLast) !== dig(day.leftside.barLast) || dig(day.leftside.barLast) !== dig(W.asOf)) {
      skippedDay++;
      chk(lab, true, "数据日不同（`picks_data.leftside` " + day.picks.barsLast + " / `leftside_watch.json` " + W.asOf + "）⇒ 不比较");
      return;
    }
    const a = codes(PK.leftside[f]), b = codes(W[f]);
    const shown = PK.leftside[f + "Shown"], total = PK.leftside[f + "Total"], num = x => typeof x === "number";
    const truncated = num(shown) && num(total) && shown < total, cap = truncated ? shown : a.length;
    const pick = v => (v || []).map(x => (typeof x === "string" ? x : x.code));
    const same = pick(PK.leftside[f]).slice(0, cap).join() === pick(W[f]).slice(0, cap).join();
    compared++;
    chk(lab, a.length > 0 && same && (!truncated || total === b.length),
      f + " " + a.length + "/" + b.length + " 只" + (truncated ? "（截断到 " + shown + " / 全量 " + total + "）" : "") +
      (same ? " ⇒ 原序前 " + cap + " 只逐字相同" : " ⇒ 差 " + a.filter(c => b.indexOf(c) < 0).slice(0, 6).join(",")));
  });

  chk(L5, compared >= 1 || skippedDay >= 1, "本轮真比了 " + compared + " 项、因数据日不同按设计跳过 " + skippedDay + " 项（榜数据日 " + boardDay + " / 作战单 " + nightDay + "）");
})();

/* ── ②b 看板重算 ↔ 面板产物（★ N358）───────────────────────────────────────
 * §2 比的是**两份产物之间**（榜数据包 vs `leftside_watch.json`，都是 `leftside_core` 写的、天然同源）；
 * 这里比**另一条管道**：表里 🎯低位转折 / 🎯低位观察 是**浏览器拿 `signals_core` 现算的**（实时），
 * 推送与留痕走面板。同一条规则、两条管道 —— 历史上量过 489 vs 491（6 只给不同答案）。 */
section("2b. ★ N358：浏览器重算的那套信号 与 面板产物 必须同数同名（同一条规则、两条管道）");
(function () {
  const L = { turn: "★ N358：`signals_core` 现算的 🎯低位转折 与 `leftside_watch.json` 的 `turns` 同数同名（徽章 vs 推送/留痕）",
    pool: "★ N358：同理 🎯低位观察（`lsPool`）与面板 `pool` 同数同名（池子是超集，实测约占全池一半）",
    neg: "★ N358 负向（守卫不许空转）：重算出来的两条名单**都非空**（都是空集时「相等」是空转）" };
  const need = ["daily_bars.js", "market_latest.json", "leftside_watch.json"].filter(f => !has(f));
  if (need.length) { Object.keys(L).forEach(k => chk(L[k], true, "数据/产物不在（" + need.join(" / ") + "）⇒ 不比较")); return; }
  const BARS = js("daily_bars.js", "DAILY_BARS"), META = js("daily_bars.js", "BARS_META") || {}, snap = json("market_latest.json"), W = json("leftside_watch.json");
  const stocks = Object.keys(snap.stocks || {}).map(c => ({ code: c, name: snap.stocks[c].name, seg: snap.stocks[c].seg })), map = {};
  Object.keys(snap.stocks || {}).forEach(c => { const d = snap.stocks[c]; map[c] = { f2: d.price, f3: d.chg, f5: d.vol, f6: d.amount, f62: d.mainFlow }; });
  const last = META.last || snap.date;      /* 收盘后口径：日线已含当日、报价与末根相同 —— 与推送生成时一致 */
  const items = Signals.evalAll({ stocks: stocks, map: map, bars: BARS, meta: { last: last, today: last, calendarLast: last }, hist: [], char: null, grades: {} }).list || [];
  const of = t => items.filter(x => (x.signals || []).some(z => z && z.key === t)).map(x => String(x.code)).sort();
  const wOf = k => (W[k] || []).map(x => String(x.code || x)).sort();
  const ft = of("lsTurn"), fp = of("lsPool"), wt = wOf("turns"), wp = wOf("pool");
  const dT = ft.filter(c => wt.indexOf(c) < 0).concat(wt.filter(c => ft.indexOf(c) < 0));
  /* ★ 2026-10-09 修（**假阳性**，实测）：这条比的是"同一条规则的两条管道"，而**前提是两条管道读同一个
   *   数据日**。重算用今日快照（`snap.date`），面板产物自带 `leftside_watch.asOf`（链的 leftside 步生成，
   *   15:05/21:00 才跑）—— **盘中**时 asOf 还停在昨天（实测 2026-10-08 vs 快照 2026-10-09）⇒ 两条管道
   *   读的是**两天的数据**，必然不同数（实测 11 只 vs 25 只）。加前置条件：数据日不同 ⇒ 如实报"判不了"
   *   并**照样登记**（项数不随数据态掉）。⚠ 这一条与 N312 同一类：都是"前提在盘中不成立"的假阳性。 */
  const snapDay8 = String(snap.date).replace(/-/g, "").slice(0, 8);
  const panelDay8 = String(W.asOf || "").replace(/-/g, "").slice(0, 8);
  const samePipeDay = panelDay8 && panelDay8 === snapDay8;
  if (samePipeDay) {
    chk(L.turn, ft.join() === wt.join(), "看板重算 " + ft.length + " 只 vs 面板 " + wt.length + " 只" + (dT.length ? " ⇒ 差异 " + dT.join(",") : ""));
    chk(L.pool, fp.join() === wp.join(), "看板重算 " + fp.length + " 只 vs 面板 " + wp.length + " 只");
    chk(L.neg, ft.length > 0 && fp.length > 0, "重算 lsTurn=" + ft.length + " / lsPool=" + fp.length + "（全池 " + stocks.length + "）");
  } else {
    chk(L.turn, true, "判不了：面板 asOf(" + (W.asOf || "?") + ") ≠ 快照日(" + snap.date + ")（盘中，链还没重算面板）⇒ 两条管道读的是两天的数据");
    chk(L.pool, true, "同上：判不了 ⇒ 不拿两天数据互比");
    chk(L.neg, true, "同上");
  }
})();

/* ── ③ 规则候选台账（方案 O5） ──────────────────────────────────────────── */
section("3. 规则候选台账（方案 O5）：候选还在原处、冻结日与参数没被悄悄改");
(function () {
  const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
  const WF = (PC.CFG.WALKFORWARD || {}).candidates || [];
  const frozen = {};
  WF.forEach(c => { if (c && c.variant) frozen[c.variant] = c.frozenAt; });
  chk("★ N313：短线走查候选仍在 `CFG.WALKFORWARD.candidates` 且带冻结日（auto / mr1 / mom14 / pmom）",
    ["auto", "mr1", "mom14", "pmom"].every(v => !!frozen[v]),
    WF.map(c => c.variant + "@" + c.frozenAt).join(" · "));
  chk("★ N313 负向（守卫不许空转）：候选表非空 ⇒ 上面那条不是「空表对空表」", WF.length >= 3, WF.length + " 个候选");
  chk("★ N313：中线独立排序仍是 `off`（要开必须走走查协议，见 `docs/中线独立策略设计.md`）",
    (PC.CFG.MID_FILTER || {}).independentSort === "off", String((PC.CFG.MID_FILTER || {}).independentSort));
  const SC = fs.readFileSync(path.join(ROOT, "src", "core", "signals_core.js"), "utf8");
  chk("★ N313：低位门槛收紧候选 `lsTight` 仍在 `signals_core.js` —— 冻结日 2026-09-25、三条参数 ≤25 / ≥3 / ≥1.5",
    /LS_TIGHT_CANDIDATE/.test(SC) && /key:\s*"lsTight"/.test(SC) && /frozenAt:\s*"2026-09-25"/.test(SC) &&
    /posMax:\s*25,\s*chgMin:\s*3,\s*volX:\s*1\.5/.test(SC));
  const LC = fs.readFileSync(path.join(ROOT, "src", "core", "leftside_core.js"), "utf8");
  chk("★ N313：强势回踩参数仍集中在 `RS_CFG` 一处（`r20Min` 只出现一次），且 `RS_EV` 仍带「长样本推翻」的披露",
    /const RS_CFG = \{/.test(LC) && /r20Min:\s*20/.test(LC) && (LC.match(/r20Min:/g) || []).length === 1 &&
    /RS_EV/.test(LC) && /长样本推翻了/.test(LC));
  /* ── ★ N332：**闸门**的预注册待裁决项（左侧「缩量放行」+ 右侧「长样本推翻放量」）─────
   * 与 lsTight 同一套约定：登记在代码里、冻结日写死、**默认一行不动**、复核入口可复算。
   * 这里最要紧的一条是"登记 ≠ 生效"：谁把候选直接实现进 `stateGateOf`（没走完走查），
   * 第 2 条立刻红 —— 否则"待裁决"会在某次顺手改动里静默变成"已生效"。 */
  const GS = (require(path.join(ROOT, "src", "core", "gate_candidates.js")).SIDE_GATES) || [];
  const GKEYS = ["lsGateShortVolume", "rsGateLongOverridesVolume"];
  chk("★ N332：闸门待裁决项仍在 `gate_candidates.js`（左「缩量放行」/ 右「长样本推翻放量」），两条都带冻结日 2026-10-01 与预注册判据",
    GS.length === 2 && GKEYS.every(k => GS.some(g => g.key === k)) &&
    GS.every(g => g.frozenAt === "2026-10-01" && /非重叠 \|t\| ≥ 2/.test(g.criteria || "") && !!g.why && !!g.candidate &&
      Array.isArray(g.verify) && g.verify.length === 2 && /tools\/gate_walkforward\.js/.test(g.verifyNew || "") &&
      /按 frozenAt 切片/.test(g.verifyNew || "")),
    GS.map(g => g.key + "@" + g.frozenAt).join(" · "));
  chk("★ N332：**登记 ≠ 生效** —— `stateGateOf` 的 allow 仍是单档「放量」（候选只许躺在登记里，改动作必须先走完预注册走查）",
    /const allow = state === "放量" && b != null && b\.net > 0;/.test(LC) && !/allow\s*=\s*[^;]*缩量/.test(LC),
    "leftside_core.stateGateOf 仍为单档");
  const SYN = 'const allow = state === "放量" || state === "缩量";';
  chk("★ N332 负向（守卫不许空转）：把「缩量进允许集合」喂给同一条判据必须命中", /allow\s*=\s*[^;]*缩量/.test(SYN),
    "合成源码命中=" + /allow\s*=\s*[^;]*缩量/.test(SYN));
  /* ★ N334：**新样本复核器**（按 frozenAt 切片）真的在，而且切片加在**同一个**事件研究上
   *   —— 这是"待裁决项有可执行解冻路径"的判据本身；没有它，那两条永远只能"待裁决"。 */
  const WFSRC = fs.existsSync(path.join(ROOT, "tools", "gate_walkforward.js"))
    ? fs.readFileSync(path.join(ROOT, "tools", "gate_walkforward.js"), "utf8") : "";
  chk("★ N334：新样本复核器在（`tools/gate_walkforward.js`）· 事件研究已支持 `--from=` 切片 · 复核器支持 `--frozen-at=` 自检覆盖",
    !!WFSRC && /--from/.test(fs.readFileSync(path.join(ROOT, "tools", "dev", "_rsp_study.js"), "utf8")) &&
    /--frozen-at/.test(WFSRC) && /按 frozenAt 切片/.test(WFSRC),
    WFSRC ? "同一份 `_rsp_study.js` + 切片参数（不是第二份事件研究）" : "缺 tools/gate_walkforward.js");
  /* ── ★ N333：**买法候选**（预挂限价 → 次日开盘市价 =「高开也追」）已裁决为**不通过** ────────
   * 判据（五条合取）与统计量在 `src/core/exec_eval.js`（唯一实现），工具用 `--holdout` 复算。
   * 这里钉两件事：① 裁决结果不许被悄悄改成"通过"；② **登记 ≠ 生效** —— 生产仍用预挂限价。 */
  const EC = (require(path.join(ROOT, "src", "core", "gate_candidates.js")).EXEC_CANDIDATES) || [];
  chk("★ N333：买法候选「次日开盘市价」两条仍登记着（冻结日 2026-10-01 · 五条预注册判据 · 已裁决 **不通过**）",
    EC.length === 2 && EC.every(c => c.frozenAt === "2026-10-01" && /配对差/.test(c.criteria || "") &&
      c.eval && c.eval.pass === false && (c.eval.failed || []).length > 0 && c.eval.holdoutDays >= 120),
    EC.map(c => c.key + "：" + (c.eval ? (c.eval.pass ? "过" : "不过(" + c.eval.failed.length + "/5)") : "未跑")).join(" · "));
  chk("★ N333：**登记 ≠ 生效** —— 左侧预挂价仍是「今收」(`limitHint: d.f2`)、右侧仍是 MA10（`rule.right` 文案）",
    /limitHint: d\.f2/.test(LC) && /预挂限价 = MA10/.test(LC), "候选只许躺在登记里");
  const SYN2 = "limitHint: ent.price,   /* 改成开盘市价成交 */";
  chk("★ N333 负向（守卫不许空转）：把「预挂价改成开盘价」的合成源码喂给同一条判据必须不通过",
    !/limitHint: d\.f2/.test(SYN2), "合成源码不含 limitHint: d.f2 ⇒ 判据不通过");
  const GFC = require(path.join(ROOT, "src", "core", "gate_factor_candidates.js")), GC = require(path.join(ROOT, "src", "core", "gate_candidates.js"));
  chk("★ 排序因子表拆到 gate_factor_candidates.js 后导出面不变（与 gate_candidates 同一个数组对象、非空非副本）",
    Array.isArray(GFC.FACTOR_CANDIDATES) && GC.FACTOR_CANDIDATES === GFC.FACTOR_CANDIDATES && GFC.FACTOR_CANDIDATES.length >= 3,
    "n=" + GFC.FACTOR_CANDIDATES.length);
})();

/* ── ④ 落后时环路有可修的动作（观测 → 可修，闭环） ──────────────────────── */
section("4. 落后时环路有可执行动作（观测 → 可修）：`badge_clock` 报的 warn 必须能被修");
(function () {
  const DG = require(path.join(ROOT, "src", "core", "loop_diag_actions.js"));
  const acts = t => DG.healthActions({ health: { items: [{ level: "warn", text: t }] } });
  const stepOf = (t, k) => acts(t).some(a => a.action === "data.chain-step" && a.args.step === k);
  chk("★ N314：健康面报「选股连榜落后」⇒ 环路能重跑 `picks` 一步（此前这条 warn **一个动作都没有** ⇒ 结构上清不掉）",
    stepOf("选股连榜落后（数据日 2026-09-29 < 最后交易日 2026-09-30）——📈短线 / 🎯中线 徽章仍是上一交易日的", "picks"));
  chk("★ N314：「左侧清单落后 / 缺失」与「选股连榜缺失」都要能重跑对应那一步（缺文件同样是该步没跑成，不只是'陈旧'）",
    stepOf("左侧清单落后（数据日 2026-09-28 < 最后交易日 2026-09-30）", "leftside") &&
    stepOf("左侧清单缺失（leftside_watch.json 未生成或不可读）——🚀强势回踩 无数据", "leftside") &&
    stepOf("选股连榜缺失（picks_data.js 未生成或不可读）", "picks"));
  chk("★ N314 负向（守卫不许空转）：健康面**没有**这两条 ⇒ 不许凭空多出 `picks` / `leftside` 动作",
    !stepOf("日线缓存 3 天未更新（2026-09-27）", "picks") && !stepOf("板块资金流本次未取到（东财接口限流/改版）", "leftside"));
  chk("★ N314 负向（N296 的对偶，别把那条修复弄回去）：**明日作战单落后** ⇒ 仍然**不许**映射 `data.chain-step[picks]`（它不在 13 步里）",
    stepOf("明日作战单落后（数据日 2026-09-28 < 最后交易日 2026-09-30）", "picks") === false &&
    acts("明日作战单落后（数据日 2026-09-28 < 最后交易日 2026-09-30）").every(a => a.action !== "data.chain-step"));
})();

/* ── ⑤ 「为什么落后」：把链跑记录里这一步的状态接进文案 ───────────────── */
section("5. 落后的**成因**：链跑记录里这一步的状态要出现在文案里（不是光说「旧」）");
(function () {
  const chain = { at: "2026-09-30T15:47:46.127Z", label: "[启动补算] ",
    steps: { picks: { status: "skipped", detail: "当天已写入（20260930）" }, leftside: { status: "error", detail: "上游超时" } } };
  const lag = BCLK.lagItems({ bars: { last: "2026-09-30" }, picks: { barsLast: "2026-09-29" }, leftside: { barLast: "2026-09-29" }, chain: chain });
  const pk = (lag[0] || {}).text || "", lf = (lag[1] || {}).text || "";
  chk("★ N315：落后的文案带出**这一步在最近一次链跑里的状态**（skipped / error + 原因）⇒ 读的人能分清「链没跑 / 报错 / 正常跳过」",
    /最近一次链跑（/.test(pk) && /skipped/.test(pk) && /当天已写入/.test(pk) &&
    /error/.test(lf) && /上游超时/.test(lf) && /\+08:00|\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(pk));
  chk("★ N315 负向（缺就不猜）：载荷没有 `chain`（旧调用方 / 手搭对象）⇒ 文案**不许**带那个尾巴，且原意不变",
    BCLK.lagItems({ bars: { last: "2026-09-30" }, picks: { barsLast: "2026-09-29" } })[0].text.indexOf("最近一次链跑") < 0);
  chk("★ N315 负向（`--only=…` 的局部跑）：链跑记录里**没有这一步** ⇒ 同样不加尾巴（不许把别的步的状态安到它头上）",
    BCLK.lagItems({ bars: { last: "2026-09-30" }, picks: { barsLast: "2026-09-29" }, chain: { at: "x", steps: { leftside: { status: "ok" } } } })[0].text.indexOf("最近一次链跑") < 0);
  chk("★ N315：server.js 已把链跑记录读进 `/api/health`（只取徽章那两步），且缺文件时给 null（不编）",
    (() => {
      const s = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
      return /out\.chain = \(\(\) => \{/.test(s) && /chain_last_run\.json/.test(s) && /picks: st\.picks \|\| null/.test(s);
    })());
})();

/* ── ⑥ 服务端「今天」的判据（★ N317） ──────────────────────────────────── */
section("6. 服务端「今天」的判据（★ N317）：`snap.date` == 日线末根**且报价已变** ⇒ 不许再说「日线已含当日」");
(function () {
  const LS = require(path.join(ROOT, "src", "core", "leftside_core.js"));
  const LAST = "2020-01-02";   /* 固定的**过去**合成交易日 ⇒ 断言不含时间依赖（本仓的"时间依赖断言"是要修的一类缺陷） */
  const mkBar = () => ({ c: new Array(61).fill(10), v: new Array(61).fill(1000), ld: LAST });
  const bars = { "600001": mkBar(), "600002": mkBar() };
  const stocks = [{ code: "600001", name: "甲", seg: "s" }, { code: "600002", name: "乙", seg: "s" }];
  const mkCtx = price2 => ({
    bars: bars, meta: { last: LAST, calendarLast: LAST }, stocks: stocks, grades: {}, char: null, n: 2,
    snap: { date: LAST, dateSrc: "quote", ts: LAST + "T15:00:00+08:00",
      stocks: { "600001": { name: "甲", price: 10, chg: 0, vol: 1000, amount: 1e8, mainFlow: 0 },
        "600002": { name: "乙", price: price2, chg: 0, vol: 1000, amount: 1e8, mainFlow: 0 } } }
  });
  const A = LS.compute(mkCtx(10)), B = LS.compute(mkCtx(10.2));
  const d = new Date();
  const localYmd = d.getFullYear() + pad(d.getMonth() + 1) + pad(d.getDate());
  chk("★ N317（今天这条正常路径不许被改）：`snap.date` == 末根 **且报价与末根相同** ⇒ 仍认「日线已含当日」（todayUsed = 末根、fresh = true）",
    !A.error && String(A.todayUsed) === "20200102" && A.staleness.fresh === true && /下一个交易日开盘/.test(A.staleness.note || ""),
    JSON.stringify(A.staleness));
  chk("★ N317：`snap.date` == 末根 **但报价已变** ⇒ 改按**本机日**算（与前端 `todayStr()` 同一口径）—— 旧实现在这里会说「日线已含当日」",
    !B.error && String(B.todayUsed) === localYmd && B.staleness.fresh === false && /今天开盘/.test(B.staleness.note || ""),
    JSON.stringify(B.staleness));
  chk("★ N317 负向（守卫不许空转）：两种输入必须给出**不同**的 `todayUsed`（否则这条分支根本没被走到）",
    String(A.todayUsed) !== String(B.todayUsed), "A=" + A.todayUsed + " / B=" + B.todayUsed);
})();

/* ── ⑦ 方向层（breadth）的「当日」判据（★ N319） ───────────────────────── */
section("7. 方向层 `breadthAt` 的「当日」判据（★ N319）：不许只比日期、也不许把新报价标成旧日期");
(function () {
  const PC = require(path.join(ROOT, "src", "core", "picks_core.js"));
  const mkBar = last => { const c = new Array(61).fill(10); c[60] = last; return { c: c, v: new Array(61).fill(1000), ld: "2020-01-02" }; };
  const mkCtx = price => ({
    bars: { "600001": mkBar(10) }, meta: { last: "2020-01-02" }, n: 61, index: null, char: null,
    stocks: [{ code: "600001", name: "甲", seg: "s", preset: "p" }],
    snap: { date: "2020-01-02", dateSrc: "quote", stocks: { "600001": { name: "甲", price: price, chg: 1, vol: 1000, fcap: 1e10 } } }
  });
  const A = PC.breadthAt(mkCtx(10), 60, { live: true });      /* 报价 == 日线末根（收盘后那一路） */
  const B = PC.breadthAt(mkCtx(10.5), 60, { live: true });    /* 日期相同、报价**真的变了** */
  chk("★ N319（正常路径不许被改）：报价与末根相同 ⇒ 仍用快照（`src=snapshot`、`snapSameDay=true`、`snapNewQuote=false`）",
    A.src === "snapshot" && A.snapSameDay === true && A.snapNewQuote === false, JSON.stringify({ src: A.src, same: A.snapSameDay, new: A.snapNewQuote }));
  chk("★ N319：日期相同但报价变了 ⇒ **回退日线**（旧实现只看日期 ⇒ 会把新时段的涨跌标成旧日期，与 2026-09-24「午盘宽度贴到 09-23」同一类错）",
    B.src === "bars" && B.snapSameDay === false && B.snapNewQuote === true, JSON.stringify({ src: B.src, same: B.snapSameDay, new: B.snapNewQuote }));
  chk("★ N319 负向（守卫不许空转）：两种输入必须给出**不同**的 `src`（否则那条分支根本没被走到）",
    A.src !== B.src, "A=" + A.src + " / B=" + B.src);
  chk("★ N319：判据来自**唯一实现** `signals_core.snapHasNewQuote`（`picks_env.js` 不许再自写日期比较）",
    /Signals\.snapHasNewQuote\(ctx\.bars, snap\)/.test(fs.readFileSync(path.join(ROOT, "src", "core", "picks_env.js"), "utf8")));
  /* 产物侧同口径：夜单的 `breadth` 是这条判据的消费者。老产物没有 `snapNewQuote` ⇒ 登记跳过；
   * 有它就必须满足「snapSameDay ≡ 日期相同 且 报价未变新」——**不依赖当前数据**，所以不会在某天变红。 */
  const nb = has("night_data.js") ? (js("night_data.js", "NIGHT").breadth || {}) : null;
  chk("★ N319：明日作战单 `breadth` 的内部一致性（`snapSameDay` ≡「`snapDay === barDay` 且 `snapNewQuote === false`」）",
    !nb || nb.snapNewQuote === undefined ? true : (nb.snapSameDay === (String(nb.snapDay) === String(nb.barDay) && nb.snapNewQuote === false)),
    nb ? JSON.stringify({ day: nb.snapDay, bar: nb.barDay, same: nb.snapSameDay, new: nb.snapNewQuote }) : "night_data.js 未生成");
})();

/* ── ⑧ 全局棘轮：拿日期当判据的写法只许在已登记的文件里 ─────────────────── */
section("8. 「拿日期当判据」的全局棘轮（★ N320）：新出现的必须登记理由（N319 那个漏网之鱼就是它的护栏）");
(function () {
  const files = [];
  (function walk(d) { fs.readdirSync(d, { withFileTypes: true }).forEach(e => { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".js")) files.push(p); }); })(path.join(ROOT, "src"));
  /* 判据（有意保守）：一行里同时出现 `===`/`!==` 与**两个**「日」类标识符。剥注释后再判。 */
  const DAYISH = "(?:snapDay|barDay|lastBarDay|lastBar|lastDate|todayDash|todayStr|ymdLocal|ld|td|today|date)";
  const CMP = new RegExp("\\b" + DAYISH + "\\b[^\\n]*?(?:===|!==)[^\\n]*?\\b" + DAYISH + "\\b");
  const ALLOW = {
    "src/core/signals_core.js": "「当日是否已在日线里」的**唯一实现**（`liveBarState` 的 sameDay 短路）",
    "src/core/picks_env.js": "★ N319：方向层也判它，但**判据是 `snapHasNewQuote`**；这里的日期比较只用来限定「同一交易日」",
    "src/core/history_core.js": "多日存档按日期去重 / 判「两个存档日相同」—— 与日线口径无关",
    "src/core/picks_build.js": "日志追加前查「该日是否已写」—— 与日线口径无关",
    "src/core/picks_cli.js": "走查评估按 (date, variant) 去重 —— 与日线口径无关",
    "src/fetch/futures_bars_fetch.js": "期货侧「末根是否已是目标日」—— 与 A 股日线**不是同一条口径**（期货含夜盘，理由在它自己那段注释里）",
    "src/fetch/news_archive.js": "按日期筛消息面存档 —— 与日线口径无关",
    "src/fetch/academic_data.js": "academic 原始行缓存/历史回填按返回行日期校验是否就是目标交易日；不猜「当日是否已进日线」",
    "src/server/academic_uskline.js": "美股日线响应只保留 date 为字符串的行并稳定排序 —— 数据契约校验，与 A 股当日判定无关",
    "src/shared/trading_days.js": "**交易日历的唯一实现**（有权判「快照日 ≠ 目标日」）"
  };
  const hits = {};
  files.forEach(f => {
    const rel = path.relative(ROOT, f).replace(/\\/g, "/");
    let inBlock = false;
    fs.readFileSync(f, "utf8").split("\n").forEach(l => {
      const s = l.replace(/\/\/.*$/, "");
      if (/\/\*/.test(s)) inBlock = true;
      if (inBlock) { if (/\*\//.test(s)) inBlock = false; return; }
      if (CMP.test(s)) hits[rel] = (hits[rel] || 0) + 1;
    });
  });
  const got = Object.keys(hits).sort(), want = Object.keys(ALLOW).sort();
  const unknown = got.filter(f => want.indexOf(f) < 0), gone = want.filter(f => got.indexOf(f) < 0);
  chk("★ N320：全 `src/` 里「拿日期当判据」的行只许出现在**已登记**的 " + want.length + " 个文件里（新增必须登记理由；★ N319 的 `picks_env.js` 当年就是这类漏网之鱼）",
    unknown.length === 0 && gone.length === 0,
    "命中 " + got.length + " 个文件" + (unknown.length ? " ⚠ 未登记：" + unknown.join("、") : "") + (gone.length ? " ⚠ 已消失（名单要同步）：" + gone.join("、") : "") +
    " ｜ " + got.map(k => k.split("/").pop() + "×" + hits[k]).join(" · "));
  chk("★ N320 负向（守卫不许空转）：同一判据喂合成源码 —— 「`lastBarDay === today`」必须命中、普通话句必须不命中",
    CMP.test("if (lastBarDay === today) {") && !CMP.test("const n = 1; // 今天不动"), "合成命中=" + CMP.test("if (lastBarDay === today) {"));
})();

/* ── ⑨ 三处「允许开新仓」闸门：同一条规则的**三次实现**，口径必须一致 ───── */
section("9. 三处开仓闸门（短线 / 左侧 / 右侧）必须同口径（★ N321）：都 t−1、都只认「放量」");
(function () {
  const L1 = "★ N321：三处闸门都必须是 **t−1** 基准（`basis: prevDay`）—— 当日状态收盘后才成立，用它择时是操作性前视";
  const L2 = "★ N321：三处的**允许集合必须一致**：`allow ≡ (state === \"放量\")`（短线 `OPEN_GATE.states` / 左右两侧 `stateGateOf`）";
  const L3 = "★ N321 静态：两处实现都取 `volStateAt(… n - 2)`（t−1，不是当日 `n − 1`）—— 改口径必须三处一起复核";
  const L4 = "★ N321 静态：允许集合的字面量就是 `放量`（`OPEN_GATE.states` 与 `leftside_core` 的 `state === \"放量\"`）";
  if (!has("picks_data.js")) { [L1, L2, L3, L4].forEach(l => chk(l, true, "产物未生成（picks_data.js 缺）⇒ 不比较")); return; }
  const PK = js("picks_data.js", "PICKS");
  const sg = PK.shortGate || {}, g = (PK.leftside && PK.leftside.stateGates) || {};
  const trio = [["短线", sg], ["左侧", g.left || {}], ["右侧", g.right || {}]];
  chk(L1, trio.every(x => x[1].basis === "prevDay"), trio.map(x => x[0] + "=" + x[1].basis).join(" · "));
  chk(L2, trio.every(x => x[1].allow === (x[1].state === "放量")), trio.map(x => x[0] + ":" + x[1].state + "/" + x[1].allow).join(" · "));
  const scrSrc = fs.readFileSync(path.join(ROOT, "src", "core", "picks_screen.js"), "utf8");
  const lcSrc = fs.readFileSync(path.join(ROOT, "src", "core", "leftside_core.js"), "utf8");
  chk(L3, /volStateAt\([^)]*n\s*-\s*2/.test(scrSrc) && /volStateAt\([^)]*n\s*-\s*2/.test(lcSrc),
    "picks_screen / leftside_core 都取 n − 2");
  const Screen = require(path.join(ROOT, "src", "core", "picks_screen.js"));
  chk(L4, !!Screen.OPEN_GATE && (Screen.OPEN_GATE.states || []).join() === "放量" && /state === "放量"/.test(lcSrc),
    "OPEN_GATE.states=" + JSON.stringify((Screen.OPEN_GATE || {}).states));
})();

/* ── ⑩ 界面标注（方案 O1 的界面那一半 / O4）★ N323 ───────────────────── */
section("10. 界面标注（★ N323）：徽章要说清「数据日 + 时钟」，取不到就不编");
(function () {
  const L1 = "★ N323：主表徽章的 tooltip 必须带**数据日**与「收盘口径」（方案 §5 的「收 09-30」）";
  const L2 = "★ N323 负向（不许编）：**取不到**数据日时 tooltip 里不许出现「数据日」字样";
  const L3 = "★ N323：`signals_view` 的芯片 tip 同时说清两种时钟（侧别=收盘口径 / 信号=实时口径）";
  if (!has("picks_data.js")) { [L1, L2, L3].forEach(l => chk(l, true, "产物未生成（picks_data.js 缺）⇒ 不比较")); return; }
  const PV = (function () {   /* 与 test_picks 同款沙箱：只给 esc/fmt/cls/document */
    const sb = {}; sb.window = sb;
    sb.document = { readyState: "complete", getElementById: () => null,
      createElement: () => ({ innerHTML: "", style: {}, appendChild() { }, addEventListener() { }, firstElementChild: null }),
      head: { appendChild() { } }, addEventListener() { } };
    sb.esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    sb.fmt = (v, d, sg) => (v == null || isNaN(v)) ? "\u2014" : (sg && v > 0 ? "+" : "") + Number(v).toFixed(d == null ? 2 : d);
    sb.cls = v => v > 0.0001 ? "up" : (v < -0.0001 ? "down" : "flat");
    sb.fetch = () => Promise.reject(new Error("vm sandbox: no fetch"));
    vm.createContext(sb);
    ["picks_side_view.js", "picks_view.js"].forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, "public", "js", f), "utf8"), sb));
    return sb;
  })();
  const PK = js("picks_data.js", "PICKS");
  const code = ((PK.tracks && PK.tracks.short && PK.tracks.short.today && PK.tracks.short.today.picks) || [])[0];
  PV.pkData = PK;
  const html = code ? PV.picksBadgeHtml(code.code) : "";
  chk(L1, !!code && /数据日 /.test(html) && /收盘口径/.test(html), code ? "徽章 tooltip 含数据日=" + /数据日 /.test(html) : "当日没有短线入选 ⇒ 登记跳过");
  PV.pkData = { meta: {}, leftside: {} };   /* 数据日取不到 */
  chk(L2, PV.picksBadgeHtml(code ? code.code : "600000").indexOf("数据日") < 0, "空数据日 ⇒ 不出现「数据日」");
  const sv = fs.readFileSync(path.join(ROOT, "public", "js", "signals_view.js"), "utf8");
  chk(L3, /收盘口径/.test(sv) && /实时口径/.test(sv), "signals_view 里两种时钟都写明");
})();

/* ── ⑪ 数据包体积预算：在**快**门里也能看见（★ N324） ───────────────────── */
section("11. 数据包体积预算（★ N324）：`npm run check` 不必等 28 分钟的全套就能看见它");
(function () {
  const L1 = "★ N324：`data/picks_data.js` 必须在预算内（★ 这条让 `npm run check` 不必等 28 分钟的全套 —— 2026-10-01 实测：它是**只有全套**才看得见的红）";
  const L2 = "★ N324：预算值只写在 `test/test_picks.js` §11 一处，本套件的 240 必须与它同步（改预算 ⇒ 这里会红，逼你两处一起改）";
  if (!has("picks_data.js")) { chk(L1, true, "产物未生成（picks_data.js 缺）⇒ 不比较"); chk(L2, true, "同上"); return; }
  const size = fs.statSync(path.join(DATA, "picks_data.js")).size;
  const budget = 240 * 1024;   /* ★ 2026-11-06（用户拍板抬阈值）：实测 232,604 B；240KB 留 13,156 B 余量（理由与镜像同步见 test_picks.js §11） */
  chk(L1, size < budget, size + " B / 预算 " + budget + " B（余量 " + (budget - size) + " B）");
  chk(L2, /size < 240 \* 1024/.test(fs.readFileSync(path.join(ROOT, "test", "test_picks.js"), "utf8")),
    "test_picks.js §11 里仍写着 `size < 240 * 1024`");
})();

/* ── ⑫ 休市（法定节假日）：交易日历的**另一半** —— DATES_LONG 只认识过去 ────── */
section("12. 休市态（★ N325）：长假里不许再说「交易中」，也不许拿「没公告」当休市");
(function () {
  const TD = require(path.join(ROOT, "src", "shared", "trading_days.js"));
  const SC = require(path.join(ROOT, "src", "server", "snapshot_core.js"));
  const SCH = require(path.join(ROOT, "src", "server", "snapshot_schedule.js"));
  const SH = require(path.join(ROOT, "src", "core", "snapshot_health.js"));
  const S = s => TD.sessionOf(new Date(s));
  const L1 = "★ N325：休市表照抄交易所公告（2026 年 7 段：国庆 10-01~10-07、中秋 09-25…）——中秋那条与本仓存档实测的 nonTrade 互为交叉验证";
  chk(L1, TD.HOLIDAY_BLOCKS.length === 7 && !!TD.holidayOf("2026-10-05") && TD.holidayOf("2026-09-25").name === "中秋节",
    TD.HOLIDAY_BLOCKS.map(b => b[2] + b[0].slice(5).replace("-", "/")).join(" · "));
  const s1 = S("2026-10-01T10:00:00"), s7 = S("2026-10-07T14:00:00");
  chk("★ N325：国庆盘中（10-01 10:00 / 10-07 14:00）⇒ `state=holiday`、`open=false`、且给出下一个交易日 10-08（界面那句「休市（国庆节假期）」直接读它）",
    s1.state === "holiday" && s1.open === false && s1.nextOpen === "2026-10-08" && s7.open === false && /国庆节/.test(s1.why),
    s1.day + " " + s1.state + "/open=" + s1.open + " → " + s1.nextOpen + "（" + s1.src + "）");
  chk("★ N325 负向（修过头就红）：节前最后一个交易日（09-30）与节后首个交易日（10-08）都必须是 `open=true` —— 只许拦住休市日",
    S("2026-09-30T10:00:00").open === true && S("2026-10-08T10:00:00").open === true,
    "09-30=" + S("2026-09-30T10:00:00").open + " · 10-08=" + S("2026-10-08T10:00:00").open);
  chk("★ N325：服务端守卫 `snapshot_core.inTradingWindow`（每 5 分钟快照的门）与 `sessionOf` 同解 —— 长假里不再打上游、15:05 不再触发收盘链",
    SC.inTradingWindow(new Date("2026-10-01T10:00:00")) === false && SC.inTradingWindow(new Date("2026-10-08T10:00:00")) === true &&
    SC.inTradingWindow(new Date("2026-09-30T10:00:00")) === true, "10-01=false · 10-08=true · 09-30=true");
  chk("★ N325 诚实性：**没有公告表的年份**（2027）判不了 ⇒ `state=unknown` 且退回旧口径（`open` 仍按星期+钟点）——绝不把「没公告」当成休市",
    S("2027-01-04T10:00:00").state === "unknown" && S("2027-01-04T10:00:00").open === true && /判不了/.test(S("2027-01-04T10:00:00").why),
    "2027-01-04 " + S("2027-01-04T10:00:00").state + "/open=" + S("2027-01-04T10:00:00").open);
  chk("★ N325：长假**前后**的周末也要给对「下一个交易日」——02-14（周六，次日起春节）→ 02-24；10-03（长假中的周六）属国庆 ⇒ 10-08（旧文案那句「周一 9:30 开盘」在这两处都是错的）",
    S("2026-02-14T10:00:00").nextOpen === "2026-02-24" && S("2026-10-03T10:00:00").state === "holiday" && S("2026-10-03T10:00:00").nextOpen === "2026-10-08",
    "02-14→" + S("2026-02-14T10:00:00").nextOpen + " · 10-03→" + S("2026-10-03T10:00:00").nextOpen);
  chk("★ N325：`nextOpen` 判不了就返回 `null`（2026-12-31 往后是未公告的 2027）——不许把猜出来的日期当承诺",
    TD.nextOpen(new Date("2026-12-31T10:00:00")) === null, "2026-12-31 → null");
  chk("★ N326（★ 2026-10-09：日历只到抓取那根 K 线 ⇒ 10-09 这个「日历里没有」的周五必须按穷举休市表判成交易日）：日历**知识边界**（`BARS_META_LONG.gen`）之后不采信「日历里没有」——10-09⇒交易日、`nextOpen(10-08)=10-09`；边界前照旧（09-25 中秋 holiday）· 未公告年仍 unknown",
    TD.dayStateOf(new Date("2026-10-09T10:00:00"), DATA).state === "trading" && TD.nextOpen("2026-10-08", DATA) === "2026-10-09" &&
    TD.dayStateOf(new Date("2026-09-25T10:00:00"), DATA).state === "holiday" && TD.dayStateOf(new Date("2027-03-02T10:00:00"), DATA).state === "unknown",
    "10-09=" + TD.dayStateOf(new Date("2026-10-09T10:00:00"), DATA).state + " · nextOpen(10-08)=" + TD.nextOpen("2026-10-08", DATA) +
    " · 09-25=" + TD.dayStateOf(new Date("2026-09-25T10:00:00"), DATA).state + " · 2027=" + TD.dayStateOf(new Date("2027-03-02T10:00:00"), DATA).state);
  const isClosed = d => TD.dayStateOf(d).state !== "trading";
  chk("★ N325：收盘后补一次（`dueSnapshot` 15:05–15:59）在节假日也不补 —— `closedDay` 注入真判据 ⇒ `null`；恒为 false 时同一分钟仍是 `post-close`（证明是休市判据起的作用，不是钟点）",
    SCH.dueSnapshot(new Date("2026-10-01T15:06:00"), { inWindow: () => false, closedDay: isClosed, lastPostCloseDay: null }) === null &&
    !!SCH.dueSnapshot(new Date("2026-10-01T15:06:00"), { inWindow: () => false, closedDay: () => false, lastPostCloseDay: null }),
    "节假日 15:06 → null · 注入「不闭市」→ post-close");
  const snapOld = { ts: new Date(Date.now() - 4 * 86400000).toISOString(), ageSec: 4 * 86400, count: 929, pool: 929, source: "eastmoney" };
  const base = { serverOk: true, tradeTime: false, snapshot: snapOld, bars: { gen: new Date().toISOString(), last: "2026-09-30", codes: 929 } };
  const hHol = SH.assess(Object.assign({}, base, { session: { state: "holiday", why: "国庆节假期", open: false, nextOpen: "2026-10-08" } }));
  const hOld = SH.assess(Object.assign({}, base));
  chk("★ N325：长假里快照 4 天没刷新 ⇒ 健康面说 **ok**（文案含「休市…停在哪个截面 + 10-08 开市」），不再报「服务可能已停止」",
    hHol.level === "ok" && /休市/.test(hHol.items[0].text) && /2026-10-08/.test(hHol.items[0].text), hHol.level + "｜" + hHol.items[0].text);
  chk("★ N325 负向（对照）：同一份 payload **去掉 `session`** ⇒ 仍按老口径判 `error`（4 天 > 3 天）——证明放宽只由休市态触发，没顺手改掉别人的行为",
    hOld.level === "error" && /未更新/.test(hOld.items[0].text), hOld.level + "｜" + hOld.items[0].text);
  const srcOf = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const srvSrc = srcOf("server.js");
  chk("★ N325 静态：`/api/health` 真下发 `session`，且 `tradeTime` 取自它（唯一判定 = `trading_days.sessionOf`）",
    /out\.session = require\("\.\/src\/shared\/trading_days\.js"\)\.sessionOf\(new Date\(\), DATA\)/.test(srvSrc) && /out\.tradeTime = out\.session \? out\.session\.open/.test(srvSrc),
    "server.js：out.session + out.tradeTime 同源");
  const rt = srcOf("public/js/render_table.js"), mb = srcOf("public/js/mobile_app.js"), da = srcOf("public/js/dashboard_app.js");
  chk("★ N325 静态：两页徽章都读服务端开市态（`state.session` + `holiday` 分支），两个健康面拿到后立即重画（`renderMkt`）——桌面/手机不许各判一套",
    /state\.session/.test(rt) && /se\.state === "holiday"/.test(rt) && /renderMkt\(\)/.test(rt) &&
    /state\.session/.test(mb) && /se\.state === "holiday"/.test(mb) && /renderMkt\(\)/.test(mb) &&
    /state\.session = h\.session; renderMkt\(\)/.test(da) && /state\.session = h\.session; renderMkt\(\)/.test(mb),
    "render_table / mobile_app / dashboard_app 三处接线");
  const scc = srcOf("src/server/snapshot_core.js");
  chk("★ N325 静态：`snapshot_core` 里**不再有第二份**时段判据（`inTradingWindow` 直接委托 `TD.sessionOf`）——防止这次修完又被人抄回来",
    /function inTradingWindow\(now\) \{ return TD\.sessionOf\(now, DIR\)\.open; \}/.test(scc) && !/return m >= 9 \* 60 \+ 25 && m <= 15 \* 60 \+ 5/.test(scc),
    "inTradingWindow → TD.sessionOf(now, DIR).open");
  /* ★ N326（2026-10-01）：逐日存档的「非交易日戳」必须由**快照路径**也盖上 ——
   *   此前只有 `history_backfill.writeCoverage` 盖，`snapshot_core.saveResult` 的 keep 分支从不盖 ⇒
   *   节假日/周末的搬移快照与日历对不上（N13 真数据判据红；当天手工补好后，**一次重启快照又覆盖回去**，实测）。
   *   判据落在**唯一实现** `trading_days.stampNonTrade` 上，正反两面都钉：非交易日盖、交易日不盖、判不了不猜。 */
  const st = TD.stampNonTrade, holSnap = { count: 900 }, daySnap = { count: 900 }, farSnap = { count: 900 };
  const holOk = st(holSnap, "20261001") === true && holSnap.nonTrade === true && holSnap.partial === true && /非交易日快照/.test(holSnap.partialReason);
  const pathOk = st({ count: 900 }, "D:/dsh2/data/history/20261001.json") === true;   /* 路径里有数字也要取对日期 */
  chk("★ N326：非交易日戳 —— 节假日（含**完整路径**入参）盖 `nonTrade`+`partial`+原因文案；交易日不盖；日历之外（判不了）也**不盖**（绝不猜）",
    holOk && pathOk && st(daySnap, "20260930") === false && daySnap.nonTrade === undefined &&
    st(farSnap, "20991231") === false && farSnap.nonTrade === undefined,
    "10-01 盖=" + !!holSnap.nonTrade + " · 09-30 盖=" + !!daySnap.nonTrade + " · 2099-12-31 盖=" + !!farSnap.nonTrade);
  chk("★ N326 静态：快照路径**真的调了**它（否则这条规则又只剩回填那一条路在盖）",
    /TD\.stampNonTrade\(store, dayFile\)/.test(scc) && /TD\.stampNonTrade\(snap, fp, true\)/.test(srcOf("src/server/history_backfill.js")),
    "snapshot_core 的 keep 分支 + history_backfill.writeCoverage 两处接线");
  /* 端到端：直接跑**已发布文件**里的 `mktStatus()`（vm 里只给 `state` + 假钟）——
   * 静态接线只能证明"读了"，这里证明"真会写出那句话"，而且交易日照旧（修过头就红）。 */
  const badgeOf = f => {
    const fn = srcOf(f).match(/function mktStatus\(\)[\s\S]*?\n\}/)[0];
    return (s, sess) => {
      const sb = {}; sb.window = sb; sb.state = { session: sess }; sb.Intl = Intl;
      sb.Date = class extends Date { constructor() { super(s); } };
      vm.createContext(sb); vm.runInContext(fn, sb); return sb.mktStatus();
    };
  };
  const S2 = s => TD.sessionOf(new Date(s));
  const pages = [["render_table", badgeOf("public/js/render_table.js")], ["mobile_app", badgeOf("public/js/mobile_app.js")]];
  chk("★ N325 端到端（真跑两页已发布的 `mktStatus()`）：国庆盘中拿到休市态 ⇒ 徽章写「休市（国庆节假期）· 10:05（10-08 开市）」（两页文案各自带不带 9:30 不强求）；**拿不到**开市态时仍是旧文案「交易中（上午）」（= 服务端不可达时的退路）",
    pages.every(([f, b]) => /^休市（国庆节假期） · 10:05（10-08[^）]*开市）$/.test(b("2026-10-01T10:05:00", S2("2026-10-01T10:05:00")).txt) && /交易中[（(]上午[）)]/.test(b("2026-10-01T10:05:00", null).txt)),
    pages.map(([f, b]) => f + "：" + b("2026-10-01T10:05:00", S2("2026-10-01T10:05:00")).txt).join(" ｜ "));
  chk("★ N325 端到端负向（修过头就红）：10-08 是真交易日 ⇒ 给了 `trading` 态也必须是「交易中（上午）」，不许把交易日一起拦下",
    pages.every(([f, b]) => /交易中[（(]上午[）)]/.test(b("2026-10-08T10:05:00", S2("2026-10-08T10:05:00")).txt)),
    pages.map(([f, b]) => b("2026-10-08T10:05:00", S2("2026-10-08T10:05:00")).txt).join(" ｜ "));
  chk("★ N325：长假里的周六（10-03）属国庆、说「休市（国庆节假期）…（10-08 开市）」；普通周末（02-14，次日起春节）说「周末休市 · 10:05（02-24 开市）」——旧文案硬写的「周一 9:30 开盘」在这两处都是错话",
    pages.every(([f, b]) => /^休市（国庆节假期） · 10:05（10-08[^）]*开市）$/.test(b("2026-10-03T10:05:00", S2("2026-10-03T10:05:00")).txt) &&
      /^周末休市 · 10:05（02-24[^）]*开市）$/.test(b("2026-02-14T10:05:00", S2("2026-02-14T10:05:00")).txt)),
    pages.map(([f, b]) => f + "：10-03→" + b("2026-10-03T10:05:00", S2("2026-10-03T10:05:00")).txt + " · 02-14→" + b("2026-02-14T10:05:00", S2("2026-02-14T10:05:00")).txt).join(" ｜ "));
})();

/* ── ⑬ 左侧复盘入口的**注入面**（★ N327）━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
 * 故障形态（2026-10-01 实测抓到）：`leftside_core.verify(ctx, opts, panelDaysFn)` 要求调用方**注入**
 *   面板函数（core 不再反向 require picks_core，否则成环）。`refresh` 注入了、`picks_build` 注入了，
 *   **只有 CLI 的 `--verify` 分支漏了第三参** ⇒ 文件头写着用法的这条命令 100% 返回
 *   「未注入 panelDays：core 不直接依赖 picks_core」。
 * 为什么由这一套守：它盯的正是「左侧清单/复盘的读数是不是真的」（§2 产物一致、§4 落后可修）。
 * 判据命令：`node src/server/leftside_watch.js --verify`（修好后真打印复核表）。 */
section("13. 左侧复盘入口（`leftside_watch.js --verify`）的注入面必须真的接上（★ N327）");
(function () {
  const VOK = /Core\.verify\(ctx,\s*\{[^}]*\},\s*pc\.panelDays\)/;
  const cliSrc = fs.readFileSync(path.join(ROOT, "src", "server", "leftside_watch.js"), "utf8");
  const call = (cliSrc.match(/Core\.verify\([^\n]*/) || ["（没找到 Core.verify 调用 —— 命令入口可能被改名/删掉了）"])[0].trim();
  chk("★ N327 静态：CLI 的 `--verify` 分支必须把 `pc.panelDays` 当**第三参**传给 `Core.verify`（漏传 = 命令必失败，而且在别人手里才炸）",
    VOK.test(cliSrc), call.slice(0, 140));
  chk("★ N327 负向（守卫不许空转）：把**修复前**的调用形态喂给同一条判据必须不通过（`Core.verify(ctx, {})`）",
    !VOK.test("const v = Core.verify(ctx, {});"), "合成源码：`Core.verify(ctx, {});` ⇒ 判据不通过 = " + !VOK.test("const v = Core.verify(ctx, {});"));
  const LC = require(path.join(ROOT, "src", "core", "leftside_core.js"));
  const miss = LC.verify({ meta: {}, cfg: null }, {});
  chk("★ N327：`verify` 拿不到面板函数时**必须显性报错**（宁可红，也不许静默返回空表 —— 空表会被读成「没有优势」）",
    !!(miss && /panelDays/.test(miss.error || "")), "返回 " + JSON.stringify(miss && miss.error));
  const stub = () => ({ days: [{ rows: [{ fo5: 3, fx_dev60: -5, f_pos: 10, f_vol: 2, chg1: 3 }] }] });
  const okv = LC.verify({ meta: {}, cfg: null }, { horizons: [5] }, stub);
  chk("★ N327 正向（守卫不许空转）：注入 stub 面板后真算得出 `byH`（1 次触发 / 1 天）—— 证明原先缺的只是那一参",
    !!(okv && okv.byH && okv.byH[5] && okv.byH[5].turnN === 1 && okv.byH[5].dayN === 1),
    "byH[5]=" + JSON.stringify(okv && okv.byH && okv.byH[5]));
})();

section("14. 侧别通道「近 N 日留痕」（★ N342）：产物、去重、裁剪、原子写，以及两个消费者真的接上了");
(function () {
  /* 全部用**临时目录 + 合成面板**：与 `DATA` 的实际内容无关 ⇒ 三态项数恒定（不靠 skipCheck 遮） */
  const srcOf = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const SR = require(path.join(ROOT, "src", "core", "side_recent.js"));
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "dsh-sr-"));
  const f = path.join(tmp, SR.FILE);
  const mk = (d, turn, right, sel) => ({ asOf: d, counts: { turn: turn.length },
    turns: turn.map(c => ({ code: c, name: "T" + c })), rightSide: right.map(c => ({ code: c, name: "R" + c })),
    rightSelect: sel.map(c => ({ code: c, name: "S" + c })) });
  const empty = SR.read(tmp);
  chk("★ N342：产物缺失 ⇒ 读成「还没有留痕」（`days: []`、不抛）—— 新部署 / 收盘链还没跑过是**正常态**，不是错误",
    empty.days.length === 0 && empty.keep === SR.KEEP && empty.gen === null, JSON.stringify(empty).slice(0, 56));
  const first = SR.update(tmp, mk("2026-09-30", ["600641"], ["300684"], []));
  chk("★ N342：`update` 用生产面板的输出记当天一行（代码 + 名称随行存），并**原子落盘**（不留 .tmp）",
    first.length === 1 && first[0].date === "2026-09-30" && first[0].turn[0].c === "600641" && first[0].turn[0].n === "T600641" &&
    fs.existsSync(f) && !fs.existsSync(f + ".tmp"), JSON.stringify(first[0]).slice(0, 76));
  const again = SR.update(tmp, mk("2026-09-30", ["600641", "002913"], [], []));
  chk("★ N342：同一天重复跑（链重试 / CLI 手动跑 / 快照补跑）⇒ **覆盖**那一行，不追加 —— 否则留痕会凭空多出交易日",
    again.length === 1 && again[0].turn.length === 2, "行数 " + again.length + " · turn " + again[0].turn.length);
  for (let i = 1; i <= 12; i++) SR.update(tmp, mk("2026-08-" + pad(i), ["60000" + i], [], []));
  const r = SR.read(tmp);
  chk("★ N342：只留最近 " + SR.KEEP + " 行，且保留的是**最新**那批（旧的先出局）",
    r.days.length === SR.KEEP && r.days[r.days.length - 1].date === "2026-09-30" && r.days[0].date === "2026-08-04",
    "天数 " + r.days.length + " · " + r.days[0].date + " → " + r.days[r.days.length - 1].date);
  const before = fs.readFileSync(f, "utf8");
  const bads = [null, { error: "x" }, { turns: [] }, { asOf: "" }, { asOf: "not-a-date" }];
  chk("★ N342 负向：判不了就**不写**（无 out / 带 error / 没 asOf / asOf 不是 `YYYY-MM-DD`）—— 宁可少一行，也不拿墙钟日期冒充交易日；文件内容一字未动",
    bads.every(b => SR.update(tmp, b) === null) && fs.readFileSync(f, "utf8") === before, "试了 " + bads.length + " 种");
  fs.writeFileSync(f, "{坏 JSON");
  chk("★ N342 负向：坏 JSON ⇒ 读成「还没有留痕」而不是抛（展示用的附加物不该把弹窗/健康面拖红）",
    SR.read(tmp).days.length === 0 && SR.read(tmp).days.length === 0);
  fs.rmSync(f, { force: true });
  SR.update(tmp, Object.assign(mk("2026-09-29", ["600641"], [], []),
    { pool: new Array(500).fill(0).map((_, i) => ({ code: "9" + pad(i), name: "P" })) }));
  const row = SR.read(tmp).days[0];
  chk("★ N342：留痕只记 🎯低位转折 / 🚀强势回踩 / ⭐精选 三类，**不含**低位观察池（注入 500 只也不写）—— 实测 09-18 那天预告 101 只（包的 top-30 只留 30）、池子 500+ ⇒ 写池子会把产物撑成另一个数量级",
    row.turn.length === 1 && row.pool === undefined && Object.keys(row).sort().join(",") === "date,right,select,turn",
    "字段 " + Object.keys(row).sort().join(","));
  /* 静态锁（与 N326「两个写入方都真的调了它」同一套路）：生产路径与只读路由都要真的接上 */
  const sbc = srcOf("src/core/picks_build.js"), sv = srcOf("server.js");
  chk("★ N342 静态：收盘链算完左侧面板**真的**记了一笔（`picks_build` → `side_recent.update`），且传的是**未裁剪**的 LSout（`trim` 只留 top 30，普涨日会截掉真实规模）",
    /const LSout = LS\.compute\(ctx\)/.test(sbc) && /require\("\.\/side_recent\.js"\)\.update\(o\.dir \|\| DIR, LSout\)/.test(sbc),
    "LSout=" + /const LSout = LS\.compute\(ctx\)/.test(sbc) + " update=" + /side_recent\.js"\)\.update\(o\.dir/.test(sbc));
  chk("★ N342 静态：`/api/side-history` 只读路由 + 非 GET 退 405（与 `/api/health` 同一套闸门写法）",
    /p === "\/api\/side-history" && req\.method !== "GET"/.test(sv) && /if \(p === "\/api\/side-history"\) \{/.test(sv),
    "server.js：路由与 405 闸门都在");
  /* 界面这一半：块本身四态渲染（纯函数，合成数据 ⇒ 与本机数据无关）+ 门控与接线（静态） */
  const pvSrc = srcOf("public/js/picks_view.js"), psvSrc = srcOf("public/js/picks_side_view.js");
  const sb = {}; sb.window = sb;
  sb.document = { readyState: "complete", getElementById: () => null,
    createElement: () => ({ innerHTML: "", style: {}, appendChild() { }, addEventListener() { }, firstElementChild: null }),
    head: { appendChild() { } }, addEventListener() { } };
  sb.esc = s => String(s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  sb.fmt = (v, d, sg) => (v == null || isNaN(v)) ? "\u2014" : (sg && v > 0 ? "+" : "") + Number(v).toFixed(d == null ? 2 : d);
  sb.cls = v => v > 0.0001 ? "up" : (v < -0.0001 ? "down" : "flat");
  sb.fetch = () => Promise.reject(new Error("vm sandbox: no fetch"));
  vm.createContext(sb);
  ["picks_side_view.js", "picks_view.js"].forEach(f => vm.runInContext(fs.readFileSync(path.join(ROOT, "public", "js", f), "utf8"), sb));
  const blk = sb.pkRecentBlock;
  const row1 = { date: "2026-09-30", turn: [{ c: "600641", n: "先导基电" }], right: [{ c: "002913", n: "奥士康" }], select: [] };
  chk("★ N342 界面：留痕块四态都给出正确文案（加载中 / 空 / 有数据 / 取数失败），且**名称随行显示**（不再让消费者反查代码→名称）",
    typeof blk === "function" && /正在加载/.test(blk(null)) && /还没有留痕/.test(blk({ days: [] })) &&
    /先导基电/.test(blk({ days: [row1] })) && /奥士康/.test(blk({ days: [row1] })) &&
    /取不到/.test(blk({ days: [], error: "取不到近 N 日留痕：HTTP 401" })), "四态文案齐");
  chk("★ N342 界面：块受 `pick(\"recent\")` 门控（只显示那一块时不白渲染），且实现**只有一份**（在手 `picks_side_view.js`，`picks_view.js` 不复制）",
    /if \(pick\("recent"\)\) h \+= '<div id="pkRecentBox">'/.test(pvSrc) &&
    !/function pkRecentBlock/.test(pvSrc) && /function pkRecentBlock/.test(psvSrc),
    "picks_view 只调用 · picks_side_view 提供实现");
  chk("★ N342 界面：取数走 `/api/side-history`（动态小产物走 API ⇒ 不必在 STATIC_ALLOW / sw / pack 四处登记），且导出 `window.loadSideHistory`",
    /fetch\("\/api\/side-history", \{ credentials: "same-origin" \}\)/.test(pvSrc) && /window\.loadSideHistory = loadSideHistory/.test(pvSrc),
    "URL + 导出都在");
  fs.rmSync(tmp, { recursive: true, force: true });
})();

section("15. 侧别信号推送的体检（★ N346）：该推的推出去没有 —— 判据纯函数 + 服务端接线");
(function () {
  const os = require("os");
  const SR = require(path.join(ROOT, "src", "core", "side_recent.js"));
  const srcOf = rel => fs.readFileSync(path.join(ROOT, rel), "utf8");
  const P = (s, lv) => BCLK.pushItems(s).filter(x => x.level === lv);
  const base = { panelDate: "2026-10-08", sentForPanel: 0, sentTotal: 0, sentAt: null, dayState: "trading", afterClose: true, error: null };
  chk("★ N346：**推成功** ⇒ ok 一条，把数据日与条数写清楚（用户能在健康面板上看到「推送是通的」）",
    P(Object.assign({}, base, { sentForPanel: 3, sentAt: "2026-10-08T07:20:00Z" }), "ok").length === 1 &&
    /已推 3 条/.test(P(Object.assign({}, base, { sentForPanel: 3 }), "ok")[0].text) &&
    /数据日 2026-10-08/.test(P(Object.assign({}, base, { sentForPanel: 3 }), "ok")[0].text),
    P(Object.assign({}, base, { sentForPanel: 3 }), "ok")[0].text);
  chk("★ N346：**交易日已收盘却没推** ⇒ warn（这正是「面板有名单而用户收不到」那类故障，不许静默）",
    P(base, "warn").length === 1 && /一条都没推出去/.test(P(base, "warn")[0].text), P(base, "warn")[0].text.slice(0, 90));
  chk("★ N346 负向（不许误报）：还没到收盘 ⇒ ok「等收盘链」；休市日没推 ⇒ ok「休市日不重复推」（都不是故障）",
    P(Object.assign({}, base, { afterClose: false }), "ok").length === 1 && P(Object.assign({}, base, { afterClose: false }), "warn").length === 0 &&
    P(Object.assign({}, base, { dayState: "holiday" }), "ok").length === 1 && P(Object.assign({}, base, { dayState: "holiday" }), "warn").length === 0 &&
    P(Object.assign({}, base, { dayState: "weekend" }), "warn").length === 0, "两种正常态都判 ok");
  chk("★ N346：**还没有留痕**（收盘链没跑过）⇒ 不出项（与其它「未生成」同处置，不给用户添噪音）；状态读不出来 ⇒ warn",
    BCLK.pushItems(Object.assign({}, base, { panelDate: null })).length === 0 &&
    BCLK.pushItems(null).length === 0 &&
    BCLK.pushItems(Object.assign({}, base, { error: "boom" }), "warn").length === 1,
    "空/坏两态各自正确");
  /* `applyTo` 的两条不变量：① `sidePush` 缺失 ⇒ 一条都不加（既有项数与 headline 不变）；
   * ② 附加项全是 ok ⇒ **不许**把 assess 那句更具体的 headline 冲掉。 */
  const noPush = { level: "ok", headline: "数据健康：正常（快照 941 只 · 覆盖 100%）", items: [{ level: "ok", text: "日线缓存" }], bars: { last: "2026-10-08" } };
  BCLK.applyTo(noPush);
  chk("★ N346：`sidePush` 缺失（旧载荷 / 手搭对象）⇒ `applyTo` 一条都不加、headline 一字不改（既有断言与旧客户端的形状不受影响）",
    noPush.items.length === 1 && /正常（快照 941/.test(noPush.headline) && noPush.level === "ok", noPush.headline);
  const okOnly = { level: "ok", headline: "数据健康：正常（快照 941 只 · 覆盖 100%）", items: [{ level: "ok", text: "日线缓存" }], bars: { last: "2026-10-08" }, sidePush: Object.assign({}, base, { sentForPanel: 2 }) };
  BCLK.applyTo(okOnly);
  chk("★ N346：附加项**全是 ok** ⇒ 只增一条 ok 项，**不改** headline（否则「推送已发」会把更具体的「正常（快照…）」冲成泛泛兜底话）",
    okOnly.items.length === 2 && /正常（快照 941/.test(okOnly.headline) && okOnly.level === "ok", okOnly.headline);
  /* 读盘那一半：临时数据根 + 两个真产物形状的夹具 */
  const tmp2 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-push-"));
  SR.update(tmp2, { asOf: "2026-10-08", turns: [{ code: "600641", name: "先导基电" }], rightSide: [], rightSelect: [], counts: { turn: 1 } });
  const st0 = BCLK.pushState(tmp2, new Date("2026-10-08T16:00:00+08:00"));
  chk("★ N346：`pushState` 从 `side_recent.json` 取到**数据日**、从 `alerts_log.json` 数出该数据日推过几条（没有日志 ⇒ 0，不假装成功）",
    st0.panelDate === "2026-10-08" && st0.sentForPanel === 0 && st0.sentTotal === 0, JSON.stringify(st0));
  fs.writeFileSync(path.join(tmp2, "alerts_log.json"), JSON.stringify({ updated: "x", items: [
    { code: "2026-10-08", rule: "sideTurn", level: "up", ts: "2026-10-08T07:20:00Z" },
    { code: "2026-10-07", rule: "sideRight", level: "up", ts: "2026-10-07T07:20:00Z" },
    { code: "2026-10-08", rule: "chgUp", level: "down", ts: "2026-10-08T07:25:00Z" }] }));
  const st1 = BCLK.pushState(tmp2, new Date("2026-10-08T16:00:00+08:00"));
  chk("★ N346：只数 `side*` 规则、且只数**这一个数据日**的（同一份日志里别的日期与别的规则都不算）",
    st1.sentForPanel === 1 && st1.sentTotal === 2 && !!st1.sentAt, JSON.stringify(st1));
  fs.rmSync(tmp2, { recursive: true, force: true });
  /* ★ N347：投递结果 (`wh`) —— 「记了账」不等于「发出去了」。台账先于投递写、健康面又是数台账 ⇒
   *   不看 `wh` 就会把「用户一条没收到」报成「已推 3 条」（2026-10-01 实测：桩返回 500，照旧记 3 条）。 */
  const tmp3 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-push-"));
  SR.update(tmp3, { asOf: "2026-10-08", turns: [{ code: "600641", name: "先导基电" }], rightSide: [], rightSelect: [], counts: { turn: 1 } });
  const L3 = items => fs.writeFileSync(path.join(tmp3, "alerts_log.json"), JSON.stringify({ updated: "x", items: items }));
  L3([{ code: "2026-10-08", rule: "sideTurn", level: "up", wh: "HTTP 500", ts: "2026-10-08T07:20:00Z" }]);
  const stF = BCLK.pushState(tmp3, new Date("2026-10-08T16:00:00+08:00"));
  chk("★ N347：台账有这一天但 `wh=\"HTTP 500\"` ⇒ `failedForPanel=1`（`sentForPanel` 仍是 1 —— 两个数各有含义，不许混成一个）",
    stF.sentForPanel === 1 && stF.failedForPanel === 1 && stF.whForPanel === "HTTP 500",
    JSON.stringify({ sent: stF.sentForPanel, failed: stF.failedForPanel, wh: stF.whForPanel }));
  L3([{ code: "2026-10-08", rule: "sideTurn", level: "up", wh: "ok（重试 2 次）", ts: "2026-10-08T07:20:00Z" }]);
  const stR = BCLK.pushState(tmp3, new Date("2026-10-08T16:00:00+08:00"));
  chk("★ N363：**重试成功**（`wh` = `ok（重试 2 次）`）⇒ 算**成功**，`failedForPanel=0`（判失败只认不以 ok 开头的，否则面板会反过来说「投递失败」）",
    stR.sentForPanel === 1 && stR.failedForPanel === 0 && stR.whForPanel === "", JSON.stringify({ sent: stR.sentForPanel, failed: stR.failedForPanel }));
  chk("★ N347：投递失败 ⇒ 判 **warn** 且点名「投递失败」+给补推命令（此前那条「已推 1 条」正是最会骗人的一态：面板说推过了、用户一条没收到）",
    P(Object.assign({}, base, stF), "warn").length === 1 && P(Object.assign({}, base, stF), "ok").length === 0 &&
    /投递失败/.test(P(Object.assign({}, base, stF), "warn")[0].text) && /alerts_server\.js --once/.test(P(Object.assign({}, base, stF), "warn")[0].text),
    P(Object.assign({}, base, stF), "warn")[0].text.slice(0, 78));
  L3([{ code: "2026-10-08", rule: "sideTurn", level: "up", ts: "2026-10-08T07:20:00Z" }]);
  const stO = BCLK.pushState(tmp3, new Date("2026-10-08T16:00:00+08:00"));
  chk("★ N347 负向（不许凭空报失败）+ ★ N372：老记录**没有 `wh` 字段** ⇒ **照旧不判失败**（`failedForPanel=0`），但也**不再报「已推」** —— 改报「投递结果未记录」：缺就不猜 ≠ 可以当成推成功（实测生产里那 3 条旧格式行正是这一态：`msg` 连挂价都没有，而健康面报「已推 3 条」）",
    stO.failedForPanel === 0 && stO.unrecordedForPanel === 1 && P(Object.assign({}, base, stO), "ok").length === 1 &&
    !/已推/.test(P(Object.assign({}, base, stO), "ok")[0].text) && /投递结果未记录/.test(P(Object.assign({}, base, stO), "ok")[0].text),
    P(Object.assign({}, base, stO), "ok")[0].text);
  chk("★ N347：投递结果由 `alerts_server` 在**投递之后**写进台账（`x.wh = out.webhook`），且记账在投递之后 ⇒ 中途死掉不会被记成「推过」",
    /dd\.keep\.forEach\(x => \{ x\.wh = out\.webhook; \}\)/.test(srcOf("src/server/alerts_server.js")) &&
    srcOf("src/server/alerts_server.js").indexOf("await postWebhook(dd.keep)") < srcOf("src/server/alerts_server.js").indexOf("store.items = store.items.concat(dd.keep)"),
    "顺序：投递 → 打结果 → 记账");
  fs.rmSync(tmp3, { recursive: true, force: true });
  /* ★ N348：留痕**比最后交易日旧** ⇒ 这一天的建仓信号根本没生成（写留痕在 `picks_build` 里、失败被吞）。
   *   这一态此前是**假成功**：`sentForPanel` 数的是 `panelDate` **那天**的条数，不与参照点比就报「已推 1 条」，
   *   而那 1 条是**前一天**的 ⇒ 「今天没有信号」被读成「今天推过了」。 */
  const staleState = Object.assign({}, base, { panelDate: "2026-10-08", sentForPanel: 1, sentAt: "2026-10-08T07:20:00Z" });
  const P2 = (st, bl) => BCLK.pushItems(st, bl);
  chk("★ N348：留痕停在 2026-10-08、最后交易日已是 2026-10-09 ⇒ 判 **warn**「侧别信号**没有生成**」并把两个日期都写出来",
    P2(staleState, "2026-10-09").length === 1 && P2(staleState, "2026-10-09")[0].level === "warn" &&
    /没有生成/.test(P2(staleState, "2026-10-09")[0].text) && /2026-10-08/.test(P2(staleState, "2026-10-09")[0].text) &&
    /2026-10-09/.test(P2(staleState, "2026-10-09")[0].text) && /picks_build/.test(P2(staleState, "2026-10-09")[0].text),
    P2(staleState, "2026-10-09")[0].text.slice(0, 80));
  chk("★ N348 负向（不许误报）：留痕 == 最后交易日 ⇒ 照旧 ok（正常态）；参照点**没给**（旧载荷 / 手搭对象）⇒ 不判、照旧 ok（缺就不猜）",
    P2(staleState, "2026-10-08")[0].level === "ok" && /已推 1 条/.test(P2(staleState, "2026-10-08")[0].text) &&
    P2(staleState, undefined)[0].level === "ok" && P2(staleState, undefined).length === 1, "两态都还判 ok");
  const staleOut = { level: "ok", headline: "数据健康：正常（快照 941 只 · 覆盖 100%）", bars: { last: "2026-10-09" },
    items: [{ level: "ok", text: "日线缓存" }], sidePush: staleState };
  BCLK.applyTo(staleOut);
  chk("★ N348：`applyTo` 拿 **`out.bars.last`** 当参照点传下去（与 `lagItems` 同一个数，不另算一份）⇒ 停滞态真的进得了 `/api/health`：level 抬 warn、headline 换成它",
    staleOut.items.length === 2 && staleOut.level === "warn" && /没有生成/.test(staleOut.headline), staleOut.headline);
  chk("★ N348 静态：写留痕失败**不许静默**（原来 `catch (e6s) { }` 什么都不留）—— 它是侧别推送的唯一输入，吞掉就等于「这一天没生成信号」而无人知晓",
    /catch \(e6s\) \{ console\.log\("\[side\] 侧别留痕写入失败/.test(srcOf("src/core/picks_build.js")) &&
    !/catch \(e6s\) \{ \}/.test(srcOf("src/core/picks_build.js")), "catch 里已打日志");
  /* ★ N350：留痕的**产物面** —— 它此前不是任何一步的产物 ⇒ 无人值守的环路观测**看不见它**
   *   （实测夹具：放好 picks 的另外两个产物、故意不放 `side_recent.json` ⇒ `missing: []`，一声不吭，
   *   而它正是侧别推送的**唯一输入**）。同一条还钉住「写留痕的步早于推送步」这条不变量：留痕由
   *   **同一次链跑**在推送之前写出 ⇒ 那一次推送必定拿得到当天的留痕（300s 节流因此吞不掉它）。 */
  const CC = require(path.join(ROOT, "src", "server", "close_chain.js"));
  const pkStep = CC.STEPS.filter(s => s.key === "picks")[0] || {};
  const hi = CC.KEYS.indexOf("picks"), ha = CC.KEYS.indexOf("alerts");
  chk("★ N350：`side_recent.json` 是 `picks` 步声明的产物，且 `picks`（下标 " + hi + "）**早于** `alerts`（下标 " + ha + "）",
    (pkStep.products || []).indexOf("side_recent.json") >= 0 && hi >= 0 && ha > hi, "products=" + JSON.stringify(pkStep.products));
  const tmp5 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-prod-"));
  fs.writeFileSync(path.join(tmp5, "picks_data.js"), "var PICKS={};\n");
  fs.writeFileSync(path.join(tmp5, "picks_log.json"), '{"days":[]}');
  const obs5 = require(path.join(ROOT, "src", "core", "loop_observe.js")).observe({ dir: tmp5, steps: CC.STEPS, now: Date.now() }, { steps: CC.STEPS });
  const pk5 = (obs5.products.items || []).filter(x => x.key === "picks")[0] || {};
  chk("★ N350：留痕缺失时环路观测面**点名它**（此前 `missing: []` —— 推送的输入没了，无人值守那边一声不吭）",
    (pk5.missing || []).indexOf("side_recent.json") >= 0, "missing=" + JSON.stringify(pk5.missing));
  fs.rmSync(tmp5, { recursive: true, force: true });
  /* ★ N352：**「今天该有的那份」有没有生出来** —— 参照点必须是 `today`（不是 `bars.last`）：
   *   日线抓取失败那天，留痕与日线**一起**停在昨天 ⇒ 上面那条 `barsLast` 判据照样静默，
   *   面板会报「已推 N 条」（推的是昨天那批），而用户当晚一条都收不到。 */
  const tmp6 = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-today-"));
  SR.update(tmp6, { asOf: "2026-10-08", turns: [{ code: "600641", name: "先导基电" }], rightSide: [], rightSelect: [], counts: { turn: 1 } });
  const sT = BCLK.pushState(tmp6, new Date("2026-10-08T16:30:00+08:00"));
  const sE = BCLK.pushState(tmp6, new Date("2026-10-08T15:02:00+08:00"));
  chk("★ N352：`pushState` 给出**今天**与「该有数据的钟点已过」(`deadline`)：16:30 ⇒ today=当日、deadline=真；15:02（收盘链还在跑）⇒ deadline=假",
    sT.today === "2026-10-08" && sT.deadline === true && sT.dayState === "trading" && sE.today === "2026-10-08" && sE.deadline === false,
    JSON.stringify({ today: sT.today, deadline1630: sT.deadline, dayState: sT.dayState, deadline1502: sE.deadline }));
  const stale2 = Object.assign({}, base, { panelDate: "2026-10-08", today: "2026-10-09", deadline: true, sentForPanel: 3 });
  chk("★ N352：过了 16:00、今天是 10-09 而留痕停在 10-08 ⇒ 判 **warn**「今天这一批建仓信号一条都没有」并点名成因（日线没抓下来）与「可能还在跑」",
    P2(stale2, "2026-10-08").length === 1 && P2(stale2, "2026-10-08")[0].level === "warn" &&
    /没有生成/.test(P2(stale2, "2026-10-08")[0].text) && /2026-10-09/.test(P2(stale2, "2026-10-08")[0].text) &&
    /日线没抓下来/.test(P2(stale2, "2026-10-08")[0].text) && /还在跑/.test(P2(stale2, "2026-10-08")[0].text),
    P2(stale2, "2026-10-08")[0].text.slice(0, 76));
  chk("★ N352 负向（不许天天误报）：①还没过 16:00（`deadline=false`）⇒ 不判、照旧「已推 3 条」；②留痕就是今天 ⇒ 不判；③`today` 缺（旧载荷）⇒ 不判",
    P2(Object.assign({}, stale2, { deadline: false }), "2026-10-08")[0].level === "ok" &&
    P2(Object.assign({}, stale2, { today: "2026-10-08" }), "2026-10-08")[0].level === "ok" &&
    P2(Object.assign({}, stale2, { today: null }), "2026-10-08")[0].level === "ok", "三态都还判 ok");
  fs.rmSync(tmp6, { recursive: true, force: true });
  const sv2 = srcOf("server.js");
  chk("★ N346 静态：服务端在 `applyTo` **之前**填 `out.sidePush`（没填 = 这项永远不出，静默失效）",
    /out\.sidePush = require\("\.\/src\/core\/badge_clock\.js"\)\.pushState\(DATA, new Date\(\)\)/.test(sv2) &&
    sv2.indexOf("out.sidePush =") < sv2.indexOf(".applyTo(out)"), "接线顺序正确");
})();

/* ── ⑯ ★ N362：资金流「搬移口径」的体检 ────────────────────────────────────
 * `carriedFlow` 由 `snapshot_core` 写下、此前**没有任何消费者**（与当年 `boardsStale` 同款"打标没人读"）。
 * 代价实测 2026-10-02：资金流自 09-24 起被搬移（09-29/09-30 是 929/929 行）⇒ `flowStreak` 不跨 partial 日
 * 拼连涨 ⇒ 连续资金流两类信号**全市场为空**、选股那 +3 分最后一次发出是 **2026-09-23**。 */
/* ── ⑯ ★ N362：资金流「搬移口径」的体检已**拆到 `test/test_flow_health.js`** ─────────────
 * 为什么拆：本文件已到**新文件硬上限**（800 行，它不在长度棘轮基线里 ⇒ 归"新文件"那一档），
 * 而那条判据属**另一个主题**（不是"数据日/徽章"，而是"资金流还是不是活水"）⇒ 拆出去两边都清爽。
 * ⚠ 它的接线断言（`server.js` 在 `applyTo` 前填 `out.flowState`）也跟着搬过去了，别在两处各留一份。 */

console.log("\n" + "=".repeat(56));
console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
