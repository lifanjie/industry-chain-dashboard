#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * cross_archive.js — 隔夜跨市场（美股 + 期货）逐日存档（cross/YYYYMMDD.json）
 *
 * 为什么要有它：
 *   美股/期货是「隔夜先行」输入 —— 美股隔夜收盘、期货夜盘都发生在 A 股开盘之前，
 *   时间顺序清晰，理论上可以 point-in-time 重建。但项目现在只有 futures_fetch 的 30s 缓存
 *   与 us_fetch 的每次现抓，**没有历史**（futures_data.js / us_data.js 里只有品种映射，
 *   没有价格序列）。所以 cross_core.js 这一层 `replayable:false`，只能做环境档位与联动标签，
 *   永远过不了 G1（可回放）。
 *
 *   本文件**每天两个槽**把它们冻结：夜槽（≥23:00，当晚预览）+ 早槽（05:00–09:00，合并完整美股收盘）。
 *   从今天起，60 个交易日后就有 60 个可回放样本，
 *   那时才谈得上验证「隔夜美股涨跌 → 次日 A 股」这条关系（先测量、再上线）。
 *   一天一个 JSON（约 5~20 KB），一年约 5 MB —— 存得起。
 *
 * ★ 重要边界（写死在设计里）：
 *   这份存档**故意不被选股/预警/作战单消费**。night_core 里那 0.7/0.5 的仓位系数是**约定值
 *   不是拟合值**，没有经过收益验证。现在拿隔夜数据去打分/改权重，就是又一个
 *   「用未验证输入改排序」的前视错误。它现在的唯一用途是**为将来积累可回放样本**；
 *   等天数到了，再走一遍「先测量、再上线」（见 methodology.md）。
 *
 * 记录结构（只冻「价格 + 时点」，不冻解释 —— 联动标签可由映射表随时重算）：
 *   { date:"YYYYMMDD", ts,
 *     regime:{level, score, n, used:[{code,name,chgPct}], skipped, thresholds},   // 档位（4 指数等权）
 *     session:{usLabel, usAgeMin, usNewestCode, futN, ...},                       // 新鲜度（此刻是盘中还是上一时段）
 *     us:{ quotes:{code:{last,chgPct,prevClose,suspect,ts}}, n },                 // 全量美股（含指数+个股）
 *     fut:{ items:[{c,name,price,prev,chg,pct,market,time,date,suspect}], n, unusable } }
 *   ⚠ 美股指数涨跌驱动档位（regime.used），但 us.quotes 里同样有它们的完整字段，不重复单列。
 *   ★ 2026-10-09 起：早槽把**完整美股收盘**并进"最大日期那份"：`usClose`(={quotes,n}) +
 *     `usCloseNewest`/`usCloseAt`/`usCloseLabel`。键语义不变（`cross[D]` 仍是供 A 股 D+1 用的隔夜输入）。
 *
 * 用法：
 *   node cross_archive.js              # 抓取并生成今天的存档（已存在则跳过）
 *   node cross_archive.js --force      # 覆盖（绕过 23:00 与当天已存守卫）
 *   node cross_archive.js --list       # 列出已存档天数与覆盖区间
 *   node cross_archive.js --offline    # 不抓网络（结构自检用；无注入数据则不落盘）
 * 被 server.js 的夜间链调用：与 night_core 同节拍（23:00 后当天一次），复用同一份 30s 上游缓存。
 * 保护：拿不到任何有效输入 → 不写文件（宁缺勿假：写空壳会让「已存档天数」变成假话）。
 * ==========================================================================*/
"use strict";
const TZ = require("../shared/tz.js");
const fs = require("fs");
const path = require("path");
const crossCore = require("../core/cross_core.js");
const REC = require("./cross_record.js");          /* ★ 本轮：记录整形 + 早槽合并（原住本文件，拆出去腾行数） */
const SLOTS = require("../core/cross_slots.js");   /* ★ 本轮：两个槽与「不许写旧」判据的唯一实现 */

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const SUB = "cross";
const GATE_DAYS = 60;   // methodology.md 的门槛：独立交易日 ≥ 60 才算「可评级」的量级

function subDir(dir) { return path.join(dir || DIR, SUB); }
function fileOf(dir, date) { return path.join(subDir(dir), date + ".json"); }
function dstr(d) { return TZ.ymdCompact(d); }   /* ★ 紧凑日走 `tz.js` 的唯一实现（原先此处内联了一遍日期算术） */

/* ---------- 数据常量：美股/期货品种映射（价格序列抓实时，映射来自版本化数据文件） ---------- */
function readConsts(dir) { return crossCore.readConsts(dir || DIR); }
function codesOf(dir, o) {
  const consts = (o && o.consts) || readConsts(dir);
  if (consts.error) return { error: consts.error };
  const usCodes = (o && o.usCodes) || (consts.usDef || []).map(x => x.c).filter(c => /^us/.test(c));
  const futCodes = (o && o.futCodes) || (consts.futDef || []).map(x => x.c);
  return { usCodes: usCodes, futCodes: futCodes, consts: consts };
}

/* 记录整形（`slimUs` / `slimFut` / `assemble`）与早槽合并已搬到 `./cross_record.js`
 *（本文件贴死文件长度棘轮 ⇒ 按"热点文件只许拆分、不许加长"的纪律先拆）。
 * 导出面不变：下面 `module.exports` 原地 re-export ⇒ `test_picks.js` §11d2 的 `CA.assemble` 照旧。 */

/* ---------- 抓取 + 组装（异步；opts.usQuotes / opts.futItems 注入后即离线） ---------- */
async function build(dir, opts) {
  const o = opts || {};
  const cc = codesOf(dir, o);
  if (cc.error) return { saved: false, reason: cc.error };
  let usQuotes = o.usQuotes, futItems = o.futItems;
  if (usQuotes === undefined && !o.offline) {
    let UF; try { UF = require("./us_fetch.js"); } catch (e) { /* 缺模块在 assemble 里如实标空 */ }
    if (UF) {
      const r = await UF.fetchQuotes(cc.usCodes, {});
      usQuotes = (r && r.quotes) || {};
    }
  }
  if (futItems === undefined && !o.offline) {
    let FF; try { FF = require("./futures_fetch.js"); } catch (e) { /* 同上 */ }
    if (FF) {
      const r = await FF.fetchQuotes(cc.futCodes, {});
      futItems = (r && (r.items || r.quotes)) || [];
    }
  }
  return REC.assemble(dir, Object.assign({}, o, { usQuotes: usQuotes || {}, futItems: futItems || [], consts: cc.consts }));
}

/* ---------- 读写 ---------- */
function save(dir, rec) {
  const d = subDir(dir);
  fs.mkdirSync(d, { recursive: true });
  const p = fileOf(dir, rec.date);
  fs.writeFileSync(p, JSON.stringify(rec) + "\n");
  return { path: p, bytes: fs.statSync(p).size };
}
function has(dir, date) { return fs.existsSync(fileOf(dir, date)); }
function coverage(dir) {
  const d = subDir(dir);
  let files = [];
  try { files = fs.readdirSync(d).filter(f => /^\d{8}\.json$/.test(f)).sort(); } catch (e) { return { days: 0, from: null, to: null, files: [] }; }
  const days = files.map(f => f.slice(0, 8));
  return { days: days.length, from: days[0] || null, to: days[days.length - 1] || null, files: days };
}
function load(dir, n) {
  const cov = coverage(dir);
  const take = cov.files.slice(n ? -n : 0);
  const out = [];
  take.forEach(k => {
    try { out.push(JSON.parse(fs.readFileSync(fileOf(dir, k), "utf8"))); } catch (e) { /* 单份损坏不影响其余 */ }
  });
  return out;
}

/* ---------- 23:00 后的自动刷新（与 night_core 同款守卫，时钟可注入） ----------
 * 守卫单独成函数（同步），测试才能在不 await、不打网络的情况下验「绝不覆盖」这条纪律。 */
let doneDay = null;
function guard(dir, o) {
  const now = (o && o.now instanceof Date) ? o.now : new Date();
  const day = dstr(now);
  if (o && o.force) return null;
  /* 两个槽由 `core/cross_slots` 唯一判定：夜槽 ≥23:00（夜盘成形）/ 早槽 05:00–09:00（美股整场已收） */
  const slot = SLOTS.slotOf(now);
  if (!slot) return { day: day, reason: "未到 23:00（美股/夜盘尚未成形）" };
  if (slot === "close") return { day: day, slot: slot };   /* 早槽：放行，但只做「合并进既有那份」（判据在 refresh） */
  if (doneDay === day) return { day: day, reason: "当天已生成" };
  if (has(dir, day)) { doneDay = day; return { day: day, reason: "当天已存档" }; }
  return null;
}
/* 早槽合并要用的读写函数由这里注入（fetch/core 两层都不必知道文件名规则） */
const io = { coverage: coverage, load: load, save: save };
async function refresh(dir, opts) {
  const o = opts || {};
  const g = guard(dir, o);
  if (g && g.slot !== "close") return { saved: false, reason: g.reason, day: g.day };
  const slot = (g && g.slot) || "night";
  const day = dstr((o.now instanceof Date) ? o.now : new Date());
  try {
    /* ★ 时钟可注入：文件名也必须跟着 `day` 走，否则"只按了守卫、没按文件名"（实测踩过：注入了 now 却写出今天的键） */
    const b = await build(dir, Object.assign({}, o, { date: o.date || day }));
    if (!b.saved) return b;
    /* ★ 早槽：只把完整美股收盘并进"盘上已存在的最大日期那份"，**不新开文件**（键语义不变） */
    if (slot === "close") return REC.mergeUsClose(dir, b.record, io);
    const s = save(dir, b.record);
    doneDay = day;
    const cov = coverage(dir);
    return { saved: true, date: b.date, bytes: s.bytes, days: cov.days, from: cov.from, to: cov.to,
      regime: (b.record.regime || {}).level };
  } catch (e) { return { saved: false, error: e.message, day: day }; }
}

/* ---------- 供数据包/界面引用的「输入可用性台账」 ----------
 * 回答的是「隔夜美股/期货什么时候才可回放」，而不是「它该怎么用」。
 * 只有天数到了，才谈得上验证。 */
function inputLedger(dir) {
  const cov = coverage(dir);
  return {
    archive: { days: cov.days, from: cov.from, to: cov.to, gate: GATE_DAYS,
      closeDays: REC.closeStat(dir, io).closeDays,   /* ★ 带「完整美股收盘」的份数（测量层样本量，非回放门槛） */
      canReplay: cov.days >= GATE_DAYS,
      why: cov.days >= GATE_DAYS
        ? "存档已够 " + GATE_DAYS + " 天，可以开始验证「隔夜美股/期货 → 次日 A 股」"
        : "存档仅 " + cov.days + " 天（需 ≥ " + GATE_DAYS + " 天）→ 隔夜跨市场**不可回放**，档位系数仍是约定值（E0/E1）" },
    note: "本存档**当前不被选股/预警/作战单消费** —— 档位只改建议仓位系数（0.7/0.5 是约定值，未经验证），" +
      "不改名单、不改分数。先攒样本、再测量、再上线。"
  };
}

module.exports = { assemble: REC.assemble, slimUs: REC.slimUs, slimFut: REC.slimFut, mergeUsClose: REC.mergeUsClose,
  closeStat: REC.closeStat, build, save, load, has, coverage, refresh, guard, inputLedger, readConsts, codesOf,
  fileOf, subDir, SUB, GATE_DAYS };

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--force", "--list", "--offline", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/cross_archive.js [--list] [--force] [--offline]"); if (_g.exit !== null) process.exit(_g.exit);
  if (HAS("--list")) {
    const cov = coverage(DIR);
    console.log("[cross] 已存档 " + cov.days + " 天" + (cov.days ? "（" + cov.from + " ~ " + cov.to + "）" : ""));
    console.log("[cross] " + inputLedger(DIR).archive.why);
    process.exit(0);
  }
  refresh(DATA, { force: HAS("--force"), offline: HAS("--offline") }).then(r => {
    if (r.error) { console.error("[cross] 失败：" + r.error); process.exit(1); }
    if (!r.saved) { console.log("[cross] 跳过：" + r.reason); process.exit(0); }
    if (r.slot === "close") { console.log("[cross] 已合并完整美股收盘 → cross/" + r.into + ".json（美股最新 " + (r.usCloseNewest || "—") + "）"); process.exit(0); }
    console.log("[cross] 已存档 " + r.date + "（" + Math.round(r.bytes / 1024) + " KB，档位 " + r.regime +
      "）→ cross/" + r.date + ".json | 累计 " + r.days + " 天（" + r.from + " ~ " + r.to + "）");
  }).catch(e => { console.error("[cross] 异常：" + e.message); process.exit(1); });
}
