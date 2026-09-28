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
/* ②守不丢：那些文本一条都不能少（`--status` 的"解除办法"那一面靠它说清"在等谁"），只是归了 `manualHints()`。 */
chk("★ N113：**不是命令**的入口一条不丢（归了 `manualHints()`）—— agent 的配置办法 + 白名单外的 id 都在，且**都不进命令段**",
  HINTS113.length === 2 && /--agent-cmd/.test(HINTS113[0].cmd) && /未登记/.test(HINTS113[1].cmd) &&
  CMDS113.every(x => x.action !== "agent.dossier" && x.action !== "__no_such_action__"),
  "hints=" + JSON.stringify(HINTS113.map(x => x.action)) + " / cmds=" + JSON.stringify(CMDS113.map(x => x.action)));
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
chk("★ N115：非本机地址 / 坏地址 ⇒ **不探**（判不了），绝不对外发连接、也绝不猜",
  (() => {
    const a = LH114.probeHealth("http://example.com/api/health");
    const b = LH114.probeHealth("not a url");
    return a instanceof Promise && b instanceof Promise;
  })(), "两个都返回 Promise（下面 async 块里看实际结论）");

(async () => {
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
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ }
  H.done();
})();
