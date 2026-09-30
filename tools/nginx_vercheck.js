#!/usr/bin/env node
/* =============================================================================
 * nginx_vercheck.js — 按**目标 nginx 版本**核对配置里的版本敏感指令
 *
 * 为什么需要它：有两类错误静态检查（nginx_lint.js）看不出来 ——
 *   ① 指令在该版本上**不存在** → nginx -t 直接 emerg 失败（如 1.24 上的 `http2 on;`）
 *   ② 指令在该版本上**已被移除/改名** → 同样启动失败
 * 配置文件本身不记录"我要部署到哪个版本"，所以必须把版本显式传进来核对。
 *
 * 用法：node nginx_vercheck.js <nginx版本> [conf ...]
 *       node nginx_vercheck.js 1.24.0 nginx-dashboard.conf
 * ==========================================================================*/
"use strict";
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/nginx_vercheck.js "); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");

const argv = process.argv.slice(2);
const ver = argv.shift();
if (!ver || !/^\d+\.\d+(\.\d+)?$/.test(ver)) {
  console.error("用法: node nginx_vercheck.js <nginx版本，如 1.24.0> [conf ...]");
  process.exit(2);
}
const files = argv.length ? argv : [path.join(__dirname, "..", "deploy", "nginx-dashboard.conf")];
const V = ver.split(".").map(Number);
const cmpVer = (a) => {           // 返回 目标版本 vs a 的比较：>0 表示目标更新
  const b = a.split(".").map(Number);
  for (let i = 0; i < 3; i++) { const x = V[i] || 0, y = b[i] || 0; if (x !== y) return x - y; }
  return 0;
};

/* 每条规则：when(src, verCmp) 返回 true 表示"配置用了它"；introduced/removed 描述版本边界。
 * 只收录本项目配置**实际可能用到**的版本敏感指令，不求覆盖 nginx 全部指令。 */
const RULES = [
  {
    name: "http2 on;（独立指令）",
    detect: s => /^\s*http2\s+on\s*;/m.test(s),
    min: "1.25.1",
    fatal: true,
    hint: "改用 `listen 443 ssl http2;`（全版本可用）",
  },
  {
    name: "listen ... ssl http2（listen 参数写法）",
    detect: s => /^\s*listen\s+(\[::\]:)?\d+\s+ssl\s+http2/m.test(s),
    maxExclusive: "1.25.1",
    warnDeprecatedAbove: true,
    fatal: false,
    hint: "1.25.1 起该写法被标记废弃（仅警告，不影响启动）",
  },
  {
    name: "ssl_protocols TLSv1.3",
    detect: s => /ssl_protocols[^;]*TLSv1\.3/.test(s),
    min: "1.13.0",
    fatal: true,
    hint: "TLSv1.3 需要 nginx >= 1.13.0 且链接 OpenSSL >= 1.1.1；老版本会报 unknown protocol",
  },
  {
    name: "add_header ... always",
    detect: s => /add_header\s+[^;]*\balways\b/.test(s),
    min: "1.7.5",
    fatal: true,
    hint: "always 参数需要 nginx >= 1.7.5",
  },
  {
    name: "return 301 https://$host$request_uri",
    detect: s => /return\s+301\s+https:\/\/\$host\$request_uri/.test(s),
    min: "0.8.42",
    fatal: true,
    hint: "return 的 301 形式很老就支持，通常无碍",
  },
  {
    name: "proxy_http_version 1.1",
    detect: s => /proxy_http_version\s+1\.1/.test(s),
    min: "1.1.4",
    fatal: true,
    hint: "需要 nginx >= 1.1.4",
  },
];

let bad = 0;
console.log("=== nginx 版本核对：目标 nginx/" + ver + " ===");
for (const f of files) {
  if (!fs.existsSync(f)) { console.log("\n--- " + f + " ---\n  ⚠ 文件不存在，跳过"); continue; }
  const src = fs.readFileSync(f, "utf8");
  const active = src.split(/\r?\n/).filter(l => !/^\s*#/.test(l)).join("\n");   // 只看未注释行
  console.log("\n--- " + path.basename(f) + " ---");
  for (const r of RULES) {
    if (!r.detect(active)) continue;
    if (r.min && cmpVer(r.min) < 0) {
      console.log("  ✗ " + r.name + " 需要 nginx >= " + r.min + "，但你的是 " + ver + " → nginx -t 会失败");
      console.log("      " + r.hint);
      bad++;
    } else if (r.maxExclusive && cmpVer(r.maxExclusive) >= 0) {
      console.log("  ⚠ " + r.name + " 在 nginx >= " + r.maxExclusive + " 上已废弃（可跑，有警告）");
      console.log("      " + r.hint);
    } else {
      const note = r.min ? "（需要 >= " + r.min + "，满足）" : "";
      console.log("  ✓ " + r.name + " 在本版本可用 " + note);
    }
  }
  /* 额外：HTTPS 是否真的启用，顺便报一下，避免"版本对了但没开 443" */
  const has443 = /^\s*listen\s+(\[::\]:)?443\s+ssl/m.test(active);
  console.log("  · 443 SSL " + (has443 ? "已启用" : "未启用"));
}
console.log("\n" + "=".repeat(56));
console.log(bad ? "✗ " + bad + " 条指令与 nginx/" + ver + " 不兼容" : "✓ 配置里的版本敏感指令全部兼容 nginx/" + ver);
process.exit(bad ? 1 : 0);
