#!/usr/bin/env node
/* =============================================================================
 * academic_long_bars_fetch.js — 收盘链步骤：用 academic-research 8787 的日K重写 640 根长历史底座
 *
 * 背景（2026-12-20 第 56 轮用户确认的方案 (a)，详见 academic-research/docs/academic-long-bars-switch-plan.md）：
 *   - 现 `bars_fetch.js` 每天收盘后同时写短 `daily_bars.js`（61 收盘/21 量，浏览器用）与长
 *     `daily_bars_long.js`（640 根 + DATES_LONG，服务端用）；
 *   - 本步骤排在 `bars` 之后、`index/cyq` 之前（不挂 par ⇒ 串行）：bars_fetch 照旧写两个文件，
 *     本步骤随后用本次取到的 rows 推导日历（`--dates-from rows`，与 bars_fetch 同规则：并集/覆盖 ≥50%/
 *     最后 640 个，不足 640 报错不写）**重写 daily_bars_long.js**；
 *   - `cyq_fetch.js` 的 `loadDailyCalendar()` 用 `freshRequire(daily_bars_long.js)` 读 `DATES_LONG` 并按它
 *     对齐 `cyq_bars_long.js`；picks/backtest 共用同一 dayIdx ⇒ 必须在本步之后才跑（表里的顺序即约束）。
 *
 * 取数：`tools/academic_long_bars_build.js`（已加入 D:\dsh，28 项离线测试）
 *   - 走 8787 `GET /api/v1/realtime/kline?code=…&period=day&count=640`（AKShare 腾讯前复权 qfq）；
 *   - 位置对齐口径、688/689 的 v ×100 为“股”、其余为“手”—— 全量 verify 与切换前底座逐位全等
 *     （2628/2628，identical diff=0，2026-12-20 第 56 轮）；
 *   - 工具**拒绝直写生产文件**：本模块让它写到缓存目录的 `candidate/daily_bars_long.candidate.js`
 *     （缓存根默认 `<os.tmpdir()>/dsh-academic-long-bars`，`ACADEMIC_LONG_CACHE_DIR` 可覆盖——**不在工作树里**，见 pathsOf 注释），
 *     校验（meta.calendarN=640 / datesFrom=rows / codes 与 got 一致，只解析「候选写入」行）后才原子 rename 覆盖 `<DATA>/daily_bars_long.js`。
 *
 * 守卫与失败语义：
 *   - 只本地 ≥15:05 运行（同 bars_fetch；`opts.force` 按掉，如手动补跑 / `close_chain --refetch`）；
 *   - 幂等：成功后在 `<DATA>/academic_long_bars/last_build.json` 记下当天 + 目标文件 size/mtimeMs；
 *     当天再次调用且目标文件未被别人覆盖（size/mtime 一致）⇒ skipped（当天已生成）；
 *     若目标文件被 bars_fetch 重写（mtime/size 变了）⇒ 会重建（rows 当天缓存仍在，很快）；
 *   - rows 缓存按天隔离：`<缓存根>/rows/<YYYYMMDD>/`（同一天内重试可续传；不拿昨天的 rows 冒充今天）；
 *     成功后清理更早的 rows 日期目录（本模块自己的临时缓存，控制磁盘增长）；
 *   - 构建失败（exit≠0 / 有失败码且未写候选 / 日历不足 640 / 校验不过）⇒ **不覆盖生产文件**，返回 `{error}`；
 *     此时 bars_fetch 写出的旧口径 long 保留（降级为“今天仍是 bars_fetch 口径”），由 close_chain 记录失败并重试；
 *   - 子进程用异步 spawn（不能在服务进程里 spawnSync：close_chain 可能由服务端定时器在进程内触发，同步阻塞会冻住服务）；
 *   - 环境：ACADEMIC_API_BASE（默认 http://127.0.0.1:8787）、ACADEMIC_API_KEY 或 ACADEMIC_API_KEY_FILE
 *     （由工具读取，只做请求头；本模块不打印、不落盘 Key）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const DATA = require("../../data_root.js").DATA;

const TOOL = path.join(__dirname, "..", "..", "tools", "academic_long_bars_build.js");
const TARGET_NAME = "daily_bars_long.js";
const LONG_N = 640;
const CLOSE_MIN = 15 * 60 + 5;    /* 本地 ≥15:05（同 bars_fetch 的收盘判断） */

function pad2(n) { return String(n).padStart(2, "0"); }
function dayTag(d) { return d.getFullYear() + pad2(d.getMonth() + 1) + pad2(d.getDate()); }
function isoLocal(d) {
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? "+" : "-";
  return d.getFullYear() + "-" + pad2(d.getMonth() + 1) + "-" + pad2(d.getDate()) + "T" + pad2(d.getHours()) + ":" + pad2(d.getMinutes()) + ":" + pad2(d.getSeconds()) + sign + pad2(Math.floor(Math.abs(off) / 60)) + ":" + pad2(Math.abs(off) % 60);
}
/* ★ 2026-12-20 第 59 轮：rows 缓存（逐只 6xx 行 JSON × 2628 只）与 48MB 候选**不放在工作树里**——
 *   否则 D:\dsh 的 ws_size（工作树文件数/体积）每天被撑大几百 MB，`scripts/lint.js` 的「文档数字/ws-size」
 *   （AGENTS.md 实测值 ±2MB/±12 文件）与 acceptance 会天天变红。改为放 OS 临时目录（可重生成缓存）：
 *   `<os.tmpdir()>/dsh-academic-long-bars/{rows/<YYYYMMDD>, candidate}/`；可用环境变量 ACADEMIC_LONG_CACHE_DIR 覆盖。
 *   工作树里只留一个很小的标记 `<DATA>/academic_long_bars/last_build.json`（<1KB）。 */
function cacheRootOf() { return process.env.ACADEMIC_LONG_CACHE_DIR || path.join(os.tmpdir(), "dsh-academic-long-bars"); }
function pathsOf(d, day, cacheRoot) {
  const root = cacheRoot || cacheRootOf();
  const candDir = path.join(root, "candidate");
  return {
    root: root,
    rowsRoot: path.join(root, "rows"),
    rowsDir: path.join(root, "rows", day),
    candDir: candDir,
    cand: path.join(candDir, "daily_bars_long.candidate.js"),
    marker: path.join(d, "academic_long_bars", "last_build.json"),
    target: path.join(d, TARGET_NAME)
  };
}
function readJson(file) { try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch (e) { return null; } }
function atomicWrite(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + ".tmp-" + process.pid + "-" + Date.now();
  fs.writeFileSync(tmp, text, "utf8");
  fs.renameSync(tmp, file);
}
function tail(s, n) { s = String(s || ""); return s.length > n ? s.slice(-n) : s; }

/* 默认构建器执行：异步 spawn；stdout 逐行回调（只回传进度/结果类行，避免把 JSON 噪声灌进链日志）。 */
function spawnBuilder(tool, args, opts) {
  const o = opts || {};
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(process.execPath, [tool].concat(args), {
        cwd: path.dirname(path.dirname(tool)),
        env: o.env || process.env,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
    } catch (e) { return resolve({ code: -1, stdout: "", stderr: String((e && e.message) || e), spawnError: true }); }
    let out = "", err = "", pending = "", done = false;
    const emit = (ln) => { if (o.onLine && ln) o.onLine(ln); };
    child.stdout.on("data", (c) => {
      const s = c.toString("utf8"); out += s; pending += s;
      let i;
      while ((i = pending.indexOf("\n")) >= 0) { emit(pending.slice(0, i).trim()); pending = pending.slice(i + 1); }
    });
    child.stderr.on("data", (c) => { err += c.toString("utf8"); });
    child.on("error", (e) => { if (done) return; done = true; resolve({ code: -1, stdout: out, stderr: err + "\n" + String((e && e.message) || e), spawnError: true }); });
    child.on("close", (code) => { if (done) return; done = true; if (pending.trim()) emit(pending.trim()); resolve({ code: code == null ? -1 : code, stdout: out, stderr: err }); });
  });
}

/* 候选文件头里的 BARS_META_LONG → 对象（只读前 64KB；不做整文件 vm 加载，省内存/时间）。 */
function readCandidateMeta(file) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(65536);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    const head = buf.toString("utf8", 0, n);
    const m = head.match(/const BARS_META_LONG = (\{[\s\S]*?\});\r?\n/);
    if (!m) return null;
    try { return JSON.parse(m[1]); } catch (e) { return null; }
  } finally { try { fs.closeSync(fd); } catch (e) { /* ignore */ } }
}

/* 清理更早的 rows 日期目录（本模块自己的缓存；只动名字是 8 位数字的目录）。 */
function pruneOldRows(rowsRoot, keepDay) {
  try {
    if (!fs.existsSync(rowsRoot)) return 0;
    let n = 0;
    fs.readdirSync(rowsRoot, { withFileTypes: true }).forEach((de) => {
      if (!de.isDirectory()) return;
      if (!/^\d{8}$/.test(de.name) || de.name === keepDay) return;
      try { fs.rmSync(path.join(rowsRoot, de.name), { recursive: true, force: true }); n++; } catch (e) { /* 清理失败不影响结果 */ }
    });
    return n;
  } catch (e) { return 0; }
}

async function refresh(dir, opts, deps) {
  const o = opts || {};
  const dp = deps || {};
  const d = dir || DATA;
  const now = dp.now instanceof Date ? dp.now : new Date();
  const log = typeof dp.log === "function" ? dp.log : ((s) => console.log(s));
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (!o.force && minutes < CLOSE_MIN) return { saved: false, skipped: true, reason: "未到收盘时间（≥15:05 才重建长历史）" };

  const day = dayTag(now);
  const P = pathsOf(d, day, dp.cacheRoot);
  const st0 = (() => { try { return fs.statSync(P.target); } catch (e) { return null; } })();
  const mk = readJson(P.marker);
  if (!o.force && mk && mk.ok === true && mk.day === day && st0 && mk.targetBytes === st0.size && mk.targetMtimeMs === Math.round(st0.mtimeMs)) {
    return { saved: false, skipped: true, reason: "当天已生成（academic 长历史 " + (mk.at || "") + "；codes=" + mk.codes + "）" };
  }
  if (!st0) return { error: "找不到 " + P.target + "：没有代码清单/底座可参照，拒绝构建（不猜）" };

  fs.mkdirSync(P.rowsDir, { recursive: true });
  fs.mkdirSync(P.candDir, { recursive: true });
  /* 候选文件每次先清掉：防止把上一次（校验未通过/半成品）的候选误当成这次构建的产物。 */
  try { fs.rmSync(P.cand, { force: true }); } catch (e) { /* ignore */ }
  const conc = Math.max(1, Math.min(8, parseInt(o.academicConc || "4", 10) || 4));
  const args = ["--pool", "--dates-from", "rows", "--out", P.cand, "--rows-dir", P.rowsDir, "--conc", String(conc)];
  const run = typeof dp.spawn === "function" ? dp.spawn : spawnBuilder;
  const t0 = Date.now();
  const r = await run(dp.tool || TOOL, args, {
    env: dp.env || process.env,
    onLine: (ln) => { if (/progress got=|候选写入|^有失败|^\[academic_long_bars_build\]|^\s*✗ /.test(ln)) log("[acadlong] " + ln); }
  });
  const wallSec = Math.round((Date.now() - t0) / 1000);
  const outText = String((r && r.stdout) || "");
  if (!r || r.code !== 0) {
    const last = outText.trim().split(/\r?\n/).slice(-1)[0] || "";
    const errTail = tail(String((r && r.stderr) || ""), 300).trim();
    return { error: "academic 长历史构建失败（exit=" + (r ? r.code : "?") + "，" + wallSec + "s，未覆盖 " + TARGET_NAME + "）" + (last ? "：" + tail(last, 240) : "") + (errTail ? " ｜ stderr: " + errTail : "") };
  }
  if (!fs.existsSync(P.cand)) return { error: "构建器 exit 0 但没有写出候选：" + P.cand };
  const meta = readCandidateMeta(P.cand);
  if (!meta) return { error: "候选缺少可解析的 BARS_META_LONG：" + P.cand + "（未覆盖生产文件）" };
  if (meta.calendarN !== LONG_N || meta.n !== LONG_N) return { error: "候选日历长度不是 " + LONG_N + "（calendarN=" + meta.calendarN + " n=" + meta.n + "）→ 未覆盖生产文件" };
  if (process.env.ACADEMIC_BARS_PRIMARY === "1") {
    const current = readCandidateMeta(P.target);
    let latest = current?.calendarLast || current?.last;
    const snap = readJson(path.join(d, "market_latest.json"));
    if (snap?.date && (!latest || snap.date > latest)) latest = snap.date;
    if (!meta.calendarLast || (latest && meta.calendarLast < latest)) {
      return { error: "academic 日历落后于现有底座，保留生产文件" };
    }
  }
  if (String(meta.datesFrom) !== "rows") return { error: "候选 datesFrom=" + meta.datesFrom + "（应为 rows：跨交易日刷新必须由本次 rows 推导日历）→ 未覆盖生产文件" };
  /* ★ 只从最后那行「候选写入：…」解析 codes/got：进度行也含 got=（如 `progress got=50 failed=0/2628`），
   *   扫全文会取到第一次进度值（50）而不是最终 got（2628）→ 误判「代码数不一致」。（第 59 轮代码自查发现并修正。） */
  const writeLine = (outText.match(/^候选写入：[^\r\n]*/m) || [""])[0];
  const mCodes = writeLine.match(/codes=(\d+)/); const mGot = writeLine.match(/\|\s*got=(\d+)/);
  if (!mCodes || !mGot) return { error: "无法从构建输出解析 codes/got（未覆盖生产文件）：" + tail(outText, 200) };
  const codes = parseInt(mCodes[1], 10);
  const got = parseInt(mGot[1], 10);
  if (!codes || got !== codes || codes !== meta.codes) return { error: "候选代码数不一致（got=" + got + " codes=" + codes + " meta.codes=" + meta.codes + "）→ 未覆盖生产文件" };

  /* 原子替换：先复制到目标同目录的临时名，再 rename 覆盖（同卷）。 */
  const tmp = P.target + ".tmp-" + process.pid + "-" + Date.now();
  fs.copyFileSync(P.cand, tmp);
  fs.renameSync(tmp, P.target);
  const st1 = fs.statSync(P.target);
  const marker = { day: day, at: isoLocal(now), ok: true, codes: codes, got: got, calendarFirst: meta.calendarFirst, calendarLast: meta.calendarLast, calendarN: meta.calendarN, targetBytes: st1.size, targetMtimeMs: Math.round(st1.mtimeMs), candBytes: fs.statSync(P.cand).size, wallSec: wallSec, source: "academic_long_bars_fetch.js → tools/academic_long_bars_build.js (--dates-from rows)" };
  atomicWrite(P.marker, JSON.stringify(marker, null, 2));
  const pruned = pruneOldRows(P.rowsRoot, day);
  return { saved: true, reason: "academic 长历史已重写 " + TARGET_NAME + "：codes=" + codes + " got=" + got + " 日历 " + meta.calendarFirst + "→" + meta.calendarLast + "（" + meta.calendarN + "，" + wallSec + "s）", codes: codes, wallSec: wallSec, prunedRowsDirs: pruned };
}

module.exports = { refresh, pathsOf, readCandidateMeta, dayTag, spawnBuilder, TARGET_NAME, LONG_N, CLOSE_MIN };
