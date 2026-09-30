/* =============================================================================
 * ledger_file.js — 「按账号/整份存的一次性 JSON 台账」的**唯一读写实现**
 *
 * 为什么要有这个文件（2026-09-30 实测拉出的一整族缺陷）：
 *   本仓有五个这种形状的台账：`positions.json`（持仓）、`memo.json`（多端同步配置）、
 *   `push_subs.json`（推送订阅）、`alerts_log.json`（告警历史）、`sessions.json`（会话）。
 *   它们过去各自写着同一行 `try { readFileSync + JSON.parse } catch { return 空 }`，
 *   于是共有三种**静默丢数据**的路径（每一条都是实测出来的，不是猜的）：
 *     ① **读不出来被当成"空"**：权限/是目录/IO ⇒ 回空 ⇒ 紧接着一次保存把整份覆盖掉
 *        （`positions.json` 实测：两条真持仓永久丢失）；
 *     ② **损坏被当成"空"**：写一半/断电 ⇒ JSON 解析失败 ⇒ 同样回空 ⇒ 同样被覆盖；
 *     ③ **能解析但形状不对被当成"空"**：裸数组 / 未知对象 ⇒ `migrate` 认不出 ⇒ 回空 ⇒ 覆盖
 *        （`positions.json` 实测三例）；
 *   而 `sessions.json` 那一份早就做对了（`auth_sessions.save()` 用 tmp+rename 原子写），
 *   说明"该怎么做"在本仓是有先例的 —— 缺的是**一份共用的实现**。
 *
 * 本模块只做**字节层**的四件事（形状判断留在各自的业务模块里，因为它们各有各的迁移规则）：
 *   ① `read()`：如实区分「没有」「读不出来」「能读」；损坏**先留证再处置**；
 *   ② `write()`：**原子**（tmp→rename）+ 写前 `.bak` + 失败清 `.tmp` + 进程内串行队列；
 *   ③ 留证约定与 `loop_ledger` 同款：解析失败 ⇒ `<名>.corrupt-<ts>`（带时间戳，多次事故各自留证）；
 *      能解析但形状不对 ⇒ `<名>.shapes-bad`（**固定名、只存第一次**）——由调用方判定后调 `keepShapeEvidence()`；
 *   ④ 留证失败（只读卷/权限/被目录占位）⇒ `write()` **拒写**（宁可这一轮存不进去，也绝不覆盖真数据）。
 *
 * 用法：`const L = LedgerFile.create(dir, "memo.json", { fs: injectedFs })`；
 *   `L.read()` → `{ ok, text, missing, corrupt, shapeEvidence, error, quarantineError }`
 *   `L.keepShapeEvidence(text, why)` → `{ saved, note, error }`
 *   `L.write(text)` → Promise<{ ok, bak, error }>
 * ⚠ `opts.blockWrite` 一旦为真，`write()` 一律拒 —— 调用方在读判据不通过时置它。
 * 只依赖 Node 内置模块；根由调用方注入（lint 的数据根纪律 + 可测）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const MIN_BAK = 40;        // 比这短的旧内容不值得备份（也避免把空白文件当备份）
const CORRUPT_SUFFIX = ".corrupt";
const SHAPE_SUFFIX = ".shapes-bad";
const SHA1_FREE_TS = () => new Date().toISOString().replace(/[:.]/g, "-");

function isPlainObj(x) { return !!x && typeof x === "object" && !Array.isArray(x); }

function create(dir, file, deps) {
  const fsx = (deps && deps.fs) || fs;
  const p = path.join(dir, file);
  let blockWrite = false;                 // 读判据不通过时置真 ⇒ write() 拒写
  let writeBlockReason = null;

  /* 留证：`ts=true` 走 rename（带时间戳、原件被移走）；`ts=false` 走另存（固定名、只存第一次、原件不动） */
  function keepEvidence(text, ts) {
    const target = p + (ts ? CORRUPT_SUFFIX + "-" + SHA1_FREE_TS() : SHAPE_SUFFIX);
    try {
      if (ts) {
        if (!fsx.existsSync(p)) return { saved: target, note: "文件已被其它实例留证" };   // 重入/并发：按已留证处理
        fsx.renameSync(p, target);
        return { saved: target, note: null };
      }
      if (fsx.existsSync(target)) return { saved: target, note: "已有更早的一份留证，本次不再覆盖" };
      fsx.writeFileSync(target, text, "utf8");
      return { saved: target, note: null };
    } catch (e) { return { saved: null, note: String((e && e.message) || e) }; }
  }

  /* 读：只有"文件不存在"是 ok；**存在但读不出来 ⇒ ok:false（判不了，禁写）** */
  function read() {
    let text = null;
    try {
      if (!fsx.existsSync(p)) return { path: p, ok: true, text: null, missing: true };
      text = fsx.readFileSync(p, "utf8");
    } catch (e) {
      blockWrite = true; writeBlockReason = "文件存在但读不出来（" + e.message + "）";
      return { path: p, ok: false, text: null, error: e.message,
        quarantineError: writeBlockReason + " ⇒ 保留原件、本轮不写回" };
    }
    let j = null, parseErr = null;
    try { j = JSON.parse(text); } catch (e) { parseErr = e.message; }
    if (parseErr) {
      const ev = keepEvidence(text, true);
      if (!ev.saved) {
        blockWrite = true; writeBlockReason = "损坏留证失败（" + ev.note + "）";
        return { path: p, ok: false, text: null, error: "JSON 解析失败：" + parseErr,
          quarantineError: writeBlockReason + " ⇒ 保留原件、本轮不写回" };
      }
      return { path: p, ok: true, text: text, json: null, corrupt: ev.saved, corruptNote: ev.note,
        error: "JSON 解析失败：" + parseErr };
    }
    return { path: p, ok: true, text: text, json: j };
  }

  /* 形状不对但**能解析**：由业务模块判定后调用（另存固定名、只存第一次、原件一字节不改） */
  function keepShapeEvidence(text, why) {
    const ev = keepEvidence(text, false);
    if (!ev.saved) {
      blockWrite = true; writeBlockReason = "形状留证失败（" + ev.note + "）";
      return { saved: null, note: ev.note, error: writeBlockReason + " ⇒ 保留原件、本轮不写回" };
    }
    return { saved: ev.saved, note: ev.note, why: why || null,
      detail: "原件已留证（" + path.basename(ev.saved) + "）" + (why ? "：" + why : "") };
  }

  /* 写：**同步**执行 + 原子（tmp→rename）+ 写前 `.bak`；`blockWrite` 为真时**拒写**。
   *
   * 为什么是同步的（2026-09-30 实测教训）：原来写成"排进 Promise 队列"，于是调用方（
   * `alerts_server.addSub`、`/api/sync` 的当次响应）是同步函数、写完立刻返回，
   * 而**下一次读**可能早于队列落定 ⇒ 读到旧内容（实测：连续两次 `addSub` ⇒ 第二次读不到第一次那条，
   * 去重判据当场红）。补"读前先兑现未落定的写"又引出一个更隐蔽的错：那次兑现发生在**新写排进队列之前**，
   * 结果队列里躺的是**旧内容**（实测：`removeSub` 之后盘上反而又出现那条）。
   * 同步写把这一整类时序问题消掉；对外仍返回 Promise（调用方 `await` 不受影响）。 */
  function write(text) {
    if (blockWrite) return Promise.resolve({ ok: false, blocked: true, error: "拒写（" + (writeBlockReason || "读判据不通过") + "）", path: p });
    let res;
    try {
      try { fsx.mkdirSync(path.dirname(p), { recursive: true }); } catch (e) { /* 建不了就让写操作如实报错 */ }
      let bak = false;
      try {
        if (fsx.existsSync(p)) {
          const cur = fsx.readFileSync(p, "utf8");
          if (cur && cur.length > MIN_BAK) { fsx.writeFileSync(p + ".bak", cur); bak = true; }
        }
      } catch (e) { /* 备份失败不阻塞写入 */ }
      const tmp = p + ".tmp";
      fsx.writeFileSync(tmp, String(text));
      fsx.renameSync(tmp, p);
      blockWrite = false; writeBlockReason = null;            // 写成功了，读判据的封锁自然解除
      res = { ok: true, bak: bak, path: p };
    } catch (e) {
      try { fsx.unlinkSync(p + ".tmp"); } catch (e2) { }       // 别让残留伪装成"未完成的一次写"
      res = { ok: false, error: String((e && e.message) || e), path: p };
    }
    return Promise.resolve(res);
  }

  return { path: p, read: read, write: write, keepShapeEvidence: keepShapeEvidence,
    blocked: () => ({ blocked: blockWrite, reason: writeBlockReason }) };
}

module.exports = { create: create, isPlainObj: isPlainObj, MIN_BAK: MIN_BAK,
  CORRUPT_SUFFIX: CORRUPT_SUFFIX, SHAPE_SUFFIX: SHAPE_SUFFIX };
