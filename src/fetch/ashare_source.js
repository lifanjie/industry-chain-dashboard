/* =============================================================================
 * ashare_source.js — A股数据 API（ashareapi，官方 Node SDK）的**唯一对接实现**
 *
 * 为什么有它（2026-10-08 实测，判据见 docs/roadmap.md 对应小节）：
 *   本仓的数据源全是**公开免费接口**（东财 push2 / 腾讯 / 新浪 / 同花顺…），它们各自会
 *   静默降级：`data/sectors_data.js` 尾部 `SECTORS_META` 实测 `boardsSrc:"tencent"`
 *   （降级源，行业板块只有 **31** 个，东财约 300），`marginDate/northDate` 停在 2026-09-30。
 *   `ashareapi` 把这些源封成「70 个源互为备份 + 统一信封 + 失败自动换源且不扣次数」，
 *   正好补上"主源挂了没人知道"这一层。
 *
 * 为什么是**可选**的（不破坏本仓"零 npm 依赖"这条纪律）：
 *   官方 SDK 是 CJS 包（`ashareapi@0.1.11`，**dependencies 为空**、Node≥18），必须存在于
 *   `node_modules/` 才 require 得到；而本仓 `tools/pack_deploy.js` 只按清单打包、**不含
 *   node_modules**（生产包不带你装的包）。所以这里的分工是：
 *     · **装了就用真 SDK**（开发机 / 装了依赖的服务器）；
 *     · **没装就明确降级** —— `available()` 返回 false 且给得出原因，**绝不假装有数**，
 *       看板与既有抓取链照常跑（这是"绝不因为新数据源挂掉而拖垮看板"的底线）。
 *   ⇒ 想要生产真启用，必须让部署面带上 node_modules，或按 SDK 的 REST 契约自行取数；
 *     这件事**不改代码**，改的是部署（见本文件 usage 与 docs）。
 *
 * 三条**实测**踩到的坑（都在这里收口，调用方不必各自处理）：
 *   ① `/v1/fund`（付费）**是单只、单日**的：`main_net/main_net_5d/10d/20d` 是**聚合值**，
 *      **没有逐日序列** ⇒ 本仓 30 天逐票 `mainFlow` 长历史**仍然只能靠自己存档**，
 *      这个 API **替代不了**它（别指望用它回填 `flows_long.js`）。
 *   ② `kline-full` 实测**末根落后 8 天**（2026-10-08 请求，末根 2026-09-30）⇒ 它**不能**
 *      当日线主源用，只能做"长历史/复权口径交叉校验"。且它有**独立日额度**（标准版 200 次/日）。
 *   ③ 429 **不都是限流**：同一个 Key 在多个"设备指纹"上用过时会返回 `escalation` 字段，
 *      实测原文为「该 Key 今日设备数异常（疑似转卖，已降配额）」⇒ **解 PoW 后仍限速**。
 *      本模块把三种状态分档（normal / pow / limited）并**如实上报**，不把 429 一律当"重试就好"。
 *
 * 429 的恢复通道（实测可用，判据：`pow` 探针 616ms / 362605 次哈希 → 429 转 200）：
 *   响应体带 `pow:{challenge,difficulty,how_to}` ⇒ 找 nonce 使
 *   `sha256(challenge + ":" + nonce)` 的前 `difficulty` 位为 0，带请求头 `X-PoW: <challenge>.<nonce>` 重发。
 *   解 PoW 在本机是**几百毫秒**的事，但它会**卡住事件循环**（服务器还要响应 HTTP）⇒ 这里每
 *   8192 次哈希 `await` 让一次事件循环，把"解谜"从"整进程停顿"变成"分片让路"。
 *
 * 口径与纪律：
 *   · Key **只从环境变量读**（`ASHAREAPI_KEY` 优先，兼容 SDK 自己的 `ASHARE_API_KEY`），
 *     **绝不写进任何文件、绝不进日志**（`maskKey()` 只给前 6 位 + 长度）。
 *   · 所有调用**串行 + 间隔**（默认 1200ms，限速档翻倍）—— 限流是"越踩越狠"的，
 *     像 `upstream_backoff` 那样"止损"比"重试"重要。
 *   · **预算闸**：日调用上限（默认 2000）写进数据根 `ashare_usage.json`；到顶一律拒绝，
 *     返回 `over_budget`，**不偷偷超支**（100000 次是买断总量，用完为止）。
 *   · 注入面：`opts.client` 与 `opts.fetch` 可注入 ⇒ **测试全程零联网**。
 * ==========================================================================*/
"use strict";

const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const https = require("https");

const DR = require("../../data_root.js");           /* DATA：运行期台账落这里（与 picks_log.json 同一处置） */

/** 官方 SDK 的包名（唯一出现的字面量；换包只改这里） */
const SDK_NAME = "ashareapi";
/** 默认端点（SDK 自带默认值；这里只在"自己兜 REST"时用） */
const DEFAULT_BASE = "https://api.ashareapi.com";
/** 日预算上限（可被 ASHARE_MAX_CALLS_PER_DAY 覆盖；0/负数 = 关闭预算闸） */
const DEFAULT_MAX_PER_DAY = 2000;
/** 两次调用之间的最小间隔（限流是"越踩越狠"的，默认留足余量） */
const DEFAULT_GAP_MS = 1200;
/** 限速档下的间隔倍数 */
const THROTTLED_GAP_MULT = 2;
/** 上限：单次请求超时 */
const DEFAULT_TIMEOUT_MS = 90000;

/* ---------------------------------------------------------------------------
 * ① SDK 装载（可选依赖：找不到是**正常状态**，不是错误）
 * -------------------------------------------------------------------------*/

let _sdkState = null;    /* { mod, err, triedAt } —— 惰性解析一次并缓存 */

/**
 * 解析 SDK 的绝对路径（走 `require.resolve` 的 paths 选项指向**仓库根**）。
 * 为什么不用裸 `require(SDK_NAME)`：本模块在 `src/fetch/`，裸 require 会从
 * `src/fetch/node_modules` 一级级往上找，同样能找到仓库根的 node_modules，
 * 但**打包后**的相对位置会变；显式指仓库根让"找得到/找不到"这件事**可复现**。
 */
function resolveSdk() {
  try { return require.resolve(SDK_NAME, { paths: [path.join(__dirname, "..", "..")] }); }
  catch (e) { return null; }
}

/** 惰性装载 SDK。返回 `{ mod, path, err }`；`mod == null` ⇒ 不可用（err 给原因）。 */
function sdk() {
  if (_sdkState) return _sdkState;
  const p = resolveSdk();
  if (!p) {
    _sdkState = { mod: null, path: null, err: "未安装 " + SDK_NAME + "（可选依赖）—— 在仓库根跑 `npm install " + SDK_NAME + "` 即可启用" };
    return _sdkState;
  }
  try {
    const mod = require(p);
    const Ctor = mod && (mod.AShareAPI || mod.default);
    if (typeof Ctor !== "function") { _sdkState = { mod: null, path: p, err: SDK_NAME + " 导出了 AShareAPI 以外的形状" }; return _sdkState; }
    _sdkState = { mod: mod, path: p, err: null, Ctor: Ctor };
  } catch (e) {
    _sdkState = { mod: null, path: p, err: "装载 " + SDK_NAME + " 失败：" + (e && e.message ? e.message : e) };
  }
  return _sdkState;
}

/** 测试/维护用：清掉 SDK 解析缓存（生产不需要） */
function _resetSdk() { _sdkState = null; }

/* ---------------------------------------------------------------------------
 * ② Key 与配置（**只从环境变量读**；任何情况下都不落盘、不进日志）
 * -------------------------------------------------------------------------*/

/** 取 Key：`ASHAREAPI_KEY`（本项目口径）优先，兼容 SDK 自己的 `ASHARE_API_KEY`。 */
function apiKey(env) {
  const e = env || process.env;
  return String(e.ASHAREAPI_KEY || e.ASHARE_API_KEY || "").trim();
}

/** 脱敏打印用：只给前 6 位与长度，**绝不回显整串**。 */
function maskKey(k) {
  const s = String(k == null ? "" : k);
  if (!s) return "（未配置）";
  return s.slice(0, 6) + "…（" + s.length + " 字符）";
}

function maxPerDayOf(env) {
  const e = env || process.env;
  const raw = e.ASHARE_MAX_CALLS_PER_DAY;
  if (raw == null || raw === "") return DEFAULT_MAX_PER_DAY;
  const n = parseInt(raw, 10);
  if (!isFinite(n)) return DEFAULT_MAX_PER_DAY;
  return n;                                    /* ≤0 = 关闭预算闸（显式关掉，不静默） */
}

function gapMsOf(env) {
  const e = env || process.env;
  const n = parseInt(e.ASHARE_GAP_MS == null ? "" : e.ASHARE_GAP_MS, 10);
  return isFinite(n) && n >= 0 ? n : DEFAULT_GAP_MS;
}

/** 台账文件（日计数）。`ASHARE_USAGE_FILE` 可覆盖 —— 测试用它指向临时目录，别污染真数据根。 */
function usageFile(env) {
  const e = env || process.env;
  if (e.ASHARE_USAGE_FILE) return e.ASHARE_USAGE_FILE;
  if (e.DSH_DATA_DIR) return path.join(e.DSH_DATA_DIR, "ashare_usage.json");
  return path.join(DR.DATA, "ashare_usage.json");
}

/* ---------------------------------------------------------------------------
 * ③ 预算闸（写到数据根的日计数；原子写、读不出来**不当作 0**）
 * -------------------------------------------------------------------------*/

/** 本地日键（与仓里 day_key 同口径：本地日，不是 UTC —— 凌晨跑不能算到前一天）。 */
function dayKey(d) {
  const t = d || new Date();
  const p = n => (n < 10 ? "0" : "") + n;
  return t.getFullYear() + p(t.getMonth() + 1) + p(t.getDate());
}

/**
 * 读当日已用次数。返回 `{day, used}`；**真读不出来一律返回 null**（而不是 0）。
 *
 * ⚠ 但"文件还不存在"（ENOENT）**不是**读不出来 —— 那是"今天还没调用过"，
 *   必须算 0，否则**第一次调用就被自己的预算闸拒掉**（实测踩过：headless 探针
 *   在干净临时目录里 3 次调用全被拒、`log=0`，看上去像"预算闸生效了"，其实是它把正常路径也堵死了）。
 *   真正要拒的是「文件在、但 JSON 坏了 / 权限不对」——那时把它当 0 会让上限静默失效
 *   （本仓 `positions.json` 那条纪律同源：「读不出来 ≠ 空」）。
 */
function readUsage(fp) {
  let raw = null;
  try {
    raw = fs.readFileSync(fp, "utf8");
  } catch (e) {
    if (e && e.code === "ENOENT") return { day: dayKey(), used: 0 };   /* 文件还没建 = 今天还没用过 */
    return null;                                                       /* 权限/IO 故障 ⇒ 判不了 */
  }
  try {
    const j = JSON.parse(raw);
    if (!j || typeof j !== "object") return null;
    if (j.day !== dayKey()) return { day: dayKey(), used: 0 };          /* 跨日 ⇒ 归零 */
    return { day: j.day, used: Math.max(0, parseInt(j.used, 10) || 0) };
  } catch (e) { return null; }                                          /* 内容坏了 ⇒ 判不了，不当作 0 */
}

function writeUsage(fp, used) {
  try {
    fs.mkdirSync(path.dirname(fp), { recursive: true });
    const tmp = fp + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ day: dayKey(), used: used, ts: new Date().toISOString() }) + "\n", "utf8");
    fs.renameSync(tmp, fp);                    /* 原子落盘：半截文件会被 readUsage 判为读不出 */
    return true;
  } catch (e) { return false; }
}

/* ---------------------------------------------------------------------------
 * ④ 串行 + 间隔（限流的"止损"面）与状态
 * -------------------------------------------------------------------------*/

const state = {
  level: "normal",        /* normal | pow | limited | unavailable */
  reason: null,           /* 人可读的原因（限速/不可用） */
  calls: 0,               /* 本进程发起次数 */
  powSolved: 0,           /* 解过几次 PoW */
  powMs: 0,               /* 解 PoW 累计耗时 */
  lastGapMs: 0,
  overBudget: 0,          /* 因预算被拒次数 */
  errors: 0
};

let _lastAt = 0;            /* 上次真正发请求的时刻（串行闸用） */
let _chain = Promise.resolve();   /* 单飞队列：所有请求排队，绝不并发 */

const sleep = ms => new Promise(r => setTimeout(r, ms));

/** 把一次调用排进全局串行队列，并保证两次请求之间至少 gapMs。 */
function queued(fn) {
  const run = _chain.then(async () => {
    const gap = state.level === "limited" ? gapMsOf() * THROTTLED_GAP_MULT : gapMsOf();
    const wait = _lastAt + gap - Date.now();
    if (wait > 0) await sleep(wait);
    _lastAt = Date.now();
    state.lastGapMs = gap;
    return fn();
  });
  /* 队列本身的错误不能污染后续排队（每个调用各自 catch 自己的错误） */
  _chain = run.then(() => undefined, () => undefined);
  return run;
}

/* ---------------------------------------------------------------------------
 * ⑤ PoW（实测：616ms / 362605 次哈希；分片让路，不整进程停顿）
 * -------------------------------------------------------------------------*/

/** 纯函数：数一个 buffer 的前导 0 位（测试直接喂向量） */
function leadingZeroBits(buf) {
  let bits = 0;
  for (const b of buf) {
    if (b === 0) { bits += 8; continue; }
    for (let i = 7; i >= 0; i--) { if ((b >> i) & 1) return bits; bits++; }
    return bits;
  }
  return bits;
}

/** 纯函数：按契约算一次哈希的前导 0 位 */
function powBits(challenge, nonce) {
  return leadingZeroBits(crypto.createHash("sha256").update(String(challenge) + ":" + String(nonce)).digest());
}

/**
 * 解 PoW：找 nonce 使前 `difficulty` 位为 0。
 * **异步分片**：每 `CHUNK` 次哈希让出一次事件循环 —— 服务器上解谜不能把 HTTP 响应卡住。
 * @param {object} [o] { maxMs, chunk, hardMax } —— 测试用小 maxMs 制造"解不出来"
 * @returns {Promise<{nonce:string, hashes:number, ms:number}|null>} 解不出 / 超时 ⇒ null
 */
async function solvePow(challenge, difficulty, o) {
  const opt = o || {};
  const chunk = opt.chunk || 8192;
  const maxMs = opt.maxMs == null ? 30000 : opt.maxMs;
  const hardMax = opt.hardMax == null ? 5000000 : opt.hardMax;
  const diff = Math.max(0, parseInt(difficulty, 10) || 0);
  const t0 = Date.now();
  let n = 0;
  while (n < hardMax) {
    for (let i = 0; i < chunk; i++, n++) {
      if (powBits(challenge, n) >= diff) return { nonce: String(n), hashes: n + 1, ms: Date.now() - t0 };
    }
    await sleep(0);                            /* 让路：解谜期间服务器仍能响应请求 */
    if (Date.now() - t0 > maxMs) return null;
  }
  return null;
}

/* ---------------------------------------------------------------------------
 * ⑤b 兜底 REST（**只为 PoW 重发而存在**）
 *
 * 为什么需要它（实测过的 SDK 缺口）：PoW 的重发必须带 `X-PoW` 请求头，而官方 SDK 的
 *   `request(path, params)` **没有暴露自定义请求头**（`Authorization` 是它内部按 Key 加的）
 *   ⇒ 只靠 SDK **无法**完成 PoW 重发。所以这里留一条最小 REST 通道，**只在 429 解谜之后用**；
 *   正常取数一律走 SDK（这条通道不是"第二套实现"，只是一个头）。
 * 实测判据：带 `X-PoW: <challenge>.<nonce>` 重发 ⇒ 429 转 200（616ms 解出 difficulty=18）。
 * -------------------------------------------------------------------------*/

/**
 * 发一次 GET，返回**原始信封** `{status, body}`。仅在 PoW 重发时使用。
 * @param {object} [o] { fetch } —— `fetch(url, init)` 可注入（离线测试用）
 */
function restGet(pathname, params, o) {
  const opt = o || {};
  const iface = opt.fetch || (typeof fetch === "function" ? fetch : null);   /* Node ≥18 自带 */
  const qs = new URLSearchParams(params || {}).toString();
  const url = DEFAULT_BASE + pathname + (qs ? "?" + qs : "");
  if (!iface) return Promise.reject(new Error("没有可用的 fetch 实现"));
  return Promise.resolve(iface(url, { headers: Object.assign({ Authorization: "Bearer " + apiKey(opt.env) }, opt.headers || {}) }))
    .then(async (r) => {
      const text = await r.text();
      let body = null;
      try { body = JSON.parse(text); } catch (e) { body = { raw: text.slice(0, 500) }; }
      return { status: r.status, body: body, headers: r.headers };
    });
}

/* ---------------------------------------------------------------------------
 * ⑥ 信封归一
 *
 * 官方 SDK 的方法**已经把信封剥开**返回 `Row[]`/对象，但服务端有两类**必须识别**的形态：
 *   · `ok:false`（上游取数失败，**不扣次数**）—— SDK 会抛 UpstreamError/EmptyResultError；
 *   · `data` 是**字符串**（大量"表格类"端点返回 Markdown 正文，而不是行数组）——
 *     实测 `/v1/screen`、`/v1/sector` 都是这样；把它当成行数组用会得到"长度为 1 的字符串数组"这种静默错数。
 * 所以 `norm()` 是唯一入口：调用方只认 `{ok, data, notFound, reason}`。
 * -------------------------------------------------------------------------*/

/** 归一一个 SDK 的返回值为 `{ok, data, notFound, reason, rows, text}`。
 *
 * ⚠ 实测（2026-10-08，真 SDK）：`health()` 返回的是**信封本体** `{ok:true, uptime_s, data_ready, tiers}`
 *   —— **没有 `data` 字段**。早先的写法"信封 ⇒ 只看 `v.data`"会把它判成 `notFound`（"空结果"），
 *   于是自检把一次**成功**的健康检查印成失败。判据是 `ok`，不是"有没有 data"。
 */
function norm(v) {
  if (v == null) return { ok: false, notFound: true, data: null, reason: "空结果（上游无数据）", rows: null, text: null };
  /* 信封形态（raw:true 或自己兜 REST 时） */
  if (typeof v === "object" && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, "ok")) {
    if (!v.ok) return { ok: false, notFound: true, data: null, reason: String(v.error || v.msg || "ok:false").slice(0, 300), rows: null, text: null };
    /* ok:true：有 data 就剥开它（行/文本都在那里面），没有就**整封对象**当结果 */
    if (Object.prototype.hasOwnProperty.call(v, "data")) return norm(v.data);
    return { ok: true, data: v, notFound: false, rows: null, text: null, reason: null };
  }
  if (Array.isArray(v)) return { ok: true, data: v, notFound: v.length === 0, rows: v, text: null, reason: v.length ? null : "空数组" };
  if (typeof v === "string") return { ok: true, data: v, notFound: !v.trim(), rows: null, text: v, reason: !v.trim() ? "空文本" : null };
  if (typeof v === "object") return { ok: true, data: v, notFound: false, rows: null, text: null, reason: null };
  return { ok: false, notFound: false, data: null, reason: "无法识别的返回形态：" + typeof v, rows: null, text: null };
}

/* ---------------------------------------------------------------------------
 * ⑦ 错误分档
 * -------------------------------------------------------------------------*/

/** 从错误里取出 HTTP 状态码（SDK 的错误类都带 status 字段）。 */
function statusOf(e) { return e && (e.status || e.statusCode) || null; }

/** 从错误 / 响应体里取出 pow 块（有的实现把它挂在 error 上）。 */
function powOf(e) {
  if (!e) return null;
  const cand = e.pow || (e.body && e.body.pow) || (e.data && e.data.pow);
  if (cand && cand.challenge) return cand;
  return null;
}

/** 从错误里取 `escalation`（实测有 `pow_required` / `throttle` 两档，后者解 PoW 也无效）。 */
function escalationOf(e) {
  if (!e) return null;
  return e.escalation || (e.body && e.body.escalation) || null;
}

/**
 * 方法 → REST 路径与参数（**只为 429 探针与 PoW 重发而存在**，不是第二套取数实现）。
 *
 * 为什么必须有它：实测（2026-10-08，真 SDK 0.1.11）`RateLimitError` 只带 `{status:429, name}`
 *   —— 服务端 429 响应体里的 `pow` / `escalation` **被 SDK 丢掉了**。而那两样正是
 *   "该解谜还是该等次日"的唯一判据（`escalation:"throttle"` 时解 PoW 无效）。
 *   ⇒ 只能在 429 之后**再读一次**那个响应体（直接打 REST，**不扣次数**：服务端对失败/空结果退回计费）。
 * 参数按 **SDK 自己的调用签名**拼（与 `api` 里的调用点一一对应），保证探针发的就是同一个请求。
 */
const ENDPOINTS = {
  health: { path: "/v1/health", params: () => ({}) },
  usage: { path: "/v1/usage", params: () => ({}) },
  changedist: { path: "/v1/changedist", params: () => ({}) },
  sector: { path: "/v1/sector", params: () => ({}) },
  /* ★ 2026-10-08：`code` 接受**逗号分隔的多只**（实测 300 只 = 9000 行、一只不丢；975 只一次会丢 9 只
   *   ⇒ 分块与"到齐"断言在 `src/fetch/ashare_quote.js`）。返回 `每只 × 30 行`，每行带 `symbol` 可归组。 */
  quote: { path: "/v1/quote", params: (a) => ({ code: a[0] }) },
  fund: { path: "/v1/fund", params: (a) => ({ code: a[0] }) },
  chip: { path: "/v1/chip", params: (a) => ({ code: a[0] }) },
  kline: { path: "/v1/kline", params: (a) => ({ code: a[0], period: a[1] || "day", count: a[2] || 30 }) },
  /* ★ 2026-11-14：`/v1/snapshot-batch` 走下面的 `request` 直连（SDK 无此方法）；分块/判读见 ashare_pe_batch.js */
  request: { path: null, params: (a) => a[1] || {} }          /* path 由首个参数给 */
};

/** 取某次调用的 `{path, params}`（探针与重发共用；认不出来返回 null，**不猜**）。 */
function endpointOf(method, args, o) {
  if (o && o.endpoint) return { path: String(o.endpoint), params: (o.endpointParams || {}) };
  const e = ENDPOINTS[method];
  if (!e) return null;
  const a = args || [];
  const p = method === "request" ? (a[0] || e.path) : e.path;
  if (!p) return null;
  let ps = {};
  try { ps = e.params(a) || {}; } catch (x) { ps = {}; }
  return { path: p, params: ps };
}

/* ---------------------------------------------------------------------------
 * ⑧ 主调用
 * -------------------------------------------------------------------------*/

/** 造一个 SDK 客户端（只在真调用时造一次） */
let _cli = null, _cliKey = null;
function clientOf(opts) {
  if (opts && opts.client) return opts.client;        /* 测试注入 */
  const s = sdk();
  if (!s.mod) return null;
  const key = opts && opts.apiKey != null ? String(opts.apiKey).trim() : apiKey();
  /* Key 变了就重建（同一进程换 Key 的运维场景） */
  if (!_cli || _cliKey !== key) {
    const Ctor = s.Ctor;
    _cli = new Ctor({ apiKey: key, ...(opts && opts.clientOpts ? opts.clientOpts : {}) });
    _cliKey = key;
  }
  return _cli;
}

/**
 * 唯一对外调用口。所有 ashareapi 取数都必须经过它（测试有静态守卫钉这一点）。
 *
 * @param {string} method SDK 方法名（如 "fund" / "sector" / "chip"）
 * @param {any[]}  args   传给方法的参数
 * @param {object} [opts] { client, env, apiKey, timeoutMs, pow:{maxMs,chunk}, noBudget, noPow }
 * @returns {Promise<{ok:boolean, data:any, rows:any[]|null, text:string|null, notFound:boolean,
 *                    reason:string|null, state:string, ms:number}>}
 *          `state` ∈ ok | not_configured | over_budget | limited | pow_failed | upstream_fail | threw
 */
async function call(method, args, opts) {
  const o = opts || {};
  const t0 = Date.now();
  const env = o.env || process.env;
  const fin = (patch) => Object.assign({ ok: false, data: null, rows: null, text: null, notFound: false, reason: null, state: "threw", ms: Date.now() - t0 }, patch);

  /* ① 可用性：SDK 不在（或没注入 client）⇒ **明确降级**，绝不去联网假装有数 */
  const cli = clientOf(o);
  if (!cli || typeof cli[method] !== "function") {
    state.level = "unavailable";
    state.reason = cli ? ("SDK 没有方法 " + method) : sdk().err;
    return fin({ state: "not_configured", reason: state.reason });
  }

  /* ② 预算闸（写数据根的日计数；到顶一律拒绝，不偷偷超支） */
  const fp = usageFile(env);
  const maxDay = maxPerDayOf(env);
  let used = null;
  if (!o.noBudget && maxDay > 0) {
    const u = readUsage(fp);
    if (u === null) {
      /* 台账读不出来：**拒绝**而不是当 0（否则预算闸静默失效）。测试注入 noBudget 可绕过。 */
      state.overBudget++;
      return fin({ state: "over_budget", reason: "预算台账读不出来（" + fp + "）⇒ 拒绝调用，避免静默超支" });
    }
    used = u.used;
    if (used >= maxDay) {
      state.overBudget++;
      return fin({ state: "over_budget", reason: "已达当日上限 " + used + "/" + maxDay + "（ASHARE_MAX_CALLS_PER_DAY 可调）" });
    }
  }

  /* ③ 串行 + 间隔地发出去，失败按分档处理 */
  const timeoutMs = o.timeoutMs || DEFAULT_TIMEOUT_MS;
  const doIt = async (usePow) => {
    const p = Promise.resolve().then(() => cli[method].apply(cli, args || []));
    if (!timeoutMs) return p;
    let timer = null;
    const to = new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error("超时 " + timeoutMs + "ms"), { timeout: true })), timeoutMs); });
    try { return await Promise.race([p, to]); } finally { if (timer) clearTimeout(timer); }
  };

  try {
    state.calls++;
    let v = await queued(() => doIt(false));
    state.level = "normal"; state.reason = null;
    if (used != null) writeUsage(fp, used + 1);
    const n = norm(v);
    if (o.keepMeta && v && typeof v === "object" && !Array.isArray(v) && v.ok && v.data) { n.meta = {}; ["preclose_px", "open_px", "up_px", "down_px", "hprice", "lprice", "is_limit_up", "is_limit_down", "date", "code", "count"].forEach(k => { if (v[k] !== undefined) n.meta[k] = v[k]; }); }   /* ★ 2026-11-17 opt-in 带出信封 meta（竞价判定用）；norm 默认契约不变，429+PoW 路仍只回 rows */
    return fin(Object.assign({ ok: true, state: "ok" }, n));
  } catch (e) {
    const st = statusOf(e);
    const esc = escalationOf(e);
    const pow = powOf(e);

    /* 429：**先看是不是"降配额"档** —— 那一档解 PoW 也没用（实测原文如此），如实上报。
     * ⚠ SDK 把 429 的响应体丢了（只留 status/name）⇒ 这里**再读一次**那个响应体拿 pow/escalation。
     *   这是一次额外请求，但**不扣次数**（服务端对失败/空结果退回计费），且只在 429 时发生。 */
    if (st === 429 || pow || esc) {
      let powUse = pow, escUse = esc;
      if (!powUse && !escUse) {
        const ep = endpointOf(method, args, o);
        if (ep) {
          try {
            const pr = await queued(() => restGet(ep.path, ep.params, { fetch: o.fetch, env: env }));
            const b = (pr && pr.body) || null;
            if (b) { escUse = b.escalation || null; powUse = (b.pow && b.pow.challenge) ? b.pow : null; }
            state.lastProbe = { status: pr && pr.status, escalation: escUse, hasPow: !!powUse, error: b && (b.error || b.msg) || null };
          } catch (e2) { state.lastProbe = { error: String(e2 && e2.message || e2).slice(0, 200) }; }
        } else {
          state.lastProbe = { error: "方法 " + method + " 没有登记端点参数 ⇒ 读不到 429 的响应体" };
        }
      }
      if (escUse === "throttle") {
        state.level = "limited";
        state.reason = "Key 被风控降配额（escalation=throttle）—— 解 PoW 后仍限速；等次日或找服务方解绑";
        state.errors++;
        return fin({ state: "limited", reason: state.reason, notFound: false });
      }
      if (!powUse) {
        state.level = "pow"; state.reason = "429 且响应体里没有 PoW 挑战（或已禁用解谜）";
        state.errors++;
        return fin({ state: "pow_failed", reason: state.reason });
      }
      if (o.noPow) {
        state.level = "pow"; state.reason = "429 且已禁用解谜（noPow）";
        state.errors++;
        return fin({ state: "pow_failed", reason: state.reason });
      }
      /* 解一次 PoW 再试（**只试一次**：解谜是"止损"手段，不是重试策略） */
      const sol = await solvePow(powUse.challenge, powUse.difficulty, o.pow);
      state.powSolved++;
      if (!sol) {
        state.level = "pow"; state.reason = "PoW 未能在限时内解出（difficulty=" + powUse.difficulty + "）";
        state.errors++;
        return fin({ state: "pow_failed", reason: state.reason });
      }
      state.powMs += sol.ms;
      /* 重发：**必须带 X-PoW 头** ⇒ 走 ⑤b 的兜底 REST（SDK 没有自定义头通道，实测如此）。 */
      const ep2 = endpointOf(method, args, o);
      if (!ep2) {
        state.errors++;
        return fin({ state: "pow_failed", reason: "解出 PoW 但不知道往哪重发（方法 " + method + " 没登记端点）" });
      }
      try {
        const r = await queued(() => restGet(ep2.path, ep2.params, {
          fetch: o.fetch, env: env,
          headers: Object.assign({ "X-PoW": powUse.challenge + "." + sol.nonce }, o.headers || {})
        }));
        if (r.status === 200 && r.body && r.body.ok) {
          state.level = "normal"; state.reason = null;
          if (used != null) writeUsage(fp, used + 1);
          return fin(Object.assign({ ok: true, state: "ok" }, norm(r.body.data)));
        }
        if (r.status === 429) {
          state.level = "limited";
          state.reason = "带 X-PoW 重发仍 429（" + String(r.body && (r.body.error || r.body.msg) || "").slice(0, 120) + "）—— 属「降配额」档，解 PoW 无效";
          state.errors++;
          return fin({ state: "limited", reason: state.reason });
        }
        state.errors++;
        return fin({ state: "upstream_fail", notFound: r.status === 404, reason: "带 PoW 重发 HTTP " + r.status + "：" + String(r.body && (r.body.error || r.body.msg) || "").slice(0, 160) });
      } catch (e2) {
        state.errors++;
        return fin({ state: "pow_failed", reason: "带 PoW 重发失败：" + (e2 && e2.message ? e2.message : e2) });
      }
    }

    /* 上游失败 / 空结果：**不扣次数**（服务端口径），如实说 */
    const notFound = /EmptyResult/i.test(e && e.name || "") || st === 404;
    state.errors++;
    return fin({
      state: notFound ? "ok" : "upstream_fail",
      ok: false, notFound: notFound,
      reason: String(e && e.message ? e.message : e).slice(0, 300)
    });
  }
}

/* ---------------------------------------------------------------------------
 * ⑨ 对外面
 * -------------------------------------------------------------------------*/

/** 现在能不能用（SDK 在不在）；**不联网**。 */
function available() {
  const s = sdk();
  return { ok: !!s.mod, path: s.path, reason: s.err };
}

/** 人可读状态（给健康面/诊断用；**不含 Key**） */
function status() {
  const s = sdk();
  const fp = usageFile();
  const u = readUsage(fp);
  return {
    sdk: { installed: !!s.mod, path: s.path, reason: s.err },
    key: maskKey(apiKey()),
    level: state.level,
    reason: state.reason,
    calls: state.calls,
    errors: state.errors,
    overBudget: state.overBudget,
    pow: { solved: state.powSolved, ms: state.powMs },
    budget: { file: fp, day: dayKey(), used: u === null ? null : u.used, max: maxPerDayOf(), readable: u !== null },
    gapMs: gapMsOf()
  };
}

/* 便利包装：只暴露本项目真正要用的几个（新增端点时在这里加一行，别在调用方拼方法名） */
const api = {
  /* 全市场：板块行情（行业/概念，一条调用拿全） */
  sector: (opts) => call("sector", [], opts),
  /* 全市场：涨跌分布/市场广度（免费端点） */
  changedist: (opts) => call("changedist", [], opts),
  /* 单只：资金流（当日 + 5/10/20 日**聚合**，无逐日序列） */
  fund: (code, opts) => call("fund", [code], opts),
  /* ★ 批量行情：`codes` 可以是逗号分隔的多只（返回 每只×30 行）。分块与到齐断言见 ashare_quote.js */
  quote: (codes, opts) => call("quote", [codes], opts),
  /* ★ 批量画像（pro，≤200 只/次）：走 `request` 直连（SDK 没有这个方法）；判读见 ashare_pe_batch.js */
  snapshotBatch: (codes, opts) => call("request", ["/v1/snapshot-batch", { codes: Array.isArray(codes) ? codes.join(",") : String(codes || "") }], opts),
  /* 单只：筹码分布（获利盘/平均成本/集中度） */
  chip: (code, opts) => call("chip", [code], opts),
  /* 单只：日线（免费；**单次上限 250 根**，实测如此） */
  kline: (code, period, count, opts) => call("kline", [code, period || "day", count || 30], opts),
  /* 单只：全历史日线（付费；**末根可能落后数日**，且独立日额度 200） */
  klineFull: (code, fq, opts) => call("request", ["/v1/kline-full", { code: code, fq: fq || "qfq" }], opts),
  /* 健康（免费；用于探活与额度核对） */
  health: (opts) => call("health", [], opts),
  usage: (opts) => call("usage", [], opts)
};

module.exports = {
  /* 对外 */
  call, api, available, status,
  /* 纯函数（可单测，无副作用） */
  norm, leadingZeroBits, powBits, dayKey, maskKey, apiKey, maxPerDayOf, gapMsOf, usageFile,
  /* 注入/维护面 */
  solvePow, restGet, readUsage, writeUsage, _resetSdk, _state: state, SDK_NAME, DEFAULT_BASE, DEFAULT_MAX_PER_DAY
};
