#!/usr/bin/env node
/* =============================================================================
 * test_news_agent.js — **消息面 agent 工作流**的专项测试（★ 目标 2，全离线、零网络）
 *
 * 为什么单独测：这条交接带的两端都"错了也不报错"：
 *   ① **端错东西**：把"只有图/视频、没字可读"的快讯、或者已经分析过的条目再端给模型 ——
 *      前者逼模型对着空串编（幻觉源头），后者白烧 token；
 *   ② **收错东西**：agent 可能编一条"没抓到过的新闻"（幻觉）或写错代码/方向 ——
 *      这些必须**拒收并说明为什么**，绝不静默写进 E0 并列层。
 * 所以这里把三件事钉死：**待分析清单的构成**、**推回时的校验与补齐**、**接线与 CLI 契约**。
 *
 * 用法：node test/test_news_agent.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? "  ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");

const NF = require(path.join(ROOT, "src", "fetch", "news_feed.js"));
const NA = require(path.join(ROOT, "tools", "news_agent.js"));
const AI = require(path.join(ROOT, "src", "server", "ai_api.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dshagent-"));
process.on("exit", () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { } });
fs.writeFileSync(path.join(tmp, "presets.js"),
  "const PRESETS = { a: { label: \"🧠 存储产业链\", stocks: [{name:\"北方华创\", code:\"002371\"}] } };\n");

/* 造一份"当日全量快照"台账（与 news_feed.refresh 写出来的形状一致） */
const DAY = "2026-10-02";
function writeLedger(led) {
  fs.writeFileSync(path.join(tmp, "news_feed.json"), JSON.stringify(led));
}
const snapItems = [
  { id: "J1", source: "金十数据", date: DAY, ts: DAY + "T10:00:00+08:00", title: "北方华创：拟回购股份", text: "公告正文……", url: "u-j1", important: false, stocks: [], literal: ["北方华创"] },
  { id: "J2", source: "金十数据", date: DAY, ts: DAY + "T09:58:00+08:00", title: "", text: "", url: "u-j2", important: false, stocks: [], literal: [] },
  { id: "J3", source: "金十数据", date: DAY, ts: DAY + "T09:57:00+08:00", title: "国际金价走高", text: "现货金涨 1%", url: "u-j3", important: true, stocks: [], literal: [] },
  { id: "C1", source: "财联社", date: DAY, ts: DAY + "T09:56:00+08:00", title: "寒武纪：诉讼进展", text: "", url: "u-c1", important: false,
    stocks: [{ name: "寒武纪", StockID: "sh688256" }], literal: [] },
  { id: "OLD", source: "金十数据", date: "2026-10-01", ts: "2026-10-01T20:00:00+08:00", title: "昨天的消息", text: "x", url: "u-old", important: false, stocks: [], literal: [] }
];
writeLedger({ version: 1, items: snapItems, updatedAt: DAY + "T10:00:00+08:00", lastOkAt: DAY + "T10:00:00+08:00",
  sources: ["金十数据", "财联社"], rounds: [{ at: DAY + "T10:00:00+08:00", fetched: 5, matchedItems: 1, items: [] }] });

/* ============================ 1. 待分析清单 ============================ */
section("1. --pending：端给模型的是「有字可读、且还没分析过」的原文");
{
  const d = NA.pending(tmp, { limit: 10 });
  chk("清单里**不含**只有图/视频的空条目（否则逼模型对着空串编）",
    !d.pending.some(x => x.id === "J2"), "pendingN=" + d.pendingN);
  chk("空条目数如实报出来（不是偷偷丢掉）", d.noText === 1, "noText=" + d.noText);
  chk("清单里**不含**已进过消息面的条目（白烧 token；此刻还没写过 ⇒ done=0）",
    d.done === 0 && d.pending.every(x => x.id !== "DUP"), "done=" + d.done);
  chk("清单里带上**原文**（标题 + 正文）与链接、源标重要标记",
    d.pending.every(x => (x.title || x.text) && x.url) && d.pending.some(x => x.important === true));
  chk("清单里带上「机器已经算出来的线索」（literal / stocks）",
    d.pending.some(x => (x.literal || []).length === 1) && d.pending.some(x => (x.stocks || []).length === 1));
  chk("按时间**新的在前**", d.pending[0].ts >= d.pending[d.pending.length - 1].ts, d.pending.map(x => x.ts.slice(11, 16)).join(","));
  chk("--limit 生效（只用前 N 条做一批）", NA.pending(tmp, { limit: 2 }).pending.length === 2);
  chk("★ `done` 是靠**两边 title 逐字相同**对上的（不是靠 url/时间猜）",
    NA.keyOf("金十数据快讯", "abc") === NA.keyOf("金十数据", "abc"), NA.keyOf("金十数据快讯", "abc"));
  /* 已分析过的：往 ai_news.json 写一条，pending 必须少一条 */
  const before = NA.pending(tmp, { limit: 99 }).pendingN;
  AI.addNews(tmp, [{ code: "002371", date: DAY, kind: "news", title: "北方华创：拟回购股份", source: "金十数据快讯",
    sentiment: "bull", impact: "mid", confidence: 0.5, note: "人工写的一条" }], { by: "agent" });
  const after = NA.pending(tmp, { limit: 99 }).pendingN;
  chk("★ 写进消息面之后，同一条**不再出现在待分析清单**里", after === before - 1, before + " → " + after);
  /* 负向：台账读不出来 ⇒ 空清单（不是崩、也不是编） */
  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "dshagent-empty-"));
  const de = NA.pending(emptyDir, {});
  chk("★ 台账不存在 ⇒ 空清单（不崩、不编）", de.pendingN === 0 && de.total === 0);
  fs.rmSync(emptyDir, { recursive: true, force: true });
}

/* ============================ 2. markdown 输出（给模型读的那份） ============================ */
section("2. --markdown：给模型读的清单必须自带口径与输出模板");
{
  const md = NA.toMarkdown(NA.pending(tmp, { limit: 3 }));
  chk("标题里有「可读 N 条 / 抓到 M 条 / 已分析 K 条」三个数", /可读 \d+ 条 \/ 当日抓到 \d+ 条/.test(md) && /已分析 \d+ 条/.test(md));
  chk("写清「看板只会字面匹配、语义要靠你」", /看板只会做字面匹配/.test(md) && /语义/.test(md));
  chk("带输出模板（照抄就能推回）", /--push/.test(md) && /"ref"/.test(md) && /五段式/.test(md));
  chk("★ 模板里点名 `ref` 必填且必须是清单里出现过的 id（防幻觉）", /必须是上面出现过的 id/.test(md));
  chk("空清单也不崩", typeof NA.toMarkdown({ pending: [], pendingN: 0, total: 0, done: 0 }) === "string");
}

/* ============================ 2b. 夜间队列模式（★ 用户口径：夜里 22:00 后执行） ============================ */
section("2b. --queue：优先读 22:00 冻下的队列（不漏、不重复、可回退）");
{
  /* 造一份"夜里 22:00 的队列"：两条有字可读（其中一条已被分析过）+ 一条空条目 */
  NF.writeQueue(tmp, { at: DAY + "T22:00:00+08:00", day: "20261002", total: 5, done: 2, noText: 1, pendingN: 3, pending: [
    { id: "J1", source: "金十数据", ts: DAY + "T10:00:00+08:00", title: "北方华创：拟回购股份", text: "公告正文……", url: "u-j1" },
    { id: "J3", source: "金十数据", ts: DAY + "T09:57:00+08:00", title: "国际金价走高", text: "现货金涨 1%", url: "u-j3" },
    { id: "J2", source: "金十数据", ts: DAY + "T09:58:00+08:00", title: "", text: "", url: "u-j2" }
  ] });
  const q = NA.fromQueue(tmp, { limit: 0 });
  chk("★ `--queue` 给出队列里的条目，并如实标 `fromQueue` + 队列写入时间",
    !!q && q.fromQueue === true && q.queuedAt === DAY + "T22:00:00+08:00", JSON.stringify(q && { n: q.pendingN, at: q.queuedAt }));
  chk("★ 队列里那条**已经进过消息面的**被再剔一次（队列可能比推送早，也可能晚）",
    q.pending.every(x => x.id !== "J1"), q.pending.map(x => x.id).join(","));
  chk("队列里的空条目也被挡住（与 live 同一道闸）", q.pending.every(x => (x.title || x.text) && x.id !== "J2"));
  chk("★ 队列模式的 `ref` 口径与推送面一致（队列里的真 id 能被 buildPush 收下）",
    NA.buildPush({ items: [{ ref: q.pending[0].id, code: "002371", note: "x" }] }, NF.fullItems(NF.readLedger(tmp)), {}).items.length === 1);
  chk("★ 没有队列文件 ⇒ 返回 null（调用方回退实时快照，不崩、不空转）", (function () {
    const noq = fs.mkdtempSync(path.join(os.tmpdir(), "dshagent-noq-"));
    fs.writeFileSync(path.join(noq, "presets.js"), "const PRESETS = {};\n");
    const r = NA.fromQueue(noq, {});
    fs.rmSync(noq, { recursive: true, force: true });
    return r === null;
  })());
  chk("★ markdown 头会**明说数据来自队列**（读的人分得清「这一批」是哪一刻的）",
    /22:00 队列冻结/.test(NA.toMarkdown(q)), NA.toMarkdown(q).split("\n")[0]);
  chk("★ `--brief` 也优先用队列（环路那条命令拿到的是同一批）", /数据来源：\*\*22:00 的队列冻结\*\*/.test(NA.briefOut(tmp, "b.md", 0)));
}

/* ============================ 3. 推回：校验 + 补齐 + 拒收 ============================ */
section("3. --push 的校验与补齐（防幻觉：编出来的新闻写不进去）");
{
  const known = snapItems;
  const base = { ref: "J1", code: "002371", kind: "news", sentiment: "bull", impact: "mid", confidence: 0.4, note: "五段式…" };
  const b = NA.buildPush({ items: [base] }, known, { by: "agent" });
  chk("对得上 ref ⇒ 收下，且 `date`/`title`/`url`/`source` 由**快照补齐**（agent 不用抄）",
    b.items.length === 1 && b.items[0].date === DAY && /拟回购/.test(b.items[0].title) && b.items[0].url === "u-j1" && /金十数据快讯/.test(b.items[0].source),
    JSON.stringify(b.items[0] && { d: b.items[0].date, u: b.items[0].url, s: b.items[0].source }));
  chk("addedBy 标成 agent（与机器抓取的 news-feed 分得开）", b.items[0].addedBy === "agent");
  /* 逐条负向 */
  const bad = NA.buildPush({ items: [
    { ref: "不存在", code: "600000", kind: "news", sentiment: "bull", impact: "high", confidence: 0.9, note: "编的" },
    { ref: "J3", code: "60054", kind: "news", note: "代码只有 5 位" },
    { ref: "J3", code: "600547", kind: "乱写的类型", sentiment: "乱写", impact: " enorme", confidence: 7, note: 123 },
    { ref: "C1", code: "688256", kind: "news", sentiment: "bear", impact: "high", confidence: 0.8, note: "用财联社那条" }
  ] }, known, {});
  chk("★ 拒收「ref 对不上任何抓到过的条目」（防幻觉）",
    bad.skipped.some(x => /对不上任何/.test(x.why) && x.code === "600000"), JSON.stringify(bad.skipped[0]));
  chk("★ 拒收「code 不是 6 位」（写进 E0 也是假话）", bad.skipped.some(x => /6 位/.test(x.why)));
  chk("★ 非法 kind/sentiment/impact 一律**归一**（不拒收，按白名单兜底）",
    bad.items.some(x => x.code === "600547" && x.kind === "news" && x.sentiment === "neutral" && x.impact === "low" && x.confidence === null),
    JSON.stringify(bad.items.find(x => x.code === "600547")));
  chk("★ 非法 confidence（>1 / 非数字）⇒ null（不编一个数）",
    bad.items.find(x => x.code === "600547").confidence === null);
  chk("agent 可以只用**来源 + 标题**对上条目（不强制 ref）", (function () {
    const r = NA.buildPush({ items: [{ source: "财联社快讯", title: "寒武纪：诉讼进展", code: "688256", note: "x" }] }, known, {});
    return r.items.length === 1 && r.items[0].url === "u-c1";
  })());
  chk("★ 空推送 / 全被拒 ⇒ 如实报（不假装成功）", (function () {
    const r = NA.buildPush({ items: [] }, known, {});
    return r.items.length === 0 && r.skipped.length === 0;
  })());
  chk("items 不是数组 ⇒ 说明为什么（不静默吞）", NA.buildPush({ items: "x" }, known, {}).skipped.length === 1);
}

/* ============================ 4. 真推一次（写盘，走 ai_export → ai_api.addNews） ============================ */
section("4. --push 端到端（真写盘、真走 ai_api.addNews，幂等）");
{
  const r1 = NA.push(tmp, { items: [{ ref: "J3", code: "600547", name: "山东黄金", kind: "news",
    sentiment: "bull", impact: "mid", confidence: 0.35, note: "摘要：金价走高｜传导：贵金属 → 池内黄金标的｜性质：情绪面｜验证：看金价｜量化：E0 不改分" }] },
    { by: "agent" });
  chk("推回成功：写进 ai_news.json", r1.pushed === 1 && !r1.error, JSON.stringify({ p: r1.pushed, e: r1.error }));
  const n1 = AI.loadNews(tmp).items.length;
  const r2 = NA.push(tmp, { items: [{ ref: "J3", code: "600547", name: "山东黄金", kind: "news",
    sentiment: "bull", impact: "mid", confidence: 0.35, note: "摘要：金价走高｜传导：贵金属 → 池内黄金标的｜性质：情绪面｜验证：看金价｜量化：E0 不改分" }] }, { by: "agent" });
  const n2 = AI.loadNews(tmp).items.length;
  chk("★ 幂等：同一条推两次**不会变成两条**（同 code+date+title ⇒ upsert）", n1 === n2 && r2.pushed === 1, n1 + " → " + n2);
  chk("写了台账 `news_agent_state.json`（推过几次、什么时候）",
    fs.existsSync(path.join(tmp, NA.STATE_NAME)) && JSON.parse(fs.readFileSync(path.join(tmp, NA.STATE_NAME), "utf8")).runs.length >= 2);
  chk("★ 台账不留半成品（原子写：没有 .tmp 残留）", !fs.existsSync(path.join(tmp, NA.STATE_NAME + ".tmp")));
  chk("--state 给出看板侧现状（抓到 N / 消息面 M / agent 推过 K / 待分析 P）", (function () {
    const st = NA.state(tmp);
    return st.feedN === snapItems.length && st.newsN === n2 && typeof st.agentN === "number" && typeof st.pendingN === "number" && st.pushRuns >= 2;
  })(), JSON.stringify(NA.state(tmp)));
  const st = NA.state(tmp);
  chk("★ state 里 agent 推的与机器抓的**分开计数**", st.agentN >= 1 && (st.feedAgentN || 0) === 0, JSON.stringify({ agent: st.agentN, feed: st.feedAgentN }));
}

/* ============================ 5. 台账：当日全量快照（目标 1 的底座） ============================ */
section("5. news_feed 的当日全量快照（看板要看得到「抓到了什么」，agent 要拿到原文）");
(async function () {
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), "dshagent-feed-"));
  fs.writeFileSync(path.join(d2, "presets.js"), "const PRESETS = { a: { label: \"🧠 存储产业链\", stocks: [{name:\"北方华创\", code:\"002371\"}] } };\n");
  const fetcher = () => Promise.resolve({ pages: 1, error: "", bySource: "金十数据:2 / 财联社:1", items: [
    { id: "F1", source: "金十数据", label: "金十数据", date: DAY, ts: DAY + "T11:00:00+08:00", title: "北方华创：拟回购", content: "正文甲", important: false, url: "u1" },
    { id: "F2", source: "金十数据", label: "金十数据", date: DAY, ts: DAY + "T10:59:00+08:00", title: "无关联快讯", content: "正文乙", important: false, url: "u2" },
    { id: "F3", source: "财联社", label: "财联社", date: DAY, ts: DAY + "T10:58:00+08:00", title: "寒武纪：诉讼", content: "", important: false, url: "u3",
      stocks: [{ name: "寒武纪", StockID: "sh688256" }] }
  ] });
  const r = await NF.refresh({ dir: d2, fetcher: fetcher, writer: () => ({ added: 1, total: 1 }) });
  const led = NF.readLedger(d2);
  const full = NF.fullItems(led);
  chk("★ 台账顶层存了**当日全量快照**（不是只存命中的那几条）", full.length === 3, "full=" + full.length);
  chk("★ 快照带**正文**（agent 要读原文，只有标题不够）", full.some(x => x.text === "正文甲") && full.some(x => x.text === "正文乙"));
  chk("★ 快照带**来源直接关联的股票**（财联社 stock_list 要留到 agent 那一端）",
    JSON.stringify((full.find(x => x.id === "F3") || {}).stocks) === JSON.stringify([{ name: "寒武纪", StockID: "sh688256" }]));
  chk("★ 快照带**机器线索** `literal`（agent 一眼看得出哪些是我们算的）",
    (full.find(x => x.id === "F1") || {}).literal.length === 1, JSON.stringify((full.find(x => x.id === "F1") || {}).literal));
  chk("按源名汇总的 bySource 记进台账（不是按页）", /金十数据:2 \/ 财联社:1/.test(led.rounds[0].bySource), led.rounds[0].bySource);
  chk("★ `.full` 只挂在**最新一轮**（200 轮 × 几百条正文会把台账吹爆）", (function () {
    const again = JSON.parse(JSON.stringify(led));
    again.rounds.push({ at: "x", full: [{ id: "z" }] });
    /* 复现 refresh 的收尾动作 */
    again.rounds.forEach((r, i) => { if (i < again.rounds.length - 1) delete r.full; });
    return again.rounds[0].full === undefined && again.rounds[1].full.length === 1;
  })());
  chk("capFull：只留目标日、按 source|id 去重、超限从**最旧**截", (function () {
    const items = [
      { id: "a", source: "s", date: DAY, ts: "1" }, { id: "a", source: "s", date: DAY, ts: "1" },
      { id: "b", source: "s", date: "2026-10-01", ts: "0" }, { id: "c", source: "s", date: DAY, ts: "2" }
    ];
    const out = NF.capFull(items, DAY, 1);
    return out.length === 1 && out[0].id === "c";
  })());
  chk("feedPayload 里带上当日快照预览（看板能显示「今天抓到了什么」）", (function () {
    const fp = NF.feedPayload(d2, { feedTop: 5 });
    return fp.feedN === 3 && fp.feed.length === 3 && fp.feed.every(x => x.title || x.source);
  })());
  fs.rmSync(d2, { recursive: true, force: true });
})();

/* ============================ 6. CLI 契约（真 spawn） ============================ */
section("6. CLI 契约（--help 退 0 / 未知标志退 2 / --push 缺参数退 2）");
{
  const run = (a) => { try { const o = execFileSync(process.execPath, [path.join(ROOT, "tools", "news_agent.js")].concat(a), { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); return { code: 0, out: o }; }
    catch (e) { return { code: e.status, out: String(e.stdout || "") + String(e.stderr || "") }; } };
  chk("--help ⇒ 退出码 0 且打印用法", run(["--help"]).code === 0 && /用法/.test(run(["--help"]).out));
  chk("★ 未知标志 ⇒ 退出码 2（绝不静默忽略）", run(["--bogus"]).code === 2);
  chk("★ --push 缺文件名 ⇒ 退出码 2", run(["--push"]).code === 2, String(run(["--push"]).code));
  chk("--state ⇒ 退出码 0 且是 JSON", (function () { const r = run(["--state"]); return r.code === 0 && (() => { try { JSON.parse(r.out); return true; } catch (e) { return false; } })(); })());
  /* ★ 用户点名：接进环路 `--agent-cmd` —— 那个动作会把**证据包路径**当参数追加到命令行
   *   （`loop_brief.agentBriefArg`），所以本工具必须**接受**它；不接受就是 CLI 闸门退 2、环路只看到 exit 2。 */
  chk("★ `--brief <证据包>` 被接受且退 0（环路的 --agent-cmd 交接面）", (function () {
    const r = run(["--brief", path.join(tmp, "round-1.md")]);
    return r.code === 0;
  })(), "exit=" + run(["--brief", "x"]).code);
  chk("★ `--brief` 是**只读**的：不打推送、不写文件（免得一次试探就污染 E0）", (function () {
    const before = fs.existsSync(path.join(tmp, NA.STATE_NAME)) ? fs.statSync(path.join(tmp, NA.STATE_NAME)).mtimeMs : 0;
    const txt = NA.briefOut(tmp, "round-1.md", 0);
    const after = fs.existsSync(path.join(tmp, NA.STATE_NAME)) ? fs.statSync(path.join(tmp, NA.STATE_NAME)).mtimeMs : 0;
    return before === after && /只读/.test(txt) && /--push/.test(txt) && /E0/.test(txt);
  })());
  chk("★ `--brief` 输出里给出「抓到 / 已分析 / 待分析」三个数与三步工作流", (function () {
    const txt = NA.briefOut(tmp, "b.md", 0);
    return /看板已抓到（当日）/.test(txt) && /待分析/.test(txt) && /--queue --markdown/.test(txt);
  })());
}

/* ============================ 7b. 自动跑那一层（tools/news_agent_run.js，全离线） ============================ */
section("7b. `dsh headless` 交接层：任务文本 / 留证 / 开关 / 失败如实报（不烧 token）");
{
  const RUN = require(path.join(ROOT, "tools", "news_agent_run.js"));
  const p = RUN.promptFor(tmp, { limit: 0 });
  chk("★ 任务文本把三步写死（`--queue --markdown` / 写 JSON / `--push`），agent 只剩语义判断",
    /--queue --markdown/.test(p) && /--push/.test(p) && /"items"/.test(p));
  chk("★ 任务文本写明 E0 与「不许编」（`ref` 只能来自清单、不确定就推空数组）",
    /不进分、不改榜/.test(p) && /不许编/.test(p) && /空数组/.test(p));
  chk("★ 要求把判断 JSON 写到**数据根**（写仓库根会被结构门禁判「不在预期清单里」—— 实测踩过）",
    /写到数据根里/.test(p) && p.indexOf("news_analysis_") > 0);
  chk("★ 任务文本明确「不碰代码、不提交」（夜里那一跑不许改仓）", /不碰代码/.test(p) && /不 git 提交/.test(p));
  chk("★ `decode` 认 UTF-8 与 UTF-16LE（cmd 的代码页不可信），解不出来就如实说而不是输出乱码",
    RUN.decode(Buffer.from("中文 ok", "utf8")) === "中文 ok" &&
    RUN.decode(Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from("hi", "utf16le")])) === "hi" &&
    /非 UTF-8/.test(RUN.decode(Buffer.from([0x81, 0x40, 0x82, 0x41]))));
  chk("★ 跑不动时**不假装**：exe 路径不存在 ⇒ ok:false + error 里点名路径",
    (function () { const r = RUN.run(tmp, { exe: path.join(tmp, "没有这个.exe") }); return r.ok === false && /找不到 DSH 主程序/.test(r.err); })());
  chk("★ 每次跑都留证（提示词跑了哪一批 / 退出码 / 前后条数）", (function () {
    const led = RUN.readRuns(tmp);
    const last = led.runs[led.runs.length - 1];
    return !!last && typeof last.pendingIn === "number" && typeof last.newsBefore === "number" && last.code === null;
  })());
  chk("★ 开关的唯一实现是**数据根里的文件**（服务重启不会带着环境变量）", (function () {
    const on = RUN.setCmd(tmp, { cmd: "node tools/news_agent_run.js --run --timeout-min=30" });
    const wrote = fs.readFileSync(on.path, "utf8").trim();
    const off = RUN.setCmd(tmp, { off: true });
    return on.on === true && /--run --timeout-min=30/.test(wrote) && !fs.existsSync(off.path);
  })());
}

/* ============================ 8. 接线与纪律（静态守卫） ============================ */
section("8. 接线与纪律（唯一实现 / E0 / 文档）");
{
  const tool = fs.readFileSync(path.join(ROOT, "tools", "news_agent.js"), "utf8");
  const agentDoc = fs.readFileSync(path.join(ROOT, "docs", "ai_news_agent.md"), "utf8");
  chk("★ 写入走**唯一实现** ai_export.js --news（不自己拼 ai_news.json / 不自己写文件）",
    /ai_export\.js/.test(tool) && /--news/.test(tool) && !/newsOverlayPath|NEWS_NAME/.test(tool));
  chk("★ 读消息面走 ai_api.loadNews（不自己解析）", /AI\.loadNews\(/.test(tool));
  chk("★ 只读消息面的「进过没有」，**不改**任何分数/榜（工具里没有 picks 相关写入）",
    !/picks_data|picks_log|scoreAt/.test(tool));
  chk("★ 文档里有这条工作流（`--pending` → 分析 → `--push`）", /news_agent\.js/.test(agentDoc));
  chk("principles：工具头写清 E0 纪律（不进分/可追溯/幂等）", /E0/.test(tool) && /不进分/.test(tool) && /幂等/.test(tool));
}

console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
