#!/usr/bin/env node
/* =============================================================================
 * snapshot.js — 行情快照 CLI（复用 snapshot_core.js）
 *
 * 用法：
 *   node snapshot.js              # 抓一次全库 → market_latest.json
 *   node snapshot.js --keep       # 同时保留历史存档到 history/
 *   node snapshot.js --out 路径    # 输出到自定义目录
 *   node snapshot.js --loop 5     # 每 5 分钟循环抓取（手动进程内定时）
 *   node snapshot.js --fix        # 增量补抓：只抓上次失败的标的（慢速、防限流），自动与现有快照合并
 *
 * 说明：服务器常驻场景推荐用 server.js 内置定时器（自动跟随交易时段，
 *       无需 cron / 本脚本循环），详见 snapshot_core.js startServerSnapshot()。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const core = require("./snapshot_core.js");
/* 工程化 P4：快照产物落在 data/；`--out` 仍可覆盖（默认不再取 CWD —— 那是"跟着启动目录走"的隐患） */
const DATA = require("../../data_root.js").DATA;
/* ★ N291：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**抓取之前**停住（不抓取、不写盘）。实测 2026-09-30：`node src/server/snapshot.js --help` 被静默忽略 ⇒ **真跑了一次 929 只的上游抓取**；N247/N248 扫"入口"时它因没有 `require.main` 守卫而根本不算入口 ⇒ 整批同类脚本漏在闸门之外。 */
const KNOWN = ["--keep", "--loop", "--fix", "--out", "--help", "-h"]; const _g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/snapshot.js [--keep] [--loop N] [--fix] [--out DIR]"); if (_g.exit !== null) process.exit(_g.exit);
/* ★ 2026-12-13：CLI 入口也要载入 `.env`（与 server.js / close_chain.js / history_backfill.js 同一实现）——
 *   否则本进程没有 FTSHARE_API_KEY，`snapshot_ftflow` 会把 `ftFlow.skipped` 写成「未配置 FTSHARE_API_KEY」，
 *   健康面就照着这句话报"未配置"（实测 2026-12-12 15:27 那次手工快照正是如此）。 */
try { require("../shared/env_file.js").load(require("path").join(__dirname, "../../.env")); } catch (e) {}

async function main() {
  const args = process.argv.slice(2);
  const outDir = args.indexOf("--out") >= 0 ? args[args.indexOf("--out") + 1] : null;
  const keep = args.indexOf("--keep") >= 0;
  const loopMinIdx = args.indexOf("--loop");
  const fixMode = args.indexOf("--fix") >= 0;
  const target = outDir || DATA;
  /* ★ N289：**没加 `--keep` 就只写 `market_latest.json`、不写当天存档**（服务端用的是 `keep: true`）——
   *   手工补跑（尤其"补跑收盘链之前"）漏了它，链就会拿**旧存档**算（当天截面与存档不一致）。2026-09-30 实测踩过。 */
  if (!keep) console.log("[snapshot] ⚠ 没加 --keep ⇒ 只更新 market_latest.json，**不写当天存档** history/<date>.json（服务端用的是 keep: true）⇒ 要补跑收盘链请先 `node src/server/snapshot.js --keep`");

  console.log("[snapshot] 标的读取…");
  const codes = core.loadCodes();
  console.log("[snapshot] 共 " + codes.length + " 只" + (fixMode ? "，增量补抓模式" : "，开始抓取（东财 ulist）…"));

  // --fix：只抓上次失败/缺失的标的
  if (fixMode) {
    const latestPath = path.join(target, "market_latest.json");
    let have = {};
    try { have = JSON.parse(fs.readFileSync(latestPath, "utf8")).stocks || {}; } catch (e) {}
    let need = [];
    const failFile = path.join(target, "snapshot_fail.txt");
    if (fs.existsSync(failFile)) {
      need = fs.readFileSync(failFile, "utf8").trim().split("\n").map(s => s.trim()).filter(Boolean);
    } else {
      need = codes.map(x => x.code).filter(c => !have[c]);
    }
    need = need.filter((c, i) => need.indexOf(c) === i);
    console.log("[snapshot] 现有 " + Object.keys(have).length + " 只，待补抓 " + need.length + " 只（慢速模式，约 " + Math.ceil(need.length / 20 * 1.5) + " 秒）");
    if (!need.length) { console.log("[snapshot] 无需补抓"); return; }
    const snap = await core.fetchAll({ codes: need, slow: true });
    console.log("[snapshot] 补抓成功 " + snap.count + " 只，剩余失败 " + snap.failed.length + " 只");
    const r = core.saveResult(snap, target, keep, { incremental: true });
    console.log("[snapshot] " + (r.saved ? "已写入（合并后共 " + r.count + " 只，其中沿用旧数据 " + r.merged + " 只）→ " + r.path : "⚠️ 写入被保护：" + r.reason));
    return;
  }

  if (loopMinIdx >= 0) {
    const intervalMin = parseInt(args[loopMinIdx + 1] || "5", 10);
    console.log("[snapshot] --loop 模式：每 " + intervalMin + " 分钟循环一次（Ctrl+C 停止）");
    const tick = async () => {
      try {
        const snap = await core.fetchAll();
        const r = core.saveResult(snap, outDir || DATA, keep);
        if (r.saved) {
          console.log("[" + new Date().toLocaleTimeString() + "] 已保存 " + snap.count + " 只 → " + r.path +
            (snap.failed && snap.failed.length ? "（失败 " + snap.failed.length + "）" : ""));
        } else {
          console.log("[" + new Date().toLocaleTimeString() + "] ⚠️ 抓取失败(0只)，已保留上次有效快照 → " + r.path +
            (snap.diag && snap.diag.lastErrors.length ? " | " + snap.diag.lastErrors.slice(0, 2).join("; ") : ""));
        }
      } catch (e) { console.error("[snapshot] 异常:", e.message); }
    };
    await tick();
    setInterval(tick, intervalMin * 60 * 1000);
  } else {
    const snap = await core.fetchAll();
    const r = core.saveResult(snap, outDir || DATA, keep);
    if (r.saved) {
      console.log("[snapshot] 完成：" + snap.count + " 只 → " + r.path +
        (snap.failed && snap.failed.length ? "（失败 " + snap.failed.length + " 只，见 snapshot_fail.txt）" : ""));
    } else {
      console.log("[snapshot] ⚠️ 抓取全部失败(0只)，已保留上次有效快照 → " + r.path);
      if (snap.diag && snap.diag.lastErrors.length) console.log("[snapshot] 错误样例:", snap.diag.lastErrors.join(" | "));
    }
  }
}
main().catch(e => { console.error("[snapshot] 异常:", e); process.exit(1); });
