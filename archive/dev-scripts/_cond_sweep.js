#!/usr/bin/env node
"use strict";
/* =============================================================================
 * archive/dev-scripts/_cond_sweep.js — 一次性探针（2026-09-26）
 *
 * 目的：把**工具栏「条件」下拉 + 信号行芯片**里每一个查询条件逐条跑一遍，回答
 *   "它现在有效吗"：选项在不在、选中后筛出的行是否恰好等于"该信号类 ∩ 当前可见集"、
 *   每一行是否真的属于该类、芯片高亮/计数是否对得上、以及**为空的原因**（数据不足 vs 真没标的）。
 *
 * 用法：node archive/dev-scripts/_cond_sweep.js [--port=8099] [--user=admin] [--pass=admin123]
 * ==========================================================================*/
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");

const DIR = path.resolve(__dirname, "..", "..");
const argv = process.argv.slice(2);
const arg = (k, d) => { const a = argv.find(x => x.indexOf("--" + k + "=") === 0); return a ? a.slice(k.length + 3) : d; };
const USER = arg("user", "admin"), PASS = arg("pass", "admin123");
const sleep = ms => new Promise(r => setTimeout(r, ms));
const freePort = () => new Promise(res => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"
].find(p => { try { return fs.existsSync(p); } catch (e) { return false; } });
const post = (url, obj) => new Promise((res, rej) => {
  const d = Buffer.from(JSON.stringify(obj), "utf8");
  const r = http.request(url, { method: "POST", headers: { "Content-Type": "application/json", "Content-Length": d.length } },
    s => { let b = ""; s.on("data", c => b += c); s.on("end", () => res({ code: s.statusCode, cookie: ((s.headers["set-cookie"] || [])[0] || "").split(";")[0] })); });
  r.on("error", rej); r.end(d);
});

(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  const PORT = parseInt(arg("port", "0"), 10) || await freePort();
  const CDP = await freePort();
  const srv = spawn(process.execPath, [path.join(DIR, "server.js"), String(PORT)], { stdio: "ignore" });
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP,
    "--user-data-dir=" + path.join(os.tmpdir(), "condsweep-" + process.pid), "about:blank"], { stdio: "ignore" });
  const kill = () => { try { chrome.kill(); } catch (e) { } try { srv.kill(); } catch (e) { } };
  try {
    const base = "http://127.0.0.1:" + PORT;
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(250); try { up = (await new Promise((res, rej) => http.get(base + "/login", s => { s.resume(); res({ code: s.statusCode }); }).on("error", rej))).code === 200; } catch (e) { } }
    if (!up) throw new Error("服务没起来");
    const lg = await post(base + "/api/auth/login", { name: USER, pass: PASS });
    if (lg.code !== 200) throw new Error("登录失败 " + lg.code + "（--pass=你的口令）");

    let ver = null;
    for (let i = 0; i < 60 && !ver; i++) {
      try {
        ver = await new Promise((res, rej) => http.get("http://127.0.0.1:" + CDP + "/json/version", s => {
          let b = ""; s.on("data", c => b += c); s.on("end", () => { try { const j = JSON.parse(b); res(j.webSocketDebuggerUrl ? j : null); } catch (e) { res(null); } });
        }).on("error", rej));
      } catch (e) { }
      await sleep(200);
    }
    if (!ver) throw new Error("Chrome CDP 没起来");
    const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
    await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
    let id = 0; const pend = new Map();
    ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
    const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });
    const t = await send("Target.createTarget", { url: "about:blank" });
    const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
    const sid = at.result.sessionId;
    await send("Page.enable", {}, sid); await send("Runtime.enable", {}, sid); await send("Network.enable", {}, sid);
    await send("Network.setCookie", { name: cookie0(lg.cookie), value: val0(lg.cookie), domain: "127.0.0.1", path: "/" }, sid);
    const ev = async expr => {
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    await send("Page.navigate", { url: base + "/storage_dashboard.html" }, sid);
    for (let i = 0; i < 60; i++) { await sleep(500); if (await ev("document.querySelectorAll('#tbody tr.stock[data-code]').length") > 0) break; }
    await sleep(1200);   // 等信号行/数据包都到位

    /* ★ 2026-09-26 补：先把「📊 多日对比」点开（它会自动加载 history_recent.js）并等到信号索引
     *   真的按这份存档重算 —— 否则两类连续资金流在扫描时仍是"存档未加载"，扫出来的 0 行说明不了问题。 */
    await ev(`(function(){ var b = document.getElementById('cmpBtn'); if (b) b.click(); return 1; })()`);
    for (let i = 0; i < 60; i++) {
      await sleep(500);
      const ok = await ev(`(() => { var p = (typeof HISTORY_RECENT !== 'undefined' && HISTORY_RECENT) ? HISTORY_RECENT.length : 0;
        return !!(p && sigHistIndex().length > 0 && sigIdx && sigIdx.days && sigIdx.days.hist > 0); })()`);
      if (ok) break;
    }
    await ev(`closeModal(); 1`);
    await sleep(600);

    const out = await ev(`(() => {
      const sel = document.getElementById('condSel');
      const bt = sigByType() || {};
      const vis = new Set(visibleStocks().map(s => s.code));
      const side = { rightSide: String((PICKS.leftside.filterCodes || {}).rightSide || '') };
      const setOf = k => {
        if (k === 'rightSide') return new Set(side.rightSide.split(',').filter(Boolean));
        return new Set((((bt[k] || {}).items) || []).map(x => x.code));
      };
      const rowsNow = () => Array.from(document.querySelectorAll('#tbody tr.stock[data-code]'));
      const keys = ['rightSide'].concat(Signals.ORDER).concat(['any', 'off']);
      const res = { n0: rowsNow().length, days: (sigByType(), (typeof sigIdx !== 'undefined' && sigIdx && sigIdx.days) || null), keys: [], opts: [] };
      res.opts = Array.from(sel.options).map(o => ({ v: o.value, l: o.textContent }));
      keys.forEach(k => {
        /* 'off' 与 'any' 没有码集：'off' 的期望是"全部可见"，'any' 是各类并集（用 sigPass 逐行核） */
        const set = (k === 'any' || k === 'off') ? null : setOf(k);
        const exp = set ? Array.from(set).filter(c => vis.has(c)).length : null;
        const chip = document.querySelector('#sigRow .chip.sig[data-arg*="' + k + '"]');
        const chipTxt = chip ? chip.textContent.replace(/\\s+/g, ' ').trim() : null;
        let rows = null, allIn = null, selVal = null, actives = null, empty = null;
        if (sel && Array.from(sel.options).some(o => o.value === k)) {
          sel.value = k; sel.dispatchEvent(new Event('change', { bubbles: true }));
        } else if (chip) {
          chip.dispatchEvent(new MouseEvent('click', { bubbles: true }));
        }
        rows = rowsNow();
        allIn = set ? rows.every(tr => set.has(tr.dataset.code)) : rows.every(tr => sigPass(tr.dataset.code));
        selVal = sel ? sel.value : null;
        actives = document.querySelectorAll('#sigRow .chip.sig.active').length;
        const td = document.querySelector('#tbody tr.stock td');
        empty = rows.length ? '' : (td ? (td.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 46) : '');
        res.keys.push({ k: k, hasOpt: !!(sel && Array.from(sel.options).some(o => o.value === k)), setN: set ? set.size : null,
          exp: exp, rows: rows.length, allIn: allIn, selVal: selVal, actives: actives, empty: empty,
          chip: chipTxt, chipEmpty: chip ? /empty/.test(chip.className) : null });
        if (sel) { sel.value = 'off'; sel.dispatchEvent(new Event('change', { bubbles: true })); }
      });
      res.nBack = rowsNow().length;
      return JSON.stringify(res);
    })()`);
    const d = JSON.parse(out);
    console.log("可见股票行 n0=" + d.n0 + " ｜ 复位后 nBack=" + d.nBack + " ｜ 多日存档 days=" + JSON.stringify(d.days));
    console.log("下拉选项 " + d.opts.length + " 个：" + d.opts.map(o => o.v).join(","));
    console.log("");
    console.log("条件".padEnd(12) + "下拉".padEnd(6) + "类规模".padEnd(8) + "应筛".padEnd(6) + "实筛".padEnd(6) + "逐行达标".padEnd(10) + "高亮".padEnd(6) + "芯片 / 空表说明");
    d.keys.forEach(x => {
      console.log(String(x.k).padEnd(12) + String(x.hasOpt ? "有" : "无").padEnd(7) + String(x.setN == null ? "-" : x.setN).padEnd(9) +
        String(x.exp == null ? "-" : x.exp).padEnd(7) + String(x.rows == null ? "-" : x.rows).padEnd(7) +
        String(x.allIn == null ? "-" : (x.allIn ? "✓" : "✗")).padEnd(11) + String(x.actives == null ? "-" : x.actives).padEnd(7) +
        (x.rows ? (x.chip || "（无芯片）") + (x.chipEmpty ? " [empty]" : "") : "空表：" + x.empty));
    });

    /* ★ 手机端（2026-09-26）：那边只有一枚布尔筛选（🎯 只看有信号），空表也要说清原因。
     *   这里顺带确认改动没有把手机页打挂（有 JS 报错的话 state.sigBaseN 就不会被写上）。 */
    await send("Page.navigate", { url: base + "/mobile.html" }, sid);
    for (let i = 0; i < 40; i++) { await sleep(400); if (await ev("document.querySelectorAll('#cardList .card, #cardList .empty').length") > 0) break; }
    await sleep(800);
    const mob = JSON.parse(await ev(`(() => {
      const chipSel = '.sigchip[data-act="toggleSigM"]';
      const n = () => (typeof listItems !== 'undefined' && listItems) ? listItems.length : -1;
      const before = n();
      let chip = document.querySelector(chipSel);
      if (chip) chip.click();
      const filtered = n();
      /* 强制走空表分支（手机列表是虚拟滚动，DOM 里的卡片数恒为可视区数量，不能当行数用） */
      state.search = 'zzz-没有这只票';
      rebuildList();
      const e1 = document.querySelector('#cardList .empty');
      const txt = e1 ? e1.textContent.replace(/\\s+/g, ' ').trim() : '';
      state.search = '';
      chip = document.querySelector(chipSel);
      if (chip) chip.click();        // 复位"只看有信号"
      rebuildList();
      return JSON.stringify({ baseN: typeof state.sigBaseN === 'number' ? state.sigBaseN : null,
        rows: before + '→' + filtered + '→' + n(), empty: txt.slice(0, 90),
        sigCount: (typeof sigCountM === 'number' ? sigCountM : null) });
    })()`));
    console.log("");
    console.log("手机端：列表项 " + mob.rows + " ｜ state.sigBaseN=" + mob.baseN + " ｜ 全库信号 " + mob.sigCount);
    console.log("手机端空表文案：" + (mob.empty || "（未取到）"));
  } catch (e) {
    console.error("探针失败：" + (e && e.stack || e));
    kill(); process.exit(1);
  }
  kill();
  process.exit(0);
})();
function cookie0(c) { return String(c || "").split("=")[0]; }
function val0(c) { return String(c || "").split("=").slice(1).join("="); }
