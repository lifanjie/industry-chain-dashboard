/* 一次性探针：东财 7×24 源 + 相关性排序的端到端（只读；真打一次网络）
 * 用法：node archive/dev-scripts/_probe_news_em.js
 */
"use strict";
const NF = require("../../src/fetch/news_feed.js");
(async () => {
  const r = await NF.fetchEm({ timeoutMs: 12000 });
  console.log("fetchEm:", r.error ? ("ERROR " + r.error) : (r.items.length + " 条 · " + r.bytes + " 字节"));
  (r.items || []).slice(0, 3).forEach(x => console.log("  ·", x.date, x.ts.slice(11, 19), "|", x.title.slice(0, 50), "|", x.url.slice(0, 50)));
  /* 排序：造两条同一天、同一只票的条目（不同源）⇒ 交叉应该为 1，分更高 */
  const idx = NF.loadIndex();
  const mk = (id, src, ts, title) => ({ id: id, source: src, date: ts.slice(0, 10), ts: ts, title: title, content: "", important: false, url: "u" });
  const today = new Date().toISOString().slice(0, 10);
  const entries = [
    mk("A", "金十数据", today + "T10:00:00+08:00", "北方华创：拟回购 10 亿元"),
    mk("B", "东方财富7×24", today + "T10:05:00+08:00", "北方华创公告：回购股份用于股权激励"),
    mk("C", "东方财富7×24", today + "T09:00:00+08:00", "某地发布暴雨黄色预警")
  ];
  const dg = NF.digest(entries, idx, {});
  console.log("digest: items=" + dg.items.length + " skipped=" + dg.skipped.length);
  const rk = NF.rankOf(dg.items, entries);
  rk.report.forEach(x => console.log("  score=" + x.score + " cross=" + x.cross + " [" + x.source + "] " + x.title.slice(0, 40)));
})();
