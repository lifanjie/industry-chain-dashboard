#!/usr/bin/env node
/* =============================================================================
 * news_agent.js — **消息面 agent 工作流**（★ 目标 2 的落地：看板不做语义分析，交给大模型做）
 *
 * 为什么需要它（用户的第二句话）：
 *   「增强看板运维 Agent 分析新闻并关联相关标的股的能力（这种分析能力依赖 Agent 的大模型分析，
 *     产业链每日监控看板不具备这种能力，所以需要 Agent 把结果推送给产业链每日监控看板）」
 *   ⇒ 看板侧**只能**做字面/字段匹配（`news_hits.js`：股票名 + 链关键词 + 来源自带的 `stock_list`）；
 *     真正的"这条消息说的是哪门生意、利好哪个环节、是情绪还是基本面"只有大模型能做。
 *     本工具就是那条**交接带**：把"已经抓到、但还没被分析过"的原文端给 agent，
 *     再把 agent 的分析结果**结构化推回**看板（走 `ai_export.js --news` → `ai_api.addNews`，与手写同一条路）。
 *
 * 三段式（对应 agent 的一次工作循环）：
 *   ① `--pending [--markdown] [--limit=N]`  读 `<数据根>/news_feed.json` 的**当日全量快照**，
 *      减去「已经进过 `ai_news.json` 的」，输出待分析清单（默认 JSON，给机器；`--markdown` 给人/模型读）。
 *   ② （agent 用大模型分析这一批；这一步**在 agent 侧**，本工具不假装会做）
 *   ③ `--push <file.json>`  把分析结果推回看板。**只认已经抓到的条目**：`source`+`title` 必须能对上
 *      快照里的某条（防幻觉：编出来的新闻推不进去），`url`/`date`/`kind` 由快照补齐，agent 只填判断。
 *
 * ⚠ 纪律（与 `docs/ai_news_agent.md` §0 三条铁律同一份）：
 *   · 消息面是 **E0 并列层**：推回来**不进分、不改榜、不改阈值**；
 *   · 每条必须可追溯：`url`/`source`/`date` 由快照补，`confidence` 是 agent **自评**（吃不准就写低）；
 *   · 幂等：同 `code+date+title` 走 `ai_news.json` 的 upsert —— 重复推同一条不会变成两条。
 *
 * 落盘（都在数据根）：
 *   `news_agent_state.json` —— 台账：每次 `--push` 推了哪些 code/title、新增/更新/跳过几条、什么时候推的。
 *
 * 用法：
 *   node tools/news_agent.js --pending                      # 待分析清单（JSON）
 *   node tools/news_agent.js --pending --markdown --limit=15 # 给模型读的 markdown（含输出模板）
 *   node tools/news_agent.js --state                        # 看板侧现在有多少条、agent 推过几次
 *   node tools/news_agent.js --push analysis.json           # 把分析结果推回看板
 *   node tools/news_agent.js --help
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const DATA = require(path.join(ROOT, "data_root.js")).DATA;
const NF = require(path.join(ROOT, "src", "fetch", "news_feed.js"));
const AI = require(path.join(ROOT, "src", "server", "ai_api.js"));

const STATE_NAME = "news_agent_state.json";
const KNOWN_KINDS = ["news", "announcement", "policy", "research", "rumor", "industry"];

/* ---------- 入参闸门（唯一实现 `src/shared/cli_flags.js`）：--help 退 0、未知标志退 2，都在**做事之前** ----------
 * ⚠ 只在**直接运行本文件时**才闸：`tools/news_agent_run.js` 会 `require` 它拿纯函数，
 *   那时 `process.argv` 是**调用方**的参数（`--run` / `--prompt`），照闸会"不认识的参数 ⇒ 退 2"把对方整个打断
 *   （实测：`news_agent_run.js --prompt` 直接被本文件退出掉）。这是"模块被 require 时不该执行 CLI 副作用"的通用纪律。 */
let args = [];
const HAS = n => args.indexOf(n) >= 0;
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] && args[i + 1][0] !== "-" ? args[i + 1] : d; };
if (require.main === module) {
  const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2),
    ["--pending", "--queue", "--markdown", "--limit", "--push", "--state", "--brief", "--json", "--by", "--help", "-h"],
    "用法：node tools/news_agent.js [--queue|--pending [--markdown] [--limit=N] | --state | --brief FILE | --push FILE.json] [--json]");
  if (_g.exit !== null) process.exit(_g.exit);
  args = process.argv.slice(2);
}

/* ---------- 读两侧数据（都用**唯一实现**：快照走 news_feed，消息面走 ai_api） ---------- */
function feedSnapshot(dir) { return NF.fullItems(NF.readLedger(dir || DATA)); }
function newsItems(dir) { return (AI.loadNews(dir || DATA).items) || []; }

/* 去重键：`source|title 前 60 字`。
 * 为什么不用 `url`：金十的 url 是拼出来的锚点、财联社是 detail 页，两边都不是稳定主键；
 * 而 `ai_news.json` 的 **title 与快照的 title 逐字相同**（写入时就是从这里取的）⇒ 可靠。 */
const keyOf = (src, title) => String(src || "").replace(/快讯$/, "") + "|" + String(title || "").slice(0, 60);
function analyzedKeys(dir) {
  const set = Object.create(null);
  newsItems(dir).forEach(x => { set[keyOf(String(x.source || "").replace(/快讯$/, ""), x.title)] = x; });
  return set;
}
/** 待分析 = 当日快照 − 已进过 ai_news.json 的。返回 { pending, done, total, day } */
function pending(dir, opts) {
  const o = opts || {};
  const snap = feedSnapshot(dir);
  const done = analyzedKeys(dir);
  const seen = Object.create(null), pend = [];
  let noText = 0;
  snap.forEach(x => {
    if (!x || !x.id) return;
    const k = keyOf(x.source, x.title || x.text);
    if (done[k]) return;                    // 已经进过消息面（可能是机器命中写的、也可能是 agent 推的）
    if (seen[x.id]) return;
    seen[x.id] = 1;
    /* ★ 只把**有字可读**的端给 agent：金十有一批"只有图/视频"的快讯（`title` 与正文都空）——
     *   传过去只会让模型对着空串编，浪费 token 还容易出幻觉。计数在 `noText` 里如实报出来。 */
    const title = x.title || "", text = String(x.text || "");
    if (!title.trim() && !text.trim()) { noText++; return; }
    /* 给 agent 的原文：标题 + 正文（`text`），都截过；带上链接与"机器已经算出来的线索" */
    pend.push({ id: x.id, source: x.source, ts: x.ts, date: x.date,
      title: title, text: text.slice(0, o.bodyMax || NF.BODY_MAX),
      url: x.url || "", important: !!x.important, stocks: x.stocks || [], literal: x.literal || [] });
  });
  pend.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));     // 新的在前
  const limit = Math.max(1, parseInt(o.limit || 0, 10) || pend.length || 1);
  return { day: (pend[0] && pend[0].date) || null, total: snap.length, done: snap.length - pend.length - noText,
    noText: noText, pendingN: pend.length, pending: pend.slice(0, limit) };
}

/* ---------- 从**夜间队列**读（★ 用户口径「夜里 22:00 后执行」的另一半） ----------
 * `alerts_server` 那条定时器（`src/server/news_agent_night.js`）22:00 后会把当时的待分析清单**冻在盘上**
 * （`<数据根>/news_pending_agent.json`，含原 id）。为什么分析时要**优先读它**：
 *   · **不漏**：之后新抓到的快讯会把旧条目挤出窗口（金十窗口滑走、财联社缓存滚动）——队列是那一夜的快照；
 *   · **不重复**：队列写的时候就已经把"进过消息面的"剔掉了；我们在它之后再 push 的，这里再剔一次；
 *   · **可追溯**：`--queue` 与 `--pending` 走**同一套 `buildPush`/`ref` 口径**，推回去对得上。
 * 返回形状与 `pending()` 一致 ⇒ 下游（markdown / push）不用分叉。 */
function fromQueue(dir, opts) {
  const o = opts || {};
  const q = NF.readQueue(dir || DATA);
  if (!q || !q.pending || !q.pending.length) return null;      // 没有队列 ⇒ 调用方回退到 live
  const done = analyzedKeys(dir);
  /* 与 live 那一路同一道闸：队列里的空条目（只有图/视频）一样不许端给模型 ——
   * 22:00 那一刻的队列是"那时看起来可读"的快照，之后正文可能被上游清空，所以这里**再筛一次**。 */
  const pend = q.pending.filter(x => x && x.id && (String(x.title || "").trim() || String(x.text || "").trim()) &&
    !done[keyOf(x.source, x.title || x.text)]);
  pend.sort((a, b) => String(b.ts).localeCompare(String(a.ts)));
  const limit = Math.max(1, parseInt(o.limit || 0, 10) || pend.length || 1);
  return { day: q.day || null, queuedAt: q.at || null, total: q.total || 0, done: (q.done || 0) + (q.pending.length - pend.length),
    noText: q.noText || 0, pendingN: pend.length, pending: pend.slice(0, limit), fromQueue: true };
}

/* ---------- 输出（给机器 / 给模型读） ---------- */
function toMarkdown(d) {
  const L = [];
  L.push("# 待分析消息面（agent 任务）｜可读 " + d.pendingN + " 条 / " +
    (d.fromQueue ? "22:00 队列冻结" : "当日抓到 " + d.total + " 条") +
    "（已分析 " + d.done + " 条" + (d.noText ? " · " + d.noText + " 条只有图/视频、无字可读已跳过" : "") + "）");
  L.push("");
  L.push("> 下面是**看板自动抓到的原文**（金十/财联社）。看板只会做字面匹配，请用你的语义能力判断：");
  L.push("> 这条消息**说的是哪门生意**、**利好/利空哪些池内个股或产业链环节**、**是情绪催化还是基本面变化**。");
  L.push("> `机器线索` 一栏是看板**已经算出来**的字面命中（可能为空、也可能误报），只作参考。");
  L.push("");
  d.pending.forEach((x, i) => {
    L.push("## " + (i + 1) + ". [" + (x.source || "?") + "] " + (x.ts || "").slice(5, 16).replace("T", " ") +
      (x.important ? " · 源标重要" : ""));
    if (x.title) L.push("**标题**：" + x.title);
    L.push("**正文**：" + (x.text || "（正文为空，只有标题）"));
    if (x.url) L.push("**链接**：" + x.url);
    const s = (x.stocks || []).map(y => (y.name || "") + "(" + (y.StockID || y.code || "") + ")").join("、");
    L.push("**机器线索**：" + [(x.literal || []).join("、"), s].filter(Boolean).join("；") || "（无）");
    L.push("");
  });
  L.push("---");
  L.push("");
  L.push("## 输出模板（把判断写成这个 JSON，再用 `node tools/news_agent.js --push <file>` 推回看板）");
  L.push("");
  L.push("```json");
  L.push(JSON.stringify({ items: [{
    ref: (d.pending[0] && d.pending[0].id) || "<原样抄上面某条的 id>",
    code: "600522", name: "中天科技",
    kind: "news", sentiment: "bull", impact: "high", confidence: 0.6,
    note: "摘要：…｜传导：…｜性质：…｜验证：…｜量化：E0 不改分"
  }] }, null, 1));
  L.push("```");
  L.push("");
  L.push("口径（照 `docs/ai_news_agent.md`）：`ref` 必填**且必须是上面出现过的 id**（防幻觉）；");
  L.push("`code` 是 6 位代码；`kind` ∈ " + KNOWN_KINDS.join("|") + "；`sentiment` ∈ bull|bear|neutral；");
  L.push("`impact` ∈ high|mid|low；`confidence` 是你**自评**（吃不准就 0.3~0.5，别都写 0.9）；");
  L.push("`note` 五段式、用全角竖线 `｜` 分隔、以「量化：E0 不改分」开头那一段收尾。");
  return L.join("\n");
}

/* ---------- 推回：只认"已经抓到过的条目"（防幻觉），并把来源/日期/链接补齐 ---------- */
/** 纯函数（便于测试）：`analysis.items` → 可写进 `ai_news.json` 的 item + 逐条回执。
 *  @param known 快照（`feedSnapshot()` 的返回值；允许用 id **或** source+title 对上） */
function buildPush(analysis, known, opts) {
  const o = opts || {};
  const byId = Object.create(null), byKey = Object.create(null);
  (Array.isArray(known) ? known : []).forEach(x => {
    if (!x || !x.id) return;
    byId[String(x.id)] = x;
    byKey[keyOf(x.source, x.title || x.text)] = x;
  });
  const items = [], skipped = [];
  const arr = (analysis && (Array.isArray(analysis) ? analysis : analysis.items)) || [];
  if (!Array.isArray(arr)) return { items: [], skipped: [{ why: "items 必须是数组" }] };
  arr.forEach((a, i) => {
    if (!a || typeof a !== "object") { skipped.push({ i: i, why: "不是对象" }); return; }
    const code = String(a.code == null ? "" : a.code).trim();
    if (!/^\d{6}$/.test(code)) { skipped.push({ i: i, why: "code 必须是 6 位数字：" + JSON.stringify(a.code) }); return; }
    const src = byId[String(a.ref)] || byKey[keyOf(a.source, a.title)];
    if (!src) { skipped.push({ i: i, code: code, why: "ref/source+title 对不上任何**抓到过的**条目（防幻觉）：ref=" + JSON.stringify(a.ref) }); return; }
    const kind = KNOWN_KINDS.indexOf(a.kind) >= 0 ? a.kind : "news";
    const sent = ["bull", "bear", "neutral"].indexOf(a.sentiment) >= 0 ? a.sentiment : "neutral";
    const imp = ["high", "mid", "low"].indexOf(a.impact) >= 0 ? a.impact : "low";
    const conf = (typeof a.confidence === "number" && a.confidence >= 0 && a.confidence <= 1) ? a.confidence : null;
    items.push({
      code: code, name: a.name ? String(a.name) : null, date: src.date, kind: kind,
      title: (src.title || src.text || "").replace(/\s+/g, " ").slice(0, 300),
      source: (src.source || "") + "快讯", url: src.url || "", sentiment: sent, impact: imp, confidence: conf,
      note: a.note == null ? null : String(a.note).slice(0, 1000),
      addedBy: o.by || "agent", _ref: String(a.ref || ""), _from: src.source
    });
  });
  return { items: items, skipped: skipped };
}
/* 真写：交给 `ai_export.js --news`（走 `ai_api.addNews`，与手写/HTTP 同一条路 + 同一把去重键） */
function push(dir, analysis, opts) {
  const o = opts || {};
  const d = dir || DATA;
  const built = buildPush(analysis, feedSnapshot(d), { by: o.by || "agent" });
  const out = { at: new Date().toISOString(), day: (feedSnapshot(d)[0] || {}).date || null,
    pushed: 0, added: 0, updated: 0, skipped: built.skipped.length, items: [], error: "" };
  if (!built.items.length) {
    out.error = "没有可推的条目（全部被拒）";
    return finish(d, out, built);
  }
  const tmp = path.join(os.tmpdir(), "dsh-newsa-" + process.pid + "-" + Date.now() + ".json");
  try {
    fs.writeFileSync(tmp, JSON.stringify({ items: built.items.map(x => {
      const y = Object.assign({}, x); delete y._ref; delete y._from; return y;
    }) }));
    execFileSync(process.execPath, [path.join(ROOT, "src", "server", "ai_export.js"), "--news", tmp, "--by", o.by || "agent"],
      { stdio: ["ignore", "pipe", "pipe"] });
    out.pushed = built.items.length;
    out.items = built.items.map(x => ({ code: x.code, title: x.title.slice(0, 60), ref: x._ref, from: x._from }));
  } catch (e) {
    out.error = "ai_export 写入失败：" + (e.status == null ? e.message : ("退出码 " + e.status)) +
      (e.stderr ? "｜" + String(e.stderr).slice(0, 200) : "");
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { }
  }
  /* 回执要能对上"到底写进去几条"：再读一次盘 */
  try {
    const after = newsItems(d).filter(x => x.addedBy === (o.by || "agent") || x.addedBy === "agent");
    out.total = newsItems(d).length;
    out.agentItems = after.length;
  } catch (e) { }
  return finish(d, out, built);
}
function finish(dir, out, built) {
  if (built.skipped.length) out.rejected = built.skipped.slice(0, 20);
  const p = path.join(dir, STATE_NAME);
  let led = {};
  try { led = JSON.parse(fs.readFileSync(p, "utf8")) || {}; } catch (e) { led = {}; }
  led.updatedAt = out.at;
  led.runs = (led.runs || []).concat([out]).slice(-100);
  led.lastPush = { at: out.at, pushed: out.pushed, skipped: out.skipped, error: out.error || "" };
  try {
    fs.writeFileSync(p + ".tmp", JSON.stringify(led, null, 1));
    fs.renameSync(p + ".tmp", p);
  } catch (e) { out.stateError = e.message; }
  return out;
}
function state(dir) {
  const d = dir || DATA;
  const snap = feedSnapshot(d);
  const pd = pending(d, { limit: 1 });
  let led = {};
  try { led = JSON.parse(fs.readFileSync(path.join(d, STATE_NAME), "utf8")) || {}; } catch (e) { led = {}; }
  const news = newsItems(d);
  return { day: pd.day, feedN: snap.length, newsN: news.length,
    agentN: news.filter(x => x.addedBy === "agent").length,
    feedAgentN: news.filter(x => x.addedBy === "news-feed").length,
    pendingN: pd.pendingN, pushRuns: (led.runs || []).length, lastPush: led.lastPush || null,
    byKind: news.reduce((m, x) => { m[x.kind || "?"] = (m[x.kind || "?"] || 0) + 1; return m; }, {}) };
}

/* ---------- `--brief <路径>`：环路的 `--agent-cmd` 交接面（★ 用户点名接进环路） ----------
 * 环路的 `agent.dossier` 动作会把**证据包路径**（`data/loop_briefs/round-N.md`）拼进 `--agent-cmd`
 * 那行命令（没写 `{brief}` 时直接追加一个参数，见 `loop_brief.agentBriefArg`）。所以本工具必须
 * **接受**这个参数（否则 CLI 闸门直接退 2，环路只会看到 exit 2）。
 * 它不把分析结果写进环路 —— 环路的 `run()` 只看退出码与输出尾部，**拿不回结构化结果**；
 * 真正的交接是：本命令**把待分析清单与工作流指令打给 agent**，agent 分析完自己再跑
 * `--push <file>`（`docs/ai_news_agent.md` 路 D / `docs/LoopEngineering方案.md` §14）。
 * ⚠ 它**不写任何文件、不推送**（纯只读 + 打印）—— 免得一次 `--agent-cmd` 试探就污染 E0 并列层。 */
function briefOut(dir, briefPath, limit) {
  const d = fromQueue(dir, { limit: limit || 0 }) || pending(dir, { limit: limit || 0 });
  const L = [];
  L.push("# 消息面 agent 任务（由环路 `--agent-cmd` 交接）");
  L.push("");
  L.push("- 证据包（环路本轮交给你的那份）：`" + (briefPath || "（没给）") + "`");
  L.push("- 数据来源：" + (d.fromQueue ? "**22:00 的队列冻结**（`" + NF.QUEUE_NAME + "`，写于 " + d.queuedAt + "）" : "**实时快照**（还没有夜间队列）"));
  L.push("- 看板已抓到（当日）：**" + d.total + "** 条；已分析 **" + d.done + "** 条；" +
    (d.noText ? "只有图/视频、无字可读 **" + d.noText + "** 条；" : "") + "**待分析 " + d.pendingN + "** 条");
  L.push("- 本命令**不动任何文件、不推送**（只读）。要写回看板，请用下面的第二步。");
  L.push("");
  L.push("## 三步");
  L.push("1. `node tools/news_agent.js --queue --markdown --limit=N` —— 拿原文（含输出模板；`--queue` 优先读 22:00 的冻结队列）");
  L.push("2. 用你的语义能力判断：说的是哪门生意 / 利好利空**池内**哪只票或哪个环节 / 情绪还是基本面 / 拿什么验伪");
  L.push("3. `node tools/news_agent.js --push <file.json>` —— 推回看板（`ref` 必须对得上抓到过的条目，否则拒收）");
  L.push("");
  L.push("## 纪律（与 `docs/ai_news_agent.md` 同一份）");
  L.push("- 消息面是 **E0 并列层**：推回去**不进分、不改榜**；`note` 五段式，末段以「量化：E0 不改分」开头；");
  L.push("- **不许编**：`ref` 只能是清单里出现过的 id，`code` 只能是 6 位且必须真在池内（`presets.js`）；");
  L.push("- 没把握就写低 `confidence`（吃不准 0.3~0.5），宁可少推几条，也不要凑数。");
  L.push("");
  if (d.pendingN) {
    L.push("## 待分析清单（前 " + Math.min(d.pendingN, 20) + " 条的标题，全文用第 1 步拿）");
    d.pending.slice(0, 20).forEach((x, i) => L.push((i + 1) + ". [" + x.source + "] " + (x.title || x.text).slice(0, 60)));
  } else {
    L.push("## 待分析清单：空（今天抓到的都分析过了，或都只有图/视频）");
  }
  return L.join("\n");
}

/* ---------- CLI ---------- */
if (require.main === module) {
  try {
    if (HAS("--state")) { console.log(JSON.stringify(state(DATA), null, 1)); process.exit(0); }
    /* ★ 环路 `--agent-cmd` 的交接面：接受 `--brief <证据包>`，只读打印"要你做什么" */
    if (HAS("--brief")) {
      console.log(briefOut(DATA, val("--brief", ""), parseInt(val("--limit", "0"), 10) || 0));
      process.exit(0);
    }
    if (HAS("--push")) {
      const f = val("--push", "");
      if (!f) { console.error("--push 需要一个 JSON 文件（形如 {\"items\":[…] }；模板见 --pending --markdown）"); process.exit(2); }
      let parsed;
      try { parsed = JSON.parse(fs.readFileSync(path.resolve(f), "utf8")); }
      catch (e) { console.error("读/解析 " + f + " 失败：" + e.message); process.exit(1); }
      const r = push(DATA, parsed, { by: val("--by", "agent") });
      if (HAS("--json")) console.log(JSON.stringify(r, null, 1));
      else {
        console.log("[news-agent] 推回：" + r.pushed + " 条" + (r.skipped ? "（拒收 " + r.skipped + " 条，见 --json）" : "") +
          (r.error ? " · 失败：" + r.error : "") + "｜消息面现在共 " + (r.total == null ? "?" : r.total) + " 条");
        if (r.rejected) r.rejected.forEach(x => console.log("  ✗ 拒收：" + x.why));
      }
      process.exit(r.error ? 1 : 0);
    }
    /* 默认动作（或 --pending / --queue）：出待分析清单。⚠ **一个标志都不给时只打用法** ——
     *   `--agent-cmd="node tools/news_agent.js"` 这种拼法（忘了 `--brief`）必须立刻停住，
     *   而不是静默输出一份没人接的清单（与 `cli_flags` 的"绝不尽力而为"同一条纪律）。
     *   ★ `--queue`：**优先**读 22:00 那条定时器冻下的队列（不漏、不重复），没有队列就回退实时快照。 */
    const usage = "用法：node tools/news_agent.js [--queue|--pending [--markdown] [--limit=N] | --state | --brief FILE | --push FILE.json] [--json]";
    if (!args.length) { console.log(usage); process.exit(0); }
    const lim = parseInt(val("--limit", "0"), 10) || 0;
    const d = (HAS("--queue") ? fromQueue(DATA, { limit: lim }) : null) || pending(DATA, { limit: lim });
    console.log(HAS("--markdown") ? toMarkdown(d) : JSON.stringify(d, null, 1));
    process.exit(0);
  } catch (e) { console.error("[news-agent] 异常：" + e.message); process.exit(1); }
}

module.exports = { pending: pending, fromQueue: fromQueue, buildPush: buildPush, push: push, state: state,
  toMarkdown: toMarkdown, briefOut: briefOut, feedSnapshot: feedSnapshot, keyOf: keyOf, STATE_NAME: STATE_NAME };
