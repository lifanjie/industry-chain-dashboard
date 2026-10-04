#!/usr/bin/env node
/* =============================================================================
 * scripts/check_deploy_state.js — **"跑着的那份服务是不是当前代码"的唯一实现**
 *
 * 为什么有它（2026-10-04 实测踩到）：服务进程 `require` 的是**启动那一刻**的代码；
 *   之后改了源码，**进程里还是旧的**，而界面上一切正常 —— 你看到的"修复生效了"是假的。
 *   实测：PID 9772 起于 2026-10-03 16:19；此后 20 个**服务端闭包内**的源码文件被改过
 *   （`server.js` / `snapshot_core` / `tz` / `day_key` / 三个 `*_archive` …），
 *   其中两条健康判据（`character.gen` / `snapshot.pool`）在**运行中的服务里是死的**。
 *   ⚠ 环路 `--dry` 能报"服务旧代码"，但它要配好健康凭据；这里给一条**零依赖、随时可跑**的判据。
 *
 * 两个口径（都只读，不碰任何文件）：
 *   ① **服务端落后**：`<数据根>/server_started.json` 的 `at` 之后的**闭包内**源码文件数。
 *      ⚠ 必须用**闭包口径**（`tools/pack_deploy.js` 的后端依赖闭包 = 部署包的后端面）：
 *      按目录扫会把 CLI 抓取脚本也算进来，而它们**不影响运行中的服务**（实测 22 vs 20）。
 *   ② **双身份模块**：既被服务端 `require`、又作为静态资源发给浏览器的模块（`STATIC_ALLOW`）——
 *      两者天然可能不同版本（服务端持启动那份、浏览器按请求读盘）。实测今天这几个**同版本**，
 *      但这是**风险面**：改完忘了重启就是"浏览器新 / 服务端旧"的静默偏斜。
 *
 * 用法：node scripts/check_deploy_state.js [--json] [--strict]
 *   ⚠ 默认**退出码 0**（只是观测）；`--strict` 时"服务端落后"退 1，便于接进自动化。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const KNOWN = ["--json", "--strict", "--help", "-h"];
const g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN,
  "用法：node scripts/check_deploy_state.js [--json] [--strict]");
if (g.exit !== null) process.exit(g.exit);

const DATA = require("../data_root.js").DATA;

/* ① 服务启动时刻（拿不到 ⇒ 不判，同 N73 的纪律） */
function startedAt() {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(DATA, "server_started.json"), "utf8"));
    const t = Date.parse(j && j.at);
    return isFinite(t) ? { at: t, pid: j.pid, port: j.port } : null;
  } catch (e) { return null; }
}

/* ② 后端依赖闭包 —— **唯一实现是打包器**（`tools/pack_deploy.js` 的 `BACKEND`）。
 *   ⚠ 2026-10-04 实测纠正：我先自己写了个"手工走 require 图"的版本，得 **75 个 / 比服务新 15 个**；
 *   而打包器口径是 **108 个 / 20 个**（`audit().need` 又是 85/14）—— 三个口径都不一样，
 *   手工那份**小 33 个还多报 1 个**（`require` 图追不到打包器的动态解析）。⇒ 只认打包器，
 *   再抄一份就是本仓一直防的"同一语义多份实现"。 */
function backendClosure() {
  const PD = require("../tools/pack_deploy.js");
  return new Set((PD.BACKEND || []).map(f => String(f).replace(/\\/g, "/")));
}

/* ③ 浏览器静态面（STATIC_ALLOW 的扁平名） */
function staticAllow() {
  const srv = fs.readFileSync(path.join(ROOT, "server.js"), "utf8");
  const i = srv.indexOf("STATIC_ALLOW = new Set([");
  if (i < 0) return new Set();
  return new Set([...srv.slice(i, srv.indexOf("]);", i)).matchAll(/"([^"]+\.js)"/g)].map(m => m[1]));
}

function inspect() {
  const s = startedAt();
  const closure = backendClosure();
  const allow = staticAllow();
  const newer = [];
  closure.forEach(rel => {
    if (rel === "server.js" || rel.startsWith("src/")) {
      try { if (fs.statSync(path.join(ROOT, rel)).mtimeMs > s.at) newer.push(rel); } catch (e) { }
    }
  });
  /* 双身份：**决定性判据** = 同时在「后端闭包」与「STATIC_ALLOW」里，**且自己往全局挂名字**
   *   （`window.X =` / `global.X =`）—— 服务端 `require` 拿 exports、浏览器当经典脚本用。
   *   ⚠ 只看"在 STATIC_ALLOW 里 && 被 require"会误判（`presets.js` / `daily_bars.js` 这些**生成的数据文件**
   *   也在 STATIC_ALLOW 里）：那样会数出 6 个，而真双身份实测只有 2 个（`futures_core` / `history_core`）。 */
  const DUAL_DIRS = ["src/core/", "src/shared/", "src/fetch/", "public/js/"];
  const dual = [];
  allow.forEach(name => {
    const rel = DUAL_DIRS.map(d => d + name)
      .find(p => { try { return fs.statSync(path.join(ROOT, p)).isFile(); } catch (e) { return false; } });
    if (!rel || !closure.has(rel)) return;
    let txt; try { txt = fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch (e) { return; }
    if (!/(?:window|global|globalThis)\.[A-Za-z_$][\w$]*\s*=/.test(txt)) return;   /* 不挂全局 ⇒ 不是双身份 */
    let stale = false;
    try { stale = fs.statSync(path.join(ROOT, rel)).mtimeMs > s.at; } catch (e) { }
    dual.push({ module: name, file: rel, stale: stale });
  });
  return { started: s, closureSize: closure.size, newer: newer.sort(), dual: dual };
}

const r = inspect();
if (process.argv.indexOf("--json") >= 0) {
  console.log(JSON.stringify({ startedAt: r.started && new Date(r.started.at).toISOString(), pid: r.started && r.started.pid,
    closureSize: r.closureSize, staleCount: r.newer.length, stale: r.newer,
    dualIdentity: r.dual.map(d => d.module), dualStale: r.dual.filter(d => d.stale).map(d => d.module) }, null, 2));
} else if (!r.started) {
  console.log("部署状态：判不了 —— 读不到 `<数据根>/server_started.json`（服务没起过？）⇒ 不判（同 N73）");
} else {
  console.log("部署状态（读 `<数据根>/server_started.json`，只读）");
  console.log("  服务 PID " + (r.started.pid == null ? "?" : r.started.pid) + " · 启动于 " + new Date(r.started.at).toISOString());
  console.log("  后端依赖闭包 " + r.closureSize + " 个文件");
  if (!r.newer.length) {
    console.log("  ✓ 服务端**没有落后**：闭包内没有比它新的源码文件");
  } else {
    console.log("  ⚠ 服务端**落后**：" + r.newer.length + " 个闭包内源码比它新 ⇒ 改完**必须重启**才生效（静态数据不用）");
    r.newer.slice(0, 12).forEach(f => console.log("      · " + f));
    if (r.newer.length > 12) console.log("      … 另有 " + (r.newer.length - 12) + " 个（--json 看全）");
  }
  const dstale = r.dual.filter(d => d.stale);
  console.log("  双身份模块（服务端 require + 浏览器静态加载）" + r.dual.length + " 个" +
    (dstale.length ? "：⚠ **" + dstale.length + " 个版本偏斜**（浏览器新 / 服务端旧）：" + dstale.map(d => d.module).join(", ")
      : "：✓ 都同版本（风险面，改完忘了重启就会偏）"));
  if (process.argv.indexOf("--strict") >= 0 && r.newer.length) {
    console.log("  （--strict：服务端落后 ⇒ 退 1）");
    process.exit(1);
  }
}
module.exports = { inspect: inspect, backendClosure: backendClosure };
