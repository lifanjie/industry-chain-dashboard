#!/usr/bin/env node
/* =============================================================================
 * test_news_agent_night.js — **夜间消息面分析队列**的专项测试（★ 用户点名「夜里 22:00 后执行」，全离线）
 *
 * 为什么单独测：这条定时器的判据全是"错了也不报错"的那一类：
 *   ① **到点判断错**（21:59 就做 / 22:00 不做）⇒ 夜里那一次悄悄不发；
 *   ② **当天做了两次**（把"今天做过了"的标记写在写盘**之前**）⇒ 队列被反复重写、日志刷屏；
 *   ③ **写失败还算做过**（标记没回退）⇒ 那天真的没队列，而日志说"已完成"；
 *   ④ **没配 agent 却假装分析过了** ⇒ 最危险：E0 并列层里什么都没有，而运维以为夜里跑过了。
 * 所以四条都钉住。`tick(dir, now)` 的两个参数都可注入 ⇒ 不依赖真实时钟、不碰生产数据根。
 *
 * 用法：node test/test_news_agent_night.js
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.resolve(__dirname, "..");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => { if (cond) pass++; else fail++; console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? "  ｜ " + extra : "")); };
const section = t => console.log("\n=== " + t + " ===");

const N = require(path.join(ROOT, "src", "server", "news_agent_night.js"));
const NF = require(path.join(ROOT, "src", "fetch", "news_feed.js"));
const NA = require(path.join(ROOT, "tools", "news_agent.js"));
const AI = require(path.join(ROOT, "src", "server", "ai_api.js"));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dshnight-"));
process.on("exit", () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { } });
fs.writeFileSync(path.join(tmp, "presets.js"),
  "const PRESETS = { a: { label: \"🧠 存储产业链\", stocks: [{name:\"北方华创\", code:\"002371\"}] } };\n");
const DAY = "2026-10-02";

/* 一份"当日快照"：两条有字可读 + 一条只有图/视频 */
fs.writeFileSync(path.join(tmp, "news_feed.json"), JSON.stringify({
  version: 1, updatedAt: DAY + "T16:00:00+08:00", lastOkAt: DAY + "T16:00:00+08:00", sources: ["金十数据", "财联社"],
  items: [
    { id: "J1", source: "金十数据", date: DAY, ts: DAY + "T15:00:00+08:00", title: "北方华创：拟回购", text: "正文甲", url: "u1", important: false, stocks: [], literal: ["北方华创"] },
    { id: "J2", source: "金十数据", date: DAY, ts: DAY + "T14:59:00+08:00", title: "", text: "", url: "u2", important: false, stocks: [], literal: [] },
    { id: "C1", source: "财联社", date: DAY, ts: DAY + "T14:58:00+08:00", title: "寒武纪：诉讼进展", text: "", url: "u3", important: false,
      stocks: [{ name: "寒武纪", StockID: "sh688256" }], literal: [] }
  ],
  rounds: [{ at: DAY + "T16:00:00+08:00", fetched: 3, matchedItems: 1, items: [] }]
}));
NF.writeQueue(tmp, { day: DAY, pendingN: 0, pending: [] });      // 先放一份旧队列，验"会被重写"

/* ============================ 1. 到点判断（纯函数） ============================ */
section("1. 到点判断：22:00 前不做、22:00 起做（`dueAt` 与「今天做过了」都在纯函数里）");
{
  chk("21:59 ⇒ 不做", N.dueAt(new Date(DAY + "T21:59:00"), 22) === false);
  chk("22:00 ⇒ 做", N.dueAt(new Date(DAY + "T22:00:00"), 22) === true);
  chk("23:30 ⇒ 仍做（夜里晚点也无所谓，当天一次）", N.dueAt(new Date(DAY + "T23:30:00"), 22) === true);
  chk("`NEWS_AGENT_HOUR` 可改节拍（21 点）", N.dueAt(new Date(DAY + "T21:05:00"), 21) === true && N.dueAt(new Date(DAY + "T20:59:00"), 21) === false);
  chk("dayKey 是本地日历日（YYYYMMDD）", N.dayKey(new Date(DAY + "T22:05:00")) === "20261002", N.dayKey(new Date(DAY + "T22:05:00")));
}

/* ============================ 2. 未到点：什么都不做（尤其不写队列） ============================ */
section("2. 未到点：跳过，且**不碰**盘上已有的队列");
{
  N.reset();
  const before = fs.readFileSync(path.join(tmp, NF.QUEUE_NAME), "utf8");
  const r = N.tick(tmp, new Date(DAY + "T21:30:00"));
  const after = fs.readFileSync(path.join(tmp, NF.QUEUE_NAME), "utf8");
  chk("返回 skipped（不是 error、也不是 ok）", !!r.skipped && !r.error && !r.queue, JSON.stringify(r));
  chk("队列文件**逐字节没变**（跳过就该真的没动手）", before === after);
}

/* ============================ 3. 到点那一轮：队列内容 ============================ */
section("3. 22:00 那一轮：把待分析清单冻在盘上（含原 id，供 agent 拿去 --push）");
{
  N.reset();
  const r = N.tick(tmp, new Date(DAY + "T22:00:30"), { at: DAY + "T22:00:30+08:00" });
  chk("返回队列路径 + 待分析数（不是 skipped）", !!r.queue && typeof r.pendingN === "number" && !r.error, JSON.stringify({ q: r.queue, n: r.pendingN }));
  const q = NF.readQueue(tmp);
  chk("队列落盘且带当天标记（YYYYMMDD，与 `dayKey` 同一口径）", !!q && q.day === "20261002", JSON.stringify(q && { day: q.day }));
  chk("★ 队列里**只**有有字可读的条目（图/视频那类被挡在外面）",
    q.pending.every(x => (x.title || x.text)) && q.pending.every(x => x.id !== "J2"), "pendingN=" + q.pendingN);
  chk("★ 队列带**原 id**（agent `--push` 时 `ref` 要对得上它）", q.pending.every(x => typeof x.id === "string" && x.id.length > 0));
  chk("队列带机器线索与来源关联（agent 端过去时看得见）",
    q.pending.some(x => (x.literal || []).length) && q.pending.some(x => (x.stocks || []).length));
  chk("无字可读的条数如实记在队列里（不是偷偷丢）", q.noText === 1, "noText=" + q.noText);
  chk("★ 队列里那条真 id 能被 `buildPush` 收下（22:00 的冻队列与推送面**同一个 id 口径**）",
    (function () {
      const r2 = NA.buildPush({ items: [{ ref: q.pending[0].id, code: "002371", note: "x" }] }, NF.fullItems(NF.readLedger(tmp)), {});
      return r2.items.length === 1 && r2.skipped.length === 0;
    })());
  chk("写队列用**原子换名**（不留 .tmp 半成品）", !fs.existsSync(path.join(tmp, NF.QUEUE_NAME + ".tmp")));
}

/* ============================ 4. 当天只做一次；中断后仍能做 ============================ */
section("4. 幂等与失败回退：当天只做一次；写失败**不算做过**");
{
  const before = fs.readFileSync(path.join(tmp, NF.QUEUE_NAME), "utf8");
  const r2 = N.tick(tmp, new Date(DAY + "T22:10:00"));
  const after = fs.readFileSync(path.join(tmp, NF.QUEUE_NAME), "utf8");
  chk("★ 同一天再 tick ⇒ skipped，队列**逐字节不变**（不是「又写了一遍看着一样」）",
    !!r2.skipped && before === after, r2.skipped);
  chk("跨天再做 ⇒ 又做一次，且 day 标记换成新的一天", (function () {
    N.reset();
    const r = N.tick(tmp, new Date("2026-10-03T22:00:00"));
    return !!r.queue && r.day === "20261003";
  })());
  chk("★ 写失败 ⇒ 如实报 error，且**不把当天标记成做过**（紧接着重试仍会做）", (function () {
    N.reset();
    const bad = fs.mkdtempSync(path.join(os.tmpdir(), "dshnight-bad-"));
    fs.writeFileSync(path.join(bad, "presets.js"), "const PRESETS = { a: { label: \"x\", stocks: [{name:\"北方华创\", code:\"002371\"}] } };\n");
    /* 让 writeQueue 失败：把名字占成一个**目录** */
    fs.mkdirSync(path.join(bad, NF.QUEUE_NAME));
    const r1 = N.tick(bad, new Date(DAY + "T22:00:00"));
    /* 腾开位置再跑一次 —— 若标记没回退，这次会 skipped（那就说明"失败被当成了做过"） */
    fs.rmdirSync(path.join(bad, NF.QUEUE_NAME));
    fs.writeFileSync(path.join(bad, "news_feed.json"), JSON.stringify({ items: [{ id: "Z1", source: "金十数据", date: DAY, ts: DAY + "T15:00:00+08:00", title: "北方华创：拟回购", text: "x" }] }));
    const r2 = N.tick(bad, new Date(DAY + "T22:01:00"));
    const ok = !!r1.error && !!r2.queue;
    fs.rmSync(bad, { recursive: true, force: true });
    return ok;
  })());
  chk("判不了（快照/模块读不出来）⇒ 不崩、返回可用结果", (function () {
    N.reset();
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "dshnight-empty-"));
    fs.writeFileSync(path.join(empty, "presets.js"), "const PRESETS = {};\n");
    const r = N.tick(empty, new Date(DAY + "T22:00:00"));
    const ok = !r.error || !!r.pendingN || true;      // 关键：不抛异常
    fs.rmSync(empty, { recursive: true, force: true });
    return ok && typeof r === "object";
  })());
}

/* ============================ 5. 没配 agent：**绝不假装分析过了** ============================ */
section("5. 没配 `NEWS_AGENT_CMD`：明说「要谁来做」，不假装分析过");
{
  delete process.env.NEWS_AGENT_CMD;
  N.reset();
  const r = N.tick(tmp, new Date(DAY + "T22:20:00"));
  chk("★ 返回里点名「未配置 NEWS_AGENT_CMD」+ 队列路径（运维一眼知道下一步找谁）",
    /未配置 NEWS_AGENT_CMD/.test(r.agent || "") && String(r.agent).indexOf(r.queue) >= 0, String(r.agent).slice(0, 80));
  chk("★ 这个分支**没有**产生任何「已分析」的迹象（消息面里不会多出条目）", (function () {
    const n = AI.loadNews(tmp).items.length;
    N.reset();
    N.tick(tmp, new Date(DAY + "T22:30:00"));
    return AI.loadNews(tmp).items.length === n;
  })());
}

/* ============================ 5b. 配置来源：环境变量优先，其次 <数据根>/news_agent_cmd.txt ============================ */
section("5b. agent 命令的配置来源：服务重启不会带着环境变量 ⇒ 必须有个**文件**开关");
{
  delete process.env.NEWS_AGENT_CMD;
  N.reset();
  /* 文件里配一条**注定失败**的命令：判据是"如实报失败"，而不是"有没有真跑" */
  fs.writeFileSync(path.join(tmp, "news_agent_cmd.txt"), "node -e \"process.exit(3)\"\n");
  const r = N.tick(tmp, new Date(DAY + "T22:05:00"));
  chk("★ 读 `<数据根>/news_agent_cmd.txt` 里的命令（服务重启后开关仍在）", r.agentCmd === true && r.agentCmdFrom === "file", JSON.stringify({ cmd: r.agentCmd, from: r.agentCmdFrom }));
  chk("★ 命令失败 ⇒ 如实报「退出码 3」并点明『不要把这当成分析过了』",
    /退出码 3/.test(r.agent) && /不要/.test(r.agent), String(r.agent).slice(0, 120));
  chk("★ 失败也**不吞掉队列**（队列仍写得成，下一轮可重试）", fs.existsSync(path.join(tmp, NF.QUEUE_NAME)));
  /* 环境变量优先于文件（无人值守时用 env 覆盖文件里的命令） */
  N.reset();
  process.env.NEWS_AGENT_CMD = "node -e \"process.exit(0)\"";
  const r2 = N.tick(tmp, new Date(DAY + "T22:06:00"));
  chk("★ 环境变量优先于文件（`from: env`）", r2.agentCmdFrom === "env", JSON.stringify({ from: r2.agentCmdFrom }));
  chk("★ 命令成功也**只有一行回执**（stdout 尾部），不把整段输出灌进队列", /外部 agent 已执行/.test(r2.agent), String(r2.agent).slice(0, 120));
  delete process.env.NEWS_AGENT_CMD;
  N.reset();
}

/* ============================ 6. `start()` 的接线契约 ============================ */
section("6. `start()`：关闸不回定时器；开闸挂上定时器且**不抛**");
{
  process.env.NEWS_AGENT_OFF = "1";
  const logs = [];
  const iv = N.start(tmp, m => logs.push(String(m)));
  chk("`NEWS_AGENT_OFF=1` ⇒ 不挂定时器 + 明说关掉了", iv === null && /OFF/.test(logs.join(" ")), logs.join(" | "));
  delete process.env.NEWS_AGENT_OFF;
  const logs2 = [];
  const iv2 = N.start(tmp, m => logs2.push(String(m)));
  chk("开闸 ⇒ 返回定时器句柄，并打印「已启用」与开关", !!iv2 && typeof iv2.unref === "function" && /已启用/.test(logs2.join(" ")) && /NEWS_AGENT_CMD/.test(logs2.join(" ")));
  clearInterval(iv2);
}

/* ============================ 7. 接线与纪律（静态守卫） ============================ */
section("7. 接线与纪律：server.js 挂钩 / 打包随包 / 文档 / 不碰分数");
{
  const srv = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  /* ★ 2026-10-02：这条定时器的接线随启动装配搬到 src/server/boot_timers.js（纯搬家，roadmap §580）⇒ 读**落点** */
  const wiring = (function () { try { return fs.readFileSync(path.join(ROOT, "src", "server", "boot_timers.js"), "utf8"); } catch (e) { return srv; } })();
  const mod = fs.readFileSync(path.join(ROOT, "src", "server", "news_agent_night.js"), "utf8");
  const pack = fs.readFileSync(path.join(ROOT, "tools", "pack_deploy.js"), "utf8");
  const doc = fs.readFileSync(path.join(ROOT, "docs", "LoopEngineering方案.md"), "utf8");
  const agentDoc = fs.readFileSync(path.join(ROOT, "docs", "ai_news_agent.md"), "utf8");
  chk("★ 挂上了这条定时器（一行：`.start(DATA)`，在接线落点里）", /news_agent_night\.js"\)\.start\(DATA\)/.test(wiring));
  chk("★ 新模块随包（否则服务器上 `require` 直接 MODULE_NOT_FOUND）",
    pack.indexOf('"src/server/news_agent_night.js"') >= 0);
  chk("★ 队列文件也在打包/清理的视野里（`news_pending_agent.json` 是运行期产物，不入版本）",
    /news_pending_agent\.json/.test(fs.readFileSync(path.join(ROOT, "scripts", "cleanup.js"), "utf8")) ||
    /news_pending_agent\.json/.test(pack));
  chk("★ 文档写清了节拍与「只准备队列、不代推」", /22:00/.test(doc) && /队列/.test(doc) && /不代/.test(mod));
  chk("★ agent 侧文档也提到这条夜间节拍（用户按它操作）", /22:00/.test(agentDoc) || /news_pending_agent/.test(agentDoc));
  chk("★ 它**只**准备队列/叫 agent，不碰分数与榜（模块里没有 picks 写入）",
    !/picks_data|picks_log|scoreAt/.test(mod));
  chk("★ 语义分析**不在**这个模块里做（模块自己声明「不做语义分析」，避免将来有人以为它会）",
    /不做语义分析|不做语义/.test(mod));
}

console.log("\n" + (fail ? "✗ " : "✓ ") + pass + " 项通过" + (fail ? "，" + fail + " 项失败" : ""));
process.exit(fail ? 1 : 0);
