#!/usr/bin/env node
/* =============================================================================
 * scripts/ashare_check.js — A股数据 API（ashareapi）接入的**自检入口**（运维用）
 *
 * 为什么需要一个专门的 CLI（而不是让人 `node -e "require(…)"`）：
 *   这条通道有**三种鉴权状态**，而它们长得都像"请求失败"：
 *     ① `ok`          —— 正常；
 *     ② `pow_failed`  —— 429 且解不出/没拿到 PoW 块；
 *     ③ `limited`     —— **同一个 Key 在多个设备指纹上用过**时服务端给的「降配额」档，
 *                        实测原文「该 Key 今日设备数异常（疑似转卖，已降配额）」——
 *                        这一档**解 PoW 也无效**，只能等次日或找服务方解绑。
 *   把 ③ 当成"重试就好"会让人白等一整天。所以这里把三态分开印，并给出**下一步该做什么**。
 *
 * 默认（不带 `--live`）**一个网络请求都不发**：只报 SDK 在不在、Key 配没配、预算还剩多少。
 * 要真打一次上游就显式加 `--live`（会消耗额度；免费端点不扣次数、付费端点才扣）。
 *
 * 用法：
 *   node scripts/ashare_check.js                 # 只看配置与预算（零网络）
 *   node scripts/ashare_check.js --live          # 真打一次 /v1/health + /v1/sector
 *   node scripts/ashare_check.js --live --json   # 机器面（与 --live 同一份结论）
 *   node scripts/ashare_check.js --help          # 退 0
 *   退出码：0 = 状态正常 / 3 = 可用但受限（limited / over_budget）/ 2 = 不可用（没装 SDK 或没配 Key）/ 1 = 出错
 *   ⚠ `--help` 退 0、未知标志退 2（入参闸门的唯一实现是 `src/shared/cli_flags.js`）。
 * ==========================================================================*/
"use strict";
const path = require("path");
const A = require(path.join(__dirname, "..", "src", "fetch", "ashare_source.js"));

const KNOWN = ["--live", "--json", "--help", "-h"];
if (require.main === module) {
  const g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node scripts/ashare_check.js [--live] [--json]（--help 退 0、未知标志退 2；默认零网络）");
  if (g.exit !== null) process.exit(g.exit);
}
const args = process.argv.slice(2);
const LIVE = args.indexOf("--live") >= 0;
const JSONOUT = args.indexOf("--json") >= 0;

/** 由状态给一句"下一步做什么"——比只印错误码有用。 */
function nextStepOf(state, reason) {
  switch (state) {
    case "ok": return "无需处理。";
    case "not_configured":
      return "在仓库根跑 `npm install ashareapi`（可选依赖；不装则板块链自动只用前两个源，不会报错）；" +
        "再给环境变量 `ASHAREAPI_KEY`（或 SDK 自己的 `ASHARE_API_KEY`）。";
    case "limited":
      return "这一档解 PoW 无效：等次日自动恢复，或找服务方解绑设备指纹；" +
        "⚠ 别把它当限流反复重试（越试越像转卖）。";
    case "pow_failed": return "拿不到/解不出 PoW 挑战：稍后重试；若持续，检查系统时钟与网络出口。";
    case "over_budget": return "当日预算已满：调 `ASHARE_MAX_CALLS_PER_DAY`，或等次日（台账在数据根的 ashare_usage.json）。";
    case "upstream_fail": return "上游取数失败（服务端会**自动换源且不扣次数**）——通常重试一次就好。";
    default: return reason ? String(reason).slice(0, 200) : "看原因字段。";
  }
}

(async () => {
  const st = A.status();
  const out = { sdk: st.sdk, key: st.key, level: st.level, budget: st.budget, gapMs: st.gapMs, live: LIVE, probes: [] };

  /* ① 配置面（零网络） */
  const av = A.available();
  if (!av.ok) {
    out.verdict = "not_configured";
    out.next = nextStepOf("not_configured");
  } else if (st.budget.readable && st.budget.max > 0 && st.budget.used >= st.budget.max) {
    out.verdict = "over_budget";
    out.next = nextStepOf("over_budget");
  } else {
    out.verdict = "ready";
  }

  /* ② 真打上游（只在 --live 时） */
  if (LIVE && out.verdict !== "not_configured") {
    for (const [name, fn] of [
      /* health 是免费端点：先确认通路与鉴权面，不花额度 */
      ["health", () => A.api.health()],
      /* sector 是付费端点：确认"要不要花钱的那条路"真能取到数 */
      ["sector", () => A.api.sector()]
    ]) {
      const r = await fn();
      const rows = Array.isArray(r.rows) ? r.rows.length : (Array.isArray(r.data) ? r.data.length : null);
      out.probes.push({ endpoint: name, state: r.state, ok: r.ok === true, notFound: r.notFound === true,
        rows: rows, textLen: r.text ? r.text.length : null, ms: r.ms, reason: r.reason || null });
      if (r.state && r.state !== "ok") { out.verdict = r.state; out.next = nextStepOf(r.state, r.reason); }
    }
    if (out.verdict === "ready") { out.verdict = "ok"; out.next = nextStepOf("ok"); }
  } else if (out.verdict === "ready") {
    out.next = "配置就绪（未发请求）。要真打一次上游：`node scripts/ashare_check.js --live`。";
  }

  /* ③ 印结论 */
  if (JSONOUT) { console.log(JSON.stringify(out, null, 2)); }
  else {
    console.log("=== A股数据 API（ashareapi）自检 ===");
    console.log("  SDK        ：" + (st.sdk.installed ? "已安装（" + st.sdk.path + "）" : "**未安装**（可选依赖）"));
    if (!st.sdk.installed) console.log("               原因：" + st.sdk.reason);
    console.log("  Key        ：" + st.key + "（只从环境变量 ASHAREAPI_KEY / ASHARE_API_KEY 读，不进日志）");
    console.log("  预算       ：" + (st.budget.readable ? (st.budget.used + "/" + st.budget.max + " 次（" + st.budget.day + "）")
      : "**台账读不出来**（" + st.budget.file + "）⇒ 预算闸会拒绝调用，避免静默超支"));
    console.log("  节流间隔   ：" + st.gapMs + "ms（ASHARE_GAP_MS 可调；限速档自动翻倍）");
    console.log("  本次探测   ：" + (LIVE ? "打了 " + out.probes.length + " 个端点" : "零网络（--live 才真打）"));
    out.probes.forEach(p => console.log("    · " + p.endpoint + " → " + p.state + "　ok=" + p.ok +
      (p.rows != null ? "　rows=" + p.rows : "") + (p.textLen != null ? "　text=" + p.textLen + "B" : "") +
      "　" + p.ms + "ms" + (p.reason ? "　" + p.reason : "")));
    console.log("  结论       ：**" + out.verdict + "**");
    console.log("  下一步     ：" + out.next);
  }

  const code = out.verdict === "ok" || out.verdict === "ready" ? 0
    : (out.verdict === "limited" || out.verdict === "over_budget" ? 3 : 2);
  process.exit(code);
})().catch(e => { console.error("[ashare_check] 异常：", e && e.message ? e.message : e); process.exit(1); });
