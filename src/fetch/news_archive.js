#!/usr/bin/env node
const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * news_archive.js — 消息面逐日存档（news/YYYYMMDD.json）
 *
 * 为什么要它：
 *   消息面（新闻/公告/政策/调研，AI 自己带来的信息）在项目里是**并列层**：`ai_news.json`
 *   由 AI 逐条写入（`POST /api/ai/news` 或 `node ai_export.js --news ...`），它**不进记分卡、
 *   不进门槛、不进排序**（纪律写死在 ai_api.js：`overlay.appliedToScore=false`，属 E0）。
 *   但「并列展示」解决不了「消息面到底有没有用」—— 那需要**历史**。ai_news.json 是
 *   一个不断追加的当前文件，没有逐日快照，于是任何「消息面导致收益」的主张都**永远无法回放**，
 *   消息面因子也就永远停在 E0。
 *
 *   本文件把每天写入的消息面**冻结**一份：从今天起，60 个交易日后就有 60 个可回放样本，
 *   那时才谈得上验证「消息面 → 次日/后续收益」这条关系（先测量、再上线）。
 *   一天一个 JSON（几 KB ~ 几十 KB），一年几 MB —— 存得起。
 *
 * ★ 重要边界（写死在设计里）：
 *   这份存档**故意不被选股/预警/作战单消费**。消息面是 E0（没进过本项目的回测），
 *   现在拿它去打分/改权重，就是又一个「用未验证输入改排序」的前视错误。
 *   它现在的唯一用途是**为将来积累可回放样本**；等天数到了，再走一遍「先测量、再上线」。
 *   存档里附带的 `adjustment`（并列「消息面调整名单」）同样只做观察、不改量化榜。
 *
 * 记录结构（只冻「消息面 + 时点」，summary/adjustment 是**可由 items 随时重算**的派生字段）：
 *   { date:"YYYYMMDD", ts,
 *     n,                                           // 当日消息面条数
 *     items:[{code,name,date,kind,title,source,url,sentiment,impact,confidence,note,addedBy,addedAt}],
 *     summary:{ byKind:{}, bySentiment:{}, byImpact:{}, codes:[...], highImpact:[...] },
 *     adjustment:{ up:[{code,name,n,kinds,sentiments,impacts,title,note}],
 *                  down:[...], watch:[...], note } }
 *   ⚠ 只冻结 `date` 字段等于存档日的那批条目（agent 约定：每条消息的 date = 它对应的交易日）。
 *
 * 用法：
 *   node news_archive.js              # 把今天的消息面冻结成 news/YYYYMMDD.json（已存在则跳过）
 *   node news_archive.js --force      # 覆盖（绕过 23:00 与当天已存守卫）
 *   node news_archive.js --list       # 列出已存档天数与覆盖区间
 *   node news_archive.js --offline    # 不读网络（本存档本就不打网络；结构与读盘自检用）
 * 被 server.js 的独立计时器调用：每天 23:00 后当天一次（与 cross_archive 同款守卫）。
 * 保护：当日没有任何消息面条目 → 不写文件（宁缺勿假：写空壳会让「已存档天数」变成假话）。
 * ==========================================================================*/
"use strict";
const TZ = require("../shared/tz.js");
const DayKey = require("../shared/day_key.js");   /* ★ 日期键（归一成 8 位紧凑日）的唯一实现 */
const fs = require("fs");
const path = require("path");

const DIR = DATA;   /* 工程化 P4：DIR 的语义是「数据/台账目录」；代码一律走 require 相对路径 */
const args = process.argv.slice(2);
const HAS = n => args.indexOf(n) >= 0;
const SUB = "news";
const GATE_DAYS = 60;   // methodology.md 的门槛：独立交易日 ≥ 60 才算「可评级」的量级
const NEWS_NAME = "ai_news.json";   // 与 ai_api.js 的 NEWS_NAME 同一份约定

function subDir(dir) { return path.join(dir || DIR, SUB); }
function fileOf(dir, date) { return path.join(subDir(dir), date + ".json"); }
function dstr(d) { return TZ.ymdCompact(d); }   /* ★ 紧凑日走 `tz.js` 的唯一实现（原先此处内联了一遍日期算术） */
/* "YYYY-MM-DD" → "YYYYMMDD"；直接给 "YYYYMMDD" 也原样返回；无法归一成 8 位则 null。
 * ★ 走 `day_key.js` 的唯一实现（原先此处又写了一遍去横线/去斜杠/取前 8 位）。 */
function ymd(s) { return DayKey.compactOf(s); }

/* ---------- 读 ai_news.json（直接 fs 读，不 require ai_api —— 避免把 picks_core 拖进存档链） ---------- */
function readNews(dir) {
  try {
    const p = path.join(dir || DIR, NEWS_NAME);
    const m = JSON.parse(fs.readFileSync(p, "utf8"));
    return Array.isArray(m.items) ? m : { items: [] };
  } catch (e) { return { items: [] }; }
}

/* ---------- 瘦身：只冻「消息面 + 时点」，不冻可随时重算的解释（summary/adjustment 都是派生） ---------- */
function slimItem(x) {
  return {
    code: x.code == null ? null : String(x.code),
    name: x.name == null ? null : String(x.name),
    date: x.date == null ? null : String(x.date),
    kind: x.kind || "news",
    title: x.title == null ? null : String(x.title).slice(0, 300),
    source: x.source == null ? null : String(x.source).slice(0, 120),
    url: x.url == null ? null : String(x.url).slice(0, 500),
    sentiment: x.sentiment || "neutral",
    impact: x.impact || "mid",
    confidence: (typeof x.confidence === "number" && x.confidence >= 0 && x.confidence <= 1) ? x.confidence : null,
    note: x.note == null ? null : String(x.note).slice(0, 1000),
    addedBy: x.addedBy == null ? null : String(x.addedBy),
    addedAt: x.addedAt == null ? null : String(x.addedAt)
  };
}

/* ---------- 汇总（派生字段，供一眼看全当天消息面构成） ---------- */
function summarize(items) {
  const byKind = {}, bySentiment = {}, byImpact = {}, codeSet = {}, high = [];
  items.forEach(x => {
    byKind[x.kind] = (byKind[x.kind] || 0) + 1;
    bySentiment[x.sentiment] = (bySentiment[x.sentiment] || 0) + 1;
    byImpact[x.impact] = (byImpact[x.impact] || 0) + 1;
    codeSet[x.code] = 1;
    if (x.impact === "high") high.push({ code: x.code, name: x.name, kind: x.kind, sentiment: x.sentiment, title: x.title });
  });
  return {
    byKind: byKind, bySentiment: bySentiment, byImpact: byImpact,
    codes: Object.keys(codeSet).sort(),
    highImpact: high
  };
}

/* ---------- 并列「消息面调整名单」：只做观察，绝不改量化榜/分数 ----------
 * 规则（简单、可解释、可回放）：按 code 归并当日条目；
 *   · 有 bear 且无 bull（中高影响）→ down（下调观察）
 *   · 有 bull 且无 bear（中高影响）→ up（上调观察）
 *   · 其余（低影响 / 中性 / rumor / 多空并存）→ watch（观察）
 * 这是给 AI 的**并列**参考，与量化榜各列各的 —— 消息面 E0，不许折算成分数。 */
function adjustmentOf(items) {
  const byCode = {};
  items.forEach(x => { (byCode[x.code] = byCode[x.code] || []).push(x); });
  const up = [], down = [], watch = [];
  Object.keys(byCode).sort().forEach(code => {
    const list = byCode[code];
    const strong = x => x.impact !== "low";
    const bears = list.filter(x => x.sentiment === "bear" && strong(x));
    const bulls = list.filter(x => x.sentiment === "bull" && strong(x));
    const e = {
      code: code, name: list[0].name || null, n: list.length,
      kinds: Array.from(new Set(list.map(x => x.kind))),
      sentiments: Array.from(new Set(list.map(x => x.sentiment))),
      impacts: Array.from(new Set(list.map(x => x.impact))),
      title: list[0].title, note: list[0].note || null
    };
    if (bears.length && !bulls.length) down.push(e);
    else if (bulls.length && !bears.length) up.push(e);
    else watch.push(e);
  });
  /* 组内按条数降序（高覆盖的排前），条数相同按代码升序，保证逐日可复现 */
  const byN = (a, b) => (b.n - a.n) || String(a.code).localeCompare(String(b.code));
  up.sort(byN); down.sort(byN); watch.sort(byN);
  return {
    note: "并列「消息面调整名单」：只做观察，绝不改量化榜/分数（消息面 E0）。up=偏多、down=偏空、watch=观察/多空并存。",
    up: up, down: down, watch: watch
  };
}

/* ---------- 组装（**同步**，只读 ai_news.json，不打网络） ----------
 * 与守卫分开，测试才能在不打网络、不准备真实文件的情况下验全部规则。
 * 只接受注入数据（opts.news）或读盘。 */
function build(dir, o) {
  const opts = o || {};
  const news = opts.news || readNews(dir);
  const date = opts.date || dstr();
  const items = (Array.isArray(news.items) ? news.items : [])
    .filter(x => x && ymd(x.date) === date)
    .map(slimItem);
  /* 宁缺勿假：当日一条消息都没有 → 不写（写空壳会让「已存档天数」变成假话） */
  if (!items.length) {
    return { saved: false, reason: "当日无消息面条目（ai_news.json 里没有 date=" + date + " 的条目；等 agent 写入后再存档）" };
  }
  const rec = {
    date: date, ts: TZ.isoLocal(),
    n: items.length,
    items: items,
    summary: summarize(items),
    adjustment: adjustmentOf(items)
  };
  return { saved: true, date: date, record: rec };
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

/* ---------- 23:00 后的自动刷新（与 cross_archive 同款守卫，时钟可注入） ----------
 * 守卫单独成函数（同步），测试才能在不打网络、不 await 的情况下验「绝不覆盖」这条纪律。 */
let doneDay = null;
function guard(dir, o) {
  const now = (o && o.now instanceof Date) ? o.now : new Date();
  const day = dstr(now);
  if (o && o.force) return null;
  const mins = now.getHours() * 60 + now.getMinutes();
  /* 23:00 前不生成：当天的盘后公告/晚间新闻可能还没写进 ai_news.json，消息面尚未定稿 */
  if (mins < 23 * 60) return { day: day, reason: "未到 23:00（当日消息面尚未定稿）" };
  if (doneDay === day) return { day: day, reason: "当天已生成" };
  if (has(dir, day)) { doneDay = day; return { day: day, reason: "当天已存档" }; }
  return null;
}
function refresh(dir, opts) {
  const o = opts || {};
  const g = guard(dir, o);
  if (g) return { saved: false, reason: g.reason, day: g.day };
  const day = dstr((o.now instanceof Date) ? o.now : new Date());
  try {
    const b = build(dir, Object.assign({}, o, { date: day }));
    if (!b.saved) return b;
    const s = save(dir, b.record);
    doneDay = day;
    const cov = coverage(dir);
    return { saved: true, date: b.date, bytes: s.bytes, days: cov.days, from: cov.from, to: cov.to, n: b.record.n };
  } catch (e) { return { saved: false, error: e.message, day: day }; }
}

/* ---------- 供数据包/界面引用的「输入可用性台账」 ----------
 * 回答的是「消息面什么时候才可回放」，而不是「它该怎么用」。只有天数到了，才谈得上验证。 */
function inputLedger(dir) {
  const cov = coverage(dir);
  return {
    archive: { days: cov.days, from: cov.from, to: cov.to, gate: GATE_DAYS,
      canReplay: cov.days >= GATE_DAYS,
      why: cov.days >= GATE_DAYS
        ? "存档已够 " + GATE_DAYS + " 天，可以开始验证「消息面 → 次日/后续收益」"
        : "存档仅 " + cov.days + " 天（需 ≥ " + GATE_DAYS + " 天）→ 消息面**不可回放**，任何「消息面导致」的结论都只能是 E0" },
    note: "本存档**当前不被选股/预警/作战单消费** —— 消息面是 E0（未回测），只做并列展示；先攒样本、再测量、再上线。"
  };
}

/* ---------- 看板「消息面」面板数据（E0 并列层，只读） ----------
 * 给 storage_dashboard.html / mobile.html 的「📰 消息面」弹窗用；附 adjustment + 「何时可回放」台账。
 * opts（缺省=返全量，向后兼容）：kind/sentiment/impact（str|str[]）、code、q（模糊）、dateFrom/dateTo、page/pageSize（50/200）。
 * 筛选/分页实现已拆到 news_board_query.js（避免本文件撞长度棘轮）。 */
const NBQ = require("./news_board_query.js");
function boardPayload(dir, opts) {
  const o = opts || {}, news = readNews(dir);
  const all = (Array.isArray(news.items) ? news.items : []).slice().sort((a, b) =>
    String(b.date || "").localeCompare(String(a.date || "")) ||
    String(a.code || "").localeCompare(String(b.code || "")));
  const f = NBQ.parseFilter(o);
  const filtered = NBQ.applyFilter(all, f);
  const pg = NBQ.paginate(filtered, o);
  const dates = Array.from(new Set(filtered.map(x => ymd(x.date)).filter(Boolean))).sort();
  const latest = dates[dates.length - 1] || null;
  const latestItems = latest ? filtered.filter(x => ymd(x.date) === latest) : [];
  const out = { count: filtered.length, updatedAt: news.updatedAt || null, latestDate: latest,
    archive: inputLedger(dir).archive, items: pg.items.map(slimItem),
    adjustment: adjustmentOf(latestItems),
    discipline: "消息面 E0：并列展示，不进记分卡、不改分、不改榜。" };
  if (pg.pagination) out.pagination = pg.pagination;
  const af = NBQ.activeOf(f); if (af) out.filter = af;
  return out;
}

module.exports = { build, save, load, has, coverage, refresh, guard, inputLedger,
  readNews, summarize, adjustmentOf, slimItem, ymd, boardPayload, SUB, GATE_DAYS, NEWS_NAME, fileOf };

if (require.main === module) {
  /* ★ N247：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**。 */
  const KNOWN = ["--force", "--list", "--news", "--offline", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/fetch/news_archive.js [--list] [--news] [--force] [--offline]"); if (_g.exit !== null) process.exit(_g.exit);
  if (HAS("--list")) {
    const cov = coverage(DIR);
    console.log("[news] 已存档 " + cov.days + " 天" + (cov.days ? "（" + cov.from + " ~ " + cov.to + "）" : ""));
    console.log("[news] " + inputLedger(DIR).archive.why);
    process.exit(0);
  }
  const r = refresh(DATA, { force: HAS("--force"), offline: HAS("--offline") });
  if (r.error) { console.error("[news] 失败：" + r.error); process.exit(1); }
  if (!r.saved) { console.log("[news] 跳过：" + r.reason); process.exit(0); }
  console.log("[news] 已存档 " + r.date + "（" + Math.round(r.bytes / 1024) + " KB，" + r.n +
    " 条消息）→ news/" + r.date + ".json | 累计 " + r.days + " 天（" + r.from + " ~ " + r.to + "）");
}
