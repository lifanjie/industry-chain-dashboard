/* =============================================================================
 * test/_push_news_cap_cases.js — 消息面推送「复核口径 vs 服务端 2000 条上限」
 *
 * 为什么是 helper：`test/test_push_news.js` 已贴 lint ② 的长度棘轮（基线 313、容差 5 行）。
 * 按仓库既有做法把这批用例抽出来（同 `test/_deploy_data_cases.js`），主套件只加一行 await；
 * helper 不在长度基线里。
 *
 * 来历（2026-11-10 实测）：`ai_api.addNews` 落盘只保留末 `NEWS_CAP=2000` 条，GET 也只回这 2000 条；
 * 旧复核拿**全部**本地条目去对 ⇒ 被上限挤掉的最旧条目必然判「缺」。
 * 台账：2026-11-08 added 84 / verifiedMissing 49；2026-11-09 added 114 / 94 —— 每次全量推送 exit 1。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

module.exports = async function pushNewsCapCases(ctx) {
  const chk = ctx.chk, PN = ctx.PN, AI = ctx.AI, mkItem = ctx.mkItem, cred = ctx.cred, tmp = ctx.tmp;

  /* ① 模拟器必须与真实 addNews 同语义（唯一实现是 ai_api；对拍防"两处一起漂"） */
  {
    const before = [1, 2, 3].map(i => mkItem("60000" + i, "2026-10-0" + i, "b" + i));
    const pushed = [3, 4].map(i => mkItem("60000" + i, "2026-10-0" + i, "b" + i));
    const d = path.join(tmp, "retain"); fs.mkdirSync(d, { recursive: true });
    AI.addNews(d, before); AI.addNews(d, pushed);
    const cap = 3;
    const sim = PN.expectedRetained(before, pushed, cap).map(PN.keyOf);
    const real = AI.newsPayload(d).items.slice(-cap).map(PN.keyOf);
    chk("★★ expectedRetained 与真实 `ai_api.addNews` 对拍（cap=3：已存在就地更新、新键追加、保留末 3 条）",
      JSON.stringify(sim) === JSON.stringify(real), "模拟=" + JSON.stringify(sim) + " ｜ 真实=" + JSON.stringify(real));
    chk("拿不到 cap（服务端没公开）⇒ 返回 null（调用方退回校验全部，判不了只许更严）",
      PN.expectedRetained(before, pushed, 0) === null);
    chk("NEWS_CAP 由服务端公开、GET 载荷带 cap —— 客户端不再硬编码 2000",
      AI.NEWS_CAP === 2000 && AI.newsPayload(d).cap === 2000);
    void cap;
  }

  /* ② 生产已满（cap=3）再推 4 条：最旧的 1 条必然被挤掉，复核只校验仍能持有的那 3 条 */
  {
    const cap = 3;
    let remote = [1, 2, 3].map(i => mkItem("60000" + (i + 10), "2026-10-0" + i, "x" + i));
    const f = async (url, opt) => {
      const u = String(url), method = (opt && opt.method) || "GET";
      const h = { get: () => "dsh_sid=abc; Path=/" };
      const body = r => ({ status: 200, headers: h, text: async () => JSON.stringify(r) });
      if (u.indexOf("/api/auth/login") >= 0) return { status: 200, headers: h, text: async () => '{"ok":true}' };
      if (u.indexOf("/api/ai/news") >= 0 && method === "GET") return body({ count: remote.length, cap: cap, items: remote });
      const sent = JSON.parse(opt.body).items;
      const seen = {}; remote.forEach(x => { seen[PN.keyOf(x)] = 1; });
      sent.forEach(x => { const k = PN.keyOf(x); if (!seen[k]) { seen[k] = 1; remote.push(x); } });
      remote = remote.slice(-cap);
      return body({ ok: true, added: 0, updated: 0, skipped: sent.length, total: remote.length });
    };
    const local = [1, 2, 3, 4].map(i => mkItem("60000" + i, "2026-10-0" + i, "n" + i));
    const r = await PN.push({ dir: tmp, cred: cred, fetch: f, local: { ok: true, file: "x", items: local } });
    chk("★★ 生产已满 + 新增：只校验服务端**还能持有**的末 cap 条 ⇒ ok:true，并如实记 evictedByCap=1（不再假失败）",
      r.ok === true && r.stage === "done" && r.verifiedMissing === 0 && r.verifiedScope === 3 && r.evictedByCap === 1,
      JSON.stringify({ ok: r.ok, scope: r.verifiedScope, evicted: r.evictedByCap, miss: r.verifiedMissing }));
  }

  /* ③ 负向：cap 公开了，但「仍应持有」的一条没读回 ⇒ 必须 ok:false（不许放宽成永远成功） */
  {
    const cap = 3;
    let remote = [1, 2, 3].map(i => mkItem("60000" + (i + 10), "2026-10-0" + i, "x" + i));
    const f = async (url, opt) => {
      const u = String(url), method = (opt && opt.method) || "GET";
      const h = { get: () => "dsh_sid=abc; Path=/" };
      const body = r => ({ status: 200, headers: h, text: async () => JSON.stringify(r) });
      if (u.indexOf("/api/auth/login") >= 0) return { status: 200, headers: h, text: async () => '{"ok":true}' };
      if (u.indexOf("/api/ai/news") >= 0 && method === "GET") return body({ count: remote.length, cap: cap, items: remote });
      const sent = JSON.parse(opt.body).items;
      const seen = {}; remote.forEach(x => { seen[PN.keyOf(x)] = 1; });
      sent.forEach(x => { const k = PN.keyOf(x); if (!seen[k]) { seen[k] = 1; remote.push(x); } });
      remote = remote.slice(-cap);
      remote = remote.filter(x => PN.keyOf(x) !== PN.keyOf(sent[sent.length - 1]));   /* 模拟"该在的却读不回" */
      return body({ ok: true, added: 0, updated: 0, skipped: sent.length, total: remote.length });
    };
    const local = [1, 2, 3].map(i => mkItem("60000" + i, "2026-10-0" + i, "n" + i));
    const r = await PN.push({ dir: tmp, cred: cred, fetch: f, local: { ok: true, file: "x", items: local } });
    chk("★★ 负向：可持有的条目读不回 ⇒ 仍必须 ok:false + stage:verify（cap 口径不得放宽成假成功）",
      r.ok === false && r.stage === "verify" && r.verifiedMissing >= 1, JSON.stringify({ ok: r.ok, stage: r.stage, miss: r.verifiedMissing }));
  }

  /* ④ --status 同一口径 */
  {
    const cap = 3;
    const remote = [1, 2, 3].map(i => mkItem("60000" + (i + 10), "2026-10-0" + i, "x" + i));
    const f = async (url, opt) => {
      const u = String(url), method = (opt && opt.method) || "GET";
      const h = { get: () => "dsh_sid=abc; Path=/" };
      if (u.indexOf("/api/auth/login") >= 0) return { status: 200, headers: h, text: async () => '{"ok":true}' };
      return { status: 200, headers: h, text: async () => JSON.stringify({ count: remote.length, cap: cap, items: remote }) };
    };
    const local = [1, 2, 3, 4].map(i => mkItem("60000" + i, "2026-10-0" + i, "n" + i));
    const st = await PN.status({ cred: cred, fetch: f, local: { ok: true, file: "x", items: local } });
    chk("★ `--status` 同一口径：满仓时 missing 只算「推一次后仍能持有」的部分，被上限挤掉的报 evictedByCap",
      st.ok === true && st.cap === 3 && st.verifiedScope === 3 && st.evictedByCap === 1 && st.missing === 3, JSON.stringify(st));
  }
};
