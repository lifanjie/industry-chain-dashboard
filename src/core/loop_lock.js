/* =============================================================================
 * loop_lock.js — 环路实例的**并发锁**（一个数据根同时只许一个实例**真跑**）
 *
 * 为什么需要它（用户 2026-09-28 拍板，见 roadmap §三百三十二）：N112 只解决了"写台账不覆盖"
 *   （merge-first + `.conflict-*` 人工并回），它挡不住**两个实例同时跑动作/提交**：两边都会观测、
 *   都会派生子进程、都会 `git add -A && git commit` ⇒ 一个实例可能把另一个**半成品**提交进去，
 *   而台账里看不出发生过这件事。N112 当时的记录写着「**无锁** ⇒ 更窄的竞态仍在（有意取舍）」——
 *   本轮把这个有意取舍补上，做法是用户选的那一种：**记 pid + 每轮心跳，pid 已不在就自动接手**。
 *
 * 纪律（与 `loop_health` 的"判不了就说判不了"同一条）：
 *   · `--dry` / `--status` **不取锁**（只看不写，用户明确要求 dry 不受限）；
 *     ★ N137：`--merge-conflicts` **只有默认的 dry-run** 在这个名单里 —— 它的 `--apply` 会写台账
 *     （`loop_ledger.saveLedger`），所以那条路径**自己取锁**（有人在跑 ⇒ 退出码 4、一个字节都不动）；
 *   · 持有者 **pid 还活着** ⇒ 拒绝开跑（退出码 4 = blocked，要人来看），并**一个字节都不动**那把锁；
 *   · 持有者 pid **已不在** ⇒ 自动接手（**留证**：返回旧持有者的 pid/心跳，调用方记进本轮台账）；
 *   · 锁文件**读不出来**、或**是另一台机器**写的、或**判不了 pid 死活** ⇒ **拒绝**（判不了就宁可要人看），
 *     只留 `--break-lock` 这一条显式的人工通道；
 *   · `release()` **只删自己的**（别人的锁一律不碰 —— 那正是这把锁要防的事）。
 * ==========================================================================*/
"use strict";

const LOCK_NAME = "loop.lock";

/** 锁的路径（数据根，与台账同级；`loop_ledger.ledgerPath` 同一处置） */
function lockPath(dir, deps) {
  const p = (deps && deps.path) || require("path");
  return p.join(String(dir), LOCK_NAME);
}

/** 读锁文件。**读不出来**要能与"没有锁"区分开（`exists:true, ok:false`）。 */
function readLock(dir, deps) {
  const o = deps || {}, fsx = o.fs || require("fs");
  const p = lockPath(dir, o);
  let raw = null;
  try { raw = fsx.readFileSync(p, "utf8"); }
  catch (e) { return { exists: false, ok: true, path: p, data: null, raw: null, error: null }; }
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("形状不是对象");
    return { exists: true, ok: true, path: p, data: j, raw: raw, error: null };
  } catch (e) {
    return { exists: true, ok: false, path: p, data: null, raw: raw, error: "锁文件读不出来（" + String((e && e.message) || e) + "）" };
  }
}

/**
 * 持有者的 pid 还在不在：`true` 在 / `false` 不在 / `null` **判不了**（绝不猜）。
 * 默认实现用 `process.kill(pid, 0)`（**只发信号 0**，不真杀）：`ESRCH` = 不在，`EPERM` = 在但没权限。
 */
function pidAlive(pid, deps) {
  const o = deps || {};
  if (o.alive) return o.alive(pid);
  if (!isFinite(Number(pid)) || Number(pid) <= 0) return false;
  try { process.kill(Number(pid), 0); return true; }
  catch (e) {
    const code = String((e && e.code) || "");
    if (code === "ESRCH") return false;
    if (code === "EPERM") return true;                 /* 进程在，只是没权限给它发信号 */
    return null;                                        /* 别的错 ⇒ 判不了 */
  }
}

/** 持有者的一句话（**唯一文案源**：`--status` 与"拒绝开跑"那句都用它） */
function holderText(h) {
  const d = h || {};
  const parts = ["pid " + (d.pid == null ? "?" : d.pid)];
  if (d.host) parts.push("在 " + d.host);
  if (d.startedAt) parts.push("起于 " + d.startedAt);
  if (d.heartbeatAt) parts.push("心跳 " + d.heartbeatAt);
  if (d.round != null) parts.push("第 " + d.round + " 轮");
  return parts.join(" · ");
}

/**
 * 取锁。返回 `{ok, path, why, holder, held, broke, brokeWhy}`：
 *   `ok:true`  ⇒ 现在是我们持有（`broke` 非空 = **接手了谁的**陈旧锁，调用方必须记进台账）
 *   `ok:false` ⇒ **不要开跑**（`why` 是给人看的原因，`holder` 是当时读到的持有者）
 * @param deps { fs, now, pid, host, alive, breakLock, log }
 */
function acquire(dir, deps) {
  const o = deps || {}, fsx = o.fs || require("fs");
  const now = o.now || Date.now(), pid = o.pid || process.pid;
  const host = o.host || (() => { try { return require("os").hostname(); } catch (e) { return null; } })();
  const p = lockPath(dir, o);
  const mine = () => ({ pid: pid, host: host, startedAt: new Date(now).toISOString(), heartbeatAt: new Date(now).toISOString(), round: null });
  const write = (obj) => { try { fsx.writeFileSync(p, JSON.stringify(obj, null, 1), "utf8"); return true; } catch (e) { return false; } };

  const cur = readLock(dir, o);
  if (!cur.exists) return write(mine()) ? { ok: true, path: p, holder: null, broke: null, brokeWhy: "" }
    : { ok: false, path: p, why: "锁文件写不出来：" + p, holder: null, held: false, writeFailed: true };
  const old = cur.data || {};   /* ⚠ 读不出来时 `cur.data` 是 null ⇒ 后面一律走 `old`（本轮探针实测会在这里抛） */
  /* ① 读不出来 / 是**另一台机器**写的 / pid 判不了死活 ⇒ 一律**拒绝**（判不了就宁可要人看），除非显式 --break-lock */
  const unjudgeable = !cur.ok ? cur.error
    : (old.host && host && old.host !== host) ? "锁是**另一台机器**（" + old.host + "）写的 ⇒ 判不了它还在不在跑"
      : (pidAlive(old.pid, o) === null ? "判不了持有者 pid " + old.pid + " 是否还在" : null);
  if (unjudgeable && !o.breakLock) return { ok: false, path: p, why: unjudgeable, holder: cur.data, held: true, unreadable: !cur.ok };
  const live = unjudgeable ? null : pidAlive(old.pid, o);
  if (!o.breakLock && live === true) return { ok: false, path: p, why: "另一个实例**正在跑**", holder: cur.data, held: true };
  const broke = { pid: old.pid == null ? null : old.pid, host: old.host || null, startedAt: old.startedAt || null, heartbeatAt: old.heartbeatAt || null, round: old.round == null ? null : old.round, unreadable: !cur.ok };
  const brokeWhy = o.breakLock ? "显式 `--break-lock`" : (live === false ? "持有者 pid 已不在（自愈接手）" : "判不了 ⇒ 显式接管");
  return write(mine()) ? { ok: true, path: p, holder: cur.data, broke: broke, brokeWhy: brokeWhy }
    : { ok: false, path: p, why: "旧锁接手失败（锁文件写不进去）：" + p, holder: cur.data, held: true, writeFailed: true };
}

/** 每轮开始刷心跳（只有**我们的**锁才刷；别人的一律不碰） */
function touch(dir, opts) {
  const o = opts || {}, fsx = o.fs || require("fs");
  const cur = readLock(dir, o);
  const pid = o.pid || process.pid;
  if (!cur.exists || !cur.ok || Number(cur.data.pid) !== Number(pid)) return { ok: false, why: "锁不是我们的（不刷）" };
  const next = Object.assign({}, cur.data, { heartbeatAt: new Date(o.now || Date.now()).toISOString() });
  if (o.round != null) next.round = o.round;
  try { fsx.writeFileSync(cur.path, JSON.stringify(next, null, 1), "utf8"); return { ok: true, path: cur.path }; }
  catch (e) { return { ok: false, why: String((e && e.message) || e) }; }
}

/** 放锁。**只删自己的**：pid 对不上就当没这回事（绝不删别人的锁）。 */
function release(dir, deps) {
  const o = deps || {}, fsx = o.fs || require("fs");
  const cur = readLock(dir, o);
  const pid = o.pid || process.pid;
  if (!cur.exists) return { ok: true, removed: false, why: "本来就没有锁" };
  if (!cur.ok) return { ok: false, removed: false, why: "锁文件读不出来 ⇒ 不删（" + cur.error + "）" };
  if (Number(cur.data.pid) !== Number(pid)) return { ok: false, removed: false, why: "锁不属于本进程（pid " + cur.data.pid + " ≠ " + pid + "）⇒ 不删" };
  try { (fsx.unlinkSync || fsx.rmSync)(cur.path); return { ok: true, removed: true }; }
  catch (e) { return { ok: false, removed: false, why: String((e && e.message) || e) }; }
}

module.exports = { LOCK_NAME, lockPath, readLock, pidAlive, holderText, acquire, touch, release };
