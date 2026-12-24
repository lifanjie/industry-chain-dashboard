const DATA = require("../../data_root.js").DATA;   /* 工程化 P4：生成数据在 data/（URL 名不变，磁盘位置变了） */
/* =============================================================================
 * auth_core.js — 账号与鉴权路由模块（零外部依赖，Node 内置 crypto）
 * ⚠ 会话的**存储/生命周期**在 `auth_sessions.js`（内存 Map + sessions.json + 上限 + 清盘）；
 *   本模块只管账号、口令、限速与路由，外加"组装/清除 Cookie"和"token → 当前用户"。
 *
 * 能力：
 *   · 用户库 users.json（scrypt 加盐哈希存密，绝不明文）
 *   · 首个管理员默认 admin / admin（首次启动自动创建，登录页会提示尽快改密）
 *   · 会话：HttpOnly Cookie（dsh_sid，SameSite=Lax），默认 7 天；「记住我」30 天
 *   · 路由：POST /api/auth/{login,register,logout,pass}、GET /api/auth/me
 *          会话台账：GET /api/auth/sessions（本人设备，只回 sid）、POST /api/auth/sessions/revoke
 *          管理员：GET /api/users、POST /api/users/{reset,delete,role}
 *   · 访问守卫：requireAuth() —— 页面请求 302 到 /login，接口请求 401 JSON
 *   · 登录限速：同一 IP 连续失败 5 次锁定 5 分钟（失败提示带**剩余次数**）
 *   · 注册限速：同一 IP 每 10 分钟最多建 10 个账号（防刷号 + 防 scrypt CPU 拖垮）
 *   · 口令策略：≥8 位，且拒绝常见弱口令 / 纯数字 / 单字符重复 / 与用户名相同
 *     （`weakReason()` 是**唯一实现**；前端唯一副本在 `public/js/pw_policy.js`，
 *      由 test/test_auth.js 用同一批口令向量对拍防漂移）
 *   · 请求体：只收 application/json（415）、>64KB 回 413、半开连接 10s 回 408 —— 都回 JSON，
 *     不再用 `req.destroy()` 把连接掐掉（客户端只会看到"网络错误"，分不清是谁的问题）
 *   · 客户端 IP：默认**只信 socket 地址**（XFF 可伪造）；部署在反代后面时设
 *     `TRUSTED_PROXY=1`（或可信代理 IP 列表）才按 X-Forwarded-For 的**最右**一跳算
 *   · scrypt 全走**异步**（`crypto.scrypt`）：同步版一次 40–80ms 会堵住事件循环，
 *     并发登录/注册时互相排队；异步化后哈希结果逐字节不变，但不再阻塞别的请求
 *
 * 用法（server.js）：
 *   const auth = require("./auth_core.js");
 *   auth.init(DATA);                                   // 建库/建管理员
 *   if (auth.handle(req, res, u)) return;              // 命中鉴权路由
 *   const me = auth.requireAuth(req, res, u, isPage);  // 未登录返回 false 并已响应
 *   auth.isAdmin(me), auth.currentUser(req)
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
/* 会话台账（内存 + sessions.json）独立成模块：本文件只负责"账号/口令/路由"，
 * 会话的生命周期、持久化、设备列表都在那边（见其文件头注释的边界说明）。 */
const sessions = require("./auth_sessions.js");

const USERS_FILE = "users.json";
const COOKIE = "dsh_sid";
const SESSION_TTL = 7 * 24 * 3600 * 1000;      // 7 天
const REMEMBER_TTL = 30 * 24 * 3600 * 1000;    // 「记住我」30 天
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const REG_MAX = 10;              // 注册限速：同一 IP 每窗口最多建多少账号
const REG_WINDOW_MS = 10 * 60 * 1000;
const NAME_RE = /^[A-Za-z0-9_\u4e00-\u9fa5-]{2,20}$/;
const PASS_MIN = 8;              // 最短口令：toC 底线（原 4 位太弱，scrypt 挡不住字典/撞库）
const PASS_MAX = 64;             // 上限：scrypt 的入参不设上限等于给攻击者一个免费的 CPU 放大器
const SCRYPT_LEN = 64;
/* 限速表（fails / regLimits）的清理周期。会话表的清理周期在 `auth_sessions.js` 里，
 * 两边读同一个 `AUTH_PRUNE_MS`（生产默认 1 小时，测试可压到几百毫秒）。 */
const PRUNE_MS = Math.max(200, parseInt(process.env.AUTH_PRUNE_MS || "3600000", 10) || 3600000);
const BODY_MAX = 64 * 1024;      // 鉴权请求体最大 64KB（这些接口的载荷都是几十字节）

let DIR = DATA;
let users = [];            // [{name, pass, salt, role, created, lastLogin, mustChange}]
const fails = new Map();      // ip → { n, until }
const regLimits = new Map();  // ip → { n, since }

/* ---------- 工具 ---------- */
const nowIso = () => new Date().toISOString();
/* 哈希：**异步版**是生产路径（见文件头）。同步版只留给启动期建默认管理员/DUMMY ——
 * 那时还没有任何请求在跑，阻塞一下无所谓；两个版本参数一致，产生的哈希逐字节相同。 */
const hash = (pass, salt) => crypto.scryptSync(String(pass), salt, SCRYPT_LEN).toString("hex");
const hashAsync = (pass, salt) => new Promise((res, rej) => {
  crypto.scrypt(String(pass), salt, SCRYPT_LEN, (e, k) => e ? rej(e) : res(k.toString("hex")));
});
async function verifyAsync(pass, salt, expect) {
  try {
    const got = Buffer.from(await hashAsync(pass, salt), "hex");
    const want = Buffer.from(expect, "hex");
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch (e) { return false; }
}
const newSalt = () => crypto.randomBytes(16).toString("hex");
/* 客户端 UA（台账字段，只在建会话时取一次；token 的生成搬去了 auth_sessions） */
const uaOf = req => String((req && req.headers && req.headers["user-agent"]) || "").slice(0, 160);
/* 随机强口令（管理员重置时默认）：去掉易混淆字符 0/O/1/l/I，12 位，满足 PASS_MIN */
const PASS_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const strongPass = (len = 12) => {
  const r = crypto.randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += PASS_CHARS[r[i] % PASS_CHARS.length];
  return s;
};
/* ---------- 口令策略（**唯一实现**） ----------
 * 前端 auth_app.js 的 `COMMON_PASS` / `weakReason` 必须是本行的逐字副本（只用于即时提示，
 * 判定权在服务端）；`test/test_auth.js` 会比对两处清单，防漂移。
 * 为什么要有它：原来只判长度 ⇒ `12345678`、`aaaaaaaa`、`admin123` 全都能注册，
 * 而登录页的强度提示只是"建议"，绕过前端直接打接口就进去了。 */
const COMMON_PASS = ["12345678", "123456789", "1234567890", "123456789a", "password",
  "passw0rd", "password1", "admin123", "admin888", "administrator", "qwertyui", "qwerty123",
  "abc12345", "a1234567", "1qaz2wsx", "iloveyou", "woaini1314", "5201314520", "88888888", "66666666"];
function weakReason(pass, name) {
  const p = String(pass == null ? "" : pass);
  if (p.length < PASS_MIN) return "密码至少 " + PASS_MIN + " 位";
  if (p.length > PASS_MAX) return "密码最多 " + PASS_MAX + " 位";
  if (COMMON_PASS.indexOf(p.toLowerCase()) >= 0) return "这个密码太常见（易被撞库），请换一个";
  if (name && p.toLowerCase() === String(name).trim().toLowerCase()) return "密码不能与用户名相同";
  if (/^(.)\1+$/.test(p)) return "密码不能是同一个字符重复（如 aaaaaaaa）";
  if (/^\d+$/.test(p)) return "密码不能是纯数字，请混合字母或符号";
  return null;
}
/* 抗用户名枚举：用户不存在时也做一次等价 scrypt 校验，
 * 否则"用户不存在→快返回 / 用户存在→慢校验"的时间差会泄露账号是否存在 */
const DUMMY = (() => { const s = newSalt(); return { salt: s, pass: hash("~dummy~", s) }; })();
const findUser = name => users.find(u => u.name.toLowerCase() === String(name || "").trim().toLowerCase());

/* ---------- 用户库 ---------- */
function userPath() { return path.join(DIR, USERS_FILE); }
/* 返回 true = 文件存在且已载入；false = 文件不存在（首次运行）。
 * 解析失败**抛出**，由 init 决定拒绝启动 —— 原先 catch 里置空 users，
 * 于是"文件损坏"和"首次运行"无法区分：下次启动会重建 admin/admin 并覆盖账号库（实测复现，所有账号丢失）。 */
function load() {
  const p = userPath();
  if (!fs.existsSync(p)) { users = []; return false; }
  const j = JSON.parse(fs.readFileSync(p, "utf8"));
  if (!j || !Array.isArray(j.users)) throw new Error("users 字段缺失或不是数组");
  users = j.users;
  return true;
}
/* 原子写：先写 .tmp 再 rename，避免写一半（断电/磁盘满）把账号库截断 */
function save() {
  const p = userPath();
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify({ updated: nowIso(), users: users }, null, 1));
  try { fs.chmodSync(tmp, 0o600); } catch (e) { }   // 口令哈希库只许本进程读（Windows 下是 no-op）
  fs.renameSync(tmp, p);
}
/* 启动期用（同步哈希，见 hash 的注释）：只在首次运行建 admin/admin 时走一次 */
function addUserSync(name, pass, role) {
  const salt = newSalt();
  const u = { name: name, salt: salt, pass: hash(pass, salt), role: role || "user", created: nowIso(), lastLogin: null };
  users.push(u);
  save();
  return u;
}
/* 注册用（异步哈希，不堵事件循环） */
async function addUser(name, pass, role) {
  const salt = newSalt();
  const u = { name: name, salt: salt, pass: await hashAsync(pass, salt), role: role || "user", created: nowIso(), lastLogin: null };
  users.push(u);
  save();
  return u;
}
function init(dir) {
  DIR = dir || DATA;
  let existed = false;
  try { existed = load(); }
  catch (e) {
    console.error("[auth] ✗ users.json 无法解析（" + e.message + "）");
    console.error("[auth] 拒绝启动，以免把它当成空库并重建默认账号覆盖现有账号。");
    console.error("[auth] 处理办法：修复或移走 " + userPath() + " 后重启；若确认无需保留，删除该文件即可重建 admin/admin。");
    process.exit(1);
  }
  if (!existed && !users.length) {
    addUserSync("admin", "admin", "admin");
    users[0].mustChange = true;      // 默认口令 → 提示尽快修改
    console.log("[auth] 已创建默认管理员：admin / admin（请尽快用「修改密码」改成强口令）");
  }
  console.log("[auth] 用户库 " + userPath() + "：" + users.length + " 个账号（管理员 " + users.filter(u => u.role === "admin").length + " 个）");
  sessions.init(DIR);   // 会话台账：重启后恢复未过期会话（不然每次发布/重启都让所有人掉线）+ 自己起清理周期
  // 限速表防无限增长（会话表的清理由 auth_sessions 自己负责）
  setInterval(() => {
    const t = Date.now();
    fails.forEach((v, k) => { if (v.until < t) fails.delete(k); });
    regLimits.forEach((v, k) => { if (t - v.since >= REG_WINDOW_MS) regLimits.delete(k); });
  }, PRUNE_MS).unref();
}

/* ---------- Cookie / 会话 ---------- */
function parseCookies(req) {
  const out = {};
  /* decodeURIComponent 对 "%" 这类畸形输入会抛 URIError；
   * 而这里在**任何鉴权之前**执行 → 一个伪造 Cookie（Cookie: x=%）就能把进程打挂（实测复现）。
   * 解不开就按原始串存，绝不抛。 */
  const dec = s => { try { return decodeURIComponent(s); } catch (e) { return s; } };
  (req.headers.cookie || "").split(";").forEach(kv => {
    const i = kv.indexOf("=");
    if (i > 0) out[kv.slice(0, i).trim()] = dec(kv.slice(i + 1).trim());
  });
  return out;
}
/* 是否处于 HTTPS（直接 TLS 或经 nginx 反代）：
 * 直连时看 socket.encrypted；经反代时看 X-Forwarded-Proto。
 * 用途：给会话 Cookie 加 Secure 标记 —— 原实现**没有 Secure**，
 * 于是浏览器在 http:// 下也会把会话 Cookie 发出去；
 * 若站点同时留了 80 端口（或靠 301 跳转），局域网内可在跳转前截获会话。 */
function isSecureReq(req) {
  try {
    if (req.socket && req.socket.encrypted) return true;
    const xf = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim().toLowerCase();
    return xf === "https";
  } catch (e) { return false; }
}
/* ---------- 会话（Cookie 组装 + 用户解析） ----------
 * 会话的**存储与生命周期**已拆到 `auth_sessions.js`（内存 Map + sessions.json 0600 + 上限 + 清盘）。
 * 这里只做两件与本模块相关的事：
 *   · 组装/清除 Cookie（`Secure` 判定要用 req，属于 HTTP 层）；
 *   · 把 token 解析成"当前用户"（要查 users.json）。
 * ttl 可传：登录默认 7 天，「记住我」30 天（Max-Age 与 sessions.json 的 exp 同步）。 */
function setSession(res, name, req, ttl) {
  const life = ttl || SESSION_TTL;
  const token = sessions.create({
    name: name, ttl: life, ip: ipOf(req), ua: uaOf(req), remember: life > SESSION_TTL
  });
  res.setHeader("Set-Cookie", COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    Math.floor(life / 1000) + (isSecureReq(req) ? "; Secure" : ""));
  return token;
}
function clearSession(req, res) {
  const t = parseCookies(req)[COOKIE];
  if (t) sessions.remove(t);
  res.setHeader("Set-Cookie", COOKIE + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + (isSecureReq(req) ? "; Secure" : ""));
}
function currentUser(req) {
  const t = parseCookies(req)[COOKIE];
  if (!t) return null;
  const s = sessions.get(t);            // 过期条目由台账自己丢弃（并标记写回）
  if (!s) return null;
  const u = findUser(s.name);
  if (!u) return null;
  sessions.touch(s);                    // 最近活动：内存盖时间戳，落盘按 5 分钟节流
  return { name: u.name, role: u.role, mustChange: !!u.mustChange, lastLogin: u.lastLogin };
}
const isAdmin = me => !!(me && me.role === "admin");

/* ---------- 响应助手 ----------
 * `sendJson` 与请求体读取都收口到 `src/shared/req_body.js`（与 server.js 那份**同一个实现**）：
 * 原先两边各写一套，行为已经漂移（server.js 不校验 Content-Type、没有超时；这边 415/408 齐全），
 * 同一个看板对同一份错误请求会给出不同状态码与文案。 */
const { readJsonBody, sendJson } = require("../shared/req_body.js");
/* 鉴权接口的请求体：上限 64KB（这些接口的载荷都是几十字节）、只收 JSON 对象、带超时。
 * 半开连接（只发头、不发体）超时做成可调，只为让 test_auth.js 能在几百毫秒内验完这条路径。 */
const AUTH_BODY_TIMEOUT_MS = Math.max(200, parseInt(process.env.AUTH_BODY_TIMEOUT_MS || "10000", 10) || 10000);
const readBody = (req, res, cb) => readJsonBody(req, res, cb, { max: BODY_MAX, timeoutMs: AUTH_BODY_TIMEOUT_MS });
/* 客户端 IP。
 *
 * 默认**只信 socket 地址**：X-Forwarded-For 是客户端可自带的头，原先取它的**第一段**，
 * 而部署文档里的 nginx 用 $proxy_add_x_forwarded_for（把客户端自带的值前置）⇒
 * 攻击者每个请求换一个 XFF 就能把 5 次失败锁定绕开（实测复现）。
 *
 * 但"只信 socket"在**反代部署**下会走向另一个极端：所有请求的 socket 都是 127.0.0.1，
 * 于是登录锁定与注册限速退化成**全站共享** —— 一个人错 5 次全站 5 分钟登不上（等于一个 DoS），
 * 第 11 个注册者被 429。所以这里加一个显式开关：`TRUSTED_PROXY=1`（信任任意对端）
 * 或 `TRUSTED_PROXY=10.0.0.5,127.0.0.1`（只信任这些对端）时，取 XFF 的**最右**一跳 ——
 * nginx 用 $proxy_add_x_forwarded_for 会把**它看到的真实客户端**追加在最右，左边的都可以伪造。 */
function trustedProxy() {
  const v = String(process.env.TRUSTED_PROXY || "").trim();
  if (!v || v === "0" || v === "off" || v === "false" || v === "no") return null;
  if (v === "1" || v === "on" || v === "true" || v === "yes" || v === "*") return "*";
  return v.split(",").map(s => s.trim()).filter(Boolean);
}
function ipOf(req) {
  const sock = (req.socket && req.socket.remoteAddress) || "-";
  const t = trustedProxy();
  if (!t) return sock;
  if (t !== "*" && t.indexOf(sock) < 0) return sock;      // 连接不是来自可信代理 ⇒ 继续只信 socket
  const xff = String(req.headers["x-forwarded-for"] || "").split(",").map(s => s.trim()).filter(Boolean);
  return xff.length ? xff[xff.length - 1] : sock;          // 最右一跳 = 我们自己的反代看到的对端
}
/* 注册限速：注册无鉴权且会跑一次 scrypt（重 CPU），不限速会被用来刷账号 + 拖垮 CPU。
 * 窗口内同 IP 最多 REG_MAX 次（成功/失败都计数）。 */
function regThrottled(ip) {
  const now = Date.now();
  const r = regLimits.get(ip);
  if (!r || now - r.since >= REG_WINDOW_MS) { regLimits.set(ip, { n: 1, since: now }); return false; }
  r.n++;
  return r.n > REG_MAX;
}

/* ---------- 访问守卫 ---------- */
/* 公开路径（无需登录）：登录注册页 + **它自己要加载的资源** + PWA 壳、图标。
 *
 * ⚠ 登录页的资源必须列在这里，否则整个登录页是死的：`auth.html` 能打开，
 *   但 `auth.css` / `auth_app.js` / `event_delegate.js` 都会被守卫拦成 401 JSON ——
 *   浏览器报 `Refused to apply style … MIME type ('application/json')`，脚本直接不执行。
 *   实测（真实 headless Chrome + 临时数据目录）：页面无样式、点「登录/注册」毫无反应，
 *   换设备/清缓存的新访客**根本进不去**（老访客看着正常只是因为 Service Worker 早把这些文件缓存在本地）。
 *   新增登录页资源时必须同步加进来；`test/test_auth.js` 与 `test/test_dashboard.js` 有门禁逐条核对。 */
const PUBLIC = ["/login", "/register", "/auth.html", "/auth.css", "/pw_policy.js", "/auth_app.js", "/event_delegate.js",
  "/theme_core.js", "/manifest.webmanifest", "/sw.js", "/favicon.ico"];
function isPublic(p) { return PUBLIC.indexOf(p) >= 0 || p.indexOf("/icons/") === 0; }
/* 登录后要跳回的地址（`?next=`）必须**同源相对路径**：
 * `//evil.com` 是协议相对 URL，浏览器会跳到外站 —— 这是一个开放重定向
 * （登录页拿它当 `location.href`、服务端 302 也拿它当 Location）。两端用同一套白名单。 */
function safeNext(p) {
  const s = String(p || "");
  if (s.charAt(0) !== "/" || s.charAt(1) === "/" || s.indexOf("\\") >= 0 || /[\r\n]/.test(s)) return "/storage_dashboard.html";
  return s;
}

/* 返回当前用户；未登录则响应并返回 null
 * isPage=true（HTML 页面）→ 302 跳登录页；否则 401 JSON */
function requireAuth(req, res, url, isPage) {
  const me = currentUser(req);
  if (me) return me;
  if (isPage) {
    res.writeHead(302, { Location: "/login?next=" + encodeURIComponent(safeNext(url.pathname + (url.search || ""))) });
    res.end();
  } else {
    sendJson(res, 401, { error: "unauthorized", login: "/login" });
  }
  return null;
}

/* ---------- 路由 ---------- */
/* 命中并处理返回 true */
function handle(req, res, url) {
  const p = url.pathname;
  if (p.indexOf("/api/auth/") !== 0 && p.indexOf("/api/users") !== 0) return false;

  /* 注册 */
  if (p === "/api/auth/register" && req.method === "POST") {
    const rl = regThrottled(ipOf(req));
    if (rl) return sendJson(res, 429, { error: "注册过于频繁，请稍后再试" },
      { "Retry-After": String(Math.ceil(REG_WINDOW_MS / 1000)) }), true;
    readBody(req, res, async b => {
      if (!b) return;
      const name = String(b.name || "").trim(), pass = String(b.pass || "");
      if (!NAME_RE.test(name)) return sendJson(res, 400, { error: "用户名需 2~20 位（中文/字母/数字/_/-）" });
      const weak = weakReason(pass, name);
      if (weak) return sendJson(res, 400, { error: weak });
      if (findUser(name)) return sendJson(res, 409, { error: "该用户名已被注册" });
      const u = await addUser(name, pass, "user");
      u.lastLogin = nowIso(); save();
      setSession(res, u.name, req, SESSION_TTL);
      console.log("[auth] 新用户注册：" + name + "（" + ipOf(req) + "）");
      sendJson(res, 200, { ok: true, user: { name: u.name, role: u.role, mustChange: false } });
    });
    return true;
  }

  /* 登录 */
  if (p === "/api/auth/login" && req.method === "POST") {
    readBody(req, res, async b => {
      if (!b) return;
      const ip = ipOf(req), f = fails.get(ip);
      if (f && f.n >= MAX_FAILS && Date.now() < f.until) {
        const leftMs = f.until - Date.now();
        return sendJson(res, 429, { error: "失败次数过多，请 " + Math.ceil(leftMs / 60000) + " 分钟后再试" },
          { "Retry-After": String(Math.ceil(leftMs / 1000)) });
      }
      const name = String(b.name || "").trim(), pass = String(b.pass || "");
      /* 空用户名/空密码属于"请求本身不合法"，应与"口令错误"区分开：
       * 否则客户端把字段名写错时只会看到"用户名或密码错误"，还会白吃一次失败限速计数（实测发现） */
      if (!name || !b.pass) return sendJson(res, 400, { error: "请填写用户名和密码" });
      const u = findUser(name);
      let ok = false;
      if (u) ok = await verifyAsync(pass, u.salt, u.pass);
      else await verifyAsync(pass, DUMMY.salt, DUMMY.pass);   // 抗时间差枚举（不存在的用户也跑一遍 scrypt）
      if (!ok) {
        const cur = fails.get(ip) || { n: 0, until: 0 };
        cur.n++; cur.until = Date.now() + LOCK_MS; fails.set(ip, cur);
        const left = MAX_FAILS - cur.n;
        console.log("[auth] 登录失败：" + name + "（" + ip + "，累计 " + cur.n + " 次）");
        /* 剩余次数按 **IP** 计，与账号是否存在无关 ⇒ 不会泄露"这个用户名存不存在" */
        return sendJson(res, 401, {
          error: "用户名或密码错误" + (left > 0 ? "（还可尝试 " + left + " 次）" : "（已锁定 5 分钟）"),
          left: Math.max(left, 0)
        });
      }
      fails.delete(ip);
      /* 「记住我」：勾了给 30 天，没勾仍是我行我素的 7 天（纯增量，不改老行为） */
      const remember = b.remember === true || b.remember === 1 || b.remember === "1" || b.remember === "true";
      const ttl = remember ? REMEMBER_TTL : SESSION_TTL;
      u.lastLogin = nowIso(); save();
      setSession(res, u.name, req, ttl);
      console.log("[auth] 登录成功：" + u.name + (remember ? "（记住我 " + Math.round(ttl / 86400000) + " 天）" : "") + "（" + ip + "）");
      sendJson(res, 200, {
        ok: true, user: { name: u.name, role: u.role, mustChange: !!u.mustChange },
        ttlDays: Math.round(ttl / 86400000)
      });
    });
    return true;
  }

  /* 退出 */
  if (p === "/api/auth/logout" && req.method === "POST") {
    const me = currentUser(req);
    clearSession(req, res);
    if (me) console.log("[auth] 退出：" + me.name);
    sendJson(res, 200, { ok: true });
    return true;
  }

  /* 当前用户 */
  if (p === "/api/auth/me") {
    /* AUTH_OFF=1 单机模式：服务端已整体跳过登录校验 ⇒ 给页面一个本机 admin 身份，避免看板 JS 因 401 被重定向 /login */
    if (process.env.AUTH_OFF === "1") { sendJson(res, 200, { user: { name: "admin", role: "admin" }, admin: true, auth_off: true }); return true; }
    const me = currentUser(req);
    if (!me) return sendJson(res, 401, { error: "unauthorized", login: "/login" }), true;
    sendJson(res, 200, { user: me, admin: isAdmin(me), users: isAdmin(me) ? users.length : undefined });
    return true;
  }

  /* 我的登录设备（会话台账）
   * ⚠ 只回 `sid = sha1(token)[0,16)`：够用来"踢掉这台设备"，但**反推不出 token**。
   * 也**只回自己的**会话（管理员也不能看别人的设备）。 */
  if (p === "/api/auth/sessions" && req.method === "GET") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    const tok = parseCookies(req)[COOKIE];
    /* 只挑本人的会话、且只回 sid —— 这两件事都在台账模块里做（路由不再自己拼一套形状） */
    const list = sessions.publicList(me.name, tok);
    sendJson(res, 200, { count: list.length, current: tok ? sessions.sidOf(tok) : null, sessions: list });
    return true;
  }

  /* 踢设备：`{sid}` 踢指定一台；`{others:true}` 踢掉除当前以外的全部。
   * 只能操作**自己**的会话（按 name 过滤）；踢到当前这条会把 Cookie 一起清掉（等价退出）。 */
  if (p === "/api/auth/sessions/revoke" && req.method === "POST") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    readBody(req, res, b => {
      if (!b) return;
      const tok = parseCookies(req)[COOKIE];
      const mine = sessions.listFor(me.name);
      const kill = [];
      if (b.others === true) {
        mine.forEach(x => { if (x.token !== tok) kill.push(x.token); });
      } else {
        const sid = String(b.sid || "").trim();
        if (!sid) return sendJson(res, 400, { error: "缺少 sid" });
        mine.forEach(x => { if (sessions.sidOf(x.token) === sid) kill.push(x.token); });
        if (!kill.length) return sendJson(res, 404, { error: "会话不存在（可能已在别处退出）" });
      }
      sessions.removeMany(kill);
      const selfGone = kill.indexOf(tok) >= 0;
      if (selfGone) res.setHeader("Set-Cookie", COOKIE + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + (isSecureReq(req) ? "; Secure" : ""));
      const left = sessions.countFor(me.name);
      console.log("[auth] " + me.name + " 踢掉 " + kill.length + " 条会话" + (selfGone ? "（含当前）" : "") + "，剩 " + left + " 条");
      sendJson(res, 200, { ok: true, revoked: kill.length, selfRevoked: selfGone, left: left });
    });
    return true;
  }

  /* 修改自己的密码 */
  if (p === "/api/auth/pass" && req.method === "POST") {
    const me = currentUser(req);
    if (!me) return sendJson(res, 401, { error: "unauthorized" }), true;
    readBody(req, res, async b => {
      if (!b) return;
      const u = findUser(me.name);
      if (!u) return sendJson(res, 401, { error: "unauthorized" });
      if (!(await verifyAsync(String(b.old || ""), u.salt, u.pass))) return sendJson(res, 403, { error: "原密码不正确" });
      const np = String(b.pass || "");
      const weak = weakReason(np, u.name);
      if (weak) return sendJson(res, 400, { error: weak });
      u.salt = newSalt(); u.pass = await hashAsync(np, u.salt); u.mustChange = false; save();
      /* 改密后踢掉该用户**其它**会话（保留当前这条，避免刚改完就被登出）：
       * 账号若已被盗，改密必须让攻击者的旧会话失效 —— 原先只改密、不踢会话。 */
      const t = parseCookies(req)[COOKIE];
      sessions.removeMany(sessions.listFor(u.name).filter(x => x.token !== t).map(x => x.token));
      console.log("[auth] 密码已修改：" + u.name);
      sendJson(res, 200, { ok: true });
    });
    return true;
  }

  /* 管理员：用户列表 */
  if (p === "/api/users" && req.method === "GET") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    if (!isAdmin(me)) return sendJson(res, 403, { error: "需要管理员权限" }), true;
    sendJson(res, 200, {
      users: users.map(u => ({ name: u.name, role: u.role, created: u.created, lastLogin: u.lastLogin, mustChange: !!u.mustChange })),
      online: sessions.total()
    });
    return true;
  }

  /* 管理员：重置密码 / 删除 / 改角色 */
  if (p === "/api/users/reset" && req.method === "POST") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    if (!isAdmin(me)) return sendJson(res, 403, { error: "需要管理员权限" }), true;
    readBody(req, res, async b => {
      if (!b) return;
      const u = findUser(b.name);
      if (!u) return sendJson(res, 404, { error: "用户不存在" });
      /* 管理员没填新口令 → 生成随机强口令（不再用写死的 123456）；
       * 手填的也要过同一套口令策略（否则"管理员能设弱口令"就是策略的缺口） */
      const np = String(b.pass || "").trim() || strongPass();
      const weak = weakReason(np, u.name);
      if (weak) return sendJson(res, 400, { error: weak });
      u.salt = newSalt(); u.pass = await hashAsync(np, u.salt); u.mustChange = true; save();
      // 踢掉该用户所有会话
      sessions.removeMany(sessions.listFor(u.name).map(x => x.token));
      console.log("[auth] 管理员 " + me.name + " 重置了 " + u.name + " 的密码");
      sendJson(res, 200, { ok: true, pass: np });
    });
    return true;
  }
  if (p === "/api/users/delete" && req.method === "POST") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    if (!isAdmin(me)) return sendJson(res, 403, { error: "需要管理员权限" }), true;
    readBody(req, res, b => {
      if (!b) return;
      const name = String(b.name || "");
      const u = findUser(name);
      if (!u) return sendJson(res, 404, { error: "用户不存在" });
      if (u.name.toLowerCase() === me.name.toLowerCase()) return sendJson(res, 400, { error: "不能删除当前登录的账号" });
      if (u.role === "admin" && users.filter(x => x.role === "admin").length <= 1) return sendJson(res, 400, { error: "至少要保留一个管理员" });
      users = users.filter(x => x !== u); save();
      sessions.removeMany(sessions.listFor(u.name).map(x => x.token));
      console.log("[auth] 管理员 " + me.name + " 删除了账号 " + u.name);
      sendJson(res, 200, { ok: true });
    });
    return true;
  }
  if (p === "/api/users/role" && req.method === "POST") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    if (!isAdmin(me)) return sendJson(res, 403, { error: "需要管理员权限" }), true;
    readBody(req, res, b => {
      if (!b) return;
      const u = findUser(b.name);
      if (!u) return sendJson(res, 404, { error: "用户不存在" });
      const role = b.role === "admin" ? "admin" : "user";
      if (u.role === "admin" && role === "user" && users.filter(x => x.role === "admin").length <= 1) return sendJson(res, 400, { error: "至少要保留一个管理员" });
      u.role = role; save();
      console.log("[auth] 管理员 " + me.name + " 将 " + u.name + " 设为 " + role);
      sendJson(res, 200, { ok: true });
    });
    return true;
  }

  return false;
}

module.exports = {
  init, handle, requireAuth, currentUser, isAdmin, isPublic,
  findUser, addUser, usersPath: userPath,
  list: () => users.map(u => ({ name: u.name, role: u.role })),
  sessionCount: () => sessions.total(),
  /* 下面四个是为测试/复用导出的纯函数（无副作用）：口令策略、跳转白名单、客户端 IP、公开路径 */
  weakReason: weakReason, safeNext: safeNext, clientIp: ipOf, isPublicPath: isPublic,
  COMMON_PASS: COMMON_PASS, PASS_MIN: PASS_MIN, SESSION_TTL: SESSION_TTL, REMEMBER_TTL: REMEMBER_TTL,
  /* 会话台账本体（测试/运维钩子：`store.stopPrune()` 可停掉夹具实例的清理周期，
   * 其余读写请走本模块的路由，别绕过 Cookie 层直接用） */
  store: sessions
};
