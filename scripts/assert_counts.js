#!/usr/bin/env node
/* =============================================================================
 * assert_counts.js — **运行期**断言数棘轮（补静态棘轮看不见的那一半）
 *
 * 为什么需要它（静态棘轮的盲区）：
 *   `constraints.js` 的"断言站点棘轮"数的是**源码里的 `chk(` 调用次数**，它拦得住"把断言删掉"，
 *   但**拦不住"断言还在、运行期不跑"**：
 *     · `if (false) chk(...)` / 条件被改成恒假；
 *     · 某节被 `return` / 提前 `process.exit(0)` 短路；
 *     · `try { … } catch { }` 把整节吞掉。
 *   这三类都是**静默变绿**，而它们恰好是"为了让门禁变绿"最容易顺手做的事。
 *   本脚本把每个套件**真跑一遍**、解析它自己打印的"实际跑了多少项"，与基线比 —— 只许不降。
 *   ★ N163：**基线偏松也要看得见** —— 只拦下降 ⇒ 基线可能长期停在远低于当前的数（实测某套件 51 而当前 95，
 *   掉一半仍然绿）；门禁模式因此多一行**提示**（收紧要人跑 `--update`，本脚本**不**自动改基线、也不判违例）。
 *
 * ⚠ 代价与取舍（实测 2026-09-26）：套件合计 **12.7s**，而 `npm run check` 本身约 15.5s
 *   ⇒ 加进来后**约 28s**（等于套件跑两遍）。换来的是"运行期空转"也被拦住，值。
 *   若嫌慢，可把 `check` 里的 9 条套件命令收成"只跑本脚本"一条（本脚本已在跑它们）——
 *   但那属于**改 `check` 的命令集合**，会被 `constraints.js` 的"门禁只许变强"守卫判为变松，
 *   需要显式带 `CONSTRAINTS_ALLOW_GATE_WEAKEN=1`；这个取舍留给人工决定，本轮不动。
 *
 * ⚠ 假阳性**不是**"已排除"（2026-09-29 实测纠正，N177/N190）：套件崩（exit 1）只是**一种**形态 ——
 *   数据"少一份"、套件照旧印「✓ 全部通过」并退出 0 时项数同样会静默下降 ⇒ 整门红 ⇒ 环路 R3 **会回滚真代码**。
 *   实测（部署口径数据根，N190）：`test_cyq.js` **197→159**（只带 DATA、缺 cyq_trend/hist/长历史）、
 *   再缺 cyq_data.js 时 **197→135**，两次都是 exit 0；N177 的 `test_dashboard.js` 588→584 同源。
 *   处置落在**站点**上（N177 定的纪律）：判不了也登记（`chk(label, true, 判不了原因)`）⇒ 项数与数据在不在无关。
 *   `test_cyq.js` 三个状态（真数据/部署口径/未生成）现均为 **197**；本脚本的 `--update` 仍**拒绝记低**。
 *   ★ N279（2026-09-30）：还有**第三种**形态 —— **被测代码自己有 1/256 的概率出错**，与数据无关：
 *   `push_core` 生成 VAPID 私钥时撞上"标量最高字节为 0"（`getPrivateKey()` 会去掉那个前导零 ⇒ 31 字节），
 *   `test_dashboard.js` 那两条断言（私钥必须 32 字节）就偶发红（实测本脚本 **3 次里红 1 次**、detail 为「新键长度=[65,31]」）。
 *   ⇒ 见到随机红先看 detail 里是不是**同一个数**在 1/256 上抖，别急着怀疑数据或"AV 挡住 rename"。
 *
 * 用法：
 *   node scripts/assert_counts.js                 # 门禁模式（违例 exit 1）
 *   node scripts/assert_counts.js --update --reason="…"   # 记录基线（**拒绝记低**）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.resolve(__dirname, "..");
const BASE_FILE = path.join(__dirname, "assert_counts.json");
const rel = p => path.relative(ROOT, p).split(path.sep).join("/");

/** ★ N106：`--reason=` 取**最后一个**（后来者覆盖）。`npm run assert-counts:update -- --reason="…"` 会把用户的参数
 *  接在 npm script **自带**的那个 `--reason=` **之后** ⇒ 取第一个会让"照抄就能用"变成"照抄记下的是模板原因"。 */
const reasonOf = (args) => { const h = (args || []).filter(a => String(a).indexOf("--reason=") === 0); return (h.length ? h[h.length - 1] : "--reason=（未写原因）").slice(9); };

/** 从套件输出里解析"实际跑了多少项"（纯函数，可离线单测）。
 *  三套历史写法都要认：`✓ 39 项通过` / `✓ 全部通过（578 项）` / `✓ 通过 197 项（全部通过）`。
 *  ⚠ 取**最后一条**"含'项'且带 ✓/通过"的行 —— 摘要总在末尾，前面的分节行不能当结论。
 *  ★ N306（2026-09-30 实测）：`test_loop_cli` 会把**夹具里模拟的中文日志**原样打印出来，其中一行是
 *    `✗ 台账写入失败…（本轮结果只在内存里）` —— 它同时含"项"与"✗"，却**不是摘要**；
 *    旧实现把它当成最后一条匹配行 ⇒ 匹配不到数字 ⇒ `parseCount` 返回 null ⇒ 整门误报「解析不出项数」。
 *    ⇒ 排除"模拟日志"那一类行（`台账写入失败`/`本轮结果只在内存里`），它们永远不是套件摘要。 */
function parseCount(out) {
  const lines = String(out || "").split("\n")
    .filter(l => /项/.test(l) && /✓|通过/.test(l))
    .filter(l => !/台账写入失败|本轮结果只在内存里/.test(l));
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i];
    const m = l.match(/通过\s*(\d+)\s*项/) || l.match(/(\d+)\s*项通过/) || l.match(/全部通过（\s*(\d+)\s*项/);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

/** 套件清单 = `npm run check` 里的 `node test/*.js`（**单一真相源**，不另抄一份清单去漂移） */
function suiteListFrom(pkg) {
  return String(((pkg || {}).scripts || {}).check || "").split("&&").map(s => s.trim())
    .filter(c => /test\/[\w.]+\.js$/.test(c))
    .map(c => (c.match(/test\/[\w.]+\.js/) || [])[0]);
}

/** 纯比较（可离线单测）：base/cur 都是 { 套件: 项数 }；`badExit` = 退出码非 0 的套件名数组。
 *  ★ N101：**退出码非 0 必须算违例** —— 实测（一次性工作树里注入 "摘要行打印之后再抛错"）：
 *   被注入的套件**退出码 1、却打印出了完整摘要**（"✓ 全部通过（56 项）"）⇒ 旧实现只比"解析出来的数"
 *   ⇒ 那个数与基线**正好相等** ⇒ **门禁判绿**。而 `main()` 里 `badExit` 只在 `--update` 那一支被检查，
 *   门禁模式压根没用它 ⇒ 「套件崩了但基线数没降」这条路能整条走过去（本仓最忌讳的"静默变绿"）。
 *   ⚠ 顺序要紧：这条要排在数值比较**之前**（崩了的套件其项数不可信，先说崩了再说项数）。 */
function compareRuntime(base, cur, badExit) {
  const v = [], n = [], bad = (badExit || []).slice();
  if (!base) return { violations: ["尚未建立运行期断言数基线：跑 node scripts/assert_counts.js --update --reason=\"首次建立\""], notes: [] };
  bad.forEach(b => v.push(b + " 这次**没跑通**（退出码非 0）—— 它的项数不可信，不许当成'没下降'放过去"));
  Object.keys(base).forEach(s => {
    const now = cur[s];
    if (now == null) { v.push(s + " 这次**没解析出运行期项数**（套件崩了或摘要行改了）—— 不许静默跳过"); return; }
    if (now < base[s]) v.push(s + " 的运行期项数从 " + base[s] + " 降到 " + now + "（静态棘轮看不见的'运行期空转'）");
  });
  Object.keys(cur).forEach(s => { if (base[s] == null && cur[s] != null) n.push("新套件 " + s + " = " + cur[s] + " 项（未入基线）"); });
  /* ★ N163：**基线偏松**要看得见 —— 这条棘轮只拦"下降"，于是它可能长期停在远低于当前的数上
   *   （实测 2026-09-29：`test_loop_ledger_view.js` 基线 51 / 当前 95、`test_loop_safety.js` 51/72、
   *   `test_loop_round.js` 35/66）⇒ 那些套件**掉一半也仍然绿**，而"只许不降"表面上像在守着。
   *   收紧基线是 `--update`（**拒绝记低**、要人点头）⇒ 这里只**如实提示**，绝不判违例（否则就成了"基线没跟上是红门"）。 */
  const slackOf = (s) => cur[s] != null && base[s] != null ? cur[s] - base[s] : null;
  const slack = Object.keys(base).filter(s => slackOf(s) > Math.max(3, Math.round(base[s] * 0.1)))
    .map(s => s.replace("test/", "") + " " + base[s] + "→" + cur[s]);
  if (slack.length) n.push("⚠ " + slack.length + " 个套件的运行期项数**已明显高于基线**（棘轮偏松：那些套件掉下去也仍然绿）" +
    "—— 可跑 `npm run assert-counts:update -- --reason=\"…\"` 收紧：" + slack.slice(0, 6).join("、") + (slack.length > 6 ? " 等" : ""));
  if (!v.length) n.push("运行期项数：" + Object.keys(base).length + " 个套件全部未下降");
  return { violations: v, notes: n };
}

/** `--update` 会让这条棘轮**变松**的地方 */
function countWeakening(base, cur) {
  const out = [];
  if (!base) return out;
  Object.keys(base).forEach(s => {
    if (cur[s] == null) out.push(s + " 没能解析出项数（原 " + base[s] + "）");
    else if (cur[s] < base[s]) out.push(s + " 项数 " + base[s] + " → " + cur[s]);
  });
  return out;
}

/** ★ N39：套件**红**的时候光有一句"退出码 1"没法定位 —— 把失败证据摘出来（纯函数、可离线单测）。
 *  优先取 `✗` 断言行；一条都没有就退到末尾几行（套件崩了/自己抛错时只有栈）。
 *  ⚠ 为什么值得：`npm run check` 是循环的**唯一验证判据**，而 R3 是"门红必回滚"（按整棵树还原）——
 *  一次**假红**就会把这一轮的真代码活丢掉，而当时**看不到是哪一条断言红的**（2026-09-27 实测踩过）。 */
function failEvidence(out, code) {
  const lines = String(out || "").split("\n").map(l => l.replace(/\s+$/, "")).filter(l => l.trim());
  const fails = lines.filter(l => /^\s*✗/.test(l));
  if (fails.length) return "套件打印的失败断言：\n      " + fails.slice(0, 6).map(l => l.trim()).join("\n      ");
  return "套件**没打印 ✗ 行**（崩了/自己抛错？）⇒ 取末尾几行：\n      " + lines.slice(-4).map(l => l.trim()).join("\n      ");
}

/** ★ N191：把「本机没生成数据」与「断言被掏空」分开 —— 读这张表的人（运维/agent）必须先分清这两件事，
 *  否则会把「数据没生成」当成代码缺陷去回滚。判据只看**生成物在不在**（别去猜套件的崩法，各套件不同）。
 *  三类代表：快照 → 长历史 → 收盘链产物。纯函数（可离线单测）。 */
function dataStateProblems(dir, exists) {
  const need = ["daily_bars.js", "daily_bars_long.js", "picks_data.js"];
  const ex = exists || (f => { try { return fs.existsSync(path.join(dir, f)); } catch (e) { return true; } });
  return need.filter(f => !ex(f));
}

/* ★ N246：白名单 = 本文件里**出现过的**全部标志（宁松勿严：漏一个真标志 = 一条工作流被闸门挡死；多认一个注释里提过的字 = 无害）。 */
const KNOWN = ["--update", "--reason", "--help", "-h", "--check", "--list"];

function main() {
  const args = process.argv.slice(2);
  /* ★ N246：**入参闸门**（共享唯一实现）—— `--help` 退 0、未知标志退 2，都在"跑任何套件之前"。 */
  const g = require("../src/shared/cli_flags.js").apply(args, KNOWN, "用法：node scripts/assert_counts.js [--update --reason=…]（跑全部套件、核对运行期项数未下降）");
  if (g.exit !== null) return g.exit;
  const UPDATE = args.indexOf("--update") >= 0;
  const REASON = reasonOf(args);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const suites = suiteListFrom(pkg);
  if (!suites.length) { console.log("✗ 没能从 npm run check 里解析出任何测试套件（check 被改过？）"); return 1; }

  const cur = {}, badExit = [];
  console.log("=== 运行期断言数（逐套件真跑一遍，解析它自己打印的摘要）===");
  for (const s of suites) {
    const t0 = Date.now();
    let out = "", code = 0;
    try { out = execFileSync(process.execPath, [s], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26 }); }
    catch (e) { code = e.status == null ? 1 : e.status; out = String(e.stdout || "") + String(e.stderr || ""); }
    cur[s] = parseCount(out);
    if (code) badExit.push(s + "（退出码 " + code + "）");
    console.log("  " + (code ? "✗" : "·") + " " + s.padEnd(28) + ((Date.now() - t0) / 1000).toFixed(1).padStart(6) + "s  " +
      (cur[s] == null ? "★ 解析不出项数" : cur[s] + " 项") + (code ? "  ← 退出码 " + code : ""));
    if (code) console.log("      " + failEvidence(out, code));
  }

  const base = fs.existsSync(BASE_FILE) ? JSON.parse(fs.readFileSync(BASE_FILE, "utf8")) : null;

  if (UPDATE) {
    const weak = countWeakening(base ? base.counts : null, cur);
    if (badExit.length) { console.log("\n✗ 拒绝更新基线：有套件没跑通（" + badExit.join("、") + "）—— 先修好再记录"); return 1; }
    if (weak.length && process.env.ASSERT_COUNTS_ALLOW_WEAKEN !== "1") {
      console.log("\n✗ 拒绝更新基线：" + weak.length + " 处会让棘轮**变松**（只许不降）：");
      weak.forEach(w => console.log("    · " + w));
      console.log("  确需松绑：ASSERT_COUNTS_ALLOW_WEAKEN=1 npm run assert-counts:update -- --reason=\"…\"");
      return 1;
    }
    const next = {
      note: "scripts/assert_counts.js 的基线（每个套件的**运行期**项数；只许不降）。解释见该文件头部。",
      updatedAt: new Date().toISOString().slice(0, 19),
      reason: REASON,
      counts: cur
    };
    fs.writeFileSync(BASE_FILE, JSON.stringify(next, null, 2) + "\n", "utf8");
    console.log("\n→ 已更新 " + rel(BASE_FILE) + "（" + Object.keys(cur).length + " 个套件；原因：" + REASON + "）");
    return 0;
  }

  const cmp = compareRuntime(base ? base.counts : null, cur, badExit);
  cmp.notes.forEach(x => console.log("  · " + x));
  if (cmp.violations.length) {
    console.log("\n✗ 运行期断言数未过：" + cmp.violations.length + " 处违例");
    cmp.violations.forEach(v => console.log("  - " + v));
    /* ★ N191：先说清「哪一类没跑通」—— 数据没生成 ≠ 断言被掏空（实测全新 clone：17 处违例 / 9 个套件崩）。 */
    const miss = dataStateProblems(require(path.join(ROOT, "data_root.js")).DATA);
    if (miss.length) {
      console.log("\n⚠ 读法（N191）：本机数据根**缺生成物** [" + miss.join("、") + "] ⇒ 上面那些「没跑通／项数下降」" +
        "里**有一部分是机器没生成数据**，不是「断言被掏空」。实测（全新 clone：`git ls-files data` 只有 3 个跟踪文件、" +
        "其余 50 个是抓取/收盘链产物）：**17 处违例 / 9 个套件崩**；生成数据后同一棵树是 0 处违例。" +
        "先把数据生成（`node src/server/close_chain.js`）或照 `deploy/ci.sh` 抬头那段前提办，再读这张表。");
    }
    return 1;
  }
  console.log("✓ 运行期断言数未下降（" + Object.keys(cur).length + " 个套件；静态棘轮之外又挡了一层'运行期空转'）");
  return 0;
}

module.exports = { parseCount, suiteListFrom, compareRuntime, countWeakening, failEvidence, reasonOf, dataStateProblems };
if (require.main === module) process.exit(main());
