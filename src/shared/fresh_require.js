/* fresh_require.js —— 数据文件的「新鲜读取」（指纹缓存版），**单一实现**
 *
 * 为什么不能直接用 require()：
 *   收盘链是**同一个进程**里"先写文件、再读回来"——
 *   server.js 的 onAfterSave 依次跑 doCharacter → doBars → doIndex → doEvents → doHistory → doPicks →
 *   doBacktest → doSectors → doSentiment → doCyq → doAlerts，其中 doPicks/doBacktest/doSectors/doCyq
 *   都会回头读刚写出来的 `*_data.js` / `*_bars*.js`。而 require() 的模块缓存**存活整个进程生命周期**：
 *   服务器长期不重启时，第二次收盘链读到的会是**前一天**的内容。
 *   症状不是报错，而是**静默地用旧数据**（实测过一次：picks 的 ctx.meta.last 停在旧日期 →
 *   runToday 算出旧日期 → 日志判定"当天已写入" → 连榜从此不再增长）。
 *
 * 为什么还要加一层缓存：
 *   原先的做法是"每次装载都 `delete require.cache` 再 require"，安全但代价是每次都重新编译
 *   13.7MB 的长历史（实测单次 ~340ms）。一天一次无所谓，可 `test_picks` 里 buildCtx 会被调几十次
 *   ⇒ 单次跑 20 分钟以上。指纹缓存把"文件没变"的情况变成 0ms。
 *
 * 指纹 = size + mtimeMs + ctimeMs + 头 64B + 尾 64B：
 *   · 一致  ⇒ 复用上次解析出来的模块对象（省掉 vm 编译，这才是大头）；
 *   · 变了  ⇒ 清 require 缓存重新解析（**收盘链"先写后读"必然命中这一支**）。
 *   只比 mtime 不够稳（同长度、同一时间戳刻度内的两次写入可能同值）；加上头/尾字节后，
 *   要漏判必须"大小相同 + mtime 同刻度 + 头 64B 与尾 64B 都不变"——本机实测构造不出来。
 *   注意：指纹只覆盖头尾，**中段变化靠 mtime 兜**；两者都异常的情形（人为回拨时钟）不在覆盖范围。
 *
 * 契约：装载出来的数据是**只读**的。调用方不许就地改写 `bars/cyq/fin/char`（全仓已审：
 *   没有任何一处写这些对象；返回的是同一个对象引用，改写会污染后续所有调用）。
 */
const fs = require("fs");
const crypto = require("crypto");

const _cache = new Map();          /* 绝对路径 -> {size, mtimeMs, ctimeMs, fp, mod} */
let _hits = 0, _misses = 0;
let _digest = null;                /* 惰性计算的"数据快照摘要"，见 fingerprintDigest() */

function _fingerprint(key, size) {  /* 头 64B + 尾 64B（小文件时两段重叠，无所谓） */
  const n = Math.min(64, size);
  if (n <= 0) return "";
  const buf = Buffer.allocUnsafe(n * 2);
  let fd = -1;
  try {
    fd = fs.openSync(key, "r");
    const a = fs.readSync(fd, buf, 0, n, 0);
    const b = fs.readSync(fd, buf, n, n, Math.max(0, size - n));
    return buf.slice(0, a).toString("latin1") + "|" + buf.slice(n, n + b).toString("latin1");
  } catch (e) { return null; }     /* 读不到 ⇒ 指纹不可用 ⇒ 走"重新解析"这一支 */
  finally { if (fd >= 0) { try { fs.closeSync(fd); } catch (e) { } } }
}

function freshRequire(p) {
  let key = p, st = null;
  try { key = require.resolve(p); } catch (e) { /* 解析失败：按原样 require（会抛，由调用方兜） */ }
  try { st = fs.statSync(key); } catch (e) { st = null; }
  const c = _cache.get(key);
  if (st && c && c.size === st.size && c.mtimeMs === st.mtimeMs && c.ctimeMs === st.ctimeMs) {
    const fp = _fingerprint(key, st.size);
    if (fp !== null && fp === c.fp) { _hits++; return c.mod; }
  }
  _misses++;
  try { delete require.cache[key]; } catch (e) { }
  const mod = require(p);
  if (st) { _cache.set(key, { size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, fp: _fingerprint(key, st.size), mod: mod }); _digest = null; }
  return mod;
}

/* ★ 数据快照摘要：把当前**新鲜读取过**的所有文件的 (路径, 大小, 头/尾指纹) 摘要成一个 40 字符的 hash。
 *
 * 用途：给"结果级 memo"（picks_core 的 memoWrap）当缓存键的一半 —— 收盘链重写数据文件后，
 *   下一次装载会更新 _cache 并把 _digest 置空，于是摘要变化 ⇒ 旧结果自然失效。**这是缓存正确性的根**：
 *   靠生命周期假设（"这个 ctx 还在用就别变"）迟早会静默用旧数，靠内容指纹才不依赖人的记性。
 *
 * 为什么用 sha1 而不是把指纹直接拼成字符串当键：
 *   头/尾 64B 是 latin1 原文，里面可能含有分隔符（`|`/`:`），拼串会有**歧义**——
 *   两个不同的数据状态理论上能拼出同一个键，那就是一次静默的错数。hash 一次把这个可能性去掉，
 *   顺带让键短一点（Map 键越短越省）。
 *
 * 覆盖范围与 freshRequire 的新鲜度判据**完全一致**（不多也不少）：它比 size + mtimeMs + ctimeMs + 头尾指纹，
 *   这里就把这五项全放进摘要 —— 摘要若比它粗（例如只看 size+头尾），就会出现"freshRequire 认为变了、
 *   而 memo 认为没变"的缝，那正好能漏出一次**静默的旧数**。宁可多失效一次（重算），不可少失效一次。
 * 惰性 + 缓存：一次摘要要遍历 6–30 条缓存项，不该每次调用都重算（装载变更时才 invalidate）。 */
function fingerprintDigest() {
  if (_digest !== null) return _digest;
  const parts = [];
  _cache.forEach((v, k) => parts.push(k + "\u0000" + v.size + "\u0000" + v.mtimeMs + "\u0000" + v.ctimeMs + "\u0000" + (v.fp || "")));
  parts.sort();
  _digest = crypto.createHash("sha1").update(parts.join("\u0001")).digest("hex");
  return _digest;
}

/* 自检/测试用：命中与未命中次数（用来证明缓存真的在起作用，而不是"感觉快了"） */
function freshCacheStats() {
  return { hits: _hits, misses: _misses, size: _cache.size, digest: fingerprintDigest(),
    keys: Array.from(_cache.keys()).map(k => k.split(/[\\/]/).pop()) };
}
function freshCacheClear() { _cache.clear(); _hits = 0; _misses = 0; _digest = null; }

/* ★ 外审用：这些模块**故意**不走新鲜读取，因为它们是"代码/配置"而不是收盘链产物 ——
 * 改了要重启进程才生效，本就如此。名单之外的 `require(…data.js)` 一律视为漏审。 */
const STATIC_OK = [
  "presets.js",            /* 产业链成员（人工维护） */
  "alerts_core.js",        /* 预警规则定义（人工维护） */
  "signals_core.js",       /* 信号定义（代码） */
  "snapshot_health.js",    /* 健康判据（代码） */
  "tz.js", "quality.js", "history_core.js", "futures_core.js", "us_data.js"
];

module.exports = { freshRequire: freshRequire, freshCacheStats: freshCacheStats,
  freshCacheClear: freshCacheClear, fingerprintDigest: fingerprintDigest, STATIC_OK: STATIC_OK };
