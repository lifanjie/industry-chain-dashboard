#!/usr/bin/env node
/* =============================================================================
 * test_chain_skip.js — 「服务侧按 `CHAIN_SKIP` 跳过收盘链步骤」的契约（2026-10-04）
 *
 * 为什么有它：操作员要把链里最重的一步 `picks`（实测峰值 3.2GB、4GB 机器上跑不动）
 *   从常驻服务进程挪给**独立 systemd timer 在低峰时段跑**。为此给链加了
 *   `CHAIN_SKIP`（实现唯一在 `src/server/chain_skip.js`，`close_chain` 只接线）。
 *   这条改动**直接决定生产服务会不会把那一步跑起来** ⇒ 必须有常驻判据；
 *   尤其**反例**：key 写错时必须**报错**，绝不许静默忽略（静默忽略 = 等于没跳 =
 *   服务照常跑重内存步骤，正是要避免的那件事）。
 *
 * 判据（四条，③ 是反例、④ 防回归）：
 *   ① 不设 `CHAIN_SKIP` ⇒ 13 步全在（含 picks/leftside）；
 *   ② `CHAIN_SKIP=picks,leftside` ⇒ 11 步，且这两步确实被剔除；
 *   ③ ★ **反例**：`CHAIN_SKIP=nope` ⇒ **抛错**（消息里点名未知步骤与可用步骤）；
 *   ④ 防回归：原有的 `--skip=alerts`（CLI 参数）仍然生效 ⇒ 12 步、无 alerts。
 * 零数据依赖（只 require 模块 + 调 `selectKeys`，不跑链、不读 data/）⇒ 三态一致。
 * ==========================================================================*/
"use strict";
const path = require("path");
const DIR = path.resolve(__dirname, "..");
const CC = require(path.join(DIR, "src", "server", "close_chain.js"));
const CS = require(path.join(DIR, "src", "server", "chain_skip.js"));

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label + (detail ? " ｜ " + detail : "")); }
  else { fail++; console.log("  ✗ " + label + " ｜ " + (detail || "")); }
}
console.log("=== 收盘链「按环境变量跳过步骤」的契约 ===\n");

/* 全程自己管 env，别污染别的断言 */
const withEnv = (v, fn) => {
  const had = Object.prototype.hasOwnProperty.call(process.env, CS.ENV);
  const old = process.env[CS.ENV];
  if (v === null) delete process.env[CS.ENV]; else process.env[CS.ENV] = v;
  try { return fn(); } finally { if (had) process.env[CS.ENV] = old; else delete process.env[CS.ENV]; }
};

chk("① 步骤表本身是 13 步、且含 picks 与 leftside（判据的前提）",
  CC.STEPS.length === 13 && CC.KEYS.indexOf("picks") >= 0 && CC.KEYS.indexOf("leftside") >= 0,
  CC.STEPS.length + " 步：" + CC.KEYS.join(","));

const a = withEnv(null, () => CC.selectKeys({}));
chk("② 不设 " + CS.ENV + " ⇒ 13 步全在（默认行为一个字没变）",
  a.length === 13 && a.indexOf("picks") >= 0,
  a.length + " 步");

const b = withEnv("picks,leftside", () => CC.selectKeys({}));
chk("③ ★ " + CS.ENV + "=picks,leftside ⇒ 11 步，且这两步被剔除（服务不再跑重内存步骤）",
  b.length === 11 && b.indexOf("picks") < 0 && b.indexOf("leftside") < 0,
  b.length + " 步：" + b.join(","));

let threw = "";
const d = withEnv("nope", () => { try { return CC.selectKeys({}); } catch (e) { threw = e.message; return null; } });
chk("④ ★ 反例：" + CS.ENV + " 写了未知步骤必须**抛错**（不许静默忽略 ⇒ 否则等于没跳）",
  d === null && /未知步骤/.test(threw) && /nope/.test(threw) && /picks/.test(threw),
  threw ? threw.slice(0, 80) : "**居然没抛错**");

const e2 = withEnv("", () => CC.selectKeys({ skip: "alerts" }));
chk("⑤ 防回归：原有的 `--skip=alerts` 仍然生效 ⇒ 12 步、无 alerts",
  e2.length === 12 && e2.indexOf("alerts") < 0,
  e2.length + " 步（含 alerts=" + (e2.indexOf("alerts") >= 0) + "）");

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：前提 1 · 默认 1 · 跳过 1 · 反例 1 · 防回归 1）"));
process.exit(fail ? 1 : 0);
