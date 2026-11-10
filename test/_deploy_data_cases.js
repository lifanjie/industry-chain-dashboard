/* =============================================================================
 * test/_deploy_data_cases.js — 「本地数据整包发布」的离线用例（被 test_dashboard 调用）
 *
 * 为什么拆成 helper 而不是直接加进 test_dashboard.js：
 *   `scripts/lint.js` 的文件长度棘轮是**只许拆分、不许加长**（test_dashboard 已贴基线，
 *   容差 5 行）。把这 50+ 行放这里，test_dashboard 只多一行 require，两边的机器门都不破。
 *
 * 这里只用**临时夹具 + 纯函数**，不读真实 data/ ⇒ test_data_state_counts 的三态项数一致。
 * 新文件不在 lint 基线里；它没有自己的 CLI/断言套件入口，所以不进 assert_counts。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

module.exports = function deployDataCases(ctx) {
  const chk = ctx.chk, section = ctx.section, DIR = ctx.DIR;
  const DT = require(path.join(DIR, "tools", "deploy_data.js"));
  const DJ = require(path.join(DIR, "scripts", "deploy.js"));
  section("8e3. 本地数据整包发布（deploy_data / deploy.js）");
  const tmp = fs.mkdtempSync(path.join(require("os").tmpdir(), "dsh-deploydata-"));
  const w = (rel, txt) => { fs.mkdirSync(path.dirname(path.join(tmp, rel)), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), txt); };
  try {
    w("picks_data.js", "/* ... 日线截至 2026-11-09 ... */\n");
    w("picks_log.json", JSON.stringify({ days: [{ date: "20261109" }] }));
    w("history/20261109.json", "{}");
    w("lhb/hist/20261109.json", "{}");
    w("cross_us/20261104.json", "{}");
    w("cross_us/19770103.json", "{}");
    w("sector_klines/20260101.json", "{}");
    w("logs/x.log", "x");
    w("users.json", "{}");
    w("memo.json", "{}");
    w("ai_news.json", "{}");
    w("market_latest.json", "{}");
    const names = DT.list(tmp).map(x => x.rel);
    chk("deploy_data：随包业务数据（picks/history/lhb/cross_us 近 1000 天）",
      names.includes("picks_data.js") && names.includes("history/20261109.json") && names.includes("lhb/hist/20261109.json") && names.includes("cross_us/20261104.json"));
    chk("deploy_data：不带用户态/运行期/研究目录（users/memo/ai_news/logs/sector_klines）",
      !names.includes("users.json") && !names.includes("memo.json") && !names.includes("ai_news.json") &&
      !names.some(n => n.startsWith("logs/")) && !names.some(n => n.startsWith("sector_klines/")));
    chk("deploy_data：cross_us 只带最近 1000 天（1977 那份不带）", !names.includes("cross_us/19770103.json"));
    chk("deploy_data：restoreSeed 含 memo/ai_news/market_latest（恢复专用，不进 zip）",
      DT.restoreSeed(tmp).some(x => x.rel === "memo.json") && DT.restoreSeed(tmp).some(x => x.rel === "ai_news.json") &&
      DT.restoreSeed(tmp).some(x => x.rel === "market_latest.json"));
    const da = DT.audit(tmp);
    chk("deploy_data：自检无清单冲突（未分类只出 note）", da.problems.length === 0, da.problems.join("；"));
    const bad = DT.compareFreshness({ barsLast: "2026-11-09", picksBars: "2026-11-06", picksLogLast: "20261109", marketDate: "2026-11-09" });
    const good = DT.compareFreshness({ barsLast: "2026-11-09", picksBars: "2026-11-09", picksLogLast: "20261109", marketDate: "2026-11-09" });
    chk("deploy_data：陈旧 picks（头部 11-06 / 日线 11-09）必须判失败并点名 npm run picks",
      !bad.ok && bad.problems.some(p => /picks_data/.test(p)) && bad.fix === "npm run picks");
    chk("deploy_data：日线 / picks 头部 / 连榜三项同日即通过（快照同日也行）", good.ok && good.problems.length === 0);
    const intraday = DT.compareFreshness({ barsLast: "2026-11-09", picksBars: "2026-11-09", picksLogLast: "20261109", marketDate: "2026-11-10" });
    const staleMkt = DT.compareFreshness({ barsLast: "2026-11-09", picksBars: "2026-11-09", picksLogLast: "20261109", marketDate: "2026-11-08" });
    chk("★ 2026-11-10：快照比日线**新**（盘中）必须通过，并把「不进包」记成 note —— 旧判据要求同日，09:30–15:05 任何发布都会被挡（实测 11-10 11:57 命中）",
      intraday.ok && intraday.problems.length === 0 && intraday.notes.some(n => /盘中/.test(n)), JSON.stringify(intraday));
    chk("★ 负向：快照比日线**旧**仍必须判失败（只把方向改对，没有放宽成「不同日都行」）",
      !staleMkt.ok && staleMkt.problems.some(p => /market_latest/.test(p)));
    const p = DJ.parseArgs(["--code-only", "--restore"]);
    chk("deploy：--code-only 与 --restore 互斥（参数冲突）", p.errors.length === 1);
    const df = DJ.dirtyFindings(" M docs/结构体检报告.md\n M server.js\n");
    chk("deploy：工作区脏检查只放行生成报告 docs/结构体检报告.md，其它文件仍阻塞",
      df.report.length === 1 && df.blocking.length === 1 && /server\.js/.test(df.blocking[0]));
    chk("deploy：with-data 解压不含 -x 'data/*'，code-only 含",
      !/-x 'data\/\*'/.test(DJ.remoteScript("prepare", { mode: "with-data" })) &&
      /-x 'data\/\*'/.test(DJ.remoteScript("prepare", { mode: "code-only" })));
    const pdSrc = fs.readFileSync(path.join(DIR, "tools", "pack_deploy.js"), "utf8");
    const toolsBlock = (pdSrc.match(/const TOOLS = \[([\s\S]*?)\];/) || [])[1] || "";
    chk("pack_deploy：deploy_data.js 随包（服务器 --check 能 require 它）", /"tools\/deploy_data\.js"/.test(toolsBlock));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
};
