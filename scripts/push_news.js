#!/usr/bin/env node
/* =============================================================================
 * push_news.js — 把本地 ai_news.json 的消息面推送到生产看板（lifanjie.cn）
 *
 * 为什么不用 scp：DSH 在本机沙箱里到生产服务器的 22 端口不通，但 HTTPS(443) 通。
 * 生产服务器本来就有写接口 `POST /api/ai/news`（ai_api.addNews，幂等去重），
 * 所以走 HTTP 最省事：登录拿会话 Cookie → 带着 Cookie POST 消息面。
 *
 * 凭证：优先读本机 `_push_cred.json`（{"base","name","pass"}，**不进部署包**，pack_deploy 白名单制）；
 *       密码也可用环境变量 DSH_PUSH_PASS 覆盖（避免明文落盘）。
 * 幂等：ai_api.addNews 按 code+date+title 去重 —— 重复推送不会重复入库，可以放心每天跑。
 *
 * 用法：
 *   node push_news.js                          # 推送本地 ai_news.json 全部条目
 *   node push_news.js --dry                    # 只打印不推送
 *   node push_news.js --base https://lifanjie.cn --name admin
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const DIR = path.resolve(__dirname, "..");
/* 工程化 P1：本机凭证不再放项目根（根目录只留入口/常量/配置）。
 * 位置可用 `DSH_PUSH_CRED` 覆盖；默认在归档目录，搬家前的旧位置仍兼容读取。 */
const CRED_PATH = process.env.DSH_PUSH_CRED
  ? path.resolve(process.env.DSH_PUSH_CRED)
  : path.join(DIR, "archive", "dev-out", "dev-json", "_push_cred.json");
const CRED_LEGACY = path.join(DIR, "_push_cred.json");
const args = process.argv.slice(2);
const has = n => args.indexOf(n) >= 0;
const val = (n, d) => { const i = args.indexOf(n); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
/* ★ N292：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何网络/推送之前**停住。
 *   这是全仓唯一会**真推到生产**（`POST https://lifanjie.cn/api/ai/news`）的研发入口，而它默认就是"推"（要 `--dry` 才只看）⇒
 *   旧形状下敲错一个字母（连 `--help`）都会真登录生产并写消息面；与 N232（`close_chain --only=` 静默跑整条链）、N245、N291 同一族。 */
const KNOWN = ["--dry", "--base", "--name", "--help", "-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/push_news.js [--dry] [--base URL] [--name 账号]"); if (_g.exit !== null) process.exit(_g.exit);

async function main() {
  /* ① 凭证 */
  let cred = { base: "https://lifanjie.cn", name: "admin", pass: "" };
  try {
    const cp = fs.existsSync(CRED_PATH) ? CRED_PATH : CRED_LEGACY;    /* P1：兼容旧位置 */
    const c = JSON.parse(fs.readFileSync(cp, "utf8"));
    if (c && typeof c === "object") cred = Object.assign(cred, c);
  } catch (e) { /* 缺文件就用默认 + 环境变量 */ }
  cred.base = val("--base", cred.base).replace(/\/+$/, "");
  cred.name = val("--name", cred.name);
  if (process.env.DSH_PUSH_PASS) cred.pass = process.env.DSH_PUSH_PASS;
  if (!cred.pass) { console.error("[push] 缺少密码：请建 _push_cred.json（{\"base\",\"name\",\"pass\"}）或设环境变量 DSH_PUSH_PASS"); process.exit(1); }

  /* ② 读本地消息面 */
  let items = [];
  try { const j = JSON.parse(fs.readFileSync(path.join(DIR, "ai_news.json"), "utf8")); items = Array.isArray(j.items) ? j.items : []; } catch (e) { }
  if (!items.length) { console.log("[push] 本地 ai_news.json 无消息面，跳过"); process.exit(0); }
  console.log("[push] 本地消息面 " + items.length + " 条 → " + cred.base);

  if (has("--dry")) {
    console.log("[push] --dry：只打印不推送");
    items.forEach(x => console.log("  - " + (x.date || "?") + " " + x.code + " [" + (x.kind || "news") + "/" + (x.sentiment || "neutral") + "] " + (x.title || "").slice(0, 40)));
    process.exit(0);
  }

  /* ③ 登录拿会话 Cookie */
  let token = null;
  try {
    const lr = await fetch(cred.base + "/api/auth/login", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: cred.name, pass: cred.pass })
    });
    const sc = lr.headers.get("set-cookie") || "";
    token = (sc.match(/dsh_sid=([^;]+)/) || [])[1];
    if (!token) { const t = await lr.text(); console.error("[push] 登录失败（HTTP " + lr.status + "）：" + t.slice(0, 200)); process.exit(1); }
    console.log("[push] 登录成功（" + cred.name + "）");
  } catch (e) { console.error("[push] 登录请求失败：" + e.message); process.exit(1); }

  /* ④ 推送 */
  try {
    const res = await fetch(cred.base + "/api/ai/news", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Cookie": "dsh_sid=" + token },
      body: JSON.stringify({ items: items })
    });
    const r = await res.json();
    if (r && r.ok) {
      console.log("[push] 完成：新增 " + r.added + " 条、更新(内容变化) " + (r.updated || 0) + " 条、跳过(重复) " + r.skipped + " 条、生产当前共 " + r.total + " 条");
      console.log("[push] " + r.warning);
    } else {
      console.error("[push] 推送失败（HTTP " + res.status + "）：" + JSON.stringify(r).slice(0, 300));
      process.exit(1);
    }
  } catch (e) { console.error("[push] 推送请求失败：" + e.message); process.exit(1); }
}

main().catch(e => { console.error("[push] 异常：" + e.message); process.exit(1); });
