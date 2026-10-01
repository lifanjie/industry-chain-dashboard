/* =============================================================================
 * alerts_delivery.js — 告警**投递**（Webhook 那一半）★ N343 从 alerts_server 拆出
 *
 * 为什么拆：`alerts_server.js` 是**长度棘轮热点**（基线 452 + 容差 5）——加了侧别信号通道后
 *   涨到 471 ⇒ 门禁红（`[file-length] ... 只许拆分、不许加长`）。所以把"投递"整块搬出来，
 *   它本来就与"评估"无关：评估产出 items，投递只负责把 items 变成一次 HTTP POST。
 *
 * 职责边界：
 *   · 本模块只做 **webhook**（Server酱 / 企业微信 / 任意 POST JSON 的地址）；
 *   · **Web Push**（订阅）仍在 `alerts_server.js`（它要读写 `push_subs.json`）。
 *
 * 配置（与 `alerts_server` 的 CFG 同源，都是环境变量）：
 *   ALERT_WEBHOOK      地址（**密钥**）
 *   ALERT_WEBHOOK_TPL  可选请求体模板（`{title}` / `{count}` / `{body}`）
 *   ⚠ 没给 `ALERT_WEBHOOK` 时读 `<数据根>/.alert_webhook` —— 它是**密钥**：写进 `deploy/*.service`
 *     会进版本库，而不落一处又会让"重启就丢配置 ⇒ 静默收不到推送"。该文件在 `data/` 下，
 *     已被 `.gitignore` 的 `data/*` 忽略。**地址任何路径都不打印**。
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const DATA = require("../../data_root.js").DATA;

/* 等级 → 前缀。⚠ 通知标题如果永远写 `📉 看板告警`，机会类（连榜新进 / 侧别信号）推出去就是**错话** ——
 * 用户看到"告警"会当成风险，而它其实是买点。三档：全机会 📈 / 全风险 📉 / 混合 🔔。 */
function levelIcon(items) {
  const l = items || [];
  if (!l.length) return "🔔";
  if (l.every(x => x.level === "up")) return "📈";
  if (l.every(x => x.level === "down")) return "📉";
  return "🔔";
}
function levelWord(items) {
  const i = levelIcon(items);
  return i === "📈" ? "看板机会 " : (i === "📉" ? "看板告警 " : "看板提醒 ");
}
/** webhook 地址：环境变量优先，其次 `<数据根>/.alert_webhook`。**返回值绝不打印**。
 *  @param dir 数据根（调用方手里那个；不传 = `data_root.DATA`） */
function hookUrl(dir) {
  if (process.env.ALERT_WEBHOOK) return process.env.ALERT_WEBHOOK;
  try { return fs.readFileSync(path.join(dir || DATA, ".alert_webhook"), "utf8").trim(); } catch (e) { return ""; }
}
function webhookBody(items) {
  const title = levelIcon(items) + " " + levelWord(items) + items.length + " 条";
  const lines = items.map(x => "· " + x.name + "(" + x.code + ") " + x.label + "：" + x.msg);
  const tpl = process.env.ALERT_WEBHOOK_TPL || "";
  if (tpl) {
    return tpl.replace(/\{title\}/g, title).replace(/\{count\}/g, String(items.length)).replace(/\{body\}/g, lines.join("\n"));
  }
  return JSON.stringify({ title: title, desp: lines.join("\n\n") });   // Server酱 / 企业微信 兼容
}
/** POST 一次。**永不 reject**：调用方（收盘链的 alerts 步骤）不该因为外部服务抖动而整步失败，
 *  一律以 `{ ok:false, error|skipped }` 回报。 */
function postWebhook(items, dir) {
  return new Promise((resolve) => {
    const url = hookUrl(dir);
    if (!url) return resolve({ ok: false, skipped: "未配置 ALERT_WEBHOOK（也没找到 <数据根>/.alert_webhook）" });
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ ok: false, error: "webhook 地址无效" }); }
    const lib = u.protocol === "http:" ? require("http") : require("https");
    const body = Buffer.from(webhookBody(items), "utf8");
    const req = lib.request({
      hostname: u.hostname, port: u.port || (u.protocol === "http:" ? 80 : 443), path: u.pathname + (u.search || ""),
      method: "POST", headers: { "Content-Type": "application/json", "Content-Length": body.length }, timeout: 12000
    }, r => {
      let d = ""; r.setEncoding("utf8"); r.on("data", c => d += c);
      r.on("end", () => resolve({ ok: r.statusCode >= 200 && r.statusCode < 300, status: r.statusCode, body: d.slice(0, 120) }));
    });
    req.on("error", e => resolve({ ok: false, error: e.message }));
    req.on("timeout", () => { req.destroy(); resolve({ ok: false, error: "超时" }); });
    req.end(body);
  });
}

module.exports = { levelIcon: levelIcon, levelWord: levelWord, hookUrl: hookUrl, webhookBody: webhookBody, postWebhook: postWebhook };
