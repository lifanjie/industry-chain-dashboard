#!/usr/bin/env node
/* test_news_board_query.js — 消息面板筛选/分页（boardPayload opts）的专项测试
 * 从 test_picks.js §11d3 拆出（2026-10-11），避免主测试文件撞长度棘轮。
 * 纯函数 + 临时 ai_news.json，零网络、零生产数据依赖。 */
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const NA = require("../src/fetch/news_archive.js");

let pass = 0, fail = 0;
function chk(label, ok, detail) {
  if (ok) { pass++; console.log("  ✓ " + label); }
  else { fail++; console.log("  ✗ " + label + (detail ? " ｜ " + detail : "")); }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "nbq_"));
fs.writeFileSync(path.join(tmp, "ai_news.json"), JSON.stringify({
  version: 1, updatedAt: "2026-01-06T20:00:00+08:00", count: 4,
  items: [
    { code: "999999", name: "旧消息", date: "2026-01-05", kind: "news", title: "旧", sentiment: "bull", impact: "high" },
    { code: "600522", name: "中天科技", date: "2026-01-06", kind: "announcement", title: "中标海缆大单", sentiment: "bull", impact: "high", confidence: 0.7 },
    { code: "002281", name: "光迅科技", date: "2026-01-06", kind: "announcement", title: "减持", sentiment: "bear", impact: "mid" },
    { code: "300308", name: "中际旭创", date: "2026-01-06", kind: "news", title: "传闻", sentiment: "neutral", impact: "low" }
  ]
}));

const bpf = (o) => NA.boardPayload(tmp, o);
const cases = [
  [{ kind: "announcement" }, r => r.count === 2 && r.items.every(x => x.kind === "announcement") && r.filter && r.filter.kind[0] === "announcement", "filter.kind"],
  [{ sentiment: "bear" }, r => r.count === 1 && r.items[0].code === "002281", "filter.sentiment"],
  [{ impact: ["high", "mid"] }, r => r.count === 3 && r.items.every(x => x.impact !== "low"), "filter.impact multi"],
  [{ code: "300308" }, r => r.count === 1 && r.items[0].code === "300308", "filter.code"],
  [{ q: "海缆" }, r => r.count === 1 && r.items[0].code === "600522", "filter.q fuzzy"],
  [{ dateFrom: "2026-01-06", dateTo: "20260106" }, r => r.count === 3 && r.items.every(x => String(x.date).startsWith("2026-01-06")), "filter.dateFrom/To"],
  [{ page: 1, pageSize: 2 }, r => r.items.length === 2 && r.pagination && r.pagination.total === 4 && r.pagination.totalPages === 2 && !r.filter, "pagination p1"],
  [{ page: 2, pageSize: 2 }, r => r.items.length === 2 && r.pagination.page === 2, "pagination p2"],
  [{ kind: "announcement", page: 1, pageSize: 1 }, r => r.count === 2 && r.items.length === 1 && r.pagination.totalPages === 2 && r.filter, "filter+page combo"],
  [{ sentiment: "bull" }, r => r.adjustment.up.some(x => x.code === "600522") && r.adjustment.down.length === 0 && r.adjustment.watch.length === 0, "adjustment follows filter"],
  [{ kind: "nonexistent_kind_xyz" }, r => r.count === 0 && r.items.length === 0 && r.filter && r.filter.kind[0] === "nonexistent_kind_xyz", "unknown filter value"],
  [{}, r => r.count === 4 && !r.pagination && !r.filter, "opts={} backward compat"]
];
cases.forEach(([o, pred, label]) => chk("boardPayload " + label, pred(bpf(o)), JSON.stringify({ opts: o, count: bpf(o).count })));

/* server.js 路由透传 query string 的静态守卫 */
const srv = fs.readFileSync(path.join(__dirname, "..", "server.js"), "utf8");
chk("server.js /api/ai/news-board 路由调用 NBQ.parseQuery 并透传给 boardPayload",
  /news-board/.test(srv) && /NBQ\.parseQuery/.test(srv) && /boardPayload\(DATA,/.test(srv),
  "路由是否调 parseQuery 并传 opts");

fs.rmSync(tmp, { recursive: true, force: true });

console.log("\n========================================================");
if (fail) { console.log("✗ " + fail + " 项失败 / " + pass + " 项通过"); process.exit(1); }
else { console.log("✓ 通过 " + pass + " 项（全部通过）"); }
