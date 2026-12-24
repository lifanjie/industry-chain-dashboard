#!/usr/bin/env node
/* =============================================================================
 * test_chain_skip.js — 「服务侧按 `CHAIN_SKIP` 跳过收盘链步骤」的契约（2026-10-04）
 *
 * 为什么有它：操作员要把链里最重的一步 `picks`（实测峰值 3.2GB、4GB 机器上跑不动）
 *   从常驻服务进程挪给**独立 systemd timer 在低峰时段跑**。为此给链加了
 *   `CHAIN_SKIP`（实现唯一在 `src/server/chain_skip.js`，`close_chain` 只接线）。
 *   这条改动**直接决定生产服务会不会把那一步跑起来** ⇒ 必须有常驻判据；
 *   尤其**反例**：key 写错时必须**报错**，绝不许静默忽略（= 等于没跳 = 服务照常跑重内存步骤）。
 *
 * 判据（八条，③⑦ 是反例、④ 防回归、⑥⑦⑧ 钉"挪出去之后那一步真能跑起来"）：
 *   ① 不设 `CHAIN_SKIP` ⇒ 13 步全在（含 picks/leftside）；
 *   ② `CHAIN_SKIP=picks,leftside` ⇒ 11 步，且这两步确实被剔除；
 *   ③ ★ **反例**：`CHAIN_SKIP=nope` ⇒ **抛错**（消息里点名未知步骤与可用步骤）；
 *   ④ 防回归：原有的 `--skip=alerts`（CLI 参数）仍然生效 ⇒ 12 步、无 alerts；
 *   ⑤⑥ ★ **2026-10-05 真缺陷**：timer 定在 03:10，而两个 refresh 都有"未到收盘时间"守卫、单元又没带 `--refetch` ⇒ 每晚"跳过 2 步/退出 0"；
 *   ⑦ ★ **反例**：带 `--refetch`(force) 必须**不再**是那句原因（证明守卫能按掉）；
 *   ⑧ 单元/定时器文件必须与 ⑥⑦ 一致（ExecStart 两者都有、OnCalendar 早于 15:05、TimeoutStartSec ≥1800）。
 * 零数据依赖（require 模块 + `selectKeys` + 用**空临时目录**跑守卫）⇒ 三态一致。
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

chk("① 步骤表本身是 17 步（2026-11-06 加 chainfill/fin/night 三步；2026-12-20 加 acadlong）、且含 picks 与 leftside（判据的前提）",
  CC.STEPS.length === 17 && CC.KEYS.indexOf("picks") >= 0 && CC.KEYS.indexOf("leftside") >= 0,
  CC.STEPS.length + " 步：" + CC.KEYS.join(","));

const a = withEnv(null, () => CC.selectKeys({}));
chk("② 不设 " + CS.ENV + " ⇒ 17 步全在（默认行为一个字没变）",
  a.length === 17 && a.indexOf("picks") >= 0,
  a.length + " 步");

const FC = require(path.join(DIR, "src", "shared", "fetch_conc.js"));
chk("★ P2 抓取并发度：链注入 > 环境变量 > CLI 默认，非法值回落、超 12 夹取（默认不变 = 5）", FC.resolve({ cli: 5 }) === 5 && FC.resolve({ conc: 8, cli: 5 }) === 8 && FC.resolve({ env: "9", cli: 5 }) === 9 && FC.resolve({ env: "abc", cli: 5 }) === 5 && FC.resolve({ conc: 99 }) === FC.HARD_MAX);

const b = withEnv("picks,leftside", () => CC.selectKeys({}));
chk("③ ★ " + CS.ENV + "=picks,leftside ⇒ 15 步，且这两步被剔除（服务不再跑重内存步骤）",
  b.length === 15 && b.indexOf("picks") < 0 && b.indexOf("leftside") < 0,
  b.length + " 步：" + b.join(","));

let threw = "";
const d = withEnv("nope", () => { try { return CC.selectKeys({}); } catch (e) { threw = e.message; return null; } });
chk("④ ★ 反例：" + CS.ENV + " 写了未知步骤必须**抛错**（不许静默忽略 ⇒ 否则等于没跳）",
  d === null && /未知步骤/.test(threw) && /nope/.test(threw) && /picks/.test(threw),
  threw ? threw.slice(0, 80) : "**居然没抛错**");

const e2 = withEnv("", () => CC.selectKeys({ skip: "alerts" }));
chk("⑤ 防回归：原有的 `--skip=alerts` 仍然生效 ⇒ 16 步、无 alerts",
  e2.length === 16 && e2.indexOf("alerts") < 0,
  e2.length + " 步（含 alerts=" + (e2.indexOf("alerts") >= 0) + "）");

/* ── ⑥⑦⑧ ★ 2026-10-05 补：**"跳过"挪出去之后，那一步到底能不能真的跑起来** ─────────────
 * 真缺陷：`dsh-picks.timer` 定在 **03:10**，而 `picks` / `leftside` 两个 refresh 的守卫都是
 *   `if (!o.force) { if (本地时 < 15:05) return {saved:false, reason:"未到收盘时间"} }`，
 *   单元文件的 ExecStart 又**没有** `--refetch` ⇒ 那一跑每晚都自报「跳过 2 步 / 成功 0 / 失败 0」
 *   ⇒ **退出码 0**，systemd 记成功、`picks_data.js` 永不更新。**失败被记成了幂等跳过**，
 *   这正是本仓最忌讳的形态（"失败必须是失败"）。三条一起才成立，所以三条一起钉：
 *   ⑥ 守卫真的会在 03:10 挡住这两步（**时钟注入**，不看代码字面）；
 *   ⑦ ★ 反例：同一条命令带 `--refetch`(force) 就**不再是**这个原因 ⇒ 证明这道守卫能被按掉；
 *   ⑧ 单元/定时器文件必须与上面两条一致（ExecStart 带 `--refetch`、OnCalendar 早于 15:05）。
 * ⚠ 用**空临时目录**当数据根：force 那条会走到 buildCtx 才失败 ⇒ **不读真数据、零数据依赖**。 */
const os = require("os"), fs = require("fs");
const PC = require(path.join(DIR, "src", "core", "picks_core.js"));
const LS = require(path.join(DIR, "src", "core", "leftside_core.js"));
const EMPTY = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-chain-skip-"));
const RealDate = Date;
const atClock = (h, m) => {           /* 只改"无参 new Date()"，静态方法照旧 */
  function F(...a) { const d = a.length ? new RealDate(...a) : new RealDate(); if (!a.length) d.setHours(h, m, 0, 0); return d; }
  F.prototype = RealDate.prototype; F.now = RealDate.now; F.parse = RealDate.parse; F.UTC = RealDate.UTC;
  global.Date = F;
};
let rp, rl, fp, fl;
try {
  atClock(3, 10);
  rp = PC.refresh(EMPTY, {});
  rl = LS.refresh(EMPTY, { buildCtx: PC.buildCtx, panelDays: PC.panelDays });
  fp = PC.refresh(EMPTY, { force: true });
  fl = LS.refresh(EMPTY, { force: true, buildCtx: PC.buildCtx, panelDays: PC.panelDays });
} finally { global.Date = RealDate; fs.rmSync(EMPTY, { recursive: true, force: true }); }

chk("⑥ ★ 03:10（timer 的时刻）picks 与 leftside **都会被守卫挡住**（各自自报同一句原因）",
  rp.reason === "未到收盘时间" && rl.reason === "未到收盘时间",
  "picks=" + JSON.stringify(rp.reason) + " · leftside=" + JSON.stringify(rl.reason));

chk("⑦ ★ 反例：同一条命令带 `--refetch`(force) 就**不再是**『未到收盘时间』⇒ 这道守卫真能按掉",
  rp.reason === "未到收盘时间" && fp.reason !== "未到收盘时间" &&
  rl.reason === "未到收盘时间" && fl.reason !== "未到收盘时间",
  "force 后 picks=" + JSON.stringify(String(fp.reason).slice(0, 46)));

const svc = fs.readFileSync(path.join(DIR, "deploy", "dsh-picks.service"), "utf8");
const tmr = fs.readFileSync(path.join(DIR, "deploy", "dsh-picks.timer"), "utf8");
const exec = ((svc.match(/^ExecStart=(.*)$/m) || [])[1] || "").trim();
const cal = ((tmr.match(/^OnCalendar=\S*\s+(\d{1,2}):(\d{2})/m) || []).slice(1));
const calH = cal.length ? parseInt(cal[0], 10) : NaN;
const toSec = parseInt(((svc.match(/^TimeoutStartSec=(\d+)/m) || [])[1] || "0"), 10);
chk("⑧ ★ 单元必须与 ⑥⑦ 一致：ExecStart 带 `--only=picks,leftside` **和** `--refetch`，且定时器早于 15:05",
  /--only=picks,leftside/.test(exec) && /--refetch/.test(exec) && calH < 15 && toSec >= 1800,
  "OnCalendar 时=" + calH + "（<15 才是低峰窗口）· TimeoutStartSec=" + toSec + " · exec 尾=" + exec.slice(-60));
chk("⑨ ★ 内存档位必须与 8GB 定档一致：cache=0 / heap 5120 / GC_AT=0.45 / 峰值探针 / Timeout≥3600",
  /PICKS_PANEL_CACHE=0/.test(svc) && /PICKS_MEMPEAK=1/.test(svc) && /PICKS_GC_AT=0\.45/.test(svc) &&
  /--expose-gc/.test(exec) && /--max-old-space-size=5120/.test(exec) && toSec >= 3600,
  "cache0=" + /PICKS_PANEL_CACHE=0/.test(svc) + " · heap5120=" + /--max-old-space-size=5120/.test(exec) + " · Timeout=" + toSec);

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项：前提 1 · 默认 1 · 跳过 1 · 反例 1 · 防回归 1 · 守卫 2 · 单元 1 · 并发 1）"));
process.exit(fail ? 1 : 0);
