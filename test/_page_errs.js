#!/usr/bin/env node
/* =============================================================================
 * test/_page_errs.js — 从 Chrome 的控制台日志条目里挑出**浏览器级错误**（唯一实现）
 *
 * 为什么单独一个辅助模块（2026-10-04）：`test_render_diff.js` 已经为 CSP 收集了
 *   `Log.entryAdded`（`securityLogs`）—— 同一个事件源里还带着**脚本异常**与**资源 404**。
 *   这类"页面照常打开、但质量已经坏了"的问题此前**没有任何套件覆盖**。
 *   但套件的长度棘轮只剩 1 行 ⇒ 判据留在套件里（一行调用），过滤逻辑放这里（按纪律**拆出去、不抬棘轮**）。
 *
 * 判据口径：
 *   · 取 `level === "error"` 或 `source` 属 network/javascript 的条目；
 *   · **排除 CSP 违规**（那一条由套件自己的 `found` 管，避免同一件事报两遍）；
 *   · 返回人看的短文本（含 URL 路径），调用方据此判负。
 * ==========================================================================*/
"use strict";

const CSP_RE = /Content Security Policy|Refused to|violates the following/i;

/** @param {Array} entries `Log.entryAdded` 的 `params.entry` 数组
 *  @param {number} port 本机服务端口（用于判"同源"）
 *  @returns {Array<string>} **页面自身**的浏览器级错误（CSP 违规 / 上游失败都已排除） */
function browserErrors(entries, port) {
  const out = [];
  (entries || []).forEach(en => {
    if (!en) return;
    const lvl = String(en.level || "");
    const src = String(en.source || "");
    if (lvl !== "error" && !/network|javascript/i.test(src)) return;
    const txt = String(en.text || "");
    if (CSP_RE.test(txt)) return;                       /* CSP 违规另有判据，别重复计 */
    /* ⚠ 只认**页面自身**的问题（本判据管的是"看板质量"，不是"上游通不通"）：
     *   · `javascript` 源的异常一律算（脚本抛错就是页面坏了）；
     *   · `network` 源的失败**只在同源、且不是 `/api/`**时算（图标 404 / 脚本 404 / CSS 404）；
     *   · **上游失败与它的代理 4xx/5xx 不算**：实测本机东财 `push2` 被掐，
     *     页面会反复报 `ERR_EMPTY_RESPONSE @ https://push2.eastmoney.com/...` 与
     *     `502 @ /api/ulist?...` —— 那是**已知且已降级**的状态（腾讯/新浪兜底，`fetch_sectors` 写
     *     `boardsStale`，健康横幅也会说），把它算进来会让这条判据**永远红**、从而失去意义。
     *   · 同一条也解释了为什么"`STATIC_ALLOW` 里的遗留 `favicon.ico`"值得修：它产生的是
     *     `/favicon.ico` **静态 404**，那才是本判据要抓的那一类（实测抓到并已修）。 */
    const url = String(en.url || "");
    const isJs = /javascript/i.test(src);
    const isApi = /\/api\//.test(url);
    const sameOrigin = !url || url.indexOf("http://127.0.0.1:" + (port || 0)) === 0 || url.indexOf("/") === 0;
    if (!isJs && (!sameOrigin || isApi)) return;
    out.push(txt.slice(0, 130) + (url ? " @ " + url.replace("http://127.0.0.1:" + (port || 0), "") : ""));
  });
  return out;
}

module.exports = { browserErrors: browserErrors, CSP_RE: CSP_RE };
