/* =============================================================================
 * upstream_backoff.js — 上游限流时的「止损 + 指数退避」纪律（**唯一实现**）
 *
 * 为什么值得单独一个模块（2026-09-27 实测，见 docs/roadmap.md §一百九十九）：
 *   东财 push2 对本机 IP 是**按连接**限流的：DNS/TCP/TLS 全正常（TLS1.3 握手 20ms），
 *   但一发出 HTTP 请求就 ECONNRESET；**静默 90s 后第 1 发 ✓200/114ms、紧接着第 2 发（3 秒后）立刻被 RST**，
 *   再静默 30s/60s 仍被 RST ⇒ "放过一个请求"需要相当长的静默窗口。
 *
 *   而两个消费方原先都在**加码**而不是**止损**：
 *     · `snapshot_core` 每轮全库快照 112 批 × 3 次 ≈ **336 个连接**（交易时段每 5 分钟 ⇒ ~2.2 万/天）；
 *     · `server.js` 的 `/api/ulist` 每 2 分钟固定再探 5 次。
 *   结论：**降级策略自己成了封禁的维持机制**，主源因此不可能恢复。本模块把纪律收成一处：
 *     ① 连接层失败**不重试**（重试不会成功，只会加深限流）—— `isConnFail()` 负责分类；
 *     ② 失败 ⇒ 进冷却，时长**指数退避并封顶**；冷却期内调用方一次请求都不发；
 *     ③ 成功一次即归零（既能自动恢复，又不把封禁喂牢）。
 *   两个消费方只差参数（快照 15min→2h，实时行情 2min→15min），所以用 `createBackoff({baseMs,maxMs})`。
 * ==========================================================================*/
"use strict";

/* 连接层失败（被限流/封禁的典型形态）与 HTTP 5xx 必须分开：
 * 前者重试不会成功，后者（服务端回了话）多半是瞬时抖动、值得退避重试。 */
const CONN_FAIL_RE = /ECONNRESET|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|EPIPE|socket hang up|超时|timeout/i;

/** 纯函数：该错误是否属于"连接层失败" */
function isConnFail(msg) { return CONN_FAIL_RE.test(String(msg == null ? "" : msg)); }

/** 纯函数：第 n 次连续失败时应冷却多久（n 从 0 起；指数退避 + 封顶） */
function blockMsFor(streak, baseMs, maxMs) {
  const n = Math.max(0, Number(streak) || 0);
  return Math.min(maxMs, baseMs * Math.pow(2, n));
}

/**
 * 造一个退避器。调用方只需：失败时 `fail()`、成功时 `ok()`、发请求前问 `cooling()`。
 * @param {{baseMs:number, maxMs:number}} o 第 1 次失败的冷却时长与封顶
 */
function createBackoff(o) {
  const cfg = o || {};
  const baseMs = cfg.baseMs || 60000;
  const maxMs = cfg.maxMs || baseMs;
  let streak = 0;      /* 连续失败次数（成功即清零） */
  let until = 0;       /* 冷却截止时间戳（0 = 不在冷却） */
  let lastFailAt = 0;  /* 最近一次失败时刻（给"多久前失败的"文案用） */
  const api = {
    /** 记一次失败 ⇒ 按当前连续次数退避；返回截止时间戳 */
    fail() { lastFailAt = Date.now(); until = lastFailAt + blockMsFor(streak, baseMs, maxMs); streak++; return until; },
    /** 记一次成功 ⇒ 立刻回到"每次都试" */
    ok() { streak = 0; until = 0; lastFailAt = 0; },
    /** 现在是否在冷却（冷却期内调用方不该发请求） */
    cooling() { return Date.now() < until; },
    /** 冷却剩余毫秒（不在冷却 = 0） */
    remainingMs() { return Math.max(0, until - Date.now()); },
    /** 距离上次失败多少秒（没失败过 = null） */
    sinceFailSec() { return lastFailAt ? Math.round((Date.now() - lastFailAt) / 1000) : null; },
    /** 只读快照（给日志 / 健康接口） */
    info() {
      return { blocked: api.cooling(), blockedUntil: until ? new Date(until).toISOString() : null,
        streak: streak, remainingMs: api.remainingMs(), nextCooldownMs: blockMsFor(streak, baseMs, maxMs) };
    },
    /** 测试/维护用 */
    reset() { streak = 0; until = 0; lastFailAt = 0; },
    _state() { return { streak: streak, until: until, lastFailAt: lastFailAt }; }
  };
  return api;
}

module.exports = { CONN_FAIL_RE, isConnFail, blockMsFor, createBackoff };
