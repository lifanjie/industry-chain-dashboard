#!/usr/bin/env node
/* =============================================================================
 * test_loop_manual_cli.js — 「待人工」两档清单的**对外形态**（N113）与**健康观测取不到时的归因**（N114）。
 *
 * 为什么单列一套（2026-09-28）：这两节原住在 `test_loop_ledger_facts.js`，而那一套涨到 **835 行**、
 *   越过 lint 对新文件的 **800 硬上限** ⇒ 任何新判据都无处可放。按同一纪律拆出来（本仓已按这条拆过
 *   safety → regressions → calendar → report → ledger_view → ledger_facts … 共七次）。
 *   切法按**关注点**：这里管「**发给人的那些字符串**对不对」（命令 vs 不是命令、说得出哪一步没成），
 *   ledger_facts 那套管「从盘上读到的台账事实」。
 *   ⚠ **只搬不移除**：节内逐字节照搬（只重编号节标题），站点与运行期项数不许掉。
 *   ★ 之后它成了「**对外读数**的形态」这一族的总部（同一关注点，故留在这里而不是再拆一套）：
 *   N263 证据包的「上一轮结论」要带失败详情 / N264 `--status` 两面截断要报数+点名 / N265 验证阶梯 `detail` 上限要自报截断。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const P = (...a) => path.join(ROOT, ...a);
const F = require("./_loop_fixtures.js");
const H = F.makeHarness("Loop Engineering · 待人工清单形态 + 健康观测归因（N113/N114）");
const chk = H.chk, sec = H.sec;

const run = (args) => spawnSync(process.execPath, [P("scripts", "loop.js")].concat(args), { encoding: "utf8", timeout: 120000 });
const txt = (r) => String((r.stdout || "") + (r.stderr || ""));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopmanual-"));

sec("N113 · 「待人工的命令」段里不许混进**不是命令**的东西（N53 的「解除办法」是另一面的事）");
const AC113 = require(P("src", "core", "loop_act.js"));
/* ★ N113：两档清单的真身在 `src/core/loop_manual.js`（从 `loop_act` 拆出，因为后者贴死长度棘轮 311）。
 *   这里**显式**点名它：结构门禁要求每个 src 模块都被某个测试提到（覆盖 0/N 那条），
 *   而且下面那条"形态判据"测的正是它的 `isCmdText`。 */
const LM113 = require(P("src", "core", "loop_manual.js"));
const PLAN113 = Object.keys(AC113.ACTIONS).map(id => ({ action: id, args: { which: "lint", step: "alerts", force: true }, why: "w" }))
  .concat([{ action: "__no_such_action__", why: "w" }]);
const CMDS113 = AC113.manualCommands(PLAN113), HINTS113 = AC113.manualHints(PLAN113);
/* ①守形状：命令段里**每一条**都能贴进终端（此前 agent 的"配置 --agent-cmd 后由环路自动执行"混在里面，
 *   而 `--dry` 与 `--once` 汇总把这一段原样印在「待人工的**命令**」标题下 ⇒ 照抄必失败）。 */
chk("★ N113：`manualCommands()` 的每一条都能贴进终端（`node `/`npm run ` 开头）—— 覆盖**全部已登记动作** + 白名单外的 id",
  LM113.isCmdText("node src/server/close_chain.js --only=alerts") && LM113.isCmdText("npm run lint:baseline -- --reason=x") &&
  !LM113.isCmdText(LM113.HINT_AGENT_CMD) && !LM113.isCmdText(LM113.HINT_UNREGISTERED) && !LM113.isCmdText("") && !LM113.isCmdText(null) &&
  CMDS113.length > 0 && CMDS113.every(x => /^(node |npm run )/.test(String(x.cmd).trim())),
  "命令 " + CMDS113.length + " 条 / 不像命令的：" + JSON.stringify(CMDS113.filter(x => !/^(node |npm run )/.test(String(x.cmd).trim())).map(x => x.action + "=" + x.cmd)));
/* ②守不丢：那些文本一条都不能少（`--status` 的"解除办法"那一面靠它说清"在等谁"），只是归了 `manualHints()`。
 *   ⚠ 判据不写"hints 恰好 N 条"（那是**过指定**：★N379 加了 `ops.restart-service` 之后它必然要改一次），
 *     改守**性质**：hints 里**每一条都真的不是命令**（`isCmdText` 为假 ⇒ 没人会把提示当命令照抄）+
 *     三个已知的非命令入口**逐条点名**在、且都**不进命令段**。 */
chk("★ N113：**不是命令**的入口一条不丢（归了 `manualHints()`）—— agent 的配置办法 + 白名单外的 id + ★N379 的「重启本机服务」都在，且**都不进命令段**；反过来 hints 里**每一条**都必须真的不是命令",
  [["agent.dossier", /--agent-cmd/], ["__no_such_action__", /未登记/], ["ops.restart-service", /不是一条 node 命令/]]
    .every(x => { const h = HINTS113.filter(y => y.action === x[0])[0]; return !!h && x[1].test(h.cmd) && !LM113.isCmdText(h.cmd); }) &&
  HINTS113.every(x => !LM113.isCmdText(x.cmd)) &&
  CMDS113.every(x => x.action !== "agent.dossier" && x.action !== "__no_such_action__" && x.action !== "ops.restart-service"),
  "hints=" + JSON.stringify(HINTS113.map(x => x.action)) + " / cmds=" + JSON.stringify(CMDS113.map(x => x.action)) + " / 混进命令段的=" + JSON.stringify(HINTS113.filter(x => LM113.isCmdText(x.cmd)).map(x => x.action)));
chk("★ N113 负向（守卫不许空转）：同一个 id 在**有**副作用时两档表现不同 —— `data.chain-step --step=alerts` 进命令段、不进提示段",
  CMDS113.some(x => x.action === "data.chain-step" && /close_chain\.js --only=alerts/.test(x.cmd)) && !HINTS113.some(x => x.action === "data.chain-step"),
  "cmds 含 chain-step=" + CMDS113.some(x => x.action === "data.chain-step") + " / hints 含 chain-step=" + HINTS113.some(x => x.action === "data.chain-step"));
/* ③端到端：`--dry`（**只读**，不写任何文件、也不跑链步骤）—— 观测面照旧点出 `picks.dossier`，
 *   但**整份输出里不许再有那句假命令**（它此前正印在「待人工的**命令**」标题下 + `⚠ 待人工：` 那行）。
 *   ⚠ 不要用 `--once`（非 dry）跑这一格：那会**真跑**收盘链步骤（临时数据根上实测跑了 35s+ 的 bars）。 */
const o113 = txt(run(["--once", "--dry"]));
chk("★ N113（端到端，只读 `--dry`）：事实照旧在（点名 `picks.dossier`），而那句**假命令**整份输出里一处不剩",
  /picks\.dossier/.test(o113) && !/配置 --agent-cmd 后由环路自动执行/.test(o113),
  "含假命令=" + /配置 --agent-cmd 后由环路自动执行/.test(o113) + " / 行数=" + o113.split("\n").length);

sec("N114 · 观测面取不到健康时**说得出是哪一步没成**：本机门户的现成会话（`--health-session`）");
/* 实测缺口：门户**在跑**（8008 监听中）、匿名拿到 HTTP 401，而诊断只印「服务没在跑**或**没给凭据」——
 *   把「门户挂了」与「门户好好的、只是没凭据」混成一句。本机现成会话能把它变成一条真读数。 */
const LH114 = require(P("src", "core", "loop_health.js"));
const NOW114 = 1790000000000;
const mkSess114 = (o) => JSON.stringify({ updatedAt: "x", sessions: o });
const writeSess114 = (name, obj) => { const fp = path.join(tmp, name); fs.writeFileSync(fp, mkSess114(obj), "utf8"); return fp; };
const future = NOW114 + 86400000, past = NOW114 - 86400000;
chk("★ N114：会话表里取**最新的未过期**会话（过期条目一律不用 —— 拿它去试会喂服务端的 IP 锁定计数）",
  (() => {
    const fp = writeSess114("sess-ok114.json", { aaa: { name: "old", exp: NOW114 + 1000 }, bbb: { name: "new", exp: future }, ccc: { name: "dead", exp: past } });
    const r = LH114.sessionFromFile(fp, { now: NOW114 });
    return r.cookie === "dsh_sid=bbb" && r.name === "new" && r.why === "";
  })(), JSON.stringify(LH114.sessionFromFile(writeSess114("sess-ok114.json", { aaa: { name: "old", exp: NOW114 + 1000 }, bbb: { name: "new", exp: future }, ccc: { name: "dead", exp: past } }), { now: NOW114 })));
chk("★ N114 负向：**全过期 / 文件坏** ⇒ `cookie:null` 且 `why` 说得清是哪一种（判不了就不动，别编一个会话出来）",
  (() => {
    const e1 = LH114.sessionFromFile(writeSess114("sess-exp114.json", { aaa: { exp: past } }), { now: NOW114 });
    const e2 = LH114.sessionFromFile(writeSess114("sess-bad114.json", {}), { now: NOW114 });
    const e3 = LH114.sessionFromFile(path.join(tmp, "__no_such_114.json"), { now: NOW114 });
    fs.writeFileSync(path.join(tmp, "sess-broken114.json"), "{ 不是 JSON", "utf8");
    const e4 = LH114.sessionFromFile(path.join(tmp, "sess-broken114.json"), { now: NOW114 });
    return !e1.cookie && /未过期/.test(e1.why) && !e2.cookie && /未过期/.test(e2.why) &&
      !e3.cookie && /读不到/.test(e3.why) && !e4.cookie && /读不到/.test(e4.why);
  })(), "全过期=" + LH114.sessionFromFile(writeSess114("sess-exp114.json", { aaa: { exp: past } }), { now: NOW114 }).why);
chk("★ N114：没给 `--health-session` 时**绝不**去读会话表（不显式就不翻凭据文件）",
  (() => {
    const fp = writeSess114("sess-no114.json", { yyy: { name: "admin", exp: future } });
    let called = 0;
    const fsx = { readFileSync: (p, e) => { if (String(p) === fp) called++; return fs.readFileSync(p, e); } };
    LH114.fetchHealth("http://x/api/health", { now: NOW114, fs: fsx, httpGet: () => ({ level: "ok" }) });
    return called === 0;
  })(), "未显式给 sessionFile ⇒ 读会话表次数应为 0");

sec("N115 · 取不到健康面时要分得清「门户挂了」与「门户好好的、只是没凭据」（探活：只 TCP、无凭据、不判定数据）");
const DG115 = require(P("src", "core", "loop_diag.js"));
const mkObs115 = (probe) => Object.assign({
  at: "x", now: Date.now(), recentDays: 7, dir: ".",
  history: { dates: 1, coverage: {} }, flow: { gaps: [], latest: null }, products: { items: [] },
  live: { marketLatest: { mtime: null, ageSec: null }, snapshotFail: { count: 0 } }, health: null, healthProbe: probe
}, {});
const titleOf115 = (probe) => {
  const d = DG115.diagnose(mkObs115(probe), { gates: { ok: true, violations: [] }, git: { ok: true, dirty: false, head: "x", branch: "main" }, ledger: { rounds: [] } });
  const i = d.issues.filter(x => x.id === "health.unobserved")[0] || {};
  return { title: String(i.title), evidence: String(i.evidence) };
};
const tUp115 = titleOf115({ listening: true, host: "127.0.0.1", port: 8008, why: "" });
const tDown115 = titleOf115({ listening: false, host: "127.0.0.1", port: 8008, why: "ECONNREFUSED" });
const tNull115 = titleOf115(null);
chk("★ N115：门户**通** ⇒ 说不出「门户挂了」，而是点名「通的、只是没给凭据」+ 地址（旧文案把两件事写成一件）",
  /门户在 127\.0\.0\.1:8008 上是通的/.test(tUp115.title) && /没给凭据/.test(tUp115.title) && !/服务没在跑/.test(tUp115.title),
  tUp115.title.slice(0, 110));
chk("★ N115：门户**不通** ⇒ 点名「不在监听」+ 原因（ECONNREFUSED），并说先把它起起来 —— 与「缺凭据」是两句不同的话",
  /门户不在 127\.0\.0\.1:8008 上监听/.test(tDown115.title) && /ECONNREFUSED/.test(tDown115.title) && /起起来/.test(tDown115.title) && !/没给凭据/.test(tDown115.title),
  tDown115.title.slice(0, 110));
chk("★ N115 负向：**没探**（旧调用点/夹具路径）⇒ 照旧说「判不了/本轮没探」，绝不猜成「通了」或「挂了」",
  /没探/.test(tNull115.title) && !/门户在/.test(tNull115.title) && !/门户不在/.test(tNull115.title),
  tNull115.title.slice(0, 110));
chk("★ N115：标题与证据**同一事实同源**（证据里那句探活结论与标题一致，不是各写各的）",
  tUp115.evidence.indexOf("门户探活") >= 0 && /门户在 127\.0\.0\.1:8008 上是通的/.test(tUp115.evidence) &&
  /DSH_HEALTH_USER/.test(tUp115.title) && /--health-url/.test(tUp115.title),
  tUp115.evidence.slice(tUp115.evidence.indexOf("门户探活"), tUp115.evidence.indexOf("门户探活") + 90));
/* ★ N215：`long`（证据）那面此前是**短文 + HEAL** ⇒ 一行里"怎么给凭据"印两遍（实测三态都是 2 次）；
 *   而"只留 HEAL"又会给"门户没在监听"那种处境开错药方（那时候给凭据没用）⇒ 两件事一起钉。 */
chk("★ N215：三态证据里那句点亮建议**各只印一次**，且**建议与状态相符**（门户没在监听 ⇒ 先说「起服务、凭据这会儿没用」；没探 ⇒ 说清「判不了是哪一种」）",
  [tUp115, tDown115, tNull115].every(x => (x.evidence.match(/DSH_HEALTH_USER/g) || []).length === 1) &&
  /先起服务/.test(tDown115.evidence) && /给凭据没用/.test(tDown115.evidence) && /判不了是哪一种/.test(tNull115.evidence),
  "三态里 DSH_HEALTH_USER 出现次数：" + [tUp115, tDown115, tNull115].map(x => (x.evidence.match(/DSH_HEALTH_USER/g) || []).length).join("/"));
chk("★ N115：非本机地址 / 坏地址 ⇒ **不探**（判不了），绝不对外发连接、也绝不猜",
  (() => {
    const a = LH114.probeHealth("http://example.com/api/health");
    const b = LH114.probeHealth("not a url");
    return a instanceof Promise && b instanceof Promise;
  })(), "两个都返回 Promise（下面 async 块里看实际结论）");

sec("N116 · 取健康面的**整套流程**（凭据/重试/换会话）已拆进 loop_health_cli —— 搬完不许改变判据");
const HC116 = require(P("src", "core", "loop_health_cli.js"));
/* 注入一个假 observer：数它被叫了几次、每次都回什么 ⇒ **不需要真服务**就能验「重试与换会话的判据」。
 * ⚠ 这两条判据是 N19/N20 抓回来的真缺陷（口令错会连试两次 ⇒ 服务端按 IP 计失败、5 次锁 5 分钟）。 */
const mkObs116 = (seq) => {
  let i = 0, calls = 0;
  return { calls: () => calls, fetchHealth: (url, deps) => { calls++; const step = seq[Math.min(i++, seq.length - 1)]; if (step && step.fail) { if (deps && deps.onFail) deps.onFail(step.fail); return Promise.resolve(null); } return Promise.resolve(step || { level: "ok" }); } };
};
const done116 = (async () => {
  const noUrl116 = HC116.create({ observer: mkObs116([{ level: "ok" }]), log: () => { } });
  chk("★ N116：没给任何地址/凭据 ⇒ `hUrl:null` 且**取数件是 null**（不替人假设那里该有服务）",
    noUrl116.hUrl === null && noUrl116.fetchHealth === null,
    "hUrl=" + JSON.stringify(noUrl116.hUrl) + " fetchHealth=" + JSON.stringify(noUrl116.fetchHealth));
  chk("★ N116：只给会话表（没给 URL）⇒ 自己解析出默认地址（N115 的行为搬过来没变）",
    HC116.create({ healthSession: "x/sessions.json", observer: mkObs116([{ level: "ok" }]), log: () => { } }).hUrl === "http://127.0.0.1:8008/api/health",
    String(HC116.create({ healthSession: "x", observer: mkObs116([]), log: () => { } }).hUrl));
  const retry116 = mkObs116([{ fail: "连接失败" }, { level: "ok" }]);
  const gotRetry = await HC116.create({ healthUrl: "http://127.0.0.1:9/api/health", observer: retry116, log: () => { } }).run();
  chk("★ N116：**连接层**一次性失败 ⇒ 重试一次并成功（实测 ECONNRESET 那种抖动；别的失败不重试）",
    !!gotRetry.health && retry116.calls() === 2, "calls=" + retry116.calls() + " health=" + JSON.stringify(gotRetry.health));
  const oneShot116 = mkObs116([{ fail: "HTTP 500" }]);
  const got500 = await HC116.create({ healthUrl: "http://127.0.0.1:9/api/health", observer: oneShot116, log: () => { } }).run();
  chk("★ N116 负向：HTTP 500 ⇒ **不重试**（一次就够）—— 别把服务器给出的判断当网络抖动",
    got500.health === null && oneShot116.calls() === 1 && got500.fail === "HTTP 500",
    "calls=" + oneShot116.calls() + " fail=" + got500.fail);
  const u401116 = mkObs116([{ fail: "HTTP 401" }]);
  const got401 = await HC116.create({ healthUrl: "http://127.0.0.1:9/api/health", healthCookie: "dsh_sid=x", observer: u401116, log: () => { } }).run();
  chk("★ N116（N19 的判据，搬完仍在）：带着会话被 401 拒 ⇒ 因「没有账号可换」而**绝不重复取**（连试两次会锁 IP）",
    got401.health === null && u401116.calls() === 1 && got401.fail === "HTTP 401",
    "calls=" + u401116.calls() + " fail=" + got401.fail);
  const lines116 = [];
  await HC116.create({ healthUrl: "http://127.0.0.1:9/api/health", observer: mkObs116([{ fail: "连接失败" }, { fail: "连接失败" }]), log: (s) => lines116.push(s) }).run();
  chk("★ N116：取不到时**日志要说清为什么 + 怎么给凭据**（`取不到（地址：原因 —— …）`），不是只印一句取不到",
    lines116.length === 1 && /^健康观测：取不到（/.test(lines116[0]) && /连接失败/.test(lines116[0]) && /--health-cookie/.test(lines116[0]),
    String(lines116[0]).slice(0, 120));
})();

(async () => {
  /* ⚠ **N116 那一段必须 await**：它是另一个 async IIFE，不等它跑完就 `H.done()` 会把那 6 条判据整段吞掉
   *   （实测踩到：套件报 16 项而 N116 只跑了前 2 条）。 */
  await done116;
  /* ★ N115（真 TCP）：起一个本机服务 ⇒ 探到「通」；停掉后同一个端口 ⇒ 探到「不通」；远端/坏地址 ⇒ **不探**（判不了）。
   *   只比返回值的形状（上面那条静态断言）证明不了"真的去连了"—— 这里让端口状态说话。 */
  const srv115 = require("net").createServer();
  await new Promise((res) => srv115.listen(0, "127.0.0.1", res));
  const p115 = srv115.address().port;
  const up115 = await LH114.probeHealth("http://127.0.0.1:" + p115 + "/api/health");
  await new Promise((res) => srv115.close(res));
  const down115 = await LH114.probeHealth("http://127.0.0.1:" + p115 + "/api/health");
  const far115 = await LH114.probeHealth("http://example.com/api/health");
  const bad115 = await LH114.probeHealth("not a url");
  chk("★ N115（真 TCP）：有人在听 ⇒ `listening:true`；没人听 ⇒ `listening:false`+ECONNREFUSED；远端/坏地址 ⇒ `null`（判不了，不猜）",
    up115.listening === true && up115.port === p115 && down115.listening === false && /ECONNREFUSED/.test(down115.why) &&
    far115.listening === null && /不探/.test(far115.why) && bad115.listening === null && /解析不了/.test(bad115.why),
    JSON.stringify({ up: up115.listening, down: down115.listening, downWhy: down115.why, far: far115.listening, bad: bad115.listening }));
  /* ★ N114（真 HTTP，本机回环）：给了 `--health-session` ⇒ 请求**真的**带上 `Cookie` 头（不是「读到了却没用」）。
   *   必须放在这个 async 块里 —— 老实现只比 `sessionFromFile()` 的返回值，那证明不了"读到了会不会发出去"。 */
  const cookieSent114 = await new Promise((resolve) => {
    const fp = writeSess114("sess-hdr114.json", { zzz: { name: "admin", exp: future } });
    const srv = require("http").createServer((req, res) => {
      const got = req.headers.cookie || null;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ level: "ok", headline: "t" }));
      srv.close();
      resolve(got);
    });
    srv.listen(0, "127.0.0.1", () => {
      const url = "http://127.0.0.1:" + srv.address().port + "/api/health";
      LH114.fetchHealth(url, { sessionFile: fp, now: NOW114, timeoutMs: 3000 }).then(h => {
        if (!h) { try { srv.close(); } catch (e) { /* 已关 */ } resolve(null); }
      });
    });
  });
  chk("★ N114（真 HTTP，本机回环）：给了 `--health-session` ⇒ 请求**真的**带上 `Cookie` 头（不是「读到了却没用」）",
    cookieSent114 === "dsh_sid=zzz", "服务端收到 Cookie=" + (cookieSent114 === null ? "（请求失败）" : String(cookieSent114).slice(0, 12) + "…"));

  /* ★ N128（用户 2026-09-28 拍板）：`--health-session=auto` = 自动用 `<数据根>/sessions.json` 里未过期的会话。
   *   纪律不变：**默认仍不看凭据文件**，只有显式写 `=auto` 才翻译成那个路径；读到哪条账号、何时取不到都如实报，cookie 永不进日志。 */
  sec("N128 · `--health-session=auto`：显式开关 ⇒ 自动用本机会话表把健康面点亮（读到什么/没取到都如实报）");
  const d128 = path.join(tmp, "auto128"); fs.mkdirSync(d128, { recursive: true });
  const sessPath128 = path.join(d128, "sessions.json");
  const writeSess128 = (obj) => fs.writeFileSync(sessPath128, JSON.stringify({ sessions: obj }), "utf8");
  const LH128 = LH114;   /* 同一个模块：`resolveSessionFile` 与 `sessionFromFile` 是同一条口径 */
  chk("★ N128：`resolveSessionFile('auto', {dataDir})` ⇒ `<数据根>/sessions.json`；显式路径**原样**（当路径，不当 auto）；空 ⇒ null",
    LH128.resolveSessionFile("auto", { dataDir: d128 }) === sessPath128 &&
    LH128.resolveSessionFile("x/y.json", { dataDir: d128 }) === "x/y.json" &&
    LH128.resolveSessionFile("AUTO", { dataDir: d128 }) === sessPath128 &&
    LH128.resolveSessionFile("", { dataDir: d128 }) === null && LH128.resolveSessionFile(null, { dataDir: d128 }) === null,
    "auto=" + LH128.resolveSessionFile("auto", { dataDir: d128 }));
  chk("★ N128 负向（纪律）：**没给** `--health-session` ⇒ 取数件里 `sessionPath` 是 null（默认绝不去翻凭据文件，哪怕给了数据根）",
    require(P("src", "core", "loop_health_cli.js")).create({ healthSession: null, dataDir: d128, log: () => { }, quiet: true }).hUrl === null);
  /* 真 HTTP（本机回环）**异步** spawn：⚠ 不能用 `spawnSync` —— 它会阻塞本进程的事件循环，
   *   同一进程里的假门户就永远回不了话（实测：8s 超时，看起来像"取不到健康面"）。 */
  const portal128 = require("http").createServer((req, res) => {
    const ok = String(req.headers.cookie || "").indexOf("dsh_sid=sid-A") >= 0;
    res.writeHead(ok ? 200 : 401, { "Content-Type": "application/json" });
    res.end(JSON.stringify(ok ? { level: "warn", headline: "门户回话" } : { error: "unauthorized" }));
  });
  await new Promise((res) => portal128.listen(0, "127.0.0.1", res));
  const url128 = "http://127.0.0.1:" + portal128.address().port + "/api/health";
  const runAsync128 = (dir) => new Promise((resolve) => {
    const c = require("child_process").spawn(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--json", "--health-session=auto", "--health-url=" + url128, "--dir=" + dir], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    c.stdout.on("data", (d) => { out += d; });
    c.on("close", (code) => resolve({ code: code, out: out }));
  });
  writeSess128({ "sid-A": { name: "admin", exp: Date.now() + 86400000 } });
  const ok128 = await runAsync128(d128);
  let jOk128 = null; try { jOk128 = JSON.parse(ok128.out); } catch (e) { jOk128 = null; }
  chk("★ N128（端到端，真 CLI + 真回环门户）：`--health-session=auto` ⇒ 自动挑出未过期会话、请求带上了它 ⇒ **健康面真的被观测到**（`obs.health.level` 不再缺失）",
    !!jOk128 && !!jOk128.rounds[0].obs && !!jOk128.rounds[0].obs.health && jOk128.rounds[0].obs.health.level === "warn" &&
    JSON.stringify(jOk128.rounds[0].obs.health.headline) === "\"门户回话\"",
    "obs.health=" + JSON.stringify(jOk128 && jOk128.rounds[0].obs && jOk128.rounds[0].obs.health));
  writeSess128({ "sid-A": { name: "admin", exp: Date.now() - 86400000 } });   /* 全过期 */
  const exp128 = await runAsync128(d128);
  let jExp128 = null; try { jExp128 = JSON.parse(exp128.out); } catch (e) { jExp128 = null; }
  chk("★ N128 负向：会话表里**全过期** ⇒ 照旧「未观测」，且**点名是会话表这一步没成**（不是「服务没在跑」，也不是拿过期会话去试）",
    !!jExp128 && !(jExp128.rounds[0].obs && jExp128.rounds[0].obs.health) &&
    (jExp128.rounds[0].issues || []).indexOf("health.unobserved") >= 0,
    "issues=" + JSON.stringify(jExp128 && jExp128.rounds[0].issues));
  const cli128 = await new Promise((resolve) => {
    const c = require("child_process").spawn(process.execPath, [P("scripts", "loop.js"), "--once", "--dry", "--dir=" + d128], { stdio: ["ignore", "pipe", "pipe"] });
    let out = ""; c.stdout.on("data", (d) => { out += d; }); c.stderr.on("data", (d) => { out += d; });
    c.on("close", () => resolve(out));
  });
  writeSess128({ "sid-A": { name: "admin", exp: Date.now() + 86400000 } });
  const lines128 = [];
  const got128 = await require(P("src", "core", "loop_health_cli.js")).create({
    healthSession: "auto", dataDir: d128, healthUrl: url128, observer: LH128, quiet: false, log: (s) => lines128.push(String(s))
  }).run();
  const log128 = lines128.join("\n");
  chk("★ N128：日志**如实说读到什么**（`auto` ⇒ 点名会话表路径 + 账号名），而 **cookie 一个字符都不出现**（它是密钥）",
    !!got128.health && !!got128.session && got128.session.name === "admin" &&
    log128.indexOf("sessions.json") >= 0 && log128.indexOf("admin") >= 0 && log128.indexOf("sid-A") < 0,
    (log128.split("｜").slice(-1)[0] || log128).trim().slice(0, 130));
  try { portal128.close(); } catch (e) { /* 已关 */ }

  /* ══════════════════════════════════════════════════════════════════════════
   * ★ N216 · 环路**印出来**的命令必须真存在
   * docs 里的命令有机器门（`test_dashboard` §1 抽 `node xxx.js` 逐个查文件），而**环路自己印给人/agent 的**
   * 那些命令此前**没有任何门**：改个 npm script 名、挪个脚本、删个标志 ⇒ 环路照旧印，
   * 照着敲的人（运维 agent / 人）撞墙。这一节把三类都钉住：`node <路径>.js` · `npm run <脚本>` · 关键标志。 */
  sec("N216 · 环路印出来的命令（`node …js` / `npm run …` / 关键标志）必须真存在 —— docs 有门，环路自己此前没有");
  const PKG216 = require(P("package.json"));
  /* ⚠ "脚本 + 它加载的模块"：P2 把 `picks_core.js` 拆成了 22 个模块（`--promote` 的实现在 `picks_cli.js` 里）
   *   ⇒ 只扫主文件会假红（实测第一版就是这样）。 */
  const FLAG_CASES = {
    "src/server/history_backfill.js": { files: ["src/server/history_backfill.js"], flags: ["--flow-gap"] },
    "tools/chase_audit.js": { files: ["tools/chase_audit.js"], flags: ["--indep"] },
    "src/core/picks_core.js": { files: ["src/core/picks_core.js", "src/core/picks_cli.js"], flags: ["--promote", "--sticky"] },
    "src/server/close_chain.js": { files: ["src/server/close_chain.js"], flags: ["--only"] },
    "scripts/constraints.js": { files: ["scripts/constraints.js"], flags: ["--update"] },
    "scripts/lint.js": { files: ["scripts/lint.js"], flags: ["--update-baseline"] },
    "scripts/assert_counts.js": { files: ["scripts/assert_counts.js"], flags: ["--update"] }
  };
  /* 纯函数（读盘从参数注入）⇒ 负向用例可以喂合成源码，不必改真文件 */
  function cmdProblems(src, deps) {
    const bad = [];
    [...String(src).matchAll(/node\s+((?:src|scripts|tools|test)\/[\w./-]+\.js)/g)].forEach(m => { if (!deps.exists(m[1])) bad.push("node " + m[1] + "（文件不存在）"); });
    [...String(src).matchAll(/npm run ([a-zA-Z][\w:-]*)/g)].forEach(m => { if (!(deps.pkg.scripts || {})[m[1]]) bad.push("npm run " + m[1] + "（package.json 里没有）"); });
    Object.keys(FLAG_CASES).forEach(f => {
      if (String(src).indexOf(f) < 0) return;                    /* 只有**真的印了**这个脚本才核它的标志 */
      const c = FLAG_CASES[f], txt = c.files.map(p => deps.read(p)).join("\n");
      c.flags.forEach(fl => { if (txt.indexOf(fl) < 0) bad.push(f + "（含 " + c.files.join("+") + "）不认识 " + fl); });
    });
    return bad;
  }
  const DEPS216 = { exists: p => fs.existsSync(P(p)), pkg: PKG216, read: p => fs.readFileSync(P(p), "utf8") };
  const LOOP_SRC = ["loop_diag.js", "loop_diag_rules.js", "loop_diag_conds.js", "loop_diag_actions.js", "loop_manual.js", "loop_health.js", "loop_brief.js",
    "loop_act.js", "loop_core.js", "loop_phase.js", "loop_observe.js", "loop_obs_facts.js", "loop_plan_facts.js", "loop_picks_deps.js"];
  const srcs216 = LOOP_SRC.map(f => ({ f: f, s: fs.readFileSync(P("src", "core", f), "utf8") })).filter(x => /node\s+\w|npm run /.test(x.s));
  const bad216 = [];
  srcs216.forEach(x => cmdProblems(x.s, DEPS216).forEach(b => bad216.push(x.f + "：" + b)));
  const nNode216 = new Set(srcs216.flatMap(x => [...x.s.matchAll(/node\s+((?:src|scripts|tools|test)\/[\w./-]+\.js)/g)].map(m => m[1]))).size;
  const nNpm216 = new Set(srcs216.flatMap(x => [...x.s.matchAll(/npm run ([a-zA-Z][\w:-]*)/g)].map(m => m[1]))).size;
  chk("★ N216：环路源码里印出来的 `node …js` / `npm run …` / 关键标志**全部真的存在**（扫到 " + srcs216.length + " 个含命令的源文件 · " + nNode216 + " 条脚本路径 · " + nNpm216 + " 个 npm 脚本；下界 6/3/4 = 实测下取一档，防「扫描面缩水」）",
    srcs216.length >= 6 && nNode216 >= 3 && nNpm216 >= 4 && bad216.length === 0,
    bad216.length ? "★" + bad216.slice(0, 4).join("；") : "全部命中（含 " + Object.keys(FLAG_CASES).length + " 个脚本的关键标志）");
  const bad216fake = cmdProblems("node src/nope.js\nnpm run nope:script", DEPS216)
    .concat(cmdProblems("node tools/chase_audit.js", Object.assign({}, DEPS216, { read: () => "// 目标脚本里根本没有那个标志" })));
  chk("★ N216 负向（守卫不许空转）：喂**合成源码**（不存在的脚本 / 不存在的 npm script / 目标脚本不认识那个标志）必须报出 3 条",
    bad216fake.length === 3 && /文件不存在/.test(bad216fake[0]) && /package\.json 里没有/.test(bad216fake[1]) && /不认识 --indep/.test(bad216fake[2]),
    bad216fake.join("；").slice(0, 170));

  /* ══════════════════════════════════════════════════════════════════════════
   * ★ N218 · 证据包 §三 **两档都要给**（能照抄的命令 + 不是命令的等待项）
   * N113 把两档分开了，但**证据包**（交给外部 agent 的那份输入）此前只印命令档 ⇒
   *   计划里只有 `agent.*`（未配 `--agent-cmd`）时 §三 印「（无）」，读起来像"没有待办"。
   * ⚠ 第三条钉**接线**：渲染层单测绿 ≠ 真跑会带上提示档。 */
  sec("N218 · 证据包 §三 也要给「不是命令」的那一档（N113 的两档纪律补到交给 agent 的输入上）");
  const LB218 = require(P("src", "core", "loop_brief.js"));
  const OBS218 = { at: "T", dir: "d", history: { dates: 1, first: "a", last: "b" }, flow: { scanned: 1, gaps: [], latest: null }, products: { items: [] }, live: {}, server: {} };
  const META218 = { round: 1, git: { dirty: false, head: "abcdef01", branch: "main", files: [] }, gates: { ok: true, violations: [] } };
  const sec3 = (t, a, b) => { const s = String(t), i = s.indexOf(a), j = s.indexOf(b); return i < 0 || j < i ? "" : s.slice(i, j); };
  const S3 = (hints) => sec3(LB218.dossier(OBS218, { issues: [] }, Object.assign({}, META218, { manual: [], hints: hints })), "## 三、", "## 四、");
  const BRIEF218 = S3([{ action: "agent.dossier", cmd: "配置 --agent-cmd 后由环路自动执行：agent.dossier", why: "口径问题要人来判断" }]);
  chk("★ N218：计划里只有 `agent.*`（没有可照抄的命令）⇒ §三 必须**同时**给出「无**命令**」与「另外 1 条**不是命令**的等待项」（含那条配置 --agent-cmd 的说明），不许只印「（无）」",
    /无\*\*命令\*\*/.test(BRIEF218) && /不是命令\*\*的等待项/.test(BRIEF218) && /配置 --agent-cmd 后由环路自动执行/.test(BRIEF218),
    BRIEF218.replace(/\n+/g, " ").slice(0, 170) || "（§三 取不到）");
  const BRIEF218B = S3([]);
  chk("★ N218 负向（守卫不许空转）：两档都空 ⇒ §三 仍是「（无）」—— 不许为了这条判据编一句「另外 0 条…」",
    /（无）/.test(BRIEF218B) && !/不是命令/.test(BRIEF218B), BRIEF218B.replace(/\n+/g, " ").slice(0, 120));
  const CORE218 = fs.readFileSync(P("src", "core", "loop_core.js"), "utf8");
  chk("★ N218：两档在**真跑**里也得带上 —— `loop_core` 必须把 `manualHints(plan)` 交给证据包（静态锁；否则渲染层再怎么对，真证据包里那一档永远是空的）",
    /actMod\.manualHints\(plan\)/.test(CORE218) && /hints:\s*manualHints/.test(CORE218),
    /manualHints/.test(CORE218) ? "loop_core 里两处接线都在" : "loop_core 里**没有** manualHints");

  /* =====================================================================
   * ★ N280 · 「**1 个动作 ≠ 1 件事**」：`agent.dossier` 的同一动作可以有多个 `topic`
   *   实测真台账（第 40–49 轮）：`--status` 说「去重后只有 **1** 个动作：agent.dossier」而实际有 **7** 个主题
   *   （snapshot / flow-carried / repeat-force:health.error / upstream-forced:health.* / repeat:health.error / gate:constraints），
   *   明细行是 7 行一模一样的 `→ agent.dossier：（配置 --agent-cmd 后由环路自动执行）`；证据包 §三 那三行开头也一字不差。
   *   旧实现按 `action` 去重、且投影（`waitFacts` / `waits` / `waitsClock`）里**没有 topic 这一格** ⇒ 修一处渲染没用。
   * =================================================================== */
  sec("N280 · `agent.dossier` 的**主题**（哪一件事）必须进三个面：证据包 §三 / `--status` 人看行 / `--status --json` 的 `waits[]`");
  const PLAN280 = ["flow-carried", "snapshot", "upstream-forced:health.warn"].map(t => ({ action: "agent.dossier", args: { topic: t }, why: "同一句 why（只有 topic 不同）" }));
  const HINTS280 = AC113.manualHints(PLAN280);
  const S3280 = (hints) => sec3(LB218.dossier(OBS218, { issues: [] }, Object.assign({}, META218, { manual: [], hints: hints })), "## 三、", "## 四、");
  const brief280 = S3280(HINTS280);
  const idOk280 = (t) => ["flow-carried", "snapshot", "upstream-forced:health.warn"].every(x => t.indexOf("[" + x + "]") >= 0);
  const OLD280 = "另外 3 条**不是命令**的等待项（照抄不了，是「办法 / 在等谁」）：\n- （配置 --agent-cmd 后由环路自动执行） —— 同一句 why\n- （配置 --agent-cmd 后由环路自动执行） —— 同一句 why\n- （配置 --agent-cmd 后由环路自动执行） —— 同一句 why";
  chk("★ N280：`manualHints()` 必须带 `args`（渲染层要**身份**），证据包 §三 的每一条等待项都要写出 `agent.dossier[主题]` —— 三行同一前缀的形态（分不出是哪三件事）必须消失",
    (HINTS280[0].args || {}).topic === "flow-carried" && idOk280(brief280) && (brief280.split("[flow-carried]").length - 1) === 1,
    "第 1 条 args=" + JSON.stringify(HINTS280[0].args || null) + " ｜ §三 首行 = " + (brief280.split("\n").filter(l => /^- /.test(l))[0] || "（取不到）").slice(0, 110));
  chk("★ N280 负向（守卫不许空转）：**旧渲染**（只有 cmd + why、没有身份）喂进同一判据必须判失败 —— 而「有身份」的那份必须过（判据不是「有 agent.dossier 就绿」）",
    !idOk280(OLD280) && idOk280(brief280),
    "旧渲染 ⇒ 三个身份命中 " + ["flow-carried", "snapshot", "upstream-forced:health.warn"].filter(x => OLD280.indexOf("[" + x + "]") >= 0).length + "/3");
  const mkR280 = (topics) => ({ at: "2026-09-30T00:00:00.000Z", phase: "blocked", issues: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true }, git: {},
    executed: topics.map(t => ({ action: "agent.dossier", args: { topic: t }, status: "pending", wait: "agent", detail: "未配置 --agent-cmd（" + t + "）" })) });
  const d280 = path.join(tmp, "n280-data"); fs.mkdirSync(d280, { recursive: true });
  require(P("src", "core", "loop_core.js")).saveLedger(d280, { version: 1, rounds: [Object.assign(mkR280(["flow-carried", "snapshot", "upstream-forced:health.warn"]), { n: 7 })] }, {});
  const o280 = txt(run(["--status", "--dir=" + d280]));
  chk("★ N280（端到端 · 人看面）：台账里同一动作带 3 个不同主题 ⇒ `--status` 必须**三个主题都点名**，且计数句后要追加身份账（N159 那句「去重后只有 1 个动作」一个字不改，只在其后补）",
    idOk280(o280) && /去重后只有 1 个动作：agent\.dossier/.test(o280) && /按「动作\[步骤\|主题\]」算是 3 件/.test(o280),
    (o280.split("\n").filter(l => /一直没跑|→ /.test(l))[0] || "（取不到那两行）").slice(0, 150));
  let j280 = null; try { j280 = JSON.parse(run(["--status", "--json", "--dir=" + d280]).stdout); } catch (e) { j280 = null; }
  chk("★ N280（端到端 · 机器面）：`--status --json` 的 `waits[].topic` 必须带出来（三个投影都要带上 —— 实测旧输出里 `topic` 一个字都没有 ⇒ 只读 JSON 的 agent 同样只看到「一个动作在等」）",
    !!j280 && (j280.waits || []).length === 3 && (j280.waits || []).every(x => x.topic && x.topic !== undefined) &&
    Array.from(new Set((j280.waits || []).map(x => x.topic))).length === 3,
    "waits = " + JSON.stringify((j280 && j280.waits || []).map(x => x.action + "[" + x.topic + "]")));

  /* =====================================================================
   * N263. 证据包的「上一轮结论」必须带**失败详情**（只印「最先没过「X」」⇒ 交给 agent 的那份说不出红在哪）
   *   实测（构造第 46 轮那种形态）：旧实现只印「未过 2/3 条判据（最先没过「L3 npm run check」）」——
   *   那一格的 `detail`（「共 13 行带失败字样的输出 ｜ 另有 9 行未列」那句）**整句丢掉** ⇒ 读它的人/agent
   *   不知道红在什么上、也没法据此动手（N39/N261 把人看面与台账补到了"哪条断言 + 几行"，这一格漏了）。
   * =================================================================== */
  sec("N263 · 证据包的「上一轮结论」要带**失败详情**：最先没过那条的 `detail` + 还有几条没过（旧写法把 detail 整句丢掉）");
  const LB263 = require(P("src", "core", "loop_brief.js"));
  const DET263 = "exit 1：共 13 行**带失败字样**的输出（⚠ 这是**匹配行数**，不是失败条数）：  ✗ test/test_loop_calendar.js 项数不一致 ｜ …另有 9 行未列出";
  const rec263 = (checks) => ({ n: 46, phase: "failed", git: {}, verify: { applicable: true, ok: false, codeOk: false, dataOk: true, checks: checks } });
  const po263 = LB263.prevOutcome(rec263([{ name: "L3 npm run check", ok: false, detail: DET263 }, { name: "L4 test_picks --fast", ok: false, detail: "exit 1" }, { name: "L1 issue 消失：health.warn", ok: true, detail: "不再出现" }]));
  const pred263 = (s) => /最先没过「L3 npm run check」/.test(s) && /共 13 行/.test(s) && /另有 9 行未列出/.test(s) && /另有 1 条也没过/.test(s);
  chk("★ N263：上一轮红门 ⇒ 证据包要带上**最先没过那条的 `detail`**（N261 补的「共 N 行 / 还有几行未列」正在里面）、写清**另有 1 条也没过**，且不许丢掉原来那四件事（第几轮 / `phase` / 提交还是回滚 / `codeOk`·`dataOk` 分档）",
    pred263(po263) && /第 46 轮/.test(po263) && /未提交/.test(po263) && /未过 2\/3 条判据/.test(po263) && /代码侧 \*\*未过\*\* \/ 数据侧 过/.test(po263),
    po263.slice(0, 136));
  chk("★ N263 负向（守卫不许空转）：**旧写法**（只印「最先没过「X」」、`detail` 整句丢掉）喂进同一个判据必须判失败；`detail` 缺失 ⇒ 照实说**没记**（判不了 ≠ 没有）；`ok:false` 而逐条判据都是过 ⇒ 必须点出**自相矛盾**，不许读成「未过 0 条 = 没事」",
    !pred263("第 46 轮 `failed` · 未提交 · **未过 2/3 条判据**（最先没过「L3 npm run check」）（代码侧 **未过** / 数据侧 过）") &&
    /没记/.test(LB263.prevOutcome(rec263([{ name: "issue 消失：health.warn", ok: false }, { name: "存档可读天数不减少", ok: true }]))) &&
    /自相矛盾/.test(LB263.prevOutcome(rec263([{ name: "L2 语法", ok: true, detail: "通过" }]))),
    "旧写法 pred=" + pred263("第 46 轮 `failed` · 未提交 · **未过 2/3 条判据**（最先没过「L3 npm run check」）（代码侧 **未过** / 数据侧 过）"));

  /* =====================================================================
   * N264. 失败判据被**截断**（机器面 ≤5 / 人看面 ≤3 条）时必须**报数 + 点名**
   *   实测真台账第 31 轮：原始 12 条失败判据 → 折叠后 **7 个不同** → 机器面只列 5 个
   *   ⇒ 被丢掉的 `产物前进：sentiment` / `产物前进：cyq` 在机器面上**根本不存在**，读者连"少了 2 个"都读不出来。
   * =================================================================== */
  sec("N264 · 失败判据被截断（机器面 ≤5 / 人看面 ≤3 条）要**报数 + 点名**，不许静默少给（真台账第 31 轮实测：7 个不同、只列 5 个）");
  const CO264 = require(P("src", "core", "loop_ledger.js"));
  const CK264 = (n, ok) => ({ name: n, ok: !!ok, hard: false, detail: "细节：" + n });
  const many264 = [CK264("存档可读天数不减少", true)].concat([0, 1, 2].map(() => CK264("issue 消失：chain.step-lag", false)),
    ["index", "events", "bars", "sentiment", "cyq"].map(k => CK264("产物前进：" + k, false)));
  const few264 = [CK264("存档可读天数不减少", true), CK264("产物前进：index", false), CK264("产物前进：events", false), CK264("产物前进：bars", false)];
  const mk264 = (sub, checks) => { const d = path.join(tmp, sub); fs.mkdirSync(d, { recursive: true });
    CO264.saveLedger(d, { version: 1, rounds: [{ n: 31, at: "2026-09-28T00:00:00.000Z", phase: "failed", issues: [], executed: [],
      counts: { blocker: 0, warn: 0, info: 0 }, verify: { ok: false, codeOk: false, dataOk: true, level: "data", applicable: true, checks: checks }, ledger: { ok: true } }] }, {});
    return d; };
  const dMany264 = mk264("many", many264), dFew264 = mk264("few", few264);
  const jMany264 = JSON.parse(run(["--status", "--json", "--dir=" + dMany264]).stdout), tMany264 = txt(run(["--status", "--dir=" + dMany264]));
  const jFew264 = JSON.parse(run(["--status", "--json", "--dir=" + dFew264]).stdout), tFew264 = txt(run(["--status", "--dir=" + dFew264]));
  chk("★ N264：8 条失败判据（折叠后 **6 个不同**）⇒ 机器面 `checksNote` 必须报「共 6 个 · 另有 1 个未列出」**并点名** `产物前进：cyq`；人看面也要有「另有 3 个不同…未列出 + 点名」（旧实现两面都只给 5 / 3 条、一个字都不说）",
    jMany264.failedRounds[0].checks.length === 5 && jMany264.failedRounds[0].failedCount === 8 &&
    /共 6 个\*\*不同\*\*的失败判据，这里列 5 个 ⇒ 另有 1 个未列出：产物前进：cyq/.test(String(jMany264.failedRounds[0].checksNote)) &&
    /另有 3 个\*\*不同\*\*的失败判据未列出（折叠后共 6 个）：产物前进：bars、产物前进：sentiment、产物前进：cyq/.test(tMany264),
    "checksNote = " + String(jMany264.failedRounds[0].checksNote).slice(0, 96));
  chk("★ N264 负向（不许印噪声）：只有 3 个不同的失败判据（**没被截断**）⇒ 机器面 `checksNote` 必须 `null`、人看面**不许**出现「未列出」那行，且 3 条明细照旧逐条给全",
    jFew264.failedRounds[0].checksNote === null && jFew264.failedRounds[0].checks.length === 3 && jFew264.failedRounds[0].failedCount === 3 &&
    !/未列出/.test(tFew264) && /✗ 产物前进：index/.test(tFew264) && /✗ 产物前进：events/.test(tFew264) && /✗ 产物前进：bars/.test(tFew264),
    "checksNote=" + JSON.stringify(jFew264.failedRounds[0].checksNote) + " · 人看含未列出=" + /未列出/.test(tFew264));

  sec("N265 · 验证阶梯 `detail` 的 400 字上限必须**自己说出来**（静默切掉 N261 的「另有 M 行未列」就等于没说）");
  const VL265 = require(P("src", "core", "loop_verify_l1.js"));
  const long265 = "很长的一段详情".repeat(120);                     /* 840 字 */
  const clip265 = (s) => VL265.check("t", false, s).detail;
  const pred265 = (d, orig) => /被截断/.test(d) && d.indexOf("原文 " + orig + " 字") >= 0;
  chk("★ N265：840 字的 `detail` ⇒ 存下来必须**明说被截断**（原文 840 字 / 后 480 字没记 / 上限 400），而不是无声地只留 400 字；**≤400 字的详情必须逐字节原样**（不许为这次改动添噪声）",
    pred265(clip265(long265), 840) && clip265("通过") === "通过" && clip265("x".repeat(400)).length === 400 && !/被截断/.test(clip265("x".repeat(400))),
    "840 字 ⇒ 存 " + clip265(long265).length + " 字，尾部 " + clip265(long265).slice(-46));
  chk("★ N265（真实形态 + 负向对照）：`verifyGate` 的红门详情（4 条长 ✗ 行 ⇒ 明文近 1000 字）落库后**必须带截断披露**、且**头部的行数**（N261 的「共 13 行」）仍在；把**旧写法**（`slice(0, 400)` 无标记）喂进同一个判据必须判失败",
    (() => { const VR = require(P("src", "core", "loop_verify.js"));
      const L = "  ✗ ★ N196/N197：test/test_loop_calendar.js 在两种「数据不全」下**项数都不变**且三态都 exit 0（64 项） ｜ 本机 64 项/exit 0 · ②未生成 解析不出/exit 1";
      const out = ["✓ 全部通过（1 项）"].concat([L, L, L, L]).concat(Array.from({ length: 8 }, (_, i) => "  ✗ 断言 " + (i + 2) + " 红了")).concat(["✗ 失败 5 项（通过 20 项）"]).join("\n");
      const d = VR.verifyGate({ root: ".", gateCmd: "npm run check", run: () => ({ code: 1, out: out }) }).checks[0].detail;
      return /被截断/.test(d) && /共 13 行/.test(d);
    })() && !pred265(long265.slice(0, 400), String(long265).length),
    "旧写法（无标记）pred=" + pred265(long265.slice(0, 400), long265.length));

  /* =====================================================================
   * N266. 健康面那句「服务可能已停止」在**它自己的信道里不可能成立** —— 环路要用**自己的 pid 探活事实**纠正/确认它
   *   实测 2026-09-30：快照 **1105 分钟**没更新、健康面照旧印「服务可能已停止」，而 pid 15140 活着、
   *   `alerts_log.json` 8 分钟前刚写（定时器在跑）⇒ 那句话把运维指向一个不可能的成因。
   * =================================================================== */
  sec("N266 · 健康面把快照过期归因成「服务可能已停止」时，环路要用自己的 pid 探活事实**纠正或确认**它（判不了就不许替它断言）");
  const DG266 = require(P("src", "core", "loop_diag.js"));
  const COND266 = require(P("src", "core", "loop_diag_conds.js"));   /* ★ N378：重启命令的**唯一实现**在这儿 */
  const H266 = { level: "error", headline: "行情快照已 1105 分钟未更新（服务可能已停止） 等 7 项",
    items: [{ level: "error", text: "行情快照已 1105 分钟未更新（服务可能已停止）" }, { level: "warn", text: "东财限流，已降级腾讯行情（929 只）" }] };
  const ev266 = (health, server) => String(((DG266.diagnose(F.dayObs({ health: health, server: server }), F.CTX_OK).issues.filter(i => i.id === "health.error")[0]) || {}).evidence || "");
  const live266 = ev266(H266, { alive: true, pid: 15140 }), dead266 = ev266(H266, { alive: false, pid: 15140 }), unk266 = ev266(H266, null);
  chk("★ N266：健康面说「服务可能已停止」而**本机 pid 探活=活** ⇒ 证据必须点明这句**在这里不成立**（这条是 `GET /api/health` 读到的；真停了会记 `health.unobserved`）、点名 pid、并把方向指到**抓取/落盘**；反过来 pid **探活=已停** ⇒ 必须说这句**成立**并给起服务的命令（**两向都要**）",
    /服务可能已停止\*\*」这句在\*\*这里不成立\*\*/.test(live266) && /pid 15140/.test(live266) && /抓取\/落盘/.test(live266) && /health\.unobserved/.test(live266) &&
    /探活=已停/.test(dead266) && /这句\*\*成立\*\*/.test(dead266) &&
    /* ★ N378：这句话里的重启方式走**唯一实现**，且必须与**这台机器的平台**相符（Windows 上不许再叫人去敲 `systemctl`）。
     *   ⚠ 先 `typeof` 再调：守卫要能**干净地判红**（回退源码后是 ✗，不是整段崩）。 */
    (typeof COND266.restartHint === "function" ? dead266.indexOf(COND266.restartHint()) >= 0 : false) &&
    (process.platform === "win32" ? !/systemctl/.test(dead266) && /run_dashboard\.cmd/.test(dead266) : /systemctl restart dashboard/.test(dead266)),
    "活 ⇒ …" + live266.slice(-86));
  chk("★ N266：服务状态**判不了**（没有 `server` 段 / pid 读不到）⇒ 必须说「这句**既没被证实也没被否证**」，**不许**替它断言服务在跑（判不了 ≠ 没事）",
    /这一轮判不了/.test(unk266) && /既没被证实也没被否证/.test(unk266) && !/探活=活/.test(unk266),
    "判不了 ⇒ …" + unk266.slice(-66));
  chk("★ N266 负向（守卫不许空转 + 不许每轮印）：**旧证据**（只有健康面那几句、没有纠正）喂进同一个判据必须判失败；健康面**没有**那句话时（只有别的过期项）**一个字的补注都不许有**",
    !/这句在\*\*这里不成立\*\*/.test("[error] 行情快照已 1105 分钟未更新（服务可能已停止）") &&
    ev266({ level: "error", headline: "别的问题", items: [{ level: "error", text: "日线缓存已 9 天未更新" }] }, { alive: true, pid: 15140 }) === "[error] 日线缓存已 9 天未更新",
    "无那句话 ⇒ " + JSON.stringify(ev266({ level: "error", headline: "别的问题", items: [{ level: "error", text: "日线缓存已 9 天未更新" }] }, { alive: true, pid: 15140 })));

  /* =====================================================================
   * N271. `--status` 要答得出「链最近跑了吗、跑成什么样」（此前只能从产物 mtime 猜）
   *   ⚠ 关键纪律：**单步跑不许冒充整条链**（CLI 的 `--only=X` 也是一次链跑，只覆盖一步）⇒ 必须报 `N/13`。
   * =================================================================== */
  sec("N271 · `--status` 的**最近一次链跑**：三态说清（没有记录 ≠ 没跑过 / 判不了 / 有记录），且**单步跑不许冒充整条链**");
  const CR271 = require(P("src", "core", "chain_run_log.js"));
  const mkRun271 = (rec) => { const d = path.join(tmp, "run271-" + Math.random().toString(36).slice(2, 7)); fs.mkdirSync(d, { recursive: true });
    CO264.saveLedger(d, { version: 1, rounds: [{ n: 1, at: "2026-09-30T00:00:00.000Z", phase: "noop", issues: [], executed: [], counts: { blocker: 0, warn: 0, info: 0 }, verify: null, ledger: { ok: true } }] }, {});
    if (rec) CR271.write(d, rec); return d; };
  const one271 = mkRun271({ at: "2026-09-30T02:09:44.275Z", label: "[cli] ", counts: { ok: 0, skipped: 1, error: 0 }, ms: 7,
    results: [{ key: "picks", status: "skipped", detail: "未到收盘时间", changed: [] }] });
  const all271 = mkRun271({ at: "2026-09-30T07:30:00.000Z", label: null, counts: { ok: 15, skipped: 1, error: 1 }, ms: 900,
    results: Array.from({ length: 17 }, (_, i) => ({ key: "s" + i, status: i === 12 ? "error" : (i === 11 ? "skipped" : "ok"), detail: i === 12 ? "抓取失败" : "", changed: [] })) });   /* 17 步：2026-12-20 加 acadlong 后 */
  const none271 = mkRun271(null);
  const bad271 = mkRun271(null); fs.writeFileSync(CR271.filePath(bad271), "{坏 JSON", "utf8");
  const txtR = (d) => txt(run(["--status", "--dir=" + d])), jsonR = (d) => { try { return JSON.parse(String(run(["--status", "--json", "--dir=" + d]).stdout)); } catch (e) { return null; } };
  const l271 = (t) => (String(t).split("\n").filter(x => /最近一次链跑/.test(x))[0] || "").trim();
  const tOne271 = txtR(one271), jOne271 = jsonR(one271), tNone271 = txtR(none271), jNone271 = jsonR(none271), tBad271 = txtR(bad271), jBad271 = jsonR(bad271), tAll271 = txtR(all271);
  chk("★ N271：有记录 ⇒ 人看面报「**覆盖 1/17 步**」并明说「⚠ **不是整条链**」+ 点名跳过的步骤、报成功/跳过/失败；机器面 `chainRun` 同源（`steps:1` / `total:17` / `skipped:['picks']`）",
    /覆盖 \*\*1\/17 步\*\*/.test(tOne271) && /\*\*不是整条链\*\*/.test(tOne271) && /跳过：picks/.test(tOne271) && /成功 0 \/ 跳过 1 \/ 失败 0/.test(tOne271) &&
    !!jOne271 && jOne271.chainRun.steps === 1 && jOne271.chainRun.total === 17 && jOne271.chainRun.skipped.join(",") === "picks" && jOne271.chainRun.exists === true,
    l271(tOne271).slice(0, 104));
  chk("★ N271：**整条链**（17 步）⇒ 报覆盖数但**不许**再印「不是整条链」那句（两向都要，否则这句会变成噪声）；失败步骤点名",
    /\*\*17\/17 步\*\*/.test(l271(tAll271)) && !/不是整条链/.test(l271(tAll271)) && /\*\*失败\*\*：s12/.test(l271(tAll271)),
    l271(tAll271).slice(0, 104));
  chk("★ N271（三态）：**没有记录** ⇒ 人看面明说「**没有记录** —— 这不是「没跑过」的判据」、机器面 `exists:false`；**记录损坏** ⇒ 说「**读不到** ⇒ **判不了**」、机器面 `error` 非空（判不了 ≠ 没有）",
    /\*\*没有记录\*\*/.test(l271(tNone271)) && /不是\*\*「没跑过」的判据/.test(l271(tNone271)) && !!jNone271 && jNone271.chainRun.exists === false && jNone271.chainRun.error === null &&
    /\*\*读不到\*\*/.test(l271(tBad271)) && /判不了/.test(l271(tBad271)) && !!jBad271 && /解析失败/.test(String(jBad271.chainRun.error)),
    "无 ⇒ " + l271(tNone271).slice(0, 60) + " ｜ 坏 ⇒ " + l271(tBad271).slice(0, 56));
  chk("★ N271 负向（守卫不许空转）：**旧行为**（`--status` 一个字都不提链跑）喂进同一判据必须判失败",
    !/覆盖 \*\*\d+\/\d+ 步\*\*/.test("  · 证据包：台账 1 轮**逐轮都在**（`loop_briefs/`）。") && l271(tOne271).length > 0,
    "旧行为行数=" + (l271("  · 证据包：台账 1 轮逐轮都在") ? 1 : 0));

  /* =====================================================================
   * N273. 「退出码 0」那句话曾经**凭空断言「无 blocker」** —— 而 0 也**可以有 blocker**
   *   （有可做的动作就不判 4）⇒ 实测真根同一屏：上面「诊断：9 条（blocker 1…）」、下面「退出码 0：**无 blocker**…」。
   * =================================================================== */
  sec("N273 · 退出码 0 那句话**不许凭空断言「无 blocker」**：按这一批各轮 blocker 合计来说（没给数就不替它断言）");
  const PH273 = require(P("src", "core", "loop_phase.js"));
  const pred273 = (t) => /有 1 条 blocker/.test(t) && !/无 blocker/.test(t);
  chk("★ N273：`blockers>0` ⇒ 必须说「**有 N 条 blocker**（有可做的动作 ⇒ 不判 4，**不是收敛**）」且**不许**出现「无 blocker」；`blockers=0` ⇒ 才说「无 blocker」；**没给这个数** ⇒ 说「没统计 ⇒ 不代它断言」（判不了 ≠ 没有）",
    pred273(PH273.exitReasonOf(0, { blockers: 1 }, [])) && /无 blocker/.test(PH273.exitReasonOf(0, { blockers: 0 }, [])) &&
    /没统计/.test(PH273.exitReasonOf(0, {}, [])) && !/无 blocker/.test(PH273.exitReasonOf(0, {}, [])),
    PH273.exitReasonOf(0, { blockers: 1 }, []).slice(0, 84));
  const d273 = fs.mkdtempSync(path.join(tmp, "n273-"));
  const t273 = txt(run(["--once", "--dry", "--dir=" + d273]));   /* ⚠ 不加 `--quiet`：人看那行正是判据的靶子 */
  let j273 = null; try { j273 = JSON.parse(String(run(["--once", "--dry", "--json", "--dir=" + d273, "--quiet"]).stdout)); } catch (e) { }
  const line273 = (String(t273).split("\n").filter(x => /退出码 0/.test(x))[0] || "").trim();
  chk("★ N273（端到端，空数据根 ⇒ 计划非空 ⇒ **退出码 0**）：人看面那行必须**按机器面报的 `blockers` 数**说「有 N 条 blocker」而不是「无 blocker」（两处同源）",
    /退出码 0/.test(line273) && /有 \d+ 条 blocker/.test(line273) && !/无 blocker/.test(line273) &&
    !!j273 && j273.exitCode === 0 && j273.blocked === 0 &&
    /* ⚠ 不再写死 `blockers===1`：那个数**含 lint 那一格**（`gate.red`）—— 工作区不干净/门禁红时会变成 2，
     *   于是**与代码无关**地假红 ⇒ 环路 R3 会回滚真代码（本仓最忌讳的那类）。要钉的是「人看面说的数 = 机器面报的数」。 */
    new RegExp("有 " + j273.blockers + " 条 blocker").test(line273),
    "人看=" + line273.slice(0, 78) + " ｜ 机器 blockers=" + (j273 ? j273.blockers : "?") + " exitCode=" + (j273 ? j273.exitCode : "?"));
  chk("★ N273 负向（守卫不许空转）：把**旧文案**（「无 blocker、无失败轮、台账都写成了」）喂进同一个判据必须判失败",
    !pred273("无 blocker、无失败轮、台账都写成了；⚠ 0 只说「环路这一轮没失败」"),
    "旧文案 pred=" + pred273("无 blocker、无失败轮、台账都写成了"));

  /* =====================================================================
   * N274. L4（`test_picks --fast`）红了曾**一个字都不印**（只有 `exit 1；命中文件 …`）——
   *   读者看不出为什么红，而 L2/L3 都印。现在 L3/L4 共用 `failRead()`（唯一实现）。
   * =================================================================== */
  sec("N274 · L4 深验红了也要印**输出里红在哪**（与 L3 同一份读法），绿门/空输出各有各的说法");
  const VR274 = require(P("src", "core", "loop_verify.js"));
  const many274 = Array.from({ length: 7 }, (_, i) => "  ✗ 断言 " + i + " 红了").concat(["✗ 失败 7 项"]).join("\n");
  const l4274 = (code, out) => VR274.verifyDeep({ deep: true, root: ".", touched: ["src/core/picks_core.js"], run: () => ({ code: code, out: out }) }).checks[0].detail;
  const red274 = l4274(1, many274), ok274 = l4274(0, "✓ 全部通过（1 项）"), empty274 = l4274(1, "");
  const pred274 = (t) => /共 \d+ 行\*\*带失败字样\*\*的输出/.test(t) && /另有 \d+ 行未列出/.test(t) && /命中文件/.test(t);
  chk("★ N274：L4 红（8 行带失败字样）⇒ 必须印「共 8 行 · 前 3 条 · **另有 5 行未列出**」+ 命中文件；绿门 ⇒ **不许**印那串行（只印 `exit 0；命中文件 …`）；**空输出** ⇒ 明说「一行都匹配不上 ≠ 没有失败」",
    pred274(red274) && /共 8 行/.test(red274) && /另有 5 行未列出/.test(red274) && !/带失败字样/.test(ok274) && /命中文件/.test(ok274) &&
    /一行都匹配不上/.test(empty274) && /⚠ 这\*\*不是\*\*「没有失败」/.test(empty274),
    "红 ⇒ " + red274.slice(0, 92));
  chk("★ N274 负向（守卫不许空转）：把**旧写法**（只有 `exit 1；命中文件 …`、不印输出）喂进同一判据必须判失败",
    !pred274("exit 1；命中文件 src/core/picks_core.js") && !pred274("exit 1；命中文件 src/core/picks_core.js（⚠ 闭包扫不出来 ⇒ 保守）"),
    "旧写法 pred=" + pred274("exit 1；命中文件 src/core/picks_core.js"));

  /* =====================================================================
   * N277. N269/N270 让链路「上一次跑了什么」**看得见**了，可三条规则的尾巴**还在说「循环看不到」** ——
   *   同一条证据前脚给结果（`picks=skipped（未到收盘时间）`）、后脚说"看不到"，那是我自己留下的自相矛盾。
   * =================================================================== */
  sec("N277 · 链规则里那句「循环看不到」必须**跟着改口**：有记录时说明「先看记录、只有读不到/没有这一步时才退回看不到」");
  const DG277 = require(P("src", "core", "loop_diag.js"));
  const dRec277 = fs.mkdtempSync(path.join(tmp, "n277-"));
  CR271.write(dRec277, { at: new Date().toISOString(), results: [{ key: "picks", status: "skipped", detail: "未到收盘时间", changed: [] }, { key: "cyq", status: "error", detail: "上游 500", changed: [] }] });
  const IT277 = { key: "picks", label: "选股连榜", products: [], missing: [], newest: Date.now() - 3600000, oldestKey: "picks_data.js", ageDays: 3.4, lagDays: 1.8 };
  const obs277 = (over) => F.dayObs({ dir: dRec277, products: Object.assign({ newest: Date.now() - 3600000, newestKey: "picks", items: [IT277], missing: [], notFile: [], stale: ["picks"], lagging: ["picks"], laggingPending: [] }, over || {}) });
  const iss277 = (obs, id) => (DG277.diagnose(obs, F.CTX_OK).issues.filter(i => i.id === id)[0] || {});
  /* 判据：**每一处**「看不到」都必须在它前 40 字内给出退回条件（读不到 / 没有这一步 / 记录没有时）。
     只给条件不说结果、或只给结果不说条件，都算不合格 —— 后者正是本轮要修的自相矛盾。 */
  const qual277 = (t) => {
    const s = String(t); let i = -1, ok = true;
    while ((i = s.indexOf("看不到", i + 1)) >= 0) if (!/读不到|没有这一步|记录没有时/.test(s.slice(Math.max(0, i - 40), i))) ok = false;
    return ok;
  };
  const evLag277 = String(iss277(obs277(), "chain.step-lag").evidence || "");
  const whyLag277 = String((iss277(obs277(), "chain.step-lag").actions || [])[0].why || "");
  const evMiss277 = String(iss277(obs277({ items: [], missing: ["cyq"], stale: [], lagging: [] }), "chain.product-missing").evidence || "");
  const whyMiss277 = String(((iss277(obs277({ items: [], missing: ["cyq"], stale: [], lagging: [] }), "chain.product-missing").actions || [])[0] || {}).why || "");
  const Q4_277 = [evLag277, whyLag277, evMiss277, whyMiss277].map(qual277);
  chk("★ N277：**有记录**时 —— `chain.step-lag` 的证据必须同时给出「最近一次链跑 …：picks=skipped（未到收盘时间）」**和**退回条件；`chain.product-missing`（证据与 `why`）和 `chain.step-lag` 的 `why` 同样**必须点名** `chain_last_run.json` 且不带绝对断言",
    /最近一次链跑 .*：picks=skipped（未到收盘时间）/.test(evLag277) && /循环\*\*看不到\*\*/.test(evLag277) &&
    /chain_last_run\.json/.test(evMiss277) && /chain_last_run\.json/.test(whyMiss277) &&
    Q4_277[0] && Q4_277[1] && Q4_277[2] && Q4_277[3],
    "lag 证据尾 = …" + evLag277.slice(-64) + " ｜ 四句 qual=" + Q4_277.join("/"));
  /* 三条**旧写法**（本轮改动前的原文）：前脚报结果、后脚绝对断言「循环看不到」；合规写法作对照（守卫不许是空转的正向） */
  const OLD277 = [
    "picks 落后 1.8 天（最新**链**产物来自 futuresBars）（最近一次链跑 x：picks=skipped（未到收盘时间））—— ⚠ 是「被守卫 SKIP」还是「跑了但没落盘」循环**看不到**（观测面只有产物 mtime）",
    " —— ⚠ 这是「**这个步骤从来没有过产物**」：循环**看不到**链的运行结果（观测面只有产物 mtime）；要看 error 得去读链自己的输出",
    "产物缺失 = 该步从没成功过（⤷ 为什么没成，循环看不到）",
  ];
  const OK277 = "掉队：… ⇒ 重跑该步（跑完看产物有没有变新；链跑记录里一般也带着这一步的结果 —— 记录没有时才是「循环**看不到**」）";
  chk("★ N277 负向（守卫不许空转）：**三条旧写法**喂进同一判据必须**全部判失败**（它们前脚给结果、后脚说「看不到」）；同一条改写后的合规句必须判通过 —— 判据不是「有『看不到』就红」",
    OLD277.every(t => !qual277(t)) && qual277(OK277),
    "旧句 qual=" + OLD277.map(qual277).join("/") + " ｜ 合规=" + qual277(OK277));

  /* =====================================================================
   * ★ N288 · 冷却时刻必须**照着本地钟说**：健康面那句原文是 UTC（`冷却至 2026-09-30T05:39:32.589Z`），
   *   而运维读的是本地日志（同一时刻服务日志写着 `15:44`）⇒ 同一件事两个写法、人得自己加 8 小时。
   *   这条判据落在**纯函数** `snapBlockedNote` 上（时钟由 `obs.now` 注入 ⇒ 判据不依赖真钟）。
   * ⚠ 放本套件而不是 `test_loop_calendar.js`（那条 N286 的 Chk 在那儿）：后者已 **800 行 = 硬上限**。
   * =================================================================== */
  sec("N288 · 上游冷却的结束时刻：把 UTC 换成**本地带偏移**并说清还剩多久；解析不到就说判不了（不许编时间）");
  const COND288 = require(P("src", "core", "loop_diag_conds.js"));
  const TZ288 = require(P("src", "shared", "tz.js"));
  const NOW288 = Date.parse("2026-09-30T07:34:00Z");   /* = 本地 15:34 */
  const n288 = (txt) => COND288.snapBlockedNote({ health: { items: [{ text: txt }] }, now: NOW288 });
  const withISO = n288("东财限流：本轮快照已止损（约 107 分钟后重试）；错误样例：上游冷却中，本轮未发起请求（冷却至 2026-09-30T07:44:32.563Z）");
  const localStamp = TZ288.isoLocal(new Date(Date.parse("2026-09-30T07:44:32.563Z")));
  chk("★ N288：健康面给了冷却时刻 ⇒ 证据里必须是**本地带偏移**的那个时刻（与 `tz.isoLocal` 同一实现）+ 还剩约 11 分钟；**没有** ISO ⇒ 明说判不了、**不许**编一个时间；**没有**冷却字眼 ⇒ 一个字都不印",
    withISO.indexOf(localStamp) >= 0 && /还剩约 11 分钟/.test(withISO) && withISO.indexOf("Z") < 0 &&
    (() => { const noISO = n288("东财限流"); return /判不了还剩多久/.test(noISO) && !/冷却结束 /.test(noISO); })() &&
    n288("历史存档 18/22 天覆盖不足") === "",
    "本地时刻 " + localStamp + " ｜ 有 ISO ⇒ 含本地=" + (withISO.indexOf(localStamp) >= 0) + " · 无 ISO ⇒ " + (() => { const x = n288("东财限流"); return /判不了还剩多久/.test(x) ? "说判不了" : "（没说）"; })() + " · 无关项 ⇒ " + JSON.stringify(n288("历史存档 18/22 天覆盖不足")));

  /* =====================================================================
   * ★ N377 · 没给 `--health-url` 时，用**服务自己写下**的端口去探（证据 ≠ 「默认 8008」那种假设）。
   *   动机（2026-10-03 量了真台账 63 轮）：健康面**只有 30/63 轮被观测到**（另 33 轮「未观测」），
   *   而 `health.unobserved` 是整张规则表里**唯一**一句写「判不了是哪一种」的话 —— 运维读到的那句里，
   *   「门户挂了」与「门户好好的、只是没凭据」处理起来完全不同。
   *   而这个数观测面**早就有**：`obs.server.port`（`<数据根>/server_started.json`，`server.js` 启动时自己写的）；
   *   改动前 `grep '\bport\b' src/core/loop_*.js` 只命中**观测**与**投影**两处 ⇒ **一个消费者都没有**。
   *   ⚠ 除最后一条真 TCP 外，判据全落在纯函数/注入上（不依赖这台机器上有没有真服务在跑）。
   * =================================================================== */
  sec("N377 · `obs.server.port` 有消费者了：没给地址时用**服务自报**的端口探");
  const st377 = (server) => ({ server: server });
  chk("★ N377：pid **活着** + 端口是数 ⇒ 给出**回环**探活地址；pid 已不在 / 没启动记录 / 端口不是数 / 没有 server ⇒ 一律 `null`（判不了就不探，绝不猜）",
    /* ⚠ 先 `typeof` 再调：这条守卫要能**干净地判红**（回退源码后是 4 条 ✗，不是整段崩）—— 与 `assert_counts` 的纪律同源。 */
    typeof LH114.probeUrlFromState === "function" &&
    LH114.probeUrlFromState(st377({ started: true, alive: true, port: 8008 })) === "http://127.0.0.1:8008/api/health" &&
    LH114.probeUrlFromState(st377({ started: true, alive: false, port: 8008 })) === null &&
    LH114.probeUrlFromState(st377({ started: false, alive: null, port: 8008 })) === null &&
    LH114.probeUrlFromState(st377({ started: true, alive: true, port: "x" })) === null &&
    LH114.probeUrlFromState(st377({ started: true, alive: true, port: 0 })) === null &&
    LH114.probeUrlFromState({}) === null,
    "probeUrlFromState 存在=" + (typeof LH114.probeUrlFromState) +
    " ｜ alive+port=" + (typeof LH114.probeUrlFromState === "function" ? LH114.probeUrlFromState(st377({ started: true, alive: true, port: 8008 })) : "—") +
    " ｜ pid 已不在=" + (typeof LH114.probeUrlFromState === "function" ? LH114.probeUrlFromState(st377({ started: true, alive: false, port: 8008 })) : "—"));
  const calls377 = [];
  const probe377 = (url) => { calls377.push(url); return Promise.resolve({ listening: true, host: "127.0.0.1", port: 8008, why: "" }); };
  const oUp377 = { health: null, server: { started: true, alive: true, port: 8123 } };
  const pUp377 = await LH114.probeIfUnobserved(oUp377, null, probe377);
  const pDead377 = await LH114.probeIfUnobserved({ health: null, server: { started: true, alive: false, port: 8123 } }, null, probe377);
  const pNoSrv377 = await LH114.probeIfUnobserved({ health: null }, null, probe377);
  const pExplicit377 = await LH114.probeIfUnobserved({ health: null, server: { started: true, alive: true, port: 8123 } }, "http://127.0.0.1:9/api/health", probe377);
  const oHas377 = { health: { level: "ok" }, server: { started: true, alive: true, port: 8123 } };
  const pHas377 = await LH114.probeIfUnobserved(oHas377, null, probe377);
  chk("★ N377：`probeIfUnobserved` 真的**把那个地址用出去**了；且三处**有意不探** —— pid 已不在、没有启动记录、以及**已经有健康面**时（那时探活没有意义；只探了 2 次是这条判据的关键）",
    calls377.length === 2 && calls377[0] === "http://127.0.0.1:8123/api/health" && calls377[1] === "http://127.0.0.1:9/api/health" &&
    pUp377 && pUp377.listening === true && pDead377 === null && pNoSrv377 === null && pExplicit377 && pExplicit377.listening === true &&
    pHas377 === null && oHas377.healthProbe === null,
    "探了 " + calls377.length + " 次：" + JSON.stringify(calls377) + " ｜ pid 已不在=" + JSON.stringify(pDead377) + " ｜ 无记录=" + JSON.stringify(pNoSrv377) + " ｜ 有健康面=" + JSON.stringify(pHas377));
  const dg377 = (server) => {
    const o = mkObs115(null); o.server = server;
    return DG115.diagnose(o, { gates: { ok: true, violations: [] }, git: { ok: true, dirty: false, head: "x", branch: "main" }, ledger: { rounds: [] } })
      .issues.filter(x => x.id === "health.unobserved")[0] || {};
  };
  const dead377 = dg377({ started: true, alive: false, pid: 19420, port: 8008 });
  const unk377 = dg377({ started: false, alive: null });
  chk("★ N377：服务自报的 pid **已不在** ⇒ 诊断直接说「门户没在跑」并点名那条记录（不再是「判不了」）；**没有启动记录**时**照旧**说「判不了」（不许把「读不到」升级成「没在跑」，也不许给凭据开错药方）",
    /门户没在跑/.test(String(dead377.title)) && /pid 19420/.test(String(dead377.title)) && !/判不了/.test(String(dead377.title)) &&
    !/给凭据/.test(String(dead377.title)) &&
    /没探/.test(String(unk377.title)) && /判不了是哪一种/.test(String(unk377.evidence)) && !/门户没在跑/.test(String(unk377.title)),
    String(dead377.title).slice(0, 110) + " ｜ 无记录：" + String(unk377.title).slice(0, 80));
  const srv377 = require("net").createServer();
  await new Promise((res) => srv377.listen(0, "127.0.0.1", res));
  const port377 = srv377.address().port;
  const live377 = { health: null, server: { started: true, alive: true, port: port377 } };
  await LH114.probeIfUnobserved(live377, null, LH114.probeHealth);
  await new Promise((res) => srv377.close(res));
  const gone377 = { health: null, server: { started: true, alive: true, port: port377 } };
  await LH114.probeIfUnobserved(gone377, null, LH114.probeHealth);
  chk("★ N377（真 TCP）：同一条证据路喂给**真的** `probeHealth` ⇒ 有人在听 = `listening:true`、关掉后 = `false` + `ECONNREFUSED`（证明这个地址真被用出去了，不只是字符串对得上）",
    !!(live377.healthProbe && live377.healthProbe.listening === true && live377.healthProbe.port === port377 &&
      gone377.healthProbe && gone377.healthProbe.listening === false && /ECONNREFUSED/.test(gone377.healthProbe.why)),
    "端口 " + port377 + "：在听=" + JSON.stringify(live377.healthProbe && live377.healthProbe.listening) +
    " ｜ 关掉后=" + JSON.stringify(gone377.healthProbe && gone377.healthProbe.listening) + " / " + String((gone377.healthProbe || {}).why));

  /* =====================================================================
   * ★ N378 · 诊断里那句「**怎么重启这儿这个服务**」只有**一份实现**，且必须与**这台机器的平台**相符。
   *   实测缺口（2026-10-03 本机）：`server.stale` 的证据、`healthLinkNote`、证据包 `loop_brief` **三处各写一遍**
   *   `systemctl restart dashboard`；而 `deploy/register_task.ps1` 抬头第一句就写着"There is NO systemd here"
   *   —— 真正的形状是计划任务 `dsh-dashboard` + 包装脚本 `deploy\run_dashboard.cmd`。
   *   第二条建议 `node server.js` 在这台机器上**也会失败**（旧进程仍占着 8008；2026-10-02 真踩过，roadmap §578 ⑧，
   *   当时被当成"代码挂了"查了一阵）。给错命令不是"少一句话"，它会把运维引到一个不存在的故障上。
   * =================================================================== */
  sec("N378 · 「怎么重启」唯一实现 + 与平台相符（Windows 上不许再让人敲 `systemctl`）");
  const COND378 = require(P("src", "core", "loop_diag_conds.js"));
  /* ⚠ 先 `typeof` 再调（回退源码后要**干净地判红**，不是整段崩）—— 与 `assert_counts` 的纪律同源。 */
  const RH378 = (p) => (typeof COND378.restartHint === "function" ? COND378.restartHint(p) : "（没有 restartHint）");
  const win378 = RH378("win32"), lin378 = RH378("linux"), cur378 = RH378();
  chk("★ N378：win32 ⇒ 点名计划任务 `dsh-dashboard`（含 `/End` 与 `/Run` 两条）与包装脚本 `deploy\\run_dashboard.cmd`，并**警告**直接再起 `node server.js` 会因 8008 被占而失败；非 win32 ⇒ 照旧给 systemd 那条；**平台是注入的**（判据不依赖跑测试的这台机器）；不传参 ⇒ 用真平台",
    /dsh-dashboard/.test(win378) && /schtasks \/End \/TN dsh-dashboard/.test(win378) && /schtasks \/Run \/TN dsh-dashboard/.test(win378) &&
    /run_dashboard\.cmd/.test(win378) && /8008/.test(win378) && /578/.test(win378) && !/systemctl/.test(win378) &&
    /systemctl restart dashboard/.test(lin378) && !/dsh-dashboard/.test(lin378) && !/run_dashboard\.cmd/.test(lin378) &&
    cur378 === COND378.restartHint(process.platform),
    "win32=" + win378.slice(0, 80) + " ｜ linux=" + lin378.slice(0, 56));
  /* ★ 2026-11-06 运维面形状：deploy 的 .cmd/.vbs 必须 ASCII-only（cmd 在 `chcp` 前按 ANSI 解码，中文注释会把后续行当命令执行），且注册脚本必须注册 wscript+run_hidden.vbs 而不是 cmd.exe /c（后者每 5 分钟弹一个真窗口）。 */
  const depWin = ["run_dashboard.cmd", "run_loop.cmd", "run_picks.cmd", "run_hidden.vbs"].every(f => !fs.readFileSync(P("deploy", f)).some(x => x > 127)), regT = fs.readFileSync(P("deploy", "register_task.ps1"), "utf8"), regL = fs.readFileSync(P("deploy", "register_loop_task.ps1"), "utf8"), regP = fs.readFileSync(P("deploy", "register_picks_task.ps1"), "utf8");
  chk("★ 2026-11-06/11-10：deploy 的 .cmd/.vbs 全 ASCII-only，且三个注册脚本注册的是 wscript.exe+run_hidden.vbs、不是 cmd.exe /c（实测：后者每 5 分钟弹一个真窗口）", depWin && /wscript\.exe/.test(regT) && /run_hidden\.vbs/.test(regT) && !/-Execute "cmd\.exe"/.test(regT) && /wscript\.exe/.test(regL) && /run_hidden\.vbs/.test(regL) && !/-Execute "cmd\.exe"/.test(regL) && /wscript\.exe/.test(regP) && /run_hidden\.vbs/.test(regP) && !/-Execute "cmd\.exe"/.test(regP));
  /* ★ 2026-11-10：picks_guard 的时区无关性/边界 + run_*.cmd 日戳 —— 用例在 helper 里（保持本文件长度棘轮）。 */
  require("./_picks_guard_cases.js")({ chk: chk, P: P, spawnSync: spawnSync, fs: fs, ROOT: ROOT });
  chk("★ N378（唯一实现，守卫不许空转）：全仓 `src/` 里 `systemctl` / `run_dashboard.cmd` / `dsh-dashboard` 这些字面量**只许出现在 `loop_diag_conds.js` 一处**（三个消费点都不许再抄一份；⚠ 先**剥注释**再扫 —— 注释里正是要**点名**这些字面量）；把**旧写法**（写死 `systemctl restart dashboard`）喂进同一判据必须判失败",
    (() => {
      /* ⚠ 剥注释走**唯一实现** `test/_frontend_source.js` 的 `stripComments`（状态机：注释抹成空格、**字符串原样保留**）。
       *   第一版我在这里自己写了个正则剥块注释 —— **当场漏报**：源码里 `` `/api/*` `` 这句字符串里含**块注释起始符**，
       *   非贪婪匹配会从那里一直吞到下一个**块注释结束符**，把紧跟其后的 `systemctl`（真代码里的重复实现）**一起抹掉**
       *   ⇒ 回退三个源文件时这条守卫照旧"通过"。剥注释必须按词法做，不能靠正则 —— 与 `lint.js` ⑤ 的老坑同源。 */
      const strip = require(P("test", "_frontend_source.js")).stripComments;
      const bad = [];
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
        const p = path.join(d, e.name);
        if (e.isDirectory()) return walk(p);
        if (!/\.js$/.test(e.name)) return;
        if (/systemctl|run_dashboard\.cmd|dsh-dashboard/.test(strip(fs.readFileSync(p, "utf8")))) bad.push(path.relative(ROOT, p).replace(/\\/g, "/"));
      });
      walk(P("src"));
      return bad.length === 1 && /loop_diag_conds\.js$/.test(bad[0]);
    })() &&
    !/systemctl/.test(RH378("win32")) &&
    !/dsh-dashboard/.test("要重启（`systemctl restart dashboard` / `node server.js`）"),
    "唯一实现落在：" + (() => {
      const strip = require(P("test", "_frontend_source.js")).stripComments;
      const bad = [];
      const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).forEach(e => {
        const p = path.join(d, e.name);
        if (e.isDirectory()) return walk(p);
        if (!/\.js$/.test(e.name)) return;
        if (/systemctl|run_dashboard\.cmd|dsh-dashboard/.test(strip(fs.readFileSync(p, "utf8")))) bad.push(path.relative(ROOT, p).replace(/\\/g, "/"));
      });
      walk(P("src"));
      return bad.join("、") || "（一处都没有？！）";
    })());
  /* ★ N378：**证据包**那处也走同一条唯一实现 —— 但 `loop_brief` 是**零依赖渲染层**
   *   （`test_loop_report.js` §N30 的 `!/require(/` 守卫钉着），所以命令由调用方（`loop_core`）经 `meta.restart` 传进去；
   *   老调用点没传时**退回一句指路**，不许编一条命令。 */
  const LB378 = require(P("src", "core", "loop_brief.js"));
  const DG378 = require(P("src", "core", "loop_diag.js"));
  const obs378 = F.dayObs({ server: { started: true, alive: true, stale: true, newer: 1, newerList: [], newest: "D:/dsh/src/core/x.js", at: "2026-10-03T00:00:00.000Z", pid: 1 } });
  const br378 = LB378.dossier(obs378, DG378.diagnose(obs378, F.CTX_OK), { round: 1, restart: win378 });
  const br378b = LB378.dossier(obs378, DG378.diagnose(obs378, F.CTX_OK), { round: 1 });
  chk("★ N378：证据包那一格**跟着平台走**（调用方传进来就用它，本机 Windows ⇒ 不出现 `systemctl`）；**没传**时退回一句指路、绝不编命令",
    br378.indexOf(win378) >= 0 && /dsh-dashboard/.test(br378) && !/systemctl/.test(br378) &&
    /命令见 `server\.stale` 诊断的证据行/.test(br378b) && !/systemctl/.test(br378b) && !/dsh-dashboard/.test(br378b),
    "传了 ⇒ " + String(br378.split("\n").filter(x => /重启/.test(x))[0] || "（没有那一行！）").slice(0, 70) +
    " ｜ 没传 ⇒ " + String(br378b.split("\n").filter(x => /重启/.test(x))[0] || "（没有那一行！）").slice(-40));

  /* =====================================================================
   * ★ N379 · 重启本机服务：**默认关**的闸（`--allow-restart`）+ 「新进程真起来了吗」的复查。
   *   用户 2026-10-03 拍板加这个开关。判据的重点全在**不许假成功**：
   *   缺启动器 / 读不到状态 / 新 pid 不出现 / systemctl 非 0 ⇒ 一律 `ok:false`
   *   （最坏情形是"杀了旧的、新的没起来" ⇒ 看板静默下线）。
   *   ⚠ 放本套件而不是 `test_loop_safety.js`（闸门那条 A16 在那儿）：后者 **581 行 = 基线 576 + 容差 5 ⇒ 零余量**，
   *     而 `calendar` / `report` / `round` / `ledger_view` / `ledger_facts` 都**已经 800 行 = 硬上限**
   *     （同一处置见 §N288 抬头那句"后者已 800 行"）。
   * =================================================================== */
  sec("N379 · `ops.restart-service`：默认关的闸（与 `--allow-push` **互不相通**）+ 复查新 pid（不许假成功）");
  const OPS379 = require(P("src", "core", "loop_act_ops.js"));
  const ACT379 = require(P("src", "core", "loop_act.js"));
  /* 一个可注入的"世界"：`state` 是**依次**读到的启动记录（第 1 次是"现在跑着的"，之后是"新的"）。
   *   ⚠ 记账字段叫 `calls`/`spawns`（不叫 `run`/`spawn`）—— 第一版我用了同名，`Object.assign` 把
   *   记录数组**覆盖成函数**，断言里 `w.run.length` 直接 TypeError。 */
  const world379 = (state, over) => {
    const q = state.slice(), rec = { calls: [], spawns: 0 };
    return Object.assign(rec, {
      root: "R", dir: "D", platform: "win32", waitMs: 40, pollMs: 2,
      fs: { existsSync: () => true, readFileSync: () => JSON.stringify(q.length > 1 ? q.shift() : q[0]) },
      run: (c, a) => { rec.calls.push([c].concat(a).join(" ")); return { code: 0, out: "" }; },
      spawn: () => { rec.spawns++; return { unref: () => { } }; }
    }, over || {});
  };
  const mkState = (pid) => ({ pid: pid, at: "2026-10-03T00:0" + (pid % 10) + ":00.000Z", port: 8008 });
  const wGate379 = world379([mkState(101), mkState(202)]);
  const gOff379 = ACT379.executeOne({ action: "ops.restart-service", args: {} }, { root: ".", dir: "D", fs: wGate379.fs, run: wGate379.run, log: () => { } });
  const gPush379 = ACT379.executeOne({ action: "ops.restart-service", args: {} }, { root: ".", dir: "D", fs: wGate379.fs, run: wGate379.run, log: () => { }, allowPush: true });
  const wOn379 = world379([mkState(101), mkState(202)]);
  const gOn379 = ACT379.executeOne({ action: "ops.restart-service", args: {} }, { root: ".", dir: "D", fs: wOn379.fs, run: wOn379.run, spawn: wOn379.spawn, log: () => { }, allowRestart: true, platform: "win32" });
  chk("★ N379：闸默认关 ⇒ `deferred` + 点名 `--allow-restart`，且**一个子进程都没起**；**`--allow-push` 开不了它**（两条闸互不相通：这正是「重启」独立于「推送」的意义）；`--allow-restart` 才真执行（杀掉旧 pid、分离起包装、读出**新 pid** ⇒ `ok`）",
    gOff379.status === "deferred" && /--allow-restart/.test(gOff379.detail) && wGate379.calls.length === 0 &&
    gPush379.status === "deferred" && wGate379.calls.length === 0 && wGate379.spawns === 0 &&
    gOn379.status === "ok" && /101 → 202/.test(gOn379.detail) && wOn379.calls[0] === "taskkill.exe /PID 101 /F" && wOn379.spawns === 1,
    "闸关=" + gOff379.status + "/" + (gOff379.detail || "").slice(-14) + " ｜ 只开 push=" + gPush379.status + " ｜ 开 restart=" + gOn379.status + "（" + wOn379.calls.join(" ") + " spawn=" + wOn379.spawns + "）");
  const wNoLauncher379 = world379([mkState(101), mkState(202)], { fs: { existsSync: () => false, readFileSync: () => "{}" } });
  const noLauncher379 = OPS379.restartService(wNoLauncher379);
  const wNoState379 = world379([mkState(101)], { fs: { existsSync: () => true, readFileSync: () => "不是 JSON" } });
  const noState379 = OPS379.restartService(wNoState379);
  const wDead379 = world379([mkState(101)], { waitMs: 20 });   /* 只读得到旧 pid ⇒ 新进程永远不出现 */
  const dead379 = OPS379.restartService(wDead379);
  const wLin379 = world379([mkState(101)], { platform: "linux", run: () => ({ code: 3, out: "denied" }) });
  const lin379 = OPS379.restartService(wLin379);
  chk("★ N379（负向：**不许假成功**，这是这个动作真正的风险）：找不到启动器 ⇒ `ok:false` 且**一个进程都不杀**；读不到启动记录 ⇒ 不杀；杀了但新 pid 始终不出现 ⇒ `ok:false` 并说「**服务很可能没起来**」+ 给日志与人工命令；Linux 上重启命令非 0 ⇒ `ok:false`（都不许退化成 ok）",
    noLauncher379.ok === false && wNoLauncher379.calls.length === 0 && /拒绝杀进程/.test(noLauncher379.detail) &&
    noState379.ok === false && wNoState379.calls.length === 0 && /不重启/.test(noState379.detail) &&
    dead379.ok === false && /没起来/.test(dead379.detail) && wDead379.calls.length === 1 && wDead379.spawns === 1 &&
    lin379.ok === false && /重启命令失败/.test(lin379.detail) && wLin379.spawns === 0,
    "无启动器=" + noLauncher379.ok + "（杀了 " + wNoLauncher379.calls.length + " 个）｜ 无记录=" + noState379.ok + "（杀了 " + wNoState379.calls.length + " 个）｜ 新进程不出现=" + dead379.ok + " ｜ linux 失败=" + lin379.ok);
  const DG379 = require(P("src", "core", "loop_diag.js"));
  const i379 = (server) => (DG379.diagnose(F.dayObs({ server: server }), F.CTX_OK).issues.filter(x => x.id === "server.stale")[0] || { actions: [] });
  chk("★ N379：规则面 —— 「跑着旧代码」时**发出**这个动作（否则没人知道有这条路）；而「判不了」那一档（目录/文件读不到）**不发**（那时连是不是旧代码都不知道，重启是无的放矢）",
    (i379({ started: true, alive: true, stale: true, newer: 1, newerList: [], newest: "x.js", pid: 1, dirsUnreadable: 0, filesUnreadable: 0 }).actions || []).map(a => a.action).join() === "ops.restart-service" &&
    (i379({ started: true, alive: true, stale: false, newer: 0, newerList: [], pid: 1, dirsUnreadable: 1, filesUnreadable: 0 }).actions || []).length === 0,
    "旧代码 ⇒ " + JSON.stringify((i379({ started: true, alive: true, stale: true, newer: 1, newerList: [], pid: 1, dirsUnreadable: 0, filesUnreadable: 0 }).actions || []).map(a => a.action)));

  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
  H.done();
})();
