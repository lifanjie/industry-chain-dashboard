/* =============================================================================
 * loop_ledger.js — Loop Engineering 的**台账读写**（`data/loop_log.json`，运行期状态、不入版本）
 *
 * 为什么单列一个模块：`loop_core.js` 贴死 `lint.js` 的文件长度棘轮（445 + 容差 5 = 450 行，余量 0），
 *   而台账这一段是"读 → 判定形状 → 留证 → 写（先 .tmp 再改名）"自成一块的**唯一实现**
 *   （`scripts/loop.js --status`、`loop_core.runRound`、`test_loop_regressions` §N7 都从宿主拿它）。
 *   按仓里做法拆（N30 拆证据包渲染、`picks_core` 拆 22 个模块，同一个理由）。
 *   ⚠ 拆出来的模块**不许 require 回** `loop_core`（会成环、并静默拿到半成品 exports）：本模块零依赖宿主。
 *
 * 两条纪律（都是审计修出来的，别再弄丢）：
 *   **A13** 台账**读不出来**时不许当成"空台账"悄悄继续 —— 先改名 `.corrupt-<ts>` **留证**，再返回空台账。
 *   **N31** 台账**形状不对**（JSON 合法、但某轮的 `issues` / `executed` 不是数组）同样**不许抛栈**：
 *        实测 `loop_diag.repeats()` 会在 `(r.issues || []).forEach` 上抛 `TypeError` ⇒ 整个循环退出码 3、
 *        无人值守的人只看到一段栈。现在按**最小骨架**读（只修这两个字段），把原件另存一份
 *        `.shapes-bad`（**只存第一次**，免得每轮都复制一遍），并把轮数报给 `--status` 与轮次日志。
 *   **A14** 写失败**不许静默**（`result.ledger = {ok, error}`）。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const TZ = require("../shared/tz.js");   /* ★ 日键（本地日）走唯一实现，别用 toISOString（那是 UTC，凌晨会差一天） */

const LEDGER_NAME = "loop_log.json";
const LEDGER_CAP = 200;

function ledgerPath(dir) { return path.join(dir, LEDGER_NAME); }

/** ★ N50：下一轮的轮号 = **已有最大轮号 + 1**（**不是** `rounds.length + 1`）。
 *   台账有 `LEDGER_CAP`（200）上限 ⇒ 到顶后 `slice(-cap)` 开始裁掉最早的轮次：`length` 从此**恒等于 200**，
 *   而最大轮号还在涨 ⇒ 用 length 会让**之后每一轮都拿到同一个号**。实测（2026-09-27，200 轮夹具跑 3 轮）：
 *   末尾轮号 `[199,200,201,201,201]` —— 轮号 201 出现 **3 次** ⇒ 台账里分不清哪条是哪一轮，
 *   `--status` 印出一串同号行，`cleanup.js` 的孤儿判定（按轮号比）也跟着糊。 */
function nextRound(rounds) {
  /* ⚠ 必须对**坏 `n` 免疫**：`normalizeRound`（N31）只修 `issues`/`executed`，一个 `n:"x"` 能活到这儿，
   *   而 `Math.max(m, "x")` = **NaN** ⇒ 轮号会写成 "NaN"（比旧的 `length + 1` 还糟）。非有限数一律忽略。 */
  return (rounds || []).reduce((m, r) => { const v = Number(r && r.n); return isFinite(v) ? Math.max(m, v) : m; }, 0) + 1;
}

/** 只读判"文件在不在"：真实 fs 与夹具 memFs 都吃这一套（memFs 没有 existsSync） */
function probeable(fsx, p) { try { fsx.readFileSync(p); return true; } catch (e) { return false; } }

/** ★ N31：循环**确实按数组消费**的两个字段 —— 形状不对就换最小骨架，并标出这一轮"动过" */
function normalizeRound(r) {
  const o = (r && typeof r === "object") ? r : {};
  const issuesBad = !Array.isArray(o.issues);
  const execBad = o.executed != null && !Array.isArray(o.executed);
  if (!issuesBad && !execBad) return { round: o, bad: false };
  const out = Object.assign({}, o);
  if (issuesBad) out.issues = [];
  if (execBad) out.executed = [];
  return { round: out, bad: true };
}

/** 读台账。**损坏必须留证**（A13 改名 / N31 另存）后再按可读的部分继续。
 *   ★ N81：`deps.readOnly`（`--dry` 与 `--status` 传）⇒ **一个文件都不许动**。实测（2026-09-27）：
 *   这两个命令在**损坏**或**形状不对**的台账上会真的改数据根（改名 / 另存），而文档写着
 *   `npm run loop:dry` = "只看诊断与计划，**不写任何文件**"、`--status` 也只是"看台账"——
 *   最先被跑的命令却会动文件（且 dry 常常正是运维上手的第一条）。只读时**照旧如实报**"这里有损坏、
 *   真跑会改名为 X 留证"（`quarantinePending` / `shapeEvidencePending`），只是**不替人做那个写操作**；
 *   留证由**真跑**（`runRound`，不传 readOnly）照旧完成 ⇒ A13/N31 的证据链不变。 */
function loadLedger(dir, deps) {
  const fsx = (deps && deps.fs) || fs;
  const ro = !!(deps && deps.readOnly);
  const p = ledgerPath(dir);
  let text = null;
  try { text = fsx.readFileSync(p, "utf8"); }
  /* ★ N256：**"还没有台账"（ENOENT）≠"台账读不到"（EISDIR/EACCES/…）** —— 旧实现两者都返回 `error:null` 的空台账，
   *   于是 `--status` 对"这个路径是个目录"也印「共 0 轮」、「（空：还没跑过任何一轮）」，
   *   机器面说「循环从没跑过，或者数据根指错了」（实测这两种数据根的输出**逐字相同**）⇒ 运维去查数据根，
   *   而真相是**那个路径读不出来**。读数分开：读失败进 `readError`（`error` 仍只装"损坏"那一族）。 */
  catch (e) { return { version: 1, rounds: [], quarantined: null, shapeEvidence: null, badRounds: 0, error: null, readOnly: ro,
    readError: (e && e.code === "ENOENT") ? null : String((e && e.message) || e) }; }
  let j = null;
  try { j = JSON.parse(text); }
  catch (e) {
    const bad = p + ".corrupt-" + new Date().toISOString().replace(/[:.]/g, "-");
    /* ★ N71：**声称留证之前先核实它真的发生了**。旧实现 `try { renameSync } catch {}` 之后**无条件**
     *   返回 `quarantined: bad` —— 改名失败（只读卷 / 文件被占用 / 权限不足，都是真实故障）时，
     *   这一份"留证"**根本不存在**，而两个视图都会照念「已留证改名：<不存在的文件名>」、
     *   原件还留在 `loop_log.json`（下一轮再来一次，每次一个新时间戳）。这正是 §N47/§N63 那条纪律
     *   （"说留了证却不看文件在不在 = 假话"）在**隔离路径**上的第三次重演。 */
    let saved = null, why = null;
    if (ro) {
      return { version: 1, rounds: [], quarantined: null, shapeEvidence: null, badRounds: 0, readOnly: true,
        quarantinePending: bad, quarantineError: null,
        error: "台账损坏（" + String(e.message).slice(0, 60) + "）**（只读命令没动文件；真跑会把它改名为 " + path.basename(bad) + " 留证）**" };
    }
    try {
      fsx.renameSync(p, bad);
      if (typeof fsx.existsSync !== "function" || fsx.existsSync(bad)) saved = bad;
    } catch (e2) { why = String((e2 && e2.message) || e2); }
    const reason = String(e.message).slice(0, 80);
    return { version: 1, rounds: [], quarantined: saved, shapeEvidence: null, badRounds: 0, readOnly: false,
      quarantineError: saved ? null : (why || "改名后没看到留证文件"),
      error: saved ? ("台账损坏（" + reason + "）")
        : ("台账损坏（" + String(e.message).slice(0, 60) + "）且**留证失败**（" + (why || "改名后没看到留证文件") +
           "）⇒ 原件仍在 " + LEDGER_NAME + "，请人工处理") };
  }
  const raw = Array.isArray(j.rounds) ? j.rounds : [];
  const fixed = raw.map(normalizeRound);
  const badRounds = fixed.filter(x => x.bad).length;
  /* ★ N31：留证**只做一次**（固定名）：每轮都复制会在数据根里堆出一串同名副本。
   *   ★ N72：但"只做一次"有两个后果**必须如实说出来**，否则两个视图都在替它背书：
   *     ① **另存失败**（只读卷/被占用/同名目录占位）时旧实现只把 `shapeEvidence` 置 null ⇒
   *        人看那面**一个字都不说**（"原件另存 X"整段消失），读者以为原件已经留好了 —— 与 §N71 同一条纪律；
   *     ② 命中**早先留下的那份**时旧实现直接把它当成本次的留证 ⇒ 人看那面印「原件另存 X」，
   *        而 X 里根本**不是这一份**台账（实测：内容与当前 `loop_log.json` 逐字节不同）。
   *   ⇒ 多返回三个事实：`shapeEvidenceFresh`（本轮新存）· `shapeEvidenceStale`（用的是早先那份）·
   *     `shapeEvidenceError`（另存失败的原因，此时 `shapeEvidence` 为 null）。 */
  let shapeEvidence = null, shapeEvidenceFresh = false, shapeEvidenceStale = false, shapeEvidenceError = null, shapeEvidencePending = false;
  if (badRounds) {
    const target = p + ".shapes-bad";
    /* ★ N81：只读命令（`--dry` / `--status`）**不许动文件**。但"有没有副本、那副本是不是这一份"仍然要能报——
     *   ⇒ 只读时把判据从"本轮是不是我写的"换成**内容比对**（`副本内容 === 当前台账文本` 才算"就是这一份"）；
     *   写路径照旧（刚写完必然是这一份）。这样只读也能给出三种真话：就是这一份 / 早先那份（不是这一份）/
     *   根本没有副本（只读不会去写，真跑会另存）。 */
    if (ro) {
      try {
        if (probeable(fsx, target)) {
          shapeEvidence = target;
          let same = false;
          try { same = String(fsx.readFileSync(target, "utf8")) === text; } catch (e2) { same = false; }
          shapeEvidenceFresh = same; shapeEvidenceStale = !same;
        } else if (typeof fsx.existsSync === "function" && fsx.existsSync(target)) {
          shapeEvidenceError = "同名路径存在但不是可读文件（另存不可能成功）";
        } else shapeEvidencePending = true;
      } catch (e) { shapeEvidencePending = true; }
    } else try {
      if (probeable(fsx, target)) { shapeEvidence = target; shapeEvidenceStale = true; }
      else { fsx.writeFileSync(target, text, "utf8"); shapeEvidence = target; shapeEvidenceFresh = true; }
    } catch (e) { shapeEvidenceError = String((e && e.message) || e); shapeEvidence = null; }
  }
  return { version: j.version || 1, rounds: fixed.map(x => x.round), quarantined: null, shapeEvidence: shapeEvidence,
    shapeEvidenceFresh: shapeEvidenceFresh, shapeEvidenceStale: shapeEvidenceStale, shapeEvidenceError: shapeEvidenceError,
    shapeEvidencePending: shapeEvidencePending, readOnly: ro,
    badRounds: badRounds, error: null, detailFrom: j.detailFrom || null, fieldFrom: j.fieldFrom || null, firstRound: j.firstRound || (fixed[0] ? fixed[0].round.n : null) };
}

/** 轮次的"身份" = 轮号 + 开工时刻（`at`）。**并发时两个实例算出的轮号必然相同**（都基于同一份旧台账）
 *  ⇒ 只比轮号会漏掉"它写了第 201 轮、我也在写第 201 轮"这种正撞；加上 `at` 才分得出来。 */
function roundKey(r) { return String((r && r.n)) + "@" + String((r && r.at) || ""); }

/** ★ N112：把**停车区里的轮次**并回台账 —— 去重（身份 = `n@at`，见 `roundKey`）+ **撞号改号** + 按轮号保序。
 *  **唯一实现**：写台账的并发路径（`saveLedger`）与 `loop --merge-conflicts` 都走它。
 *  ⚠ 只**追加**"我们没见过的轮次"，绝不改写盘上已有的（N52 那条"不覆盖"的语义没变）；改号只发生在**被并进来的**
 *  轮次上，并如实记 `renumberedFrom` —— 轮号是 `nextRound()` / `--status` 表格 / `cleanup` 孤儿判定的判据，
 *  台账里**不许出现两个同号轮**（N50 的毒：`rounds.length + 1` 到顶后每轮都叫 201）。
 *  @returns {{rounds:Array, added:Array, skipped:Array, renumbered:Array<{from:number|null,to:number}>}} */
function mergeRounds(live, incoming) {
  const have = new Set((live || []).map(roundKey));
  const out = (live || []).slice();
  const nums = new Set();
  out.forEach(r => { const v = Number(r && r.n); if (isFinite(v)) nums.add(v); });
  let maxN = nums.size ? Math.max.apply(null, Array.from(nums)) : 0;
  const added = [], skipped = [], renumbered = [];
  (incoming || []).forEach(r => {
    if (!r || typeof r !== "object") return;
    if (have.has(roundKey(r))) { skipped.push(r); return; }
    const n0 = Number(r && r.n);
    let n = isFinite(n0) ? n0 : null, item = r;
    if (n == null || nums.has(n)) {
      const from = n; n = ++maxN;
      item = Object.assign({}, r, { n: n, renumberedFrom: from });
      renumbered.push({ from: from, to: n });
    } else maxN = Math.max(maxN, n);
    nums.add(n); have.add(roundKey(item)); out.push(item); added.push(item);
  });
  /* 按轮号保序（`firstRound` = 现存最早的轮号 ⇒ 顺序错了它会误报"最早的 1..N 轮已被裁掉"）；
   * `n` 坏掉的轮次排最后（不丢，也不再影响那条判据）。 */
  const numOf = (r) => { const v = Number(r && r.n); return isFinite(v) ? v : Infinity; };
  out.sort((a, b) => numOf(a) - numOf(b));
  return { rounds: out, added: added, skipped: skipped, renumbered: renumbered };
}

/** 写台账：先写 .tmp 再改名；返回 {ok, error}，失败**不许静默**（审计 A14） */
function saveLedger(dir, ledger, deps) {
  const fsx = (deps && deps.fs) || fs;
  const cap = (deps && deps.cap) || LEDGER_CAP;
  const p = ledgerPath(dir);
  /* ★ N52：**并发不覆盖**。盘上的台账里若有"我们从没见过的轮次"（轮号+`at` 都对不上），说明**另一个实例**
   *   在我们开工之后写过它 —— 照旧写下去就是 `slice(-cap)` 之后整份改名，**它的记录被静默挤掉**（丢一轮，
   *   而"丢的是哪一轮"事后无法知道）。单实例的多轮循环**不会**误报：内存里那份 `rounds` 是我们自己一路
   *   `concat` 出来的，盘上的每一轮都在里面（同一批对象 ⇒ 身份相同）。判据只读文件、不需要调用方传基线。 */
  const known = new Set((ledger.rounds || []).map(roundKey));
  let alien = [];
  try {
    const cur = JSON.parse(fsx.readFileSync(p, "utf8"));
    alien = (Array.isArray(cur.rounds) ? cur.rounds : []).filter(r => !known.has(roundKey(r)));
  } catch (e) { alien = []; }                    /* 台账不存在/读不出来 ⇒ 没有并发证据，照旧写（别把"读不到"当冲突） */
  if (alien.length) {
    /* ★ N112：**先试并回**（把我们的轮次改号后追加，绝不改写它们的）—— 并得成就如实记 `merged`：
     *   并发不再等于"丢一轮"，而是两条记录都在。并不成才退回 N52 的"另存 + ok:false"。
     *   ⚠ 并回**前再读一次**：盘上若已不是我们刚看到的那份（又有人写了），就**不赌**（走另存）——
     *   无锁下的保证只能是"写之前盘上仍是刚读到的那份"，那个窗口之外的竞态仍然存在（有意的取舍，见方案 §N112）。 */
    let disk = null;
    try { disk = JSON.parse(fsx.readFileSync(p, "utf8")); } catch (e) { disk = null; }
    if (disk && Array.isArray(disk.rounds)) {
      const keys = (rs) => rs.map(roundKey).sort().join("|");
      const m = mergeRounds(disk.rounds, ledger.rounds);
      let again = null;
      try { again = JSON.parse(fsx.readFileSync(p, "utf8")); } catch (e) { again = null; }
      if (again && Array.isArray(again.rounds) && keys(again.rounds) === keys(disk.rounds)) {
        const w = writeRounds(fsx, dir, cap, m.rounds);
        if (w.ok) return Object.assign({ merged: { alien: alien.map(r => r && r.n), added: m.added.length, renumbered: m.renumbered,
          note: m.added.length ? null : "盘上已经有我们这一轮 ⇒ 无需追加（并回是空操作）" } }, w);
      }
    }
    const side = p + ".conflict-" + new Date().toISOString().replace(/[:.]/g, "-");
    let saved = null, err2 = null;
    try { fsx.writeFileSync(side, JSON.stringify(Object.assign({}, ledger, {
      conflict: { at: new Date().toISOString(), alienRounds: alien.map(r => r && r.n), note: "本文件是**本轮**的完整记录；盘上的 loop_log.json 属于另一个实例，**没有被覆盖**" } }), null, 1), "utf8"); saved = side; }
    catch (e) { err2 = String((e && e.message) || e); }
    return { ok: false, conflict: saved, alien: alien.map(r => r && r.n), rounds: 0,
      error: "台账在本轮开工之后被**别的实例**写过（并发轮次？盘上多了 " + alien.length + " 个我们没见过的轮次：第 " +
        alien.map(r => r && r.n).join("、") + " 轮）⇒ **没有覆盖它**，" + (saved ? "本轮记录另存 " + path.basename(saved) : "本轮记录另存也失败了（" + err2 + "）") };
  }
  return writeRounds(fsx, dir, cap, ledger.rounds);
}

/** 台账落盘的**唯一实现**（`.tmp` → 改名；`detailFrom`/`fieldFrom`/`firstRound` 都在这里算一次）——
 *  ★ N112：正常路径与"并回"路径**共用这一份**（此前只有正常路径那一份，并回若另写一遍必然漂）。 */
function writeRounds(fsx, dir, cap, allRounds) {
  const rounds = (allRounds || []).slice(-cap);
  /* ★ `detailFrom` = 本台账第一个带 `issueDetail` 的轮号（老轮次没这字段）⇒ 下游读一个数即可，不必逐轮判 */
  const detailFrom = (rounds.filter(r => Array.isArray(r.issueDetail))[0] || {}).n || null;
  /* ★ N84：**字段"自第几轮起才有"** —— `detailFrom` 只覆盖了 `issueDetail` 一个字段，而台账会随代码演进长出新字段
   *   （实测：`briefWrite` 是 §N66 才加的 ⇒ 真台账第 30 轮**没有**它，同一份代码新跑一轮就有）。
   *   读的人看到"字段没了"分不清**老轮次**还是**写失败**（后者要人看，前者是正常历史）——
   *   这正是本仓反复防的"缺字段被读成 false"。现在把这件事**一次算全**：每个字段名 → 第一次出现它的轮号
   *   （取**最小**轮号，对乱序免疫；坏 `n` 忽略）。`detailFrom` 保留（历史特例，等价于 `fieldFrom.issueDetail`），
   *   **不写死任何日期**：谁加字段、谁自然出现在这里，台账自己会说话。 */
  const fieldFrom = {};
  rounds.forEach(r => {
    const n = Number(r && r.n); if (!isFinite(n)) return;
    Object.keys(r || {}).forEach(k => { if (fieldFrom[k] == null || n < fieldFrom[k]) fieldFrom[k] = n; });
  });
  /* ★ N51：`firstRound` = 文件里**现存最早的轮号**。台账有 200 轮上限 ⇒ 一旦开始裁剪，"共 200 轮"就
   *   不再是全部历史，而文件里原先**没有任何痕迹**（读者只能以为这个台账一共就跑了 200 轮）。
   *   ⚠ 故意**不记"裁掉了多少轮"的累计计数器**：多轮循环里 `led.rounds` 是**未裁剪地增长**的，
   *   用 `length - cap` 去累加会把裁过的再数一遍（实测推演：cap=3 连跑 5 轮会数成 3 而不是 2）。
   *   `firstRound` 是**状态**、不是事件 ⇒ 幂等、不需要跨轮传递、怎么算都不会漂。 */
  const firstRound = rounds.length ? (Number(rounds[0].n) || null) : null;
  const body = JSON.stringify({ version: 1, detailFrom: detailFrom, fieldFrom: fieldFrom, firstRound: firstRound, note: "Loop Engineering 台账（运行期状态；解释见 docs/LoopEngineering方案.md）", rounds: rounds }, null, 1);
  const tmp = ledgerPath(dir) + ".tmp";
  try {
    fsx.mkdirSync(dir, { recursive: true });
    fsx.writeFileSync(tmp, body, "utf8");               /* 先写 .tmp 再改名：半截文件不会被读方当成台账 */
    fsx.renameSync(tmp, ledgerPath(dir));
    return { ok: true, error: null, rounds: rounds.length, firstRound: firstRound, cap: cap };
  } catch (e) {
    return { ok: false, error: String((e && e.message) || e), rounds: 0 };
  }
}

/** ★ N64：**坏 `n` 不许印成一句看着像话的话**。`normalizeRound`（N31）只修 `issues`/`executed` 两个字段，
 *   所以 `n: null` / 缺 `n` / `n: "3"` 这类**可解析但坏掉**的台账能一路走到显示层 —— 实测（2026-09-27 探针）：
 *   人看的那一页印出 **「第 undefined 轮」**「第 null 轮」「最近一轮：第 undefined 轮」，
 *   而退出码是 **0**、`node --check` 与全门都是绿的（同一类盲区第 5 次：**判据只覆盖了"好台账"**）。
 *   ⇒ 轮号只有**真数字**（或纯数字串）才照印，其余一律 `?`（读者一眼就知道"这个字段坏了"，而不是读到一轮假轮次）。
 *   ⚠ 与 `nextRound()` 同一条纪律：对坏 `n` 免疫 —— 那边忽略它（不写 `NaN` 轮号），这边**不许把它印成人话**。 */
function roundLabel(r) {
  const v = r && r.n;
  if (typeof v === "number" && isFinite(v)) return String(v);
  return /^\d+$/.test(String(v == null ? "" : v)) ? String(v) : "?";
}

/** ★ N152：**按 `wait` 类别分组计数** —— N143 那句原来写的是「<全部 N> 个在等 <某一种成因>」，
 *   而 `pend` 里常常**混着**几种（实测：`--budget=1` 的一轮 13 个里 12 个是"预算不足"、1 个才是"等开闸"）⇒
 *   旧文案把 13 个**全说成在等开闸**（假话）。这里按类别分开数，调用方拼成「时钟/自愈类×12 · 开闸×1」。
 *   ⚠ 这是 `wait` 文案的**唯一实现**（`waitWordOf` 已随 N152 删掉：它只有 N143 一个调用点）。 */
function waitCountsOf(items) {
  const WORD = { agent: "agent/人工", gate: "开闸", clock: "时钟/自愈类" };
  const by = {}, noWait = { n: 0 };
  (items || []).forEach(x => { const k = x && x.wait; if (!k) { noWait.n++; return; } by[k] = (by[k] || 0) + 1; });
  const out = Object.keys(by).sort().map(k => (WORD[k] || k) + "×" + by[k]);
  if (noWait.n) out.push("台账没记在等谁×" + noWait.n);
  return out;
}

/** ★ N217：一条 `blocked` 轮次的**成因分档**（只认台账里已有的证据，绝不猜）。
 *   为什么需要：聚合句此前只把**最近那一轮**的成因印出来（"它那一轮…"），而前半句是"最近 N 轮里有 M 轮 blocked"
 *   ⇒ 读的人会把这 M 轮**全**归到那一个成因上。实测（真台账第 39–48 轮）：9 轮 blocked 里只有 **3** 轮
 *   （40/44/48）是起点状态挡下，另外 **6** 轮（39/41/42/43/45/47）是"计划里只有 `agent.*`、执行全是 pending"。
 *   返回 `"start"`（起点状态挡下，动作根本没进计划）| `"waiting"`（有计划动作、全在等）| `"none"`（真没有可用动作）| `"other"`。 */
function blockedCause(r) {
  const rec = r || {};
  const pend = (rec.executed || []).filter(x => x && (x.status === "pending" || x.status === "deferred" || x.status === "skipped"));
  const drop = (rec.droppedByDirty || []).length + (rec.droppedGitUnsafe || []).length;
  if (!(rec.plan || []).length && drop) return "start";
  if (pend.length) return "waiting";
  if (!(rec.plan || []).length) return "none";
  return "other";
}

/** ★ N144：**数据根里的环路留证存量** —— 五类"现场文件"，此前**没有任何视图**提到它们
 *  （实测 2026-09-28：临时根里放一份 `.corrupt-*`、一份 `.tmp`、一份 `.shape-*`，`--status`（人看 + JSON）
 *   与 `cleanup.js` **一个字都没有**；本仓对 `backups/` 正是用"判据碰不到的字节"批评这一类）。
 *  它们都是**不可重生成**的现场，所以这里**只报**：`--status` 印一行、`cleanup.js` 报告段列出来，
 *  两个视图共用这一份实现（命名口径只此一处 —— `loop_log.json` 的同级兄弟 + `loop.lock`）。
 *  @returns {{files:Array<{name,kind,bytes,at}>, bytes:number, kinds:Object, error:string|null}} */
function rootEvidenceFacts(dir, deps) {
  const fsx = (deps && deps.fs) || fs;
  const KIND = [
    { kind: "corrupt", re: /^loop_log\.json\.corrupt-/ },      /* N71：原台账损坏时的**原样副本** */
    { kind: "shape", re: /^loop_log\.json\.shapes-bad$/ },     /* 形状留证（`shapeEvidence`）：**固定名**、只存第一次（N31）——
                                                               *   ⚠ N146：这里原来写的是我自己**编**的 `.shape-<ts>`，
                                                               *   而真写入器（`loadLedger` 第 105 行）写的是 `.shapes-bad` ⇒
                                                               *   这一类在清单里**永远为 0**，而当时的守卫被自造夹具喂饱了。 */
    { kind: "tmp", re: /^loop_log\.json\.tmp$/ },              /* 写台账的中间文件（正常路径 rename 掉；留在那儿 = 那一次没写完） */
    { kind: "conflict", re: /^loop_log\.json\.conflict-/ },    /* N112：并发留证（另一份台账），用 `--merge-conflicts` 人工并回 */
    { kind: "lock", re: /^loop\.lock$/ }                       /* N127：并发锁（陈旧锁也是一种现场） */
  ];
  let names = [];
  try { names = fsx.readdirSync(dir); } catch (e) { return { files: [], bytes: 0, kinds: {}, error: "数据根读不出来（" + String((e && e.message) || e) + "）" }; }
  const files = [];
  names.forEach(n => {
    const k = KIND.filter(x => x.re.test(String(n)))[0];
    if (!k) return;
    let bytes = 0, at = null;
    try { const st = fsx.statSync(path.join(dir, String(n))); bytes = st.isFile() ? st.size : 0; at = new Date(st.mtime).toISOString(); } catch (e) { /* 单个文件读不到不改结论 */ }
    files.push({ name: String(n), kind: k.kind, bytes: bytes, at: at });
  });
  files.sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind.localeCompare(b.kind)));
  const kinds = {};
  files.forEach(f => { kinds[f.kind] = (kinds[f.kind] || 0) + 1; });
  return { files: files, bytes: files.reduce((s, f) => s + f.bytes, 0), kinds: kinds, error: null };
}

/** ★ N65：**每一轮的证据包在不在**。台账里记着 `brief`（那一轮的完整诊断，`loop_briefs/round-N.md`）——
 *   它是**不可重生成**的唯一证据（`cleanup.js` 的抬头就写着这句），但**两个视图此前都不看这个方向**：
 *   实测（2026-09-27 探针：3 轮台账、磁盘上只剩 2 个证据包）`--status` 说「台账里没有需要人工确认的信号」、
 *   `--status --json` 里连 `round-2` 三个字都不出现、`cleanup.js` 只报「2 个 / 孤儿 0 个」
 *   （它数的是**台账里没有的**，正反两个方向只看了一个）。这与"只问退出码、不问问题消没消"是同一种盲区。
 *   缺失一律**真看磁盘**（台账记的路径 → 数据根下同名文件兜底）；老台账没记 `brief` 就走命名约定，
 *   并用 `recorded` 如实标出"这个路径是台账记来的，还是按约定猜的"（猜的不许冒充事实）。 */
function briefFacts(dir, rounds, deps) {
  const fsx = (deps && deps.fs) || fs;
  return (rounds || []).map(r => {
    const recorded = String((r && r.brief) || "");
    const n = roundLabel(r);
    const p = recorded || path.join(dir, "loop_briefs", "round-" + n + ".md");
    let exists = false;
    try { exists = !!fsx.existsSync(p) || !!fsx.existsSync(path.join(dir, "loop_briefs", path.basename(p))); } catch (e) { exists = false; }
    return { n: (typeof (r && r.n) === "number" && isFinite(r.n)) ? r.n : null, label: n, path: p, exists: exists, recorded: !!recorded };
  });
}

/** ★ N73：**"定时那一环停了没有"** —— 台账里最后一轮有多久没动了？
 *   实测（2026-09-27）：一份**最后一轮在 30 天前**的台账，`needsHuman=false`、`attention=[]` ——
 *   机器面说"没人需要看"，而人看那行只是顺带写着"最近一轮：… 30.0 天前"。对无人值守的运维来说这正好是
 *   最该报警的一件：**没有任何东西在看这个看板了**，而 agent 只读 `needsHuman` 就会得出"一切正常"。
 *   判据要用**时钟**，所以与 `conflictCount`/`repeats`/`rollback` 同一处置：**由调用方给**（`opts.now`）。
 *   不给时钟 = **不判、不出这条** —— 这一条不是洁癖：本仓用过固定 `at` 的夹具（如 §N47 的 `2026-09-27`），
 *   若这里偷偷读挂钟，那些夹具会随着真实日期推移**莫名其妙多出一条报警**（§N72 刚见过的"时间炸弹"形态：
 *   写死的日期会随时间变成未来/过期）。时钟由 `--status` 两面显式传入 ⇒ 真环境里它照常工作。
 *   阈值依据（可核）：部署给的 timer 是 `OnCalendar=Mon..Fri 15:40`（`docs/deploy.md` §A）⇒
 *   正常最长空档是**周末那 3 天**，所以默认 5 天（3 + 2 天余量）才算"停了"。
 *   `at` 读不出来 ⇒ **不判**（不许凭空编一个年龄；人看那面本来就会说"时间读不出来"）。 */
function stalenessItem(rounds, now, staleDays) {
  if (!isFinite(now) || !rounds.length) return null;
  const t = Date.parse(String((rounds[rounds.length - 1] || {}).at || ""));
  if (!isFinite(t)) return null;
  const days = (now - t) / 86400000;
  if (days <= staleDays) return null;
  return "最近一轮在 " + days.toFixed(1) + " 天前（> " + staleDays + " 天没跑）⇒ **定时那一环可能已经停了**" +
    "（`docs/deploy.md` 的 timer 是 `Mon..Fri 15:40`，正常最长空档是周末那 3 天）";
}

/** ★ N74：**"我看的是不是这一份台账？"** —— 每一轮都记着自己当时的 `dir`（`loop_core` 写进记录）。
 *   实测（2026-09-27 探针）：一份轮次记着 `D:\other\data` 的台账，在**当前**数据根上跑 `--status` 一路静默通过
 *   （`needsHuman=false`、`attention=[]`、人看那面也一个字不提）—— 而空台账那条只说"或者数据根指错了"，
 *   对**有轮次**的陈旧/搬家副本毫无办法。运维/agent 由此会把一份**备份或搬过家**的台账当成当前事实
 *   （`backups/pre_p2_data/` 里就有老数据；`DSH_DATA_DIR` / `--dir` 也可能指错）。
 *   口径：① 只比较**记了 `dir` 的**那些轮次（老台账没这个字段 ⇒ **不判**，如实报"未核 N 轮"）；
 *   ② 路径按 `path.resolve` 归一后**忽略大小写**比（Windows 盘符/大小写不该算搬家）。
 *   @returns {null|{recorded:string, count:number, checked:number, unchecked:number}} 一致/判不了时为 null
 *   ⚠ ★ N98：**"判不了"必须与"一致"分开** —— 返回值 `null` 把两件事合成一件（下面 `rootDirFacts()`
 *   是那个缺口的修法，本函数保持原语义不动，免得改掉既有断言钉住的行为）。 */
function rootMismatch(rounds, dir) {
  const norm = (p) => { try { return path.resolve(String(p || "")).toLowerCase(); } catch (e) { return String(p || "").toLowerCase(); } };
  const want = norm(dir);
  const withDir = (rounds || []).filter(r => r && r.dir);
  const bad = withDir.filter(r => norm(r.dir) !== want);
  if (!bad.length) return null;
  return { recorded: String(bad[bad.length - 1].dir), count: bad.length, checked: withDir.length, unchecked: (rounds || []).length - withDir.length };
}

/** ★ N98：**"我看的是不是这一份台账？"的覆盖率** —— `rootMismatch()` 只在**发现不一致**时说话，
 *   于是 `null` 同时表示两件**完全不同**的事：①"逐轮核过、都对得上"②"**一轮都没记 `dir`，根本判不了**"。
 *   实测（2026-09-28 探针：12 轮**全都没记 `dir`** 的合成台账，模拟从别处搬来/手抄的台账）：
 *   `rootMismatch:null`、`needsHuman:false`、`attention:[]` —— 与"就是这份数据根跑的"**长得一模一样**
 *   （人看那面也一个字不提，尽管 `attentionItems()` 在**发现不一致**时会顺带说"另有 N 轮没记 dir，判不了"）。
 *   这与 §N98 同族的盲区（N94/N95/N96/N97 都是"同一件事的另一面没人说"）。
 *   @returns {{total:number, checked:number, unchecked:number, allUncheckable:boolean}} 只报**覆盖率**，不判对错 */
function rootDirFacts(rounds, dir) {
  const rs = rounds || [];
  const withDir = rs.filter(r => r && r.dir);
  return { total: rs.length, checked: withDir.length, unchecked: rs.length - withDir.length, allUncheckable: rs.length > 0 && withDir.length === 0 };
}

/** ★ N100：**"缺了几个交易日"** —— `stalenessItem()` 量的是**墙钟天数**，阈值必须留出**最长正常空档**
 *   （timer 是 `Mon..Fri 15:40` ⇒ 周末 3 天）⇒ 实测：周日晚跑过一轮之后，**整个交易日**（周一 07:00→15:40）
 *   都没跑，那行也**一个字都不说**（4.2 天 < 5 天），等到周二才提。而这是**日更看板**：交易日一整天没跑，
 *   就意味着当天的数据链没人推。
 *   这一条用**交易日历**（唯一真相源 `trading_days.dates()`）数"自本轮之后**已经完整走完**的交易日"：
 *   · 一天算"完整走完" = 检查时刻已过**该日 16:40**（收盘 15:00 + timer 15:40 + 1h 余量）**且晚于**本轮那次运行；
 *   · 日历不可用（`null` / 空数组）⇒ **不判** —— 恰如 §N73 的"`at` 读不出来就不判"：宁可不判，不许误判。
 *   ⚠ 它**不替换** `stalenessItem()`，两者分工不同：那条管"**长时间**没人看"（≥5 墙钟天，含长假），
 *   这条管"**该跑的那天没跑**"。
 *   ⚠ **必须给日历的知识边界**（`calLast` = 日历里最后一天）：日历只覆盖"到它生成那天为止"的交易日，
 *     所以**晚于边界的那天一律不能算缺**（它可能开市、只是日历还没覆盖）。实测（2026-09-28 探针：
 *     日历末日 `20260924`、最后一轮在 `09-25 15:40`、检查时刻 `09-28 10:00`）：不看边界会数出 **1**
 *     ⇒ 把**根本没跑过**的那几天算成"漏了交易日"，**假警报**。这就是 N12/N73 那条老纪律
 *     （"日历判不了的日子**不算缺**"）在时间维度上的同一条。**拿不到边界 ⇒ 不判。**
 *   ⚠ **按"日"比、不按"时刻"比**：`timer 15:40`、收盘 `16:40` 都在**同一天**里 ⇒ "本轮那天"必须用
 *     **日期**排掉。实测（探针第二版）：周五 15:40 跑过、周一 17:00 检查时，若按"该日 16:40 > 本轮时刻"
 *     去比，**周五自己**会被算成一个"没跑的交易日"（数出 **2** 而不是 1）—— 与 N12 同族的"判据口径
 *     把已覆盖的那天也算进去"。
 *   @param {Array<string>} dates 交易日历（`YYYYMMDD`）
 *   @param {string} calLast 日历末日（`YYYYMMDD`）—— **知识边界**
 *   @param {number|string} lastAt 最近一轮的时刻（`at`；按**它那天**排掉"本轮那天"）
 *   @param {number} now 检查时刻（**由调用方给**，防时间炸弹）
 *   @param {number} days 阈值（几个**完整交易日**没跑才算） */
function staleTradingItem(dates, calLast, lastAt, now, days) {
  if (!Array.isArray(dates) || !dates.length) return null;      /* 日历不可用 ⇒ 不判 */
  const bound = String(calLast == null ? "" : calLast).replace(/\D/g, "").slice(0, 8);
  if (bound.length !== 8) return null;                          /* 拿不到知识边界 ⇒ 不判（见上） */
  const t = Date.parse(String(lastAt || ""));
  const lim = (days == null ? 0 : Number(days));   /* ⚠ 默认 **0**：只要"有一个完整交易日没跑"就报 —— 这是日更看板
                                                    *   （`lim=1` 会把"漏了一整天"放过去，探针第一版就是这么写的，见下） */
  if (!isFinite(t) || !isFinite(now)) return null;              /* 时刻读不出来 ⇒ 不判（同 §N73） */
  /* ★ 2026-10-04 修：这里原来走 `new Date(t).toISOString()` —— 那是 **UTC 日**，而下面比对的 `dates` /
   *   `bound` 都是**本地日**（定时器注释写的是 `Mon..Fri 15:40`，北京时）。凌晨那次跑（本地 00:00~07:59）
   *   的 UTC 日会**少一天** ⇒ 当"当天 16:40 之后"再查时，**已经是本轮那天**的那一天会被算成"漏跑的交易日"
   *   ⇒ 假警报（实测格子：`lastAt=2026-10-02T00:30+08:00` + `now=2026-10-02T18:00+08:00` ⇒ 报"走过 1 个
   *   交易日没跑"，而本地口径为 `null`）。日键统一走 `day_key`（`tz.ymdCompact` 委托它）。 */
  const runDay = TZ.ymdCompact(t);                    /* 本轮是**哪一天**跑的（**本地日**） */
  let n = 0;
  for (const d of dates) {
    /* ⚠ `trading_days.dates()` 真返回的是 `YYYY-MM-DD`（带横线），而 `ymd()` 也收 `YYYYMMDD` ——
     *   这里**按数字归一**（去掉非数字再取 8 位），两种写法都吃得下。实测踩过：只认 `^\d{8}$` 会把
     *   整个日历**静默过滤空**（探针第一版就是这样，判据永远不报）。 */
    const s = String(d).replace(/\D/g, "").slice(0, 8);
    if (s.length !== 8) continue;
    if (s > bound) continue;                  /* 超出日历知识边界 ⇒ 不算（它可能开市、只是日历还没到） */
    if (s <= runDay) continue;                /* 本轮那天（含）之前 ⇒ 已被本轮覆盖，不算缺 */
    const end = Date.parse(s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8) + "T16:40:00+08:00");
    if (!isFinite(end) || end > now) continue;   /* 那天还没走完（现在还不到报的时候） */
    n++;
  }
  if (n <= lim) return null;
  return "自最近一轮之后已完整走过 " + n + " 个**交易日**却没跑" +
    (lim > 0 ? "（阈值 " + lim + " 个）" : "") +
    "⇒ **该跑的那天没跑**（定时器 `Mon..Fri 15:40` 没触发，或跑了但没写台账；日历不可用时不报这条）";
}

/** ★ N100：**日历的知识边界**（"哪一天之后的交易日**判不了**"）—— **唯一实现**。
 *  `trading_days.load().gen`（生成本文件的时刻）是库自己给的口径：日历是在那天抓的 ⇒ ≤ 那天的
 *  "是不是交易日"都是**权威**（那天要开市就必然进日历）。所以边界 = max(日历最后一天, `gen` 那天)。
 *  ⚠ **用错就会让判据"在该报的时候不报"**（实测纠正过）：只取"日历最后一天"时，周五+周末会让它停在
 *  上一周（例：日历末日 09-24、`gen` 09-27）⇒ 把那几天当成"判不了"，而它们其实已经判得了。
 *  @param {{dates:Array<string>, gen?:string}} cal `trading_days` 的 `load()` 产物
 *  @returns {string} `YYYYMMDD`；拿不到 ⇒ `""`（调用方必须据此**不判**） */
function calBoundary(cal) {
  const dg = (s) => String(s == null ? "" : s).replace(/\D/g, "");
  const lastT = dg(cal && cal.dates && cal.dates.length ? cal.dates[cal.dates.length - 1] : "").slice(0, 8);
  const horizon = dg(cal && cal.gen ? String(cal.gen).slice(0, 10) : "").slice(0, 8);
  if (!/^\d{8}$/.test(lastT)) return /^\d{8}$/.test(horizon) ? horizon : "";
  return (/^\d{8}$/.test(horizon) && horizon > lastT) ? horizon : lastT;
}

/** ★ N237：**「在等时钟」不是免检** —— `wait:"clock"` 只证明**这一次**没到窗口，**不证明下一次会到**。
 *  实测（真台账第 35 / 49 轮）：`data.chain-step` 的步 `picks` 每一轮都被它自己的守卫挡下、**全台账一次都没跑成**
 *  （第 35 轮本地 13:07 → 第 49 轮本地 02:01，跨 **37** 小时），而两个面对它都说「会自己好、**不用你管**」——
 *  同期 `data/picks_data.js` 已经 **3.06 天**没更新（看板的作战单/面板数据就是它）。
 *  ⇒ 判据（**唯一实现**）：同一件「动作 + 步骤」（`args.step`，**结构性字段、不解析 prose**）在最近
 *  `clockLookback`（默认 50）轮里被 `clock` 挡下 ≥ `clockStuckRounds`（默认 2）**轮**、跨 ≥ `clockStuckHours`
 *  （默认 12）小时、**没有任何 `ok`**、且**最近一轮仍在等** ⇒ 记一条「等不出来」的事实。
 *  ⚠ 为什么必须要求"最近一轮仍在等"：否则一件早就跑成的事会变成**永久报警**（§N58 的窗口教训）。
 *  ⚠ 这条**不动** `human`/`clock` 的划分（N105/N121 的不变量一个字都不改）；它只否证那句「会自己好」。
 *  @returns {Array<{kind, action, step, rounds:Array, firstAt, lastAt, hours, detail}>} 无 ⇒ 空数组 */
function clockStuckFacts(led, opts) {
  const o = opts || {}, all = (led && led.rounds) || [], look = all.slice(-(o.clockLookback || 50));
  const minRounds = Number(o.clockStuckRounds) || 2, minHours = o.clockStuckHours == null ? 12 : Number(o.clockStuckHours);
  const stepOf = (x) => (x && x.args && x.args.step != null && x.args.step !== "") ? String(x.args.step) : null;
  const keyOf = (x) => String(x && x.action == null ? "" : x.action) + (stepOf(x) ? ":" + stepOf(x) : "");
  const acc = {}, ok = new Set(), latest = new Set(), last = look[look.length - 1];
  look.forEach(r => (r.executed || []).forEach(x => {
    const k = keyOf(x);
    if (x && x.status === "ok") ok.add(k);
    if (!x || (x.status !== "pending" && x.status !== "deferred") || (x.wait || null) !== "clock") return;
    (acc[k] = acc[k] || []).push({ n: r && r.n, at: r && r.at, detail: String(x.detail == null ? "" : x.detail) });
    if (r === last) latest.add(k);
  }));
  const out = [];
  Object.keys(acc).forEach(k => {
    const hits = acc[k], rounds = Array.from(new Set(hits.map(h => h.n)));
    if (!latest.has(k) || rounds.length < minRounds || ok.has(k)) return;
    const ts = hits.map(h => Date.parse(String(h.at || ""))).filter(t => isFinite(t));
    const hours = ts.length >= 2 ? (Math.max.apply(null, ts) - Math.min.apply(null, ts)) / 3600000 : 0;
    if (!(hours >= minHours)) return;
    const atOf = (t) => (hits.filter(h => Date.parse(String(h.at || "")) === t)[0] || {}).at;
    const parts = k.split(":");
    out.push({ kind: k, action: parts[0], step: parts.slice(1).join(":") || null, rounds: rounds,
      firstAt: atOf(Math.min.apply(null, ts)), lastAt: atOf(Math.max.apply(null, ts)), hours: Math.round(hours),
      detail: hits[hits.length - 1].detail.replace(/\s+/g, " ") });
  });
  return out;
}

/** ★ N105：等着的动作（`pending`/`deferred`）**按"等在谁身上"分类** —— **唯一实现**（`--status` 两面都问它）。
 *  为什么分：`wait:"clock"`（步骤自己的守卫在等收盘，如 `未到收盘时间`）**会自己好**，把它算进
 *  「需要人工确认」= 每天盘前都报一条假警报 ⇒ 人就学会忽略这一行（§N58 的窗口教训的同一形态）。
 *  ⚠ **判不了就算要人看**：老台账没有 `wait` 字段、或值不在已知集合里 ⇒ 归 `human`（不许拿"没分类"当"不用管"）。
 *  ★ N121：**同一个动作必须只落一边** —— 实测踩到：`data.chain-step` 在窗口里既是老记录（没有 `wait`）
 *   又是新记录（`wait:"clock"`）⇒ 它**同时**出现在 `human` 与 `clock` 两个桶里，于是 `attentionItems`
 *   既说「10 个动作**一直没跑**」又说「20 个只是**在等步骤守卫放行**……不用你管」—— 同一件事两个相反说法。
 *   修法：**`clock` 里的动作从 `human` 里去掉**（同一动作一旦**有过**"会自己好"的记录，就不该再被算成"一直没跑"）。
 *   ⚠ 这**不是**放宽判据：`clock` 只由**明确写过 `wait:"clock"`** 的记录产生；没有任何 clock 记录的动作照旧全算 `human`。
 *  @returns {{human:Array, clock:Array, stuck:Array}} 每项 `{n, action, step, topic, detail, wait, stuck}`（★ N280 加 `topic`）；两桶的 `action` 集合**不相交**
 *  ★ N237：多回一个 `stuck`（`clockStuckFacts()` 是唯一实现）—— 它**只增事实、不改分桶**；
 *   同一个 `clock` 条目还会带 `stuck:true` 标出"这一条已经被证据否证过『会自己好』"。
 *  ⚠ 窗口必须与 `attentionItems()` 同为最近 `windowSize`（默认 10）轮，否则两面会各说各话。 */
function waitItems(led, opts) {
  const o = opts || {}, win = ((led && led.rounds) || []).slice(-(o.windowSize || 10));
  const human = [], clock = [], stuck = clockStuckFacts(led, o), stuckKinds = new Set(stuck.map(s => s.kind));
  win.forEach(r => (r.executed || []).forEach(x => {
    if (x.status !== "pending" && x.status !== "deferred") return;
    const step = (x.args && x.args.step != null && x.args.step !== "") ? String(x.args.step) : null;
    /* ★ N280：`topic` 也要带出来 —— `agent.dossier` 的**同一动作可以有多个主题**（实测真台账同一轮三个：
     *   `flow-carried` / `snapshot` / `upstream-forced:health.warn`），只按 `action` 去重会把它们并成"1 个动作"。 */
    const topic = (x.args && x.args.topic != null && x.args.topic !== "") ? String(x.args.topic) : null;
    const it = { n: r.n == null ? null : r.n, action: (x.action == null ? "" : String(x.action)), step: step, topic: topic,
      detail: String(x.detail == null ? "" : x.detail), wait: x.wait || null,
      stuck: stuckKinds.has((x.action == null ? "" : String(x.action)) + (step ? ":" + step : "")) };
    (it.wait === "clock" ? clock : human).push(it);
  }));
  const isClock = new Set(clock.map(x => x.action));
  return { human: human.filter(x => !isClock.has(x.action)), clock: clock, stuck: stuck };
}

/** ★ N161：**代码/agent 动作被"起点状态"挡下的窗口事实**（R2：起点脏 / git 读不到）—— **唯一实现**。
 *  为什么要聚合：一次挡下只在**那一轮**的日志与 N155/N156 那行（**只讲最近一轮**）里出现；
 *  而 N154 抓到的形态是"某一轮留下半成品 ⇒ **之后每一轮**都只能干数据活" —— 那段时间 `--status`/`--json`
 *  的聚合面**一个字都不说**，人得逐轮去读 plan-account 行。
 *  ⚠ 只在**最近一轮也被挡下**时才值得人看（`latest`）—— 否则"以前脏过、现在干净了"会变成永久报警（§N58 的教训）；
 *    ⚠ N157 之前的轮次两列可能同值（旧实现两列一起推）⇒ 这里只数**轮数**、不把两列相加（相开会重复计数）。
 *  @returns {{rounds:string[], dirty:string[], gitUnsafe:string[], latest:boolean}} 三个数组装**轮号标签**。 */
function startBlockedFacts(led, opts) {
  const o = opts || {}, all = (led && led.rounds) || [], win = all.slice(-(o.windowSize || 10));
  const has = (r, k) => (r && Array.isArray(r[k]) && r[k].length) ? true : false;
  const dirty = win.filter(r => has(r, "droppedByDirty")), gitUnsafe = win.filter(r => has(r, "droppedGitUnsafe"));
  const hit = win.filter(r => has(r, "droppedByDirty") || has(r, "droppedGitUnsafe"));
  const last = all[all.length - 1] || null;
  /* ★ N169：**两列都有**的轮次要单独报 —— N157 之前 `loop_core` 把同一个动作**两列一起推**（git 明明读得到
   *   也写 `droppedGitUnsafe`）⇒ 那种老记录**判不了**是"起点脏"还是"git 读不到"。首次在真台账上开火时
   *   （第 44 轮，2026-09-29）实测就撞上了：句子原本印「起点脏 3 轮 · git 读不到 2 轮」，而那 2 轮（35/40）
   *   正是 N157 之前的同值记录 ⇒ **那半句是推断、不是事实**。现在按"能不能判"分三桶。 */
  return { rounds: hit.map(roundLabel), latest: has(last, "droppedByDirty") || has(last, "droppedGitUnsafe"),
    dirtyOnly: hit.filter(r => has(r, "droppedByDirty") && !has(r, "droppedGitUnsafe")).map(roundLabel),
    gitOnly: hit.filter(r => has(r, "droppedGitUnsafe") && !has(r, "droppedByDirty")).map(roundLabel),
    both: hit.filter(r => has(r, "droppedByDirty") && has(r, "droppedGitUnsafe")).map(roundLabel) };
}

/** 台账里"**需要人看**"的信号 → 聚合成几条**可读的项**（只搬运**已记录的事实**，不新增任何判定）。
 *   ⚠ 相位/写失败**只数最近 `windowSize`（默认 10）轮**：台账有 200 轮上限，把三个月前那次失败一直算成
 *   "需要人看"会让这一行**永远在报警** ⇒ 人就学会忽略它了（比没有更糟）；更早的失败仍在表格与台账里。
 *   实测（真台账 30 轮，最近 10 轮全是 noop/deferred、而全台账有 10 轮 failed）：
 *   不设窗口时这一行报「10 轮 failed」（假警报），设窗口后正确地不再提它。
 *   `conflictCount`（并发留证，要读盘）、`repeats`（连续未消，`loop_diag.repeats()` 是唯一实现）与
 *   `rollback`（回滚留证明细，要读盘看文件在不在 —— §N67）由调用方给。
 *   ★ N105：等待**按 `wait` 分类**（`waitItems()` 唯一实现）—— `clock`（在等收盘，会自己好）**不算**「需要人看」，
 *   只在同一句尾巴里如实点名个数；`gate`/`agent`/**没有 `wait` 的老记录**才算（判不了就宁可要人看）。
 *   ★ N237：那句「会自己好」**要有证据才算数** —— 同一件「动作 + 步骤」被 clock 挡下 ≥2 轮、跨 ≥12 小时、
 *   期间一次都没跑成、**且最近一轮仍在等** ⇒ 单独成条（`clockStuckFacts()` 唯一实现）并进 `attention`。 */
function attentionItems(led, opts) {
  const o = opts || {}, rounds = (led && led.rounds) || [], win = rounds.slice(-(o.windowSize || 10));
  const need = [];
  /* ★ N258：**当前这把锁读不到**要进聚合面 —— 它意味着**每一次真跑都会被拒**（退出码 4），
   *   而此前它只出现在明细行与 `--json` 的 `lock` 字段里 ⇒ 只看 `needsHuman` 的无人值守会读成"没人需要看"、
   *   一直空转到人来（与 N90「证据包缺失」/ N132「blocked 轮次」同一课）。⚠ 只在**读不到**时报：
   *   "有实例在跑"是**正常**，不该每轮喊人（N58 的老现场纪律）。 */
  if (o.lockUnreadable) need.push("并发锁**读不到** ⇒ **每一次真跑都会被拒**（退出码 4）：" + o.lockUnreadable + "；确认没人在跑之后用 `--break-lock` 显式接管");
  /* ★ N60：**一轮都没有**也要报 —— 空台账的真话是"循环从来没跑过 / 数据根指错了"，
   *   而 `attentionItems([])` 返回空数组会被下游读成"一切正常"（给脚本用的 `needsHuman:false` 尤其危险）。
   *   ★ N91：但**损坏**的台账也会读成"空"—— 那时说"从没跑过 / 数据根指错了"是**归错因**（实测）：
   *   真相是"这份台账读不出来、已按空台账读"，人该去看 `.corrupt-*` / 原件，而不是去重跑或改 `--dir`。
   *   `opts.ledgerTrouble.corrupt`（由调用方给）非空 ⇒ 换成损坏口径（并且**不再**说"从没跑过"）。 */
  if (!rounds.length) {
    const t = o.ledgerTrouble || {};
    /* ★ N256：**读不到**（路径是目录 / 没权限 / EISDIR）与**损坏**是两回事，与**从没跑过**更不是一回事 ——
     *   三种都要说清"该去看什么"：读不到 ⇒ 看路径与权限（**不会有** `.corrupt-*` 留证）；损坏 ⇒ 看留证/原件；空 ⇒ 去跑或改 `--dir`。 */
    return need.concat([t.unreadable
      ? "台账**读不到**（" + t.unreadable + "）⇒ 本轮按**空台账**读，**这不代表循环没跑过**（别据此重跑或改数据根）——去看那个路径是不是个目录、或有没有权限；⚠ 这种情形**不会有** `.corrupt-*` 留证"
      : t.corrupt
      ? "台账**损坏**（" + t.corrupt + "）⇒ 本轮按**空台账**读，**这不代表循环没跑过**（别据此重跑或改数据根）——去看原件 / `.corrupt-*` 留证"
      : "台账里**一轮都没有**（循环从没跑过，或者数据根指错了）"]);   /* ★ N258：`need` 里已经有"并发锁读不到"那条 —— 空台账**不能把它吞掉** */
  }
  /* ★ N73：**先答"还有没有人在看"**（调用方给了时钟才算；见 `stalenessItem()` 的注释）。 */
  const stale = stalenessItem(rounds, Number(o.now), Number(o.staleDays) || 5);
  if (stale) need.push(stale);
  /* ★ N100：**"该跑的那天没跑"** —— 墙钟那条要等满 5 天，而交易日历能早得多地发现"漏了一整天的运行"
   *   （见 `staleTradingItem()` 的注释；`dates` 由调用方给 = 日历的唯一真相源）。 */
  const staleT = staleTradingItem(o.tradingDates, o.calendarLast, (rounds[rounds.length - 1] || {}).at, Number(o.now), o.staleTradingDays);
  if (staleT) need.push(staleT);
  /* ★ N74：**这份台账的轮次不是在这个数据根上跑出来的** —— 上面所有结论都不代表当前这份（由调用方给事实）。 */
  if (o.rootMismatch) need.push("台账里有 " + o.rootMismatch.count + " 轮的记录来自**另一个数据根**（`" + o.rootMismatch.recorded +
    "` ≠ 当前 `" + String(o.dir || "") + "`）⇒ **你可能在看一份备份/搬过家的台账**（或者 `--dir` / `DSH_DATA_DIR` 指错了）——" +
    "上面的每一条结论都不代表当前这份" + (o.rootMismatch.unchecked ? "（另有 " + o.rootMismatch.unchecked + " 轮没记 `dir`，判不了）" : ""));
  /* ★ N98：**一轮都没记 `dir` ⇒ 这个方向根本判不了**，而 `rootMismatch` 那时也是 `null`
   *   ⇒ 与"逐轮核过、都对得上"在机器面上**长得一模一样**（实测：12 轮全无 `dir` 的台账
   *   `needsHuman:false`、`attention:[]`）。这里把"判不了"如实说成一条 —— **不升级成要人看**
   *   （历史台账确实可能没有这个字段，报成"需要人看"会变成永久报警，§N58 的窗口教训）。 */
  if (o.rootDirFacts && o.rootDirFacts.allUncheckable) need.push("台账里 " + o.rootDirFacts.total +
    " 轮**都没记 `dir`** ⇒ 「这份台账是不是当前数据根跑的」**判不了**（不是「一致」；老台账/搬来的副本可能是这种）");
  const bad = win.filter(r => r.phase === "failed" || r.phase === "unsafe");
  const ledBad = win.filter(r => r.ledger && r.ledger.ok === false);
  /* ★ N91：另外两类"载荷里有、聚合面却没收"的事实（系统性核了一遍 payload ↔ attention）：
   *   ① **形状不对**（`badRounds`）—— 台账文件本身坏了几轮 ⇒ 那几轮的细节**不可信**（现在按最小骨架读）；
   *   ② **回滚了但没留证**（`revertedNoEvidence`）—— 那些轮次的改动**取不回**。⚠ 只数**最近 10 轮**：
   *      老台账里 N43 之前的轮次天然没有留证记录，全算进来会让这一行**永远在报警**（§N58 的窗口教训）。 */
  const shapeBad = Number((o.ledgerTrouble || {}).badRounds) || 0;
  const revNoEvR = win.filter(r => r.git && r.git.reverted && !r.botched);
  const revNoEv = revNoEvR.length;
  /* ★ N66：**证据包没写成**（那一轮的诊断证据丢了、且不可重生成）也是"要人看"的 —— 与台账写失败同窗同权。 */
  const briefBad = win.filter(r => r.briefWrite && r.briefWrite.ok === false);
  /* ★ N67：回滚留证必须**分三类说** —— 「留了证（都在，可自己删）」/「文件已不在」/「当时就写失败」。
   *   实测（3 轮夹具：1 份在磁盘上、1 份已不在、1 份当时就写失败）：旧实现一句话把三件事都说成
   *   「3 轮**回滚前留了证**（活还在 `loop_botched/`，核对后可自己删）」—— **其中 2/3 是假的**，
   *   而且给的建议正好相反（那两轮根本没有副本可删，需要的是人来看）。`--status` 的明细一直是对的（§N47），
   *   错的偏偏是**聚合那一句**，而它又是唯一进 `attention` / `needsHuman` 的那句（机器面只读它）。
   *   `opts.rollback`（`loop.js` 的 `rollbackFacts()` 是唯一实现，含**真读盘**的 `exists`）由调用方给；
   *   不给就只按台账字段判，且措辞**不许**声称"还在"（没读盘就不许替文件背书）。 */
  const rbFacts = Array.isArray(o.rollback) ? o.rollback
    : rounds.filter(r => r.botched).map(r => ({ n: r.n, ok: r.botched.ok === true, exists: null }));
  const usable = rbFacts.filter(f => f.ok && f.exists !== false);
  const gone = rbFacts.filter(f => f.ok && f.exists === false);
  const writeFail = rbFacts.filter(f => !f.ok);
  const lost = gone.length + writeFail.length;
  /* ★ N105：等待**按类分**（`waitItems()` 是唯一实现）—— 只有"要人决定"的（等开闸 / 等 agent / 老记录没分类）
   *   才算「需要人看」；"在等步骤守卫放行（如未到收盘）"会自己好，只进台账载荷与人看面的另一行。 */
  const wq = waitItems(led, o), waits = wq.human, clockWaits = wq.clock, stuckW = wq.stuck || [];
  /* ★ N125：**说清为什么没过** —— 只报「1 轮 `failed`/`unsafe`（最近第 31 轮）」等于让运维去读 `loop_log.json`
   *   才知道原因（实测第 96 轮我就是这么干的）。补三件**可判定**的事实：哪一侧没过（代码 / 数据）、
   *   几条判据没过、最先没过的是哪一条；`unsafe`（git 中途读不到）是另一回事，单独说。
   *   ⚠ 不改窗口（仍只数最近 10 轮）、不改 `needsHuman` 的判据、不印 `undefined`（坏字段一律省略该小句）。 */
  if (bad.length) {
    const bl = bad[bad.length - 1], vv = (bl && bl.verify) || {}, cs = Array.isArray(vv.checks) ? vv.checks : null;
    const fails = cs ? cs.filter(c => !c.ok) : null;
    const first = fails && fails[0] && fails[0].name ? fails[0].name : null;
    const why = bl.phase === "unsafe" ? "：`unsafe`（git 中途读不到 ⇒ 不提交、不回滚，改了什么无法确认）"
      : !fails ? "：本轮没留下判据明细（读台账文件）"
        : "：" + (vv.dataOk === false && vv.codeOk !== false ? "数据侧" : vv.codeOk === false ? "代码侧" : "（分档不明）") +
          "复验未过 " + fails.length + "/" + cs.length + " 条判据，" +
          (vv.codeOk === false ? "**已回滚**" : "代码侧过门 ⇒ **没有回滚**") +
          (first ? "；最先没过「" + first + "」" : "");
    need.push("最近 " + win.length + " 轮里 " + bad.length + " 轮 `failed`/`unsafe`（最近第 " + roundLabel(bl) + " 轮" + why + "）");
  }
  /* ★ N132：`blocked`（有 blocker 而**没有可用动作**）此前**完全不进聚合面** —— 而它的退出码是 **4**、
   *   每轮汇总都写着「需要人来判断」，`--status` 却只说「需要人工确认 N 项」且条条是别的事（实测 2026-09-28
   *   第 39–42 轮连着 4 轮 blocked，聚合面一个字没提）。这里点名**最近那一轮的 blocker**（有 `issueDetail`
   *   就点名，老记录只有计数就报计数）。⚠ 同样只数**最近 10 轮**（§N58），也不改 `needsHuman` 的判据本身。 */
  const blk = win.filter(r => r.phase === "blocked");
  if (blk.length) {
    const b1 = blk[blk.length - 1];
    const bids = ((b1.issueDetail || []).filter(i => i.level === "blocker").map(i => i.id));
    const bn = bids.length ? "，blocker `" + bids.join("`/`") + "`" : (b1.unactionableBlockers ? "，blocker " + b1.unactionableBlockers + " 条" : "");
    /* ★ N143：**不许把"有动作、只是没做成"说成"没有可用动作"** —— 实测（真台账第 39/41/42 轮）`plan` 里有
     *   `agent.dossier`、`executed` 全是 `pending/agent`，而同一份 `--status` 上面那行正说着
     *   「最近 10 轮里有 **7** 个动作**一直没跑**（等开闸 / 等 agent）」⇒ 一屏两句话互相打脸，
     *   而"没有可用动作"会让 agent 判成「白名单修不了、只能人写代码」，实际是「等一个能开闸/能起 agent 的人」。
     *   判据只认**台账里已有的证据**：`plan` 非空 ⇒ 动作**存在**；`executed` 的 `status`/`wait` 说它在等谁。 */
    const pend = (b1.executed || []).filter(x => x && (x.status === "pending" || x.status === "deferred" || x.status === "skipped"));
    const wc = waitCountsOf(pend);   /* ★ N152：**按类别分开数**（旧文案把混着几种成因的 N 个全说成在等某一种） */
    /* ★ N189：**被起点状态挡下**也必须算一种成因 —— N143 只看 `plan`，而起点脏 / git 读不到时 R2 会把动作
     *   从 `plan` 里拿掉（`plan=[]` 但 `droppedByDirty`/`droppedGitUnsafe` 非空）⇒ 那几轮被说成"没有可用动作"，
     *   而**同一屏下面那行**正说着「**不是「没有可用动作」**」。实测（真台账第 40/44/48 轮）：
     *   `plan=[]` 且 `droppedByDirty` = **2/2/3** 条 ⇒ 聚合句印的是"没有可用动作"（假的）。 */
    const dDirty = (b1.droppedByDirty || []).length, dGit = (b1.droppedGitUnsafe || []).length;
    const why1 = (b1.plan || []).length
      ? "有 blocker 而**它那一轮一个动作都没做成**：" + (pend.length ? pend.length + " 个（" + wc.join(" · ") + "）" : "没有动作被执行")
      : (dDirty || dGit)
        ? "有 blocker 而**它那一轮的动作被起点状态挡下**（起点脏 " + dDirty + " 条 / git 读不到 " + dGit + " 条）—— **不是「没有可用动作」**"
        : "有 blocker 而**没有可用动作**";
    /* ★ N217：**先给窗口内的成因分档**（各自点名轮号），再讲最近那一轮的细节 —— 旧文案只有后半句，
     *   于是"最近 10 轮里有 9 轮 blocked"被读成"这 9 轮全是被起点状态挡下的"（实测只有 3 轮是）。 */
    const CAUSE_WORD = { start: "起点状态挡下", waiting: "计划里只有等待型动作（pending/deferred/skipped）", none: "真的没有可用动作", other: "其它" };
    const buckets = { start: [], waiting: [], none: [], other: [] };
    blk.forEach(r => { buckets[blockedCause(r)].push(roundLabel(r)); });
    const dist = Object.keys(buckets).filter(k => buckets[k].length)
      .map(k => CAUSE_WORD[k] + " " + buckets[k].length + " 轮（第 " + buckets[k].join("、") + "）").join("；");
    need.push("最近 " + win.length + " 轮里有 " + blk.length + " 轮 `blocked`（成因分档：" + dist + " ⇒ 不是收敛、需要人/agent）。最近第 " +
      roundLabel(b1) + " 轮" + bn + "：" + why1);
  }
  if (shapeBad) need.push("台账里有 " + shapeBad + " 轮**形状不对**（`issues`/`executed` 不是数组）⇒ 已按**最小骨架**读：那几轮的细节**不可信**" +
    ((o.ledgerTrouble || {}).shapeEvidence ? "（原件另存 " + String((o.ledgerTrouble || {}).shapeEvidence) + "）" : "（原件**没有**副本，别再动它）"));
  /* ★ N124：这一句的旧文案给的是**对成因的猜测**（「多为 §N43 之前的轮次」）—— 窗口内的轮次明明就在手上，
   *   该说的是"哪几轮"。同时说清这句只覆盖窗口：窗口外那些更老的同类轮次在 `--status` 明细行与
   *   `revertedNoEvidenceRounds`（那个字段是**全台账**口径）里，不在这里（§N58 的窗口纪律与 §N93 那张表
   *   **有意**把 `revertedNoEvidence` 排除在"载荷有、聚合面必须收"之外 ⇒ 两面口径不同是设计，不是遗漏）。 */
  if (revNoEv) need.push("最近 " + win.length + " 轮里有 " + revNoEv + " 轮 `已回滚`但**没有留证记录**（第 " +
    revNoEvR.map(roundLabel).join("、") + " 轮）⇒ 那几轮的改动**取不回**；更早的同类轮次只在 `--status` 明细与 `revertedNoEvidenceRounds`（**全台账**）里");
  if (ledBad.length) need.push("最近 " + win.length + " 轮里 " + ledBad.length + " 轮**台账没写成**");
  if (briefBad.length) need.push("最近 " + win.length + " 轮里 " + briefBad.length + " 轮**证据包没写成**（那一轮的诊断证据丢了，不可重生成）");
  if (usable.length) need.push(usable.length + " 轮**回滚前留了证**（" +
    (Array.isArray(o.rollback) ? "`loop_botched/` 里**都在**，核对后可自己删" : "台账记着路径，本轮**没读盘核对**") + "）");
  if (lost) need.push(lost + " 轮**回滚留证不可用**（" +
    [writeFail.length ? writeFail.length + " 轮当时就写失败" : "", gone.length ? gone.length + " 轮文件已不在" : ""].filter(Boolean).join("、") +
    "）⇒ 那些轮次的改动**取不回**、需人来看（别当 `loop_botched/` 里还有）");
  /* ★ N77：说清**规模**：几份文件 + **里面停着几轮**（= 台账因此缺几轮）+ 有没有读不出来的。 */
  /* ★ N90：**证据包缺失**也要成条 —— 那是那些轮**唯一、不可重生成**的诊断证据（§N65 只说在载荷与明细里，
   *   聚合面没收 ⇒ 只读 `needsHuman` 的 agent 会把"证据没了"读成"没人需要看"）。由调用方给（要读盘）。 */
  if ((o.briefsMissing || []).length) need.push((o.briefsMissing).length + " 轮**证据包已不在**（第 " +
    o.briefsMissing.join("、") + " 轮）⇒ 那是那些轮**唯一**、**不可重生成**的诊断证据，核对数据根是否搬过家 / 被显式清理过");
  if (o.conflictCount) need.push(o.conflictCount + " 份**并发留证**（`.conflict-*`" +
    (o.conflictRounds ? "，共 " + o.conflictRounds + " 轮没进台账 ⇒ **台账不完整**、缺这 " + o.conflictRounds + " 轮" : "") +
    (o.conflictCollisions ? "；其中 " + o.conflictCollisions + " 个轮号**与台账撞号**（并回前必须先编号）" : "") +
    (o.conflictUnreadable ? "；其中 " + o.conflictUnreadable + " 份**读不出来**" : "") + "）");
  /* ★ N159：**计数单位**必须说对 —— `waits`/`clockWaits` 是**逐轮条目**（同一条 blocker 每一轮都留一条等待），
   *   而旧文案写成「N 个**动作**」⇒ 真台账实测：句子说「7 个动作一直没跑 / 另有 20 个在等收盘」，
   *   **去重后其实各只有 1 个**（`agent.dossier` / `data.chain-step`）—— 放大 7× 与 20×。
   *   读这句话的人（或照它写 runbook 的人）会去找一堆根本不存在的"卡住的动作"，也会低估"其实只有一个
   *   blocker 在反复出现"这个真正有用的结论。⇒ 两个数都说，并点名去重后的动作。 */
  const uniqActions = (a) => Array.from(new Set((a || []).map(x => x.action)));
  const accNames = (u) => u.length ? "—— 去重后只有 " + u.length + " 个动作：" + u.slice(0, 3).join("、") + (u.length > 3 ? " 等" : "") : "";
  /* ★ N280：**"1 个动作" ≠ "1 件事"** —— `agent.dossier` 的同一动作可以带不同 `topic`（实测真台账同一轮三个），
   *   按 `action` 去重会把它们并成"1 个动作"，读的人以为只有一件事要办。这里在**不动** N159 那句话的前提下
   *   追加一句身份账（`动作[步骤|主题]`），只在身份数 > 动作数时出现（不许变成噪声）。 */
  const identOf = (x) => (x.action || "") + require("./loop_brief.js").actTag({ args: { topic: x.topic, step: x.step } });   /* ★ N282：身份渲染器改用**唯一实现**（`loop_brief.actTag`；此前这里自己拼一份） */
  const identNames = (a) => { const u = Array.from(new Set((a || []).map(identOf))); return u.length > uniqActions(a).length
    ? "（⚠ **按「动作[步骤|主题]」算是 " + u.length + " 件**：" + u.slice(0, 3).map(s => "`" + s + "`").join("、") + (u.length > 3 ? " 等" : "") + "）" : ""; };
  if (waits.length) need.push("最近 " + win.length + " 轮里有 " + waits.length + " 个**动作·轮次**条目一直没跑（等开闸 / 等 agent）" + accNames(uniqActions(waits)) + identNames(waits) +
    (clockWaits.length ? "；另有 " + clockWaits.length + " 个条目只是在等步骤守卫放行（如未到收盘）" + accNames(uniqActions(clockWaits)) + identNames(clockWaits) +
      (stuckW.length ? "；⚠ 但其中 " + stuckW.map(s => s.kind).join("、") + " **等不出来**（见下一条）—— 不许读成「不用你管」" : "；那类会自己好、**不用你管**") : ""));
  /* ★ N237：**"会自己好"是个假设，不是事实** —— 同一件「动作 + 步骤」被 clock 挡下 ≥2 轮、跨 ≥12 小时、
   *   期间**一次都没跑成**、且**最近一轮仍在等** ⇒ 这条自愈**不会自己发生**：环路不是定时器，没人在这段时间
   *   跑它就一直等下去。实测来源见 `clockStuckFacts()` 的注释。⚠ 它**进 `attention`**（与 N105 那句"只有时钟等待
   *   ⇒ 不报警"不冲突：N105 要防的是"每天盘前一条假警报"，而这一条有轮数/时长/最近一轮三个条件，
   *   真在窗口里跑成一次就立刻消失）。 */
  if (stuckW.length) need.push(stuckW.map(s => s.kind).join("、") + " **等不出来**：" + stuckW.map(s =>
    "最近 " + s.rounds.length + " 轮（第 " + s.rounds.join("、") + " 轮，跨 " + s.hours + " 小时）**每一轮**都没轮上它、期间**一次都没跑成**").join("；") +
    " ⇒ **环路不是定时器**：没人在这段时间跑它就一直等下去（台账记的原因照抄：「" + stuckW[0].detail.slice(0, 60) + "」）⇒ " +
    "去它自己的窗口内（如收盘后）**真跑一轮**，否则这条自愈永远不会生效");
  /* ★ N160：**计划里有白名单外的动作**也要成条 —— 它是"动作表漂了"（`loop_act.ACTIONS` 与规则表不一致），
   *   那些动作**永远执行不了**（`loop_act` 在 `a.run` 之前拒执行 ⇒ 记 `skipped`）。`loop_phase` 已把
   *   "一个动作都没做成"那种情形记成 `failed`（于是进上面那条），但**部分成功**的那些轮次此前**一个字都没有**
   *   （记录里的 `unknownActions` 全仓没有读者）。⚠ 只数最近 `windowSize` 轮（§N58），且如实点名是哪几个 id。 */
  const unkRounds = win.filter(r => (r.unknownActions || []).length);
  if (unkRounds.length) need.push("最近 " + win.length + " 轮里有 " + unkRounds.length + " 轮的**计划含白名单外的动作**（第 " +
    unkRounds.map(roundLabel).join("、") + " 轮：" + Array.from(new Set(unkRounds.reduce((a, r) => a.concat(r.unknownActions || []), []))).join("、") +
    "）⇒ 那些动作**只会被拒执行**：这是**动作表漂了**（`loop_act.ACTIONS` 与规则表不一致）—— 修表，不是「没有可用动作」");
  /* ★ N161：**起点状态把代码/agent 动作挡下**（R2）也要成条 —— 只在**最近一轮也被挡下**时（`latest`），
   *   否则"以前脏过、现在干净了"会变成永久报警（§N58）。由调用方给（`startBlockedFacts` 是唯一实现）。 */
  const sb = o.startBlocked;
  if (sb && sb.latest) need.push("最近 " + win.length + " 轮里有 " + sb.rounds.length + " 轮的**代码/agent 动作被起点状态挡下**（第 " +
    sb.rounds.join("、") + " 轮；**起点脏** " + sb.dirtyOnly.length + " 轮 · **git 读不到** " + sb.gitOnly.length + " 轮" +
    (sb.both.length ? " · **两列都有** " + sb.both.length + " 轮（第 " + sb.both.join("、") + " 轮 —— N157 之前两列一起推 ⇒ **判不了**是哪种，以 `droppedByDirty` 为准）" : "") +
    "），**含最近一轮** ⇒ 环路这些轮一次代码活都没做：先提交/清理工作区（或修好 git）再跑 —— **不是「没有可用动作」**" +
    "（N147 的逐轮警告、N154 的「半成品」告警说的是同一件事）");
  /* ★ N239：**「自动修复无效」要有证据**（N171 管"从来就没有候选动作"，这里管"有候选动作但一次都没跑"）——
   *   实测真台账第 47–49 轮：`flow.carried` 的候选动作只有 `agent.dossier`（等 agent），窗口里全是 `pending`
   *   ⇒ 旧文案说「自动修复已证明无效」是**假的**（一次都没跑过）。`attempted === null`（判不了）照旧并入前一类。 */
  const repS = (o.repeats || []), repTry = repS.filter(x => x.attempted !== false), repNo = repS.filter(x => x.attempted === false);
  if (repTry.length) need.push(repTry.length + " 项**连续 ≥3 轮未消**（自动修复已证明无效）");
  if (repNo.length) need.push(repNo.length + " 项**连续 ≥3 轮未消，但从来没跑过自动修复**（" + repNo.map(x => x.id).join("、") +
    "：候选动作全是 agent/人工类、或一直被闸门挡着 ⇒ **不是「无效」，是「没跑」**—— 配 `--agent-cmd`，或自己动手 / 给开闸）");
  return need;
}

/** ★ N156：**计划账**（"最近一轮本来能做多少、被谁挡下"）—— **唯一实现**（`--status` 人看面与 `--status --json`
 *  两个视图都问它，所以两面**不可能**各说一套数）。
 *  ⚠ 缺失**不许当 0**：`planAll`/`droppedByFocus`/`droppedBySkip` 是 N148/N149/N151 才进记录的 ⇒ 老台账/老轮次
 *    **就是没有**这些字段 ⇒ 一格一格给 `null`（不是 0），并用 `fieldFrom` 说清"`planAll` 自第几轮起才有"。
 *  ⚠ **不保证** `planAll === planned + 五类之和`：`droppedByFocus`/`droppedBySkip` 是"换一组参数把 `plan()`
 *    再算一遍取差集"（见 `loop_plan_facts.js`），`--focus` 与 `--skip` 同时生效时被两者同时挡下的动作
 *    **两边都不算** ⇒ 下游别拿这几个数相加去凑账（人看面那一行也这么写着）。
 *  ⚠ 只讲**最近一轮**（与载荷里的 `lastRound` 是同一轮）；`recorded:false` = 那一轮没记这三件新事。 */
function planAccount(led) {
  const rounds = (led && led.rounds) || [], r = rounds[rounds.length - 1] || null;
  const cnt = (v) => (Array.isArray(v) ? v.length : null), ff = (led && led.fieldFrom) || {};
  return {
    recorded: !!(r && (typeof r.planAll === "number" || Array.isArray(r.droppedByFocus) || Array.isArray(r.droppedBySkip))),
    fieldFrom: ff.planAll == null ? null : ff.planAll,
    planAll: r && typeof r.planAll === "number" ? r.planAll : null,
    planned: r ? cnt(r.plan) : null,
    droppedByFocus: r ? cnt(r.droppedByFocus) : null, droppedBySkip: r ? cnt(r.droppedBySkip) : null,
    droppedByDirty: r ? cnt(r.droppedByDirty) : null, droppedGitUnsafe: r ? cnt(r.droppedGitUnsafe) : null,
    droppedFreshHealth: r ? cnt(r.droppedFreshHealth) : null
  };
}

module.exports = { LEDGER_NAME, LEDGER_CAP, ledgerPath, loadLedger, saveLedger, mergeRounds, nextRound, attentionItems, waitItems, clockStuckFacts, planAccount, startBlockedFacts, roundLabel, briefFacts, rootEvidenceFacts, rootMismatch, rootDirFacts, staleTradingItem, calBoundary };
