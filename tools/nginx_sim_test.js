#!/usr/bin/env node
/* =============================================================================
 * nginx_sim_test.js — 用"配置驱动的迷你反代"验证 nginx 配置的**端到端契约**
 *
 * 为什么需要它：nginx_lint.js 只做静态检查（结构、路由覆盖、指令是否写对），
 * 它无法证明"443 那条链路真的会给 Cookie 加 Secure"——因为那取决于
 * nginx 把 X-Forwarded-Proto 传成什么、后端据此怎么回。本脚本把配置里
 * 声明的行为**真的跑一遍**：
 *
 *   ① 起一个假上游（模拟 127.0.0.1:8008），记录收到的请求头、按后端真实逻辑
 *      决定 Cookie 是否带 Secure（同 auth_core.isSecureReq 的判定）
 *   ② 起两个迷你反代服务器，分别按配置里 443 与 80 两个 server 块的语义转发
 *   ③ 断言：
 *        · 走 80 → 301 到 https（不落地到上游）
 *        · 走 443 → 上游收到 X-Forwarded-Proto: https
 *        · 走 443 → 响应 Cookie 含 Secure
 *        · 不传该头（模拟配置漏写）→ Cookie 不含 Secure（证明确实是它在起作用）
 *
 * 用法：node nginx_sim_test.js [nginx-dashboard.conf]
 *       node nginx_sim_test.js --selftest      反向验证：喂损坏配置，确认契约测试真的会红
 * ==========================================================================*/
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");

/* --selftest：把这份契约测试自己反向验证一遍。
 * 端到端测试最大的风险是"永远通过"（比如连错了对象、断言写反），
 * 所以这里注入已知损坏的配置，要求它必须失败；再放一个"看着可疑但其实正确"的
 * 对照用例（443 上用 $scheme），要求它**不许误报**。 */
if (process.argv.includes("--selftest")) {
  const base = fs.readFileSync(process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : path.join(__dirname, "..", "deploy", "nginx-dashboard.conf"), "utf8");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ngsimself-"));
  /* 变异必须**精确命中"做跳转的那个 80 块"**（server_name lifanjie.cn 那个）。
   * 配置里现在有两个 80 块（www → 裸域、裸域 → https），用宽泛正则替换第一个
   * `return 301` 会打到 www 块上，于是"无跳转"这个故障根本没被注入 —— 用例静默失效。
   * 所以这里按 server_name **整块**定位后再改，不靠行内正则猜。 */
  const blockByServerName = (src, re) => {
    const out = [];
    const rx = /server\s*\{/g; let m;
    while ((m = rx.exec(src))) {
      const start = m.index, j = m.index + m[0].length - 1;
      let d = 0;
      for (let k = j; k < src.length; k++) {
        if (src[k] === "{") d++;
        else if (src[k] === "}") { d--; if (d === 0) { out.push({ start, end: k + 1, body: src.slice(start, k + 1) }); break; } }
      }
    }
    return out.find(b => re.test(b.body)) || null;
  };
  const patchApex80 = (s, fn) => {
    const b = blockByServerName(s, /listen\s+(\[::\]:)?80\b[\s\S]*?server_name\s+lifanjie\.cn\s*;/);
    if (!b) return s;
    return s.slice(0, b.start) + fn(b.body) + s.slice(b.end);
  };
  const CASES = [
    ["[对照] 443 上用 $scheme 仍应通过（$scheme 在 443 就是 https）",
      s => s.replace(/proxy_set_header X-Forwarded-Proto https;/g, "proxy_set_header X-Forwarded-Proto $scheme;"), null],
    ["80 上加代理并用 $scheme（上游收到 http → Cookie 无 Secure）",
      s => patchApex80(s, body => body.replace(/^(\s*)return\s+301[^;]*;/m,
        "$1location / {\n$1    proxy_pass http://127.0.0.1:8008;\n$1    proxy_set_header X-Forwarded-Proto $scheme;\n$1}")),
      /写死|落到上游|Secure|80 链路/],
    ["删掉 X-Forwarded-Proto 整行", s => s.replace(/^[ \t]*proxy_set_header X-Forwarded-Proto https;[ \t]*\r?\n/m, ""), /X-Forwarded-Proto/],
    ["上游改成公网地址", s => s.replace("proxy_pass http://127.0.0.1:8008;", "proxy_pass http://1.2.3.4:8008;"), /内网|127\.0\.0\.1/],
    ["read_timeout 调到 30s", s => s.replace(/proxy_read_timeout\s+180s;/g, "proxy_read_timeout 30s;"), /read_timeout/],
    ["做跳转的那个 80 块改成直接代理",
      s => patchApex80(s, body => body.replace(/^(\s*)return\s+301[^;]*;/m, "$1proxy_pass http://127.0.0.1:8008;")),
      /80 链路|写死|落到上游|301/],
  ];
  console.log("=== nginx_sim_test --selftest（反向验证契约测试）===\n");
  let good = 0;
  let idx = 0;
  for (const [caseName, mutate, want] of CASES) {
    idx++;
    const m = mutate(base);
    if (m === base) { console.log("  ? 变异未生效：" + caseName); continue; }
    /* 文件名必须用**序号**：早先用 name.length 命名，两个用例名长度相同时会互相覆盖，
     * 结果后一个变异被前一个替换掉 → 用例静默失效（表现为"守卫漏掉"，其实是测试自己的 bug）。 */
    const f = path.join(dir, "case" + idx + ".conf");
    fs.writeFileSync(f, m);
    let out = "", code = 0;
    try { out = execFileSync(process.execPath, [__filename, f], { encoding: "utf8" }); }
    catch (e) { out = (e.stdout || "") + (e.stderr || ""); code = e.status; }
    const bad = out.split(/\r?\n/).filter(l => /✗/.test(l));
    const pass = want === null ? code === 0 : (code !== 0 && bad.some(l => want.test(l)));
    if (pass) good++;
    console.log((pass ? (want === null ? "  ✓ 未误报  " : "  ✓ 抓到  ") : (want === null ? "  ✗ 误报    " : "  ✗ 漏掉  ")) + caseName);
    if (!pass) console.log("      " + (bad.join(" ｜ ") || "exit=" + code));
  }
  fs.rmSync(dir, { recursive: true, force: true });
  const all = good === CASES.length;
  console.log("\n" + (all ? "✓ " : "✗ ") + good + "/" + CASES.length + " 个用例符合预期");
  process.exit(all ? 0 : 1);
}

const CONF = process.argv[2] || path.join(__dirname, "..", "deploy", "nginx-dashboard.conf");
const results = [];
const chk = (label, cond, extra) => {
  results.push({ label, ok: !!cond, extra: extra || "" });
  console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : ""));
};

/* ---- 从配置文件里解析出 443/80 两个 server 块声明的关键行为 ----
 * 注意：不能简单 `l.replace(/#.*$/, "")` 去注释 —— `http://127.0.0.1:8008` 里的 `#`？
 * 不存在，但注释里出现的 `#` 必须去掉；反过来 `proxy_pass http://…` 不含 `#`。
 * 真正的坑是**行首 # 注释块里也写着 listen 443 ssl http2;**（HTTP/2 写法说明），
 * 所以必须只认未注释行，且不能把 `listen 443 ssl http2;` 这种注释示例当成配置。 */
const raw = fs.readFileSync(CONF, "utf8");
const active = raw.split(/\r?\n/)
  .filter(l => !/^\s*#/.test(l))            /* 整行注释直接丢 */
  .map(l => l.replace(/\s+#(?!\/).*$/, "")) /* 行尾注释：只在 # 前有空白且不是 #/ 时去掉 */
  .join("\n");
const has443 = /listen\s+(\[::\]:)?443\s+ssl/.test(active);
const fwdHttps = /proxy_set_header\s+X-Forwarded-Proto\s+https/.test(active);
const redirect80 = /return\s+301\s+https:\/\/\$host\$request_uri/.test(active);
const proxyTarget = (active.match(/proxy_pass\s+(http:\/\/\S+);/) || [])[1] || "";
const readTimeout = /proxy_read_timeout\s+(\d+)s/.test(active) ? +RegExp.$1 : 0;
/* 443 块里到底声明了哪些 proxy_set_header —— 模拟器照它生成上游请求头，
 * 而不是"我猜应该有"。这样配置漏了哪一行，契约测试就会直接失败。 */
const httpsBlock = (() => {
  const i = active.search(/server\s*\{[\s\S]*?listen\s+(\[::\]:)?443\s+ssl/);
  if (i < 0) return "";
  const j = active.indexOf("{", i);
  let d = 0;
  for (let k = j; k < active.length; k++) {
    if (active[k] === "{") d++;
    else if (active[k] === "}") { d--; if (d === 0) return active.slice(j, k + 1); }
  }
  return active.slice(j);
})();
/* 取出 443 块 location / 内声明的 proxy_set_header（变量按 nginx 语义取值） */
const declaredHeaders = [...httpsBlock.matchAll(/^\s*proxy_set_header\s+(\S+)\s+([^;]+);/gm)]
  .map(m => [m[1], m[2].trim()]);
/* 变量取值按 nginx 语义给：$scheme 在 443 上是 https、在 80 上是 http。
 * 这正是"$scheme 写法在 80 上会退化"的由来 —— 所以下面会**分别**在 443 与 80 两条链路上验证。 */
const VARS_443 = {
  "$host": "lifanjie.cn",
  "$remote_addr": "203.0.113.9",
  "$proxy_add_x_forwarded_for": "203.0.113.9",
  "$scheme": "https",
};
const VARS_80 = Object.assign({}, VARS_443, { "$scheme": "http" });

/* 80 端口可能有**多个** server 块（例如 www → 裸域 与 裸域 → https 各一个）。
 * 早先只取 `find(...)` 的第一个，加入 www 块后就取了 www —— 而 www 本来就该跳转，
 * 于是"80 块是否偷偷代理"这条断言实际只覆盖了 www 块，真正服务域名的那个块漏检了。
 * 现在取出**全部** 80 块，逐块按它自己的语义构造迷你 server 并断言。 */
const httpBlocks = (() => {
  const blocks = [];
  const re = /server\s*\{/g; let m;
  while ((m = re.exec(active))) {
    const j = m.index + m[0].length - 1; let d = 0;
    for (let k = j; k < active.length; k++) {
      if (active[k] === "{") d++;
      else if (active[k] === "}") { d--; if (d === 0) { blocks.push(active.slice(j, k + 1)); break; } }
    }
  }
  return blocks.filter(b => /listen\s+(\[::\]:)?80\b/.test(b) && !/listen\s+(\[::\]:)?80\s+ssl/.test(b))
    .map(b => ({
      body: b,
      serverNames: ((b.match(/server_name\s+([^;]+);/) || [])[1] || "").trim(),
      redirectTarget: (b.match(/return\s+301\s+([^;]+);/) || [])[1] || "",
      proxies: /proxy_pass/.test(b),
      headers: [...b.matchAll(/^\s*proxy_set_header\s+(\S+)\s+([^;]+);/gm)].map(mm => [mm[1], mm[2].trim()]),
    }));
})();

console.log("=== nginx_sim_test：验证 " + path.basename(CONF) + " 声明的端到端契约 ===");
console.log("  配置声明：443=" + has443 + "  80跳转=" + redirect80 +
  "  X-Forwarded-Proto https=" + fwdHttps + "  上游=" + proxyTarget + "  read_timeout=" + readTimeout + "s\n");

/* ---- ① 假上游：模拟 server.js 的鉴权与 Cookie 逻辑 ---- */
const seen = [];
const upstream = http.createServer((req, res) => {
  seen.push({ url: req.url, xfp: req.headers["x-forwarded-proto"] || null, host: req.headers.host });
  /* 与 auth_core.js isSecureReq 同判定：socket 加密 或 X-Forwarded-Proto=https */
  const secure = req.socket.encrypted === true || req.headers["x-forwarded-proto"] === "https";
  if (req.url === "/login") {
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Set-Cookie": "dsh_sid=abc123; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800" + (secure ? "; Secure" : ""),
    });
    res.end("<html>login</html>");
    return;
  }
  if (req.url === "/storage_dashboard.html") {
    res.writeHead(302, { Location: "/login?next=%2Fstorage_dashboard.html" });
    res.end();
    return;
  }
  res.writeHead(200, { "Content-Type": "text/plain" });
  res.end("ok");
});

/* ---- ② 迷你反代：只复刻配置里真正影响契约的那几条指令 ---- */
/* 关键：请求头**不是硬编码**，而是照着 443 块里实际声明的 proxy_set_header 生成。
 * 这样"配置漏写 X-Forwarded-Proto https"会直接让下面的契约断言失败，而不是被模拟器掩盖。 */
function headersFromConfig() {
  const h = {};
  declaredHeaders.forEach(([name, val]) => {
    if (name.toLowerCase() === "connection") { h[name] = ""; return; }   // 配置里显式置空
    h[name] = VARS_443[val] !== undefined ? VARS_443[val] : val;
  });
  return h;
}
function makeProxy(upTarget, useConfigHeaders, forceNoProto) {
  return http.createServer((req, res) => {
    const u = new URL(upTarget);
    let headers = { Host: "lifanjie.cn", Connection: "" };
    if (useConfigHeaders) headers = Object.assign(headers, headersFromConfig());
    if (forceNoProto) delete headers["X-Forwarded-Proto"];   // 对照组：抹掉该头
    if (process.env.SIM_DEBUG) console.log("   [proxy] " + req.url + " → 上游请求头 " + JSON.stringify(headers));
    const p = http.request({ hostname: u.hostname, port: u.port, path: req.url, method: req.method, headers },
      up => { res.writeHead(up.statusCode, up.headers); up.pipe(res); });
    p.on("error", () => { res.writeHead(502); res.end("bad gateway"); });
    p.end();
  });
}

/* 模拟一个 80 的 server 块：照**这个块**里写的 return / proxy_pass 二选一执行。
 * 这里 $scheme 取 http —— 所以如果配置在 80 上代理并写 `X-Forwarded-Proto $scheme`，
 * 上游收到的就是 http，Cookie 自然没有 Secure；这正是要抓的退化。 */
function make80Server(upTarget, blk) {
  return http.createServer((req, res) => {
    const host = req.headers.host || "lifanjie.cn";
    /* 该块没写 proxy_pass、且跳转目标是 https → 按跳转处理 */
    if (!blk.proxies && /^https:\/\//.test(blk.redirectTarget)) {
      const loc = blk.redirectTarget
        .replace("$host", host)
        .replace("$request_uri", req.url);
      res.writeHead(301, { Location: loc });
      res.end();
      return;
    }
    const u = new URL(upTarget);
    const headers = { Host: host, Connection: "" };
    blk.headers.forEach(([name, val]) => {
      headers[name] = VARS_80[val] !== undefined ? VARS_80[val] : val;
    });
    if (process.env.SIM_DEBUG) console.log("   [80proxy " + blk.serverNames + "] " + req.url + " → " + JSON.stringify(headers));
    const p = http.request({ hostname: u.hostname, port: u.port, path: req.url, method: req.method, headers },
      up => { res.writeHead(up.statusCode, up.headers); up.pipe(res); });
    p.on("error", () => { res.writeHead(502); res.end("bad gateway"); });
    p.end();
  });
}

function get(port, urlPath, hostHeader) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, path: urlPath, method: "GET",
      headers: { Host: hostHeader || "lifanjie.cn" } }, res => {
      let body = "";
      res.on("data", d => body += d);
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    r.on("error", reject);
    r.end();
  });
}

(async () => {
  /* exclusive:true 很关键：默认的 cluster 共享语义下，若该端口已被本机某个进程
   * （比如真在跑的 8008）占用，listen() 会"成功返回端口"但实际由老进程接管，
   * 于是我们的假上游收不到请求、断言看到的是真实服务的响应 —— 排查时极易误判。
   * 实测踩过：listen(0) 拿到一个端口，/storage_dashboard.html 走了假上游，
   * 而 /login 却被真实服务应答（响应里没有 Set-Cookie）。 */
  const listenStrict = (srv) => new Promise((resolve, reject) => {
    srv.once("error", reject);
    srv.listen(Object.assign({ port: 0, host: "127.0.0.1", exclusive: true },
      {}), () => { srv.removeListener("error", reject); resolve(srv.address().port); });
  });
  const upPort = await listenStrict(upstream);
  /* 自证：直连假上游，确认应答确实来自我们（否则后续断言全是假的） */
  const upSelf = await get(upPort, "/__selfcheck__");
  if (upSelf.status !== 200 || upSelf.body !== "ok") {
    console.error("✗ 假上游自检失败（应答不是本脚本的服务器）：" + upSelf.status + " " + upSelf.body.slice(0, 60));
    process.exit(1);
  }
  const origProxyTarget = proxyTarget;
  const fakeTarget = "http://127.0.0.1:" + upPort;   // 指向假上游，避免打到真在跑的 8008
  const proxy443 = makeProxy(fakeTarget, true, false);
  const proxyNoHeader = makeProxy(fakeTarget, true, true);
  /* 每个 80 块各起一个迷你 server，逐块断言（见 httpBlocks 的说明） */
  const servers80 = httpBlocks.map(blk => make80Server(fakeTarget, blk));
  const p443 = await listenStrict(proxy443);
  const pNo = await listenStrict(proxyNoHeader);
  const ports80 = [];
  for (const s of servers80) ports80.push(await listenStrict(s));

  /* ③ 断言 */
  /* 3.1 未登录访问看板 → 302 到根路径 /login（证明路径写死在根上，必须根路径部署） */
  seen.length = 0;
  const r1 = await get(p443, "/storage_dashboard.html");
  chk("未登录访问看板 → 302 /login?next=…（根路径绝对跳转）",
    r1.status === 302 && /^\/login\?next=/.test(r1.headers.location || ""),
    r1.status + " " + (r1.headers.location || ""));

  /* 3.2 443 链路：上游收到 X-Forwarded-Proto https 且 Cookie 带 Secure */
  seen.length = 0;
  const r2 = await get(p443, "/login");
  if (process.env.SIM_DEBUG) console.log("   [resp] " + r2.status + " " + JSON.stringify(r2.headers) + " body=" + r2.body.slice(0, 80));
  const cookie = r2.headers["set-cookie"] ? r2.headers["set-cookie"][0] : "";
  chk("443 链路：上游收到 X-Forwarded-Proto: https", seen[0] && seen[0].xfp === "https",
    "xfp=" + (seen[0] ? seen[0].xfp : "无"));
  chk("443 链路：会话 Cookie 含 Secure", /;\s*Secure/i.test(cookie), cookie);
  chk("会话 Cookie 同时保留 HttpOnly/SameSite/Max-Age",
    /HttpOnly/i.test(cookie) && /SameSite=Lax/i.test(cookie) && /Max-Age=\d+/i.test(cookie));

  /* 3.3 反向：不传该头 → Cookie 不带 Secure（证明 Secure 确实由这个头决定，不是巧合） */
  seen.length = 0;
  const r3 = await get(pNo, "/login");
  const cookie3 = r3.headers["set-cookie"] ? r3.headers["set-cookie"][0] : "";
  chk("对照：不传 X-Forwarded-Proto → Cookie 不含 Secure（证明确由该头决定）",
    !/;\s*Secure/i.test(cookie3), cookie3);

  /* 3.4 Host 头是否透传（影响后端生成的绝对链接与日志） */
  seen.length = 0;
  await get(p443, "/api/health", "lifanjie.cn");
  chk("Host 头透传到上游", seen[0] && seen[0].host === "lifanjie.cn", "host=" + (seen[0] ? seen[0].host : "无"));

  /* 3.5 每个 80 块**都真的跑一遍**：要么 301 到 https（不落地上游），
   *      要么代理但把 X-Forwarded-Proto 写死成 https。逐块检查，避免只覆盖第一个块。
   *      判定不写死域名（域名会变），并允许 www→裸域 这种"跳到别的 https 域名"。 */
  if (!httpBlocks.length) {
    chk("配置里有 80 端口的 server 块", false, "未找到任何 80 块");
  }
  for (let i = 0; i < httpBlocks.length; i++) {
    const blk = httpBlocks[i];
    const tag = "80 块[" + (blk.serverNames || "未命名") + "]";
    seen.length = 0;
    const r = await get(ports80[i], "/login");
    const loc = r.headers.location || "";
    const isRedirect = r.status === 301 && /^https:\/\/[a-z0-9.-]+\/login$/i.test(loc);
    if (isRedirect) {
      chk(tag + "：301 到 https 且不落地上游", seen.length === 0,
        loc + (seen.length ? " ｜ 但上游收到了请求 " + JSON.stringify(seen[0]) : ""));
    } else {
      /* 代理型：必须写死 X-Forwarded-Proto https，否则上游以为是 http */
      const proto = (blk.headers.find(h => h[0].toLowerCase() === "x-forwarded-proto") || [])[1];
      const cookie = r.headers["set-cookie"] ? r.headers["set-cookie"][0] : "";
      chk(tag + "：代理且 X-Forwarded-Proto 写死 https（$scheme 在 80 会退化成 http）",
        proto === "https" && /;\s*Secure/i.test(cookie),
        "proto=" + (proto || "未声明") + "  Cookie=" + (cookie || "无") + "  状态=" + r.status);
    }
  }

  const tooShort = readTimeout > 0 && readTimeout < 120;
  chk("proxy_read_timeout ≥ 120s（/api/kline 实测会跑一两分钟）", !tooShort, readTimeout + "s");

  /* 3.6 上游地址与端口（配置必须指向本机 8008，不能是公网地址） */
  chk("上游为 127.0.0.1:8008（只监听内网）", /^http:\/\/127\.0\.0\.1:8008$/.test(origProxyTarget), origProxyTarget);

  proxy443.close(); proxyNoHeader.close();
  servers80.forEach(s => s.close());
  upstream.close();
  const bad = results.filter(r => !r.ok);
  console.log("\n" + "=".repeat(56));
  console.log(bad.length ? "✗ " + bad.length + "/" + results.length + " 项端到端契约未满足"
    : "✓ " + results.length + " 项端到端契约全部满足");
  process.exit(bad.length ? 1 : 0);
})();
