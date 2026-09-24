/* =============================================================================
 * auth_core.js — 账号与会话模块（零外部依赖，Node 内置 crypto）
 *
 * 能力：
 *   · 用户库 users.json（scrypt 加盐哈希存密，绝不明文）
 *   · 首个管理员默认 admin / admin（首次启动自动创建，登录页会提示尽快改密）
 *   · 会话：内存 Map + HttpOnly Cookie（dsh_sid，SameSite=Lax），默认 7 天
 *   · 路由：POST /api/auth/{login,register,logout,pass}、GET /api/auth/me
 *          管理员：GET /api/users、POST /api/users/{reset,delete,role}
 *   · 访问守卫：requireAuth() —— 页面请求 302 到 /login，接口请求 401 JSON
 *   · 登录限速：同一 IP 连续失败 5 次锁定 5 分钟
 *   · 注册限速：同一 IP 每 10 分钟最多建 10 个账号（防刷号 + 防 scrypt CPU 拖垮）
 *   · 口令最短 8 位；管理员重置默认生成 12 位随机强口令；用户库 0600；登录抗时间差枚举
 *
 * 用法（server.js）：
 *   const auth = require("./auth_core.js");
 *   auth.init(ROOT);                                   // 建库/建管理员
 *   if (auth.handle(req, res, u)) return;              // 命中鉴权路由
 *   const me = auth.requireAuth(req, res, u, isPage);  // 未登录返回 false 并已响应
 *   auth.isAdmin(me), auth.currentUser(req)
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const USERS_FILE = "users.json";
const SESSIONS_FILE = "sessions.json";   // 会话持久化：重启不掉线（toC 体验）
const COOKIE = "dsh_sid";
const SESSION_TTL = 7 * 24 * 3600 * 1000;      // 7 天
const MAX_FAILS = 5;
const LOCK_MS = 5 * 60 * 1000;
const REG_MAX = 10;              // 注册限速：同一 IP 每窗口最多建多少账号
const REG_WINDOW_MS = 10 * 60 * 1000;
const NAME_RE = /^[A-Za-z0-9_\u4e00-\u9fa5-]{2,20}$/;
const PASS_MIN = 8;              // 最短口令：toC 底线（原 4 位太弱，scrypt 挡不住字典/撞库）

let DIR = ".";
let users = [];            // [{name, pass, salt, role, created, lastLogin, mustChange}]
const sessions = new Map();   // token → { name, exp }
const fails = new Map();      // ip → { n, until }
const regLimits = new Map();  // ip → { n, since }

/* ---------- 工具 ---------- */
const nowIso = () => new Date().toISOString();
const hash = (pass, salt) => crypto.scryptSync(String(pass), salt, 64).toString("hex");
function verify(pass, salt, expect) {
  try {
    const got = Buffer.from(hash(pass, salt), "hex");
    const want = Buffer.from(expect, "hex");
    return got.length === want.length && crypto.timingSafeEqual(got, want);
  } catch (e) { return false; }
}
const newSalt = () => crypto.randomBytes(16).toString("hex");
const newToken = () => crypto.randomBytes(24).toString("hex");
/* 随机强口令（管理员重置时默认）：去掉易混淆字符 0/O/1/l/I，12 位，满足 PASS_MIN */
const PASS_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
const strongPass = (len = 12) => {
  const r = crypto.randomBytes(len);
  let s = "";
  for (let i = 0; i < len; i++) s += PASS_CHARS[r[i] % PASS_CHARS.length];
  return s;
};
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
function addUser(name, pass, role) {
  const salt = newSalt();
  const u = { name: name, salt: salt, pass: hash(pass, salt), role: role || "user", created: nowIso(), lastLogin: null };
  users.push(u);
  save();
  return u;
}
function init(dir) {
  DIR = dir || ".";
  let existed = false;
  try { existed = load(); }
  catch (e) {
    console.error("[auth] ✗ users.json 无法解析（" + e.message + "）");
    console.error("[auth] 拒绝启动，以免把它当成空库并重建默认账号覆盖现有账号。");
    console.error("[auth] 处理办法：修复或移走 " + userPath() + " 后重启；若确认无需保留，删除该文件即可重建 admin/admin。");
    process.exit(1);
  }
  if (!existed && !users.length) {
    addUser("admin", "admin", "admin");
    users[0].mustChange = true;      // 默认口令 → 提示尽快修改
    console.log("[auth] 已创建默认管理员：admin / admin（请尽快用「修改密码」改成强口令）");
  }
  console.log("[auth] 用户库 " + userPath() + "：" + users.length + " 个账号（管理员 " + users.filter(u => u.role === "admin").length + " 个）");
  loadSessions();   // 重启后恢复未过期会话（不然每次发布/重启都让所有人掉线）
  // 清理过期会话
  setInterval(() => {
    const t = Date.now();
    sessions.forEach((v, k) => { if (v.exp < t) sessions.delete(k); });
    fails.forEach((v, k) => { if (v.until < t) fails.delete(k); });          // 防 Map 无限增长
    regLimits.forEach((v, k) => { if (t - v.since >= REG_WINDOW_MS) regLimits.delete(k); });
  }, 3600 * 1000).unref();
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
/* ---------- 会话持久化（重启不掉线） ----------
 * 会话原本只存内存 Map：服务重启（发布/崩溃）会让**所有人**掉线。
 * 现在登录/退出/踢会话时把 token→{name,exp} 映射原子写盘（tmp+rename）+ 0600，
 * 启动时读回并丢弃已过期的。token 等效于登录凭证，故与 users.json 同等敏感。 */
function sessionsPath() { return path.join(DIR, SESSIONS_FILE); }
function loadSessions() {
  try {
    const p = sessionsPath();
    if (!fs.existsSync(p)) return;
    const j = JSON.parse(fs.readFileSync(p, "utf8"));
    const now = Date.now();
    Object.keys(j.sessions || {}).forEach(t => {
      const s = j.sessions[t];
      if (s && s.exp > now) sessions.set(t, { name: s.name, exp: s.exp });
    });
    console.log("[auth] 已恢复 " + sessions.size + " 个会话（sessions.json）");
  } catch (e) { console.error("[auth] sessions.json 无法解析，忽略：" + e.message); }
}
function saveSessions() {
  try {
    const p = sessionsPath(), tmp = p + ".tmp";
    const o = {};
    sessions.forEach((v, k) => { o[k] = v; });
    fs.writeFileSync(tmp, JSON.stringify({ updated: nowIso(), sessions: o }, null, 1));
    try { fs.chmodSync(tmp, 0o600); } catch (e) { }
    fs.renameSync(tmp, p);
  } catch (e) { console.error("[auth] sessions.json 写盘失败：" + e.message); }
}
function setSession(res, name, req) {
  const token = newToken();
  sessions.set(token, { name: name, exp: Date.now() + SESSION_TTL });
  saveSessions();
  res.setHeader("Set-Cookie", COOKIE + "=" + token + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" +
    Math.floor(SESSION_TTL / 1000) + (isSecureReq(req) ? "; Secure" : ""));
  return token;
}
function clearSession(req, res) {
  const t = parseCookies(req)[COOKIE];
  if (t) { sessions.delete(t); saveSessions(); }
  res.setHeader("Set-Cookie", COOKIE + "=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0" + (isSecureReq(req) ? "; Secure" : ""));
}
function currentUser(req) {
  const t = parseCookies(req)[COOKIE];
  if (!t) return null;
  const s = sessions.get(t);
  if (!s || s.exp < Date.now()) { if (s) sessions.delete(t); return null; }
  const u = findUser(s.name);
  return u ? { name: u.name, role: u.role, mustChange: !!u.mustChange, lastLogin: u.lastLogin } : null;
}
const isAdmin = me => !!(me && me.role === "admin");

/* ---------- 响应助手 ---------- */
function sendJson(res, code, obj) {
  res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}
function readBody(req, cb) {
  let d = "";
  req.on("data", c => { d += c; if (d.length > 65536) req.destroy(); });
  req.on("end", () => { try { cb(JSON.parse(d || "{}")); } catch (e) { cb(null); } });
  req.on("error", () => cb(null));
}
/* 客户端 IP：**只信 socket 地址**。
 * 原先取 X-Forwarded-For 的**第一段**，而部署文档里的 nginx 用 $proxy_add_x_forwarded_for
 * （把客户端自带的值前置）→ 攻击者每个请求换一个 XFF 就能把 5 次失败锁定绕开（实测复现）。
 * 若将来确实放在可信反代后面，应改成取**最右**一跳，或配置可信代理白名单。 */
const ipOf = req => (req.socket && req.socket.remoteAddress) || "-";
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
/* 公开路径（无需登录）：登录注册页、PWA 壳、图标 */
const PUBLIC = ["/login", "/register", "/auth.html", "/manifest.webmanifest", "/sw.js", "/favicon.ico"];
function isPublic(p) { return PUBLIC.indexOf(p) >= 0 || p.indexOf("/icons/") === 0; }

/* 返回当前用户；未登录则响应并返回 null
 * isPage=true（HTML 页面）→ 302 跳登录页；否则 401 JSON */
function requireAuth(req, res, url, isPage) {
  const me = currentUser(req);
  if (me) return me;
  if (isPage) {
    res.writeHead(302, { Location: "/login?next=" + encodeURIComponent(url.pathname + (url.search || "")) });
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
    if (regThrottled(ipOf(req))) return sendJson(res, 429, { error: "注册过于频繁，请稍后再试" }), true;
    readBody(req, b => {
      if (!b) return sendJson(res, 400, { error: "bad json" });
      const name = String(b.name || "").trim(), pass = String(b.pass || "");
      if (!NAME_RE.test(name)) return sendJson(res, 400, { error: "用户名需 2~20 位（中文/字母/数字/_/-）" });
      if (pass.length < PASS_MIN) return sendJson(res, 400, { error: "密码至少 " + PASS_MIN + " 位" });
      if (findUser(name)) return sendJson(res, 409, { error: "该用户名已被注册" });
      const u = addUser(name, pass, "user");
      setSession(res, u.name, req);
      u.lastLogin = nowIso(); save();
      console.log("[auth] 新用户注册：" + name + "（" + ipOf(req) + "）");
      sendJson(res, 200, { ok: true, user: { name: u.name, role: u.role } });
    });
    return true;
  }

  /* 登录 */
  if (p === "/api/auth/login" && req.method === "POST") {
    readBody(req, b => {
      if (!b) return sendJson(res, 400, { error: "bad json" });
      const ip = ipOf(req), f = fails.get(ip);
      if (f && f.n >= MAX_FAILS && Date.now() < f.until) {
        return sendJson(res, 429, { error: "失败次数过多，请 " + Math.ceil((f.until - Date.now()) / 60000) + " 分钟后再试" });
      }
      const name = String(b.name || "").trim(), pass = String(b.pass || "");
      /* 空用户名/空密码属于"请求本身不合法"，应与"口令错误"区分开：
       * 否则客户端把字段名写错时只会看到"用户名或密码错误"，还会白吃一次失败限速计数（实测发现） */
      if (!name || !b.pass) return sendJson(res, 400, { error: "请填写用户名和密码" });
      const u = findUser(name);
      let ok = false;
      if (u) ok = verify(pass, u.salt, u.pass);
      else verify(pass, DUMMY.salt, DUMMY.pass);   // 抗时间差枚举（不存在的用户也跑一遍 scrypt）
      if (!ok) {
        const cur = fails.get(ip) || { n: 0, until: 0 };
        cur.n++; cur.until = Date.now() + LOCK_MS; fails.set(ip, cur);
        console.log("[auth] 登录失败：" + name + "（" + ip + "，累计 " + cur.n + " 次）");
        return sendJson(res, 401, { error: "用户名或密码错误" + (cur.n >= MAX_FAILS ? "（已锁定 5 分钟）" : "") });
      }
      fails.delete(ip);
      u.lastLogin = nowIso(); save();
      setSession(res, u.name, req);
      console.log("[auth] 登录成功：" + u.name + "（" + ip + "）");
      sendJson(res, 200, { ok: true, user: { name: u.name, role: u.role, mustChange: !!u.mustChange } });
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
    const me = currentUser(req);
    if (!me) return sendJson(res, 401, { error: "unauthorized", login: "/login" }), true;
    sendJson(res, 200, { user: me, admin: isAdmin(me), users: isAdmin(me) ? users.length : undefined });
    return true;
  }

  /* 修改自己的密码 */
  if (p === "/api/auth/pass" && req.method === "POST") {
    const me = currentUser(req);
    if (!me) return sendJson(res, 401, { error: "unauthorized" }), true;
    readBody(req, b => {
      if (!b) return sendJson(res, 400, { error: "bad json" });
      const u = findUser(me.name);
      if (!verify(String(b.old || ""), u.salt, u.pass)) return sendJson(res, 403, { error: "原密码不正确" });
      const np = String(b.pass || "");
      if (np.length < PASS_MIN) return sendJson(res, 400, { error: "新密码至少 " + PASS_MIN + " 位" });
      u.salt = newSalt(); u.pass = hash(np, u.salt); u.mustChange = false; save();
      /* 改密后踢掉该用户**其它**会话（保留当前这条，避免刚改完就被登出）：
       * 账号若已被盗，改密必须让攻击者的旧会话失效 —— 原先只改密、不踢会话。 */
      const t = parseCookies(req)[COOKIE];
      sessions.forEach((v, k) => { if (v.name === u.name && k !== t) sessions.delete(k); });
      saveSessions();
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
      online: sessions.size
    });
    return true;
  }

  /* 管理员：重置密码 / 删除 / 改角色 */
  if (p === "/api/users/reset" && req.method === "POST") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    if (!isAdmin(me)) return sendJson(res, 403, { error: "需要管理员权限" }), true;
    readBody(req, b => {
      if (!b) return sendJson(res, 400, { error: "bad json" });
      const u = findUser(b.name);
      if (!u) return sendJson(res, 404, { error: "用户不存在" });
      /* 管理员没填新口令 → 生成随机强口令（不再用写死的 123456） */
      const np = String(b.pass || "").trim() || strongPass();
      if (np.length < PASS_MIN) return sendJson(res, 400, { error: "新密码至少 " + PASS_MIN + " 位" });
      u.salt = newSalt(); u.pass = hash(np, u.salt); u.mustChange = true; save();
      // 踢掉该用户所有会话
      sessions.forEach((v, k) => { if (v.name === u.name) sessions.delete(k); });
      saveSessions();
      console.log("[auth] 管理员 " + me.name + " 重置了 " + u.name + " 的密码");
      sendJson(res, 200, { ok: true, pass: np });
    });
    return true;
  }
  if (p === "/api/users/delete" && req.method === "POST") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    if (!isAdmin(me)) return sendJson(res, 403, { error: "需要管理员权限" }), true;
    readBody(req, b => {
      if (!b) return sendJson(res, 400, { error: "bad json" });
      const name = String(b.name || "");
      const u = findUser(name);
      if (!u) return sendJson(res, 404, { error: "用户不存在" });
      if (u.name.toLowerCase() === me.name.toLowerCase()) return sendJson(res, 400, { error: "不能删除当前登录的账号" });
      if (u.role === "admin" && users.filter(x => x.role === "admin").length <= 1) return sendJson(res, 400, { error: "至少要保留一个管理员" });
      users = users.filter(x => x !== u); save();
      sessions.forEach((v, k) => { if (v.name === u.name) sessions.delete(k); });
      saveSessions();
      console.log("[auth] 管理员 " + me.name + " 删除了账号 " + u.name);
      sendJson(res, 200, { ok: true });
    });
    return true;
  }
  if (p === "/api/users/role" && req.method === "POST") {
    const me = requireAuth(req, res, url, false);
    if (!me) return true;
    if (!isAdmin(me)) return sendJson(res, 403, { error: "需要管理员权限" }), true;
    readBody(req, b => {
      if (!b) return sendJson(res, 400, { error: "bad json" });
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
  sessionCount: () => sessions.size
};
