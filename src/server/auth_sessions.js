const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：数据根在 data/（URL/文件名不变） */
/* =============================================================================
 * auth_sessions.js — 会话台账（内存 Map + sessions.json 持久化）
 *
 * 从 `auth_core.js` 拆出来（2026-09-26）：auth_core 两轮从 417 涨到 687 行（口令策略、
 * 请求体闸门、设备台账都往里塞），文件长度棘轮连响两次 —— 按本仓规矩「热点文件只许拆、不许加长」，
 * 会话这一块（生命周期 + 持久化 + 设备列表/踢设备的数据面）独立成模块。
 *
 * 边界（刻意设计成**不反向依赖 auth_core**，两边不成环、也不需要注入回调）：
 *   · 本模块只认**值**：`ip` / `ua` / `ttl` / `remember` 由调用方算好传进来，本模块不碰 `req`；
 *   · Cookie 头、`Secure` 判定、用户是否存在（`users.json`）都留在 auth_core；
 *   · 因此本模块可以独立测试，也不会把 HTTP 细节渗进存储层。
 *
 * 记的都是**会话**（token 等效凭证），所以：
 *   · 文件 0600、tmp+rename 原子写；
 *   · 对外只暴露 `sid = sha1(token)[0,16)`，token 本身永不出网；
 *   · 每账号最多 `MAX_SESSIONS` 条（超出踢最久未用的），过期条目连同**盘上的**一起清掉；
 *   · **长期未用自动失效**：超过 `IDLE_TTL_MS`（默认 14 天）没有任何请求的会话即视为死会话
 *     （`get` / `prune` / 设备列表三处用同一条判据 `isDead`），有效失效时间 = min(绝对 exp, seen + 空闲窗)。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const SESSIONS_FILE = "sessions.json";
const MAX_SESSIONS = 20;         // 每账号最多保留的会话条数（超出踢最久未用的）
const SEEN_FLUSH_MS = 5 * 60 * 1000;   // lastSeen 落盘节流：不给每个请求都写一次 sessions.json
const IDLE_TTL_DEFAULT_MS = 14 * 24 * 3600 * 1000;   // 长期未用失效：默认 14 天
/* 死会话清理周期（内存 + sessions.json）。可调只为让 test_auth.js 能在几百毫秒内验完这条路径。 */
const PRUNE_MS = Math.max(200, parseInt(process.env.AUTH_PRUNE_MS || "3600000", 10) || 3600000);
/* 空闲窗：**每次调用时读环境变量**（与 TRUSTED_PROXY 同一套路），测试里才能临时压到几百毫秒；
 * `AUTH_IDLE_MS=0` 表示关闭这条约束（只留绝对 exp）。 */
function idleTtlMs() {
  const v = process.env.AUTH_IDLE_MS;
  if (v === undefined || v === "") return IDLE_TTL_DEFAULT_MS;
  const n = parseInt(v, 10);
  if (!isFinite(n) || n <= 0) return 0;
  return n;
}

let DIR = DATA;
/* token → { name, exp, ip, ua, created, seen, remember }
 * ⚠ token 本身**永不外发**（对外只有 `sidOf()`）—— 会话列表是给用户管理设备用的，
 *   不是给任何人读凭证的。 */
const sessions = new Map();
let seenDirty = false, seenFlushedAt = 0;   // lastSeen 的落盘节流状态
let staleFile = false;                      // 启动时文件里躺着过期条目（等清理周期写回剔除）
let droppedInGet = false;                   // 读的时候顺手丢掉了过期条目（同样要写回）
let pruneTimer = null;                      // 清理周期句柄（stopPrune 用）

const nowIso = () => new Date().toISOString();
/* 会话 id（对外标识）：token 的 sha1 前 16 位 —— 可用来"踢掉这台设备"，但反推不出 token */
const sidOf = token => crypto.createHash("sha1").update(String(token)).digest("hex").slice(0, 16);
/* 新 token：24 字节随机（192 bit），够长且与其它会话无关联 */
const newToken = () => crypto.randomBytes(24).toString("hex");

/* 死会话的唯一判据（`get` / `prune` / 设备列表三处共用，避免各写一套阈值）：
 *   ① 绝对到期（登录时定的 7 / 30 天）；
 *   ② **长期未用**：最近一次活动（没有就按创建时间）超过空闲窗 —— 丢了/忘了的设备不会一直挂着。
 * 返回 0 = 还活着。 */
function deadAt(rec, now) {
  if (!rec) return 0;
  if (rec.exp < now) return rec.exp;
  const idle = idleTtlMs();
  if (idle > 0) {
    const last = rec.seen || rec.created || 0;
    if (last && now - last > idle) return last + idle;
  }
  return 0;
}
const isDead = (rec, now) => deadAt(rec, now) > 0;
/* 展示用：这条会话**实际**会在什么时候失效（取绝对到期与空闲到期的较早者） */
function effectiveExp(rec, now) {
  const t = now || Date.now();
  const idle = idleTtlMs();
  if (!rec) return 0;
  if (idle > 0) {
    const last = rec.seen || rec.created || 0;
    if (last) return Math.min(rec.exp, last + idle);
  }
  return rec.exp;
}

function sessionsPath() { return path.join(DIR, SESSIONS_FILE); }
function load() {
  try {
    const p = sessionsPath();
    if (!fs.existsSync(p)) return;
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    const now = Date.now();
    let dropped = 0;
    Object.keys(j.sessions || {}).forEach(t => {
      const s = j.sessions[t];
      const rec = s && {
        name: s.name, exp: s.exp, ip: s.ip || "-", ua: s.ua || "",
        created: s.created || 0, seen: s.seen || s.created || 0, remember: !!s.remember
      };
      if (rec && !isDead(rec, now)) sessions.set(t, rec);
      else if (s) dropped++;
    });
    /* 过期/长期未用的条目**只在内存里丢弃还不够**：文件里那串 token 仍是有效凭证形状，
     * 留着没有任何好处。标记一下，交下一次清理周期写回（不在启动路径上写盘）。 */
    if (dropped) { staleFile = true; console.log("[auth] sessions.json 里有 " + dropped + " 条已失效会话（到期或长期未用），将在清理周期写回剔除"); }
    console.log("[auth] 已恢复 " + sessions.size + " 个会话（sessions.json）");
  } catch (e) { console.error("[auth] sessions.json 无法解析，忽略：" + e.message); }
}
/* 原子写：先写 .tmp 再 rename，避免写一半（断电/磁盘满）把会话表截断 */
function save() {
  try {
    const p = sessionsPath(), tmp = p + ".tmp";
    const o = {};
    sessions.forEach((v, k) => { o[k] = v; });
    fs.writeFileSync(tmp, JSON.stringify({ updated: nowIso(), sessions: o }, null, 1));
    try { fs.chmodSync(tmp, 0o600); } catch (e) { }   // 凭证库只许本进程读（Windows 下是 no-op）
    fs.renameSync(tmp, p);
  } catch (e) { console.error("[auth] sessions.json 写盘失败：" + e.message); }
}
/* 清理周期：把死会话从**内存与文件**一起清掉；顺手冲一次被节流的 lastSeen。 */
function prune() {
  const t = Date.now();
  let pruned = 0;
  sessions.forEach((v, k) => { if (isDead(v, t)) { sessions.delete(k); pruned++; } });
  if (pruned || staleFile || droppedInGet || (seenDirty && t - seenFlushedAt > SEEN_FLUSH_MS)) {
    const why = [];
    if (pruned) why.push("内存里 " + pruned + " 条");
    if (staleFile) why.push("文件里残留的过期条目");
    if (droppedInGet) why.push("读取时发现的过期条目");
    if (!why.length) why.push("lastSeen 节流落盘");
    staleFile = false; droppedInGet = false; seenDirty = false; seenFlushedAt = t;
    save();
    console.log("[auth] 会话表写回（" + why.join(" + ") + "），现存 " + sessions.size + " 条");
  }
}
function init(dir) {
  DIR = dir || DATA;
  load();
  if (pruneTimer) clearInterval(pruneTimer);
  pruneTimer = setInterval(prune, PRUNE_MS);
  pruneTimer.unref();
  return sessions.size;
}
/* 停掉清理周期（测试用：夹具实例在临时目录被删掉后还会继续跑周期，
 * 于是刷出 `写盘失败 ENOENT` 的噪音日志）。 */
function stopPrune() { if (pruneTimer) { clearInterval(pruneTimer); pruneTimer = null; } }
/* 每账号会话上限：超出时踢掉**最久未用**的（新登录的这条永远保留）。
 * 为什么要有上限：撞库/脚本刷登录会让 sessions.json 无限膨胀（每个 token 都是有效凭证），
 * 而正常用户也就手机 + 电脑 + 平板几条。 */
function trimFor(name, keepToken) {
  const mine = [];
  sessions.forEach((v, t) => { if (v.name === name && t !== keepToken) mine.push([t, v]); });
  const over = mine.length + 1 - MAX_SESSIONS;      // +1 = 刚建的那条
  if (over <= 0) return 0;
  mine.sort((a, b) => (a[1].seen || 0) - (b[1].seen || 0));
  let n = 0;
  for (let i = 0; i < over && i < mine.length; i++) { sessions.delete(mine[i][0]); n++; }
  if (n) console.log("[auth] " + name + " 的会话超过上限 " + MAX_SESSIONS + "，已踢掉最久未用的 " + n + " 条");
  return n;
}
/* 新建会话 → 返回 token（Cookie 值由 auth_core 组装：本模块不碰 HTTP） */
function create(o) {
  const now = Date.now();
  const token = newToken();
  sessions.set(token, {
    name: o.name, exp: now + (o.ttl || 0), ip: o.ip || "-", ua: o.ua || "",
    created: now, seen: now, remember: !!o.remember
  });
  trimFor(o.name, token);
  seenDirty = false; seenFlushedAt = now;
  save();
  return token;
}
/* 取会话；已失效（到期 或 **长期未用**）即丢，并标记"该写回"，别让死 token 一直留在盘上 */
function get(token) {
  const s = sessions.get(token);
  if (!s) return null;
  if (isDead(s, Date.now())) { sessions.delete(token); droppedInGet = true; return null; }
  return s;
}
/* 最近活动时间：只在内存里盖时间戳，落盘**节流**到 5 分钟一次（否则每个请求都要全量重写文件） */
function touch(s) {
  s.seen = Date.now();
  seenDirty = true;
  if (Date.now() - seenFlushedAt > SEEN_FLUSH_MS) { seenDirty = false; seenFlushedAt = Date.now(); save(); }
}
function remove(token) {
  if (!token || !sessions.has(token)) return false;
  sessions.delete(token);
  seenDirty = false;
  save();
  return true;
}
function removeMany(tokens) {
  let n = 0;
  (tokens || []).forEach(t => { if (sessions.delete(t)) n++; });
  if (n) { seenDirty = false; save(); }
  return n;
}
/* 某个账号的会话（调用方据此做"只看自己的设备"过滤 —— 过滤发生在数据面，不在路由里再抄一遍）。
 * 长期未用的条目在**列表里也不出现**（并把它们从内存丢掉、等清理周期写回文件）。 */
function listFor(name) {
  const now = Date.now();
  const out = [];
  sessions.forEach((v, t) => {
    if (v.name !== name) return;
    if (isDead(v, now)) { sessions.delete(t); droppedInGet = true; return; }
    out.push({ token: t, rec: v });
  });
  return out;
}
const countFor = name => { let n = 0; sessions.forEach(v => { if (v.name === name) n++; }); return n; };
const total = () => sessions.size;
/* 会话列表的对外形状（**只含 sid，不含 token**）：路由与测试共用同一份，避免两边各拼一套。
 * `exp` 给的是**实际失效时间**（绝对到期与空闲到期的较早者）—— 界面上的"失效时间"就该是它；
 * `idle` 标记这条是不是被"长期未用"提前终结的，便于界面写清原因。 */
function publicList(name, currentToken) {
  const now = Date.now();
  return listFor(name).map(({ token, rec }) => {
    const eff = effectiveExp(rec, now);
    return {
      sid: sidOf(token), current: token === currentToken, ip: rec.ip || "-", ua: rec.ua || "",
      created: rec.created || 0, seen: rec.seen || rec.created || 0,
      exp: eff, idle: eff < rec.exp, remember: !!rec.remember
    };
  }).sort((a, b) => (b.current ? 1 : 0) - (a.current ? 1 : 0) || b.seen - a.seen);
}

module.exports = {
  init, create, get, touch, remove, removeMany, listFor, countFor, total, publicList, sidOf,
  pruneNow: prune, stopPrune: stopPrune, sessionsPath,
  MAX_SESSIONS: MAX_SESSIONS, SEEN_FLUSH_MS: SEEN_FLUSH_MS, PRUNE_MS: PRUNE_MS,
  IDLE_TTL_DEFAULT_MS: IDLE_TTL_DEFAULT_MS, idleTtlMs: idleTtlMs, effectiveExp: effectiveExp, isDead: isDead
};
