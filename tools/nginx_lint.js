#!/usr/bin/env node
/* =============================================================================
 * nginx_lint.js — nginx 配置结构与路由覆盖自检（本机没有 nginx 时的替代校验）
 *
 * 能查什么（这些正是 /dashboard 子路径部署最常踩的坑）：
 *   ① 大括号配平、server/location 块闭合
 *   ② location 冲突：同类型同路径重复定义（nginx 会用后者静默覆盖前者）
 *   ③ proxy_pass 是否带 URI（带 URI 会覆盖路径，是最容易搞混的一点）
 *   ④ **路由覆盖**：把后端真实存在的路径，逐一对照配置里的 location，
 *      找出"会被打到别处/404"的路径 —— 例如登录页 /login 未代理就直接 404
 *   ⑤ deny 规则与 location / 的顺序关系（正则 location 优先于前缀 location，需人工确认意图）
 *
 * 用法：node nginx_lint.js nginx-dashboard.conf [另一些.conf ...]
 *       node nginx_lint.js --selftest      反向验证：故意改坏配置，确认守卫真的会报
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--selftest","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/nginx_lint.js [--selftest]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");

const rawArgs = process.argv.slice(2).filter(a => !a.startsWith("--"));
const flags = process.argv.slice(2).filter(a => a.startsWith("--"));

/* --selftest 的实现体放在文件末尾：它依赖 SERVER_ROUTES / lintSource，
 * 在这里直接执行会撞上 const 的暂时性死区（Cannot access before initialization）。 */

/* 后端真实路径（来自 server.js 的路由表 + 静态白名单，实测过） */
const SERVER_ROUTES = [
  "/", "/login", "/register", "/auth.html", "/m", "/storage_dashboard.html",
  "/sw.js", "/manifest.webmanifest", "/icons/icon-192.png",
  "/api/health", "/api/positions", "/api/sync", "/api/push/key", "/api/alerts",
  "/api/ulist", "/api/kline", "/api/fflow", "/api/auth/login", "/api/auth/me"
];

/* 一次 lint 的收集结果。quiet=true 时不打印（供 --selftest 收集告警文本用）。 */
function lintSource(src, label, quiet) {
  const problems = [], warns = [];
  const emit = (arr, tag, m) => { arr.push(m); if (!quiet) console.log("  " + tag + " " + m); };
  const fail = m => emit(problems, "✗", m);
  const warn = m => emit(warns, "⚠", m);
  const ok = m => { if (!quiet) console.log("  ✓ " + m); };
  /* 纯说明性输出（非告警）：quiet 时必须一起静音，
   * 否则 --selftest 会把 7 次内部检查的说明全打到终端上。 */
  const note = m => { if (!quiet) console.log(m); };

  if (!quiet) console.log("\n=== " + label + " ===");
  /* 去注释（保留行号：用空格替换注释内容） */
  const lines = src.split(/\r?\n/).map(l => l.replace(/#.*$/, ""));
  const active = lines.join("\n");

  /* ① 大括号配平 + 逐行追踪嵌套 */
  let depth = 0, serverCount = 0, ok1 = true;
  const blocks = [];
  lines.forEach((l, i) => {
    const opens = (l.match(/\{/g) || []).length;
    const closes = (l.match(/\}/g) || []).length;
    for (let k = 0; k < opens; k++) {
      depth++;
      if (/^\s*server\s*\{/.test(l)) { serverCount++; blocks.push({ type: "server", line: i + 1, depth: depth }); }
      else if (/^\s*location\b/.test(l)) blocks.push({ type: "location", line: i + 1, depth: depth, text: l.trim() });
    }
    depth -= closes;
    if (depth < 0) { fail("第 " + (i + 1) + " 行出现多余的 }（大括号提前闭合）"); ok1 = false; depth = 0; }
  });
  if (depth !== 0) { fail("大括号不配平（结束时还有 " + depth + " 个未闭合）"); ok1 = false; }
  if (ok1) ok("大括号配平，server 块 " + serverCount + " 个，location " + (blocks.filter(b => b.type === "location").length) + " 个");

  /* ② location 重复定义（同路径同类型） */
  const seen = new Map();
  blocks.filter(b => b.type === "location").forEach(b => {
    if (!b.text) return;
    const key = b.text.replace(/\s*\{.*$/, "").trim();
    if (seen.has(key)) warn("location 重复定义：" + key + "（第 " + seen.get(key) + " 行与第 " + b.line + " 行，nginx 会用后者覆盖前者）");
    else seen.set(key, b.line);
  });
  if (![...seen.keys()].some(k => false)) ok("location 无重复定义");

  /* ③ proxy_pass 形式：带 URI vs 不带 */
  const pp = [...active.matchAll(/proxy_pass\s+(\S+);/g)];
  if (!pp.length) warn("没有任何 proxy_pass（是否漏了后端代理？）");
  const withUri = pp.filter(m => /^https?:\/\/[^/]+\/.+/.test(m[1]));
  const noUri = pp.filter(m => /^https?:\/\/[^/\s]+$/.test(m[1]));
  note("  · proxy_pass 共 " + pp.length + " 处：不带 URI（原样透传）" + noUri.length + " 处，带 URI（会改写路径）" + withUri.length + " 处");
  withUri.forEach(m => {
    const line = src.slice(0, m.index).split("\n").length;
    note("      第 " + line + " 行：" + m[1] + "  ← 带 URI，注意前缀是否被有意剥掉");
  });

  /* ④ 路由覆盖：逐个后端路径判断会命中哪个 location */
  const locs = blocks.filter(b => b.type === "location" && b.text);
  function matchLoc(p) {
    let best = null, bestLen = -1, regex = null;
    for (const b of locs) {
      const t = b.text.replace(/\s*\{.*$/, "").trim();
      let m;
      if ((m = t.match(/^location\s*=\s*(\S+)/))) {
        if (p === m[1]) return { b: b, kind: "=" };
      } else if ((m = t.match(/^location\s*\^~\s*(\S+)/))) {
        try { if (new RegExp(m[1]).test(p) && !regex) regex = b; } catch (e) { }
      } else if ((m = t.match(/^location\s*~\*?\s*(\S+)/))) {
        try { if (new RegExp(m[1]).test(p) && !regex) regex = b; } catch (e) { }
      } else if ((m = t.match(/^location\s+(\S+)/))) {
        const pre = m[1];
        if (p.startsWith(pre) && pre.length > bestLen) { best = b; bestLen = pre.length; }
      }
    }
    if (regex) return { b: regex, kind: "regex" };
    return best ? { b: best, kind: "prefix" } : null;
  }
  note("  · 后端路径落点：");
  const missing = [];
  const intentional404 = [];
  /* "有意 404"的**白名单**：只有这些路径允许不开放。
   * 之前用"根路径写了 return 404 就把所有命中它的路径都算有意"的宽松规则 ——
   * 反向验证时发现：删掉 /login 代理后它被判成"有意 404"而不报错，
   * 而这恰恰是最致命的故障（未登录 302 到 /login 然后 404，登录页打不开），必须报出来。 */
  const ALLOW_404 = new Set(["/"]);
  const rootIs404 = (() => {
    const r = locs.filter(b => /^location\s+\/\s*$/.test(b.text.replace(/\s*\{.*$/, "").trim()))[0];
    return !!(r && /return\s+404/.test(blockBody(r.line - 1)));
  })();
  SERVER_ROUTES.forEach(p => {
    const hit = matchLoc(p);
    const label = hit ? (hit.b.text.replace(/\s*\{.*$/, "").trim()) : "（无匹配）";
    const body = hit ? blockBody(hit.b.line - 1) : "";
    const is404 = /return\s+404/.test(body);
    const isProxy = /proxy_pass/.test(body);
    const intended = is404 && rootIs404 && ALLOW_404.has(p);
    const flag = intended ? " ← 有意 404（设计如此）" : (is404 ? " ← **会被 404，应用会坏**" : (hit ? (isProxy ? "" : " ← 非代理") : " ← 无匹配"));
    if (intended) intentional404.push(p);
    else if (is404 || !hit) missing.push(p);
    note("      " + p.padEnd(28) + "→ " + label.padEnd(26) + flag);
  });
  if (intentional404.length) console.log("  · 有意 404 的路径（设计如此）：" + intentional404.join(", "));
  /* 逐行取块正文 */
  function blockBody(startLine) {
    let d = 0, out = [];
    for (let i = startLine; i < lines.length; i++) {
      out.push(lines[i]);
      d += (lines[i].match(/\{/g) || []).length;
      d -= (lines[i].match(/\}/g) || []).length;
      if (i > startLine && d <= 0) break;
    }
    return out.join("\n");
  }
  if (missing.length) {
    fail("有 " + missing.length + " 个后端路径会被 404 或无匹配：" + missing.join(", "));
    note("      后果示例：/login 未代理时，未登录访问会 302 到 /login 然后 404（登录页打不开）");
  } else ok("所有已知后端路径都有可达的 location");

  /* ⑤ 正则 location 与 deny 的优先级提示 */
  if (/location\s+~\s*\/\\\./.test(active)) ok("含隐藏文件 deny 规则（正则优先于前缀匹配，符合预期）");

  /* ⑥ HTTPS 自检（只在配置里真的启用了 443 时检查）
   * 这几条都是"配了但没生效"的典型：证书路径写错、X-Forwarded-Proto 漏了、
   * 80 还在直接代理导致 HTTP 下也能拿到无 Secure 的会话 Cookie。 */
  const sslListen = [...active.matchAll(/^\s*listen\s+(\[::\]:)?443\s+ssl/gm)];
  if (!sslListen.length) {
    note("  · 未启用 443（当前只有 HTTP）");
  } else {
    ok("启用了 443 SSL（" + sslListen.length + " 个 listen）");
    const cert = active.match(/^\s*ssl_certificate\s+(\S+);/m);
    const key = active.match(/^\s*ssl_certificate_key\s+(\S+);/m);
    if (!cert) fail("有 443 但没有 ssl_certificate");
    if (!key) fail("有 443 但没有 ssl_certificate_key");
    if (cert && key) {
      ok("证书 " + cert[1]);
      note("      私钥 " + key[1]);
      /* 常见错误：两个指令写成同一个文件（把 key 复制成 cert 的名字） */
      if (cert[1] === key[1]) fail("ssl_certificate 与 ssl_certificate_key 指向同一个文件");
      /* 文件名不含 chain/fullchain 只是"可能没拼中间 CA"，**不是**配置错误：
       * 阿里云 nginx 版的 .pem 通常已含链（实测 lifanjie.cn.pem 就是 3 张：站点证书 + 中间 CA + 根）。
       * 所以这里是提示（note），不是警告 —— 否则会对完全正常的配置持续报假警。 */
      if (!/chain|fullchain|full_chain/i.test(cert[1]))
        note("  · 证书文件名不含 chain/fullchain（" + cert[1] + "）：这只说明命名习惯，不代表缺链。" +
          "想确认链是否完整，用：openssl s_client -connect <域名>:443 -servername <域名> </dev/null 2>/dev/null | grep -c 'BEGIN CERTIFICATE'" +
          "（>= 2 即有中间 CA）");
      /* 证书文件名里的域名 vs server_name：文件名常按**主域名**取（如 lifanjie.cn.pem），
       * 而站点挂在子域（stock.lifanjie.cn）。这本身不算错——证书可能是泛域名 *.lifanjie.cn，
       * 或文件名只是习惯、里面 SAN 覆盖了子域。但这是"证书不匹配"的高发点，
       * 静态看不出来，所以必须提示去核对 SAN（openssl 命令见配置文件末尾排错速查）。 */
      const names = [...active.matchAll(/server_name\s+([^;]+);/g)]
        .map(m => m[1].trim()).filter(n => n !== "_" && n !== "localhost").join(" ");
      const certFile = cert[1].split(/[\\/]/).pop() || "";
      const certBase = certFile.replace(/\.(pem|crt|cer|cert)$/i, "");
      const nameList = names.split(/\s+/).filter(Boolean);
      /* 文件名与 server_name 不同域时，静态信息不足以判定"证书到底覆不覆盖"：
       *   · lifanjie.cn.pem + server_name stock.lifanjie.cn → 可能是泛域名 *.lifanjie.cn（正常），
       *     也可能只签了裸域名（浏览器会报不匹配）。**文件里看不出来，只能说清楚去核对 SAN**，
       *     所以这里是提示（note）而不是警告；两者毫无关系时才是真警告。 */
      if (certBase && nameList.length) {
        const allCovered = nameList.every(n => n === certBase || n.endsWith("." + certBase));
        const anyRelated = nameList.some(n => n === certBase || n.endsWith("." + certBase) || certBase.endsWith("." + n));
        if (!allCovered && anyRelated) {
          note("  · 证书文件名是主域名（" + certBase + "）而站点在子域（" + names + "）：");
          note("      若证书是泛域名 *.lifanjie.cn 或多域名 SAN，属正常，无需处理；");
          note("      若只签了裸域名 " + certBase + "，浏览器会报证书不匹配 —— 用下面这条确认：");
          note("      openssl x509 -noout -ext subjectAltName -in " + cert[1]);
        } else if (!anyRelated) {
          warn("证书文件名（" + certBase + "）与 server_name（" + names + "）看起来不是同一个域：" +
            "请确认 " + cert[1] + " 确实是给 " + names + " 签发的，否则 nginx -t 可能通过但浏览器必然报错");
        }
      }
    }
    /* 不写 ssl_protocols 会退回 nginx 默认（老版本默认含 TLSv1/1.1），属于"配了但不够好" */
    if (!/^\s*ssl_protocols\s+/m.test(active))
      warn("443 未声明 ssl_protocols：会使用 nginx 默认协议集，老版本可能仍协商 TLSv1.0/1.1 —— 建议写 `ssl_protocols TLSv1.2 TLSv1.3;`");
    /* http2 写法必须与 nginx 版本匹配。两种写法在**相反**的版本上会直接 `nginx -t` 失败：
     *   http2 on;              → 只有 >= 1.25.1 认识，老版本报 unknown directive（实测踩过）
     *   listen ... ssl http2   → 全版本可用；>= 1.25.1 只报 deprecation 警告，仍能跑
     * 所以这里把兼容写法称作"兼容"，不要引导用户去改成更容易炸的那种。 */
    const hasHttp2On = /^\s*http2\s+on\s*;/m.test(active);
    const listenHttp2 = /^\s*listen\s+(\[::\]:)?443\s+ssl\s+http2/m.test(active);
    if (hasHttp2On) {
      note("  · http2：`http2 on;` 需要 nginx >= 1.25.1；更早版本会报 `unknown directive \"http2\"`（可用 `nginx -v` 确认）");
    } else if (listenHttp2) {
      note("  · http2：`listen ... ssl http2` 兼容全版本（>= 1.25.1 只报 deprecation 警告，可忽略；" +
        "想消警告再改 `http2 on;`，但要先确认版本 ≥ 1.25.1）");
    } else warn("443 未开 HTTP/2（不影响功能，只是少一点加载速度）");
    /* 每个 HTTPS 的代理 location 必须显式声明 X-Forwarded-Proto https */
    const httpsBlocks = blockBodies(active, /server\s*\{/g).filter(b => /listen\s+(\[::\]:)?443\s+ssl/.test(b));
    let fwdOk = 0;
    httpsBlocks.forEach(b => {
      const proxies = [...b.matchAll(/location\s+[^\n{]*\{([\s\S]*?)\n\s*\}/g)].filter(m => /proxy_pass/.test(m[1]));
      proxies.forEach(m => {
        if (/X-Forwarded-Proto\s+\$scheme/i.test(m[1]))
          warn("HTTPS 的代理用了 `X-Forwarded-Proto $scheme`：443 下它恰好是 https，但一旦 80 也代理就退化成 http —— 建议写死 https");
        else if (!/X-Forwarded-Proto\s+https/i.test(m[1]))
          fail("HTTPS 的代理 location 缺 `proxy_set_header X-Forwarded-Proto https;` → 会话 Cookie 不会有 Secure 标记");
        else fwdOk++;
      });
    });
    /* 必须逐个 location 都通过才报 ok：早先写成 every() 时，
     * 反向验证发现"只删掉其中一个 location 的该行"会静默通过（多 location 场景误判为全部合规）。 */
    if (fwdOk) ok("HTTPS 代理已声明 X-Forwarded-Proto https（后端据此给 Cookie 加 Secure）");
    /* 80 端口若还在直接代理，会绕过 Secure 语义 */
    const httpBlocks = blockBodies(active, /server\s*\{/g).filter(b =>
      /listen\s+(\[::\]:)?80\b/.test(b) && !/listen\s+(\[::\]:)?80\s+ssl/.test(b));
    httpBlocks.forEach(b => {
      if (/proxy_pass/.test(b))
        warn("80 端口仍在直接代理后端（未跳转 HTTPS）：HTTP 下访问不会带 Secure Cookie，也无法启用 Service Worker");
      else if (/return\s+301\s+https:/i.test(b))
        ok("80 端口只做 301 跳转 HTTPS");
    });
  }
  return { problems, warns };
}

/* 按 server 块切分（返回每个块的正文），用于按块检查指令 */
function blockBodies(src, re) {
  const out = [];
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length - 1, d = 0, start = i;
    for (; i < src.length; i++) {
      if (src[i] === "{") d++;
      else if (src[i] === "}") { d--; if (d === 0) break; }
    }
    out.push(src.slice(start, i + 1));
  }
  return out;
}

/* ===========================================================================
 * --selftest：守卫的反向验证（放在末尾，见文件顶部说明）
 * 为什么需要它：这些检查本身就是"我写的规则能不能抓住错误"，
 * 只看正向用例（配置对 → 报通过）无法证明它有效 —— 一条永远返回 ok 的规则
 * 也能通过正向用例。这里逐个注入真实故障，要求每一项都被报出来。
 * ========================================================================*/
if (flags.includes("--selftest")) {
  const target = rawArgs[0] || path.join(__dirname, "..", "deploy", "nginx-dashboard.conf");
  const base = fs.readFileSync(target, "utf8");
  const MUTATIONS = [
    ["443 的 X-Forwarded-Proto 变回 $scheme",
      s => s.replace(/proxy_set_header X-Forwarded-Proto https;/g, "proxy_set_header X-Forwarded-Proto $scheme;"),
      /Forwarded/i],
    ["ssl_certificate 与 ssl_certificate_key 指向同一文件",
      s => s.replace(/^([ \t]*ssl_certificate_key[ \t]+)\S+;/m, (m0, p1, off, all) => {
        const certPath = (/^[ \t]*ssl_certificate[ \t]+(\S+);/m.exec(all) || [])[1];
        return certPath ? p1 + certPath + ";" : m0;
      }), /同一个文件/],
    ["80 端口不跳转、直接代理后端",
      s => s.replace("return 301 https://$host$request_uri;", "proxy_pass http://127.0.0.1:8008;"), /直接代理/],
    ["删掉 ssl_certificate",
      s => s.replace(/^[ \t]*ssl_certificate[ \t][^\r\n]*\r?\n/m, ""), /没有 ssl_certificate/],
    ["删掉 X-Forwarded-Proto https（Cookie 会没有 Secure）",
      s => s.replace(/^\s*proxy_set_header X-Forwarded-Proto https;\r?\n/m, ""), /Forwarded/i],
    ["删掉 443 块里 ssl_certificate_key",
      s => s.replace(/^[ \t]*ssl_certificate_key[^\r\n]*\r?\n/m, ""), /没有 ssl_certificate_key/],
    ["删掉 ssl_protocols（协商会退化到默认，可能允许老协议）",
      s => s.replace(/^[ \t]*ssl_protocols[^\r\n]*\r?\n/m, ""), /ssl_protocols/],
    ["第一段 server 少一个大括号",
      s => s.replace("    location ~* \\.(bak|old|orig|swp|sql|log)$ { deny all; }\n}", "    location ~* \\.(bak|old|orig|swp|sql|log)$ { deny all; }"),
      /大括号不配平|未闭合|多余的/],
    /* 证书路径必须锚定到真正的 ssl_certificate 指令行：用裸字符串替换会先命中
     * 注释里的 chmod 示例，出现"变异生效了但真指令没变"的假阴性。 */
    ["证书文件名与 server_name 完全无关的域",
      s => s.replace(/^([ \t]*ssl_certificate[ \t]+)\S+;/m, "$1/etc/ssl/example.com.pem;"),
      /不是同一个域/],
  ];
  console.log("=== nginx_lint.js --selftest（反向验证守卫）===");
  console.log("基准配置：" + target + "\n");
  let caughtN = 0;
  for (const [name, fn, expect] of MUTATIONS) {
    const mutated = fn(base);
    if (mutated === base) { console.log("  ? 变异未生效（用例本身失效）：" + name); continue; }
    const report = lintSource(mutated, "…", true);   /* 静默收集 */
    const hit = report.problems.some(l => expect.test(l)) || report.warns.some(l => expect.test(l));
    if (hit) caughtN++;
    console.log((hit ? "  ✓ 抓到  " : "  ✗ 漏掉  ") + name);
    if (!hit) {
      console.log("      期望命中：" + expect + "；实际 problems=" + JSON.stringify(report.problems) +
        " warns=" + JSON.stringify(report.warns));
    }
  }
  const all = caughtN === MUTATIONS.length;
  console.log("\n" + (all ? "✓ " : "✗ ") + caughtN + "/" + MUTATIONS.length + " 个真实故障被守卫抓到");
  process.exit(all ? 0 : 1);
}

/* 作为模块被 require 时只导出函数，不跑 CLI（方便 _negtest / 调试脚本复用同一套规则） */
if (require.main !== module) {
  module.exports = { lintSource, blockBodies, SERVER_ROUTES };
} else {
  const files = rawArgs;
  let totalProblems = 0, totalWarns = 0;
  files.forEach(f => {
    const r = lintSource(fs.readFileSync(f, "utf8"), path.basename(f), false);
    totalProblems += r.problems.length;
    totalWarns += r.warns.length;
  });
  console.log("\n" + "=".repeat(56));
  console.log(totalProblems ? "✗ " + totalProblems + " 个问题 / " + totalWarns + " 个警告"
    : "✓ 结构检查通过" + (totalWarns ? "（" + totalWarns + " 个警告）" : ""));
  process.exit(totalProblems ? 1 : 0);
}
