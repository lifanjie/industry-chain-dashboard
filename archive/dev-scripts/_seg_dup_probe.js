#!/usr/bin/env node
"use strict";
/* =============================================================================
 * archive/dev-scripts/_seg_dup_probe.js — 一次性探针（2026-09-26）
 *
 * 目的：查清"`#tbody` 里 7 个分组却有 20 个 `tr.seg`"的**来源**（roadmap §一百五十九·E）。
 * 做法：自起 server.js + headless Chrome，进看板后**给 `innerHTML` setter / insertBefore /
 * appendChild 打桩**，只记录"让 `tr.seg` 数量发生变化"的那些调用（含调用点堆栈），跑若干次 render。
 *
 * 用法：node archive/dev-scripts/_seg_dup_probe.js [--port=8099] [--user=admin] [--pass=admin123]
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
    s => { let b = ""; s.on("data", c => b += c); s.on("end", () => res({ code: s.statusCode, body: b, cookie: ((s.headers["set-cookie"] || [])[0] || "").split(";")[0] })); });
  r.on("error", rej); r.end(d);
});

(async () => {
  if (!CHROME) { console.error("找不到 Chrome/Edge"); process.exit(2); }
  const PORT = parseInt(arg("port", "0"), 10) || await freePort();
  const CDP = await freePort();
  const srv = spawn(process.execPath, [path.join(DIR, "server.js"), String(PORT)], { stdio: "ignore" });
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP,
    "--user-data-dir=" + path.join(os.tmpdir(), "segdup-" + process.pid), "about:blank"], { stdio: "ignore" });
  const kill = () => { try { chrome.kill(); } catch (e) { } try { srv.kill(); } catch (e) { } };
  try {
    const base = "http://127.0.0.1:" + PORT;
    let up = false;
    for (let i = 0; i < 40 && !up; i++) { await sleep(250); try { up = (await new Promise((res, rej) => http.get(base + "/login", s => { s.resume(); res({ code: s.statusCode }); }).on("error", rej))).code === 200; } catch (e) { } }
    if (!up) throw new Error("服务没起来 " + base);
    const lg = await post(base + "/api/auth/login", { name: USER, pass: PASS });
    if (lg.code !== 200) throw new Error("登录失败 " + lg.code + "（用 --pass=你的口令）");
    const cookie = lg.cookie;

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
    const send = (method, params, sid) => new Promise(r => {
      const i = ++id; pend.set(i, r);
      ws.send(JSON.stringify(sid ? { id: i, method, params, sessionId: sid } : { id: i, method, params }));
    });
    const t = await send("Target.createTarget", { url: "about:blank" });
    const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
    const sid = at.result.sessionId;
    await send("Page.enable", {}, sid); await send("Runtime.enable", {}, sid); await send("Network.enable", {}, sid);
    await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
    const ev = async expr => {
      const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
      if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 300));
      return r.result && r.result.result ? r.result.result.value : undefined;
    };
    await send("Page.navigate", { url: base + "/storage_dashboard.html" }, sid);
    for (let i = 0; i < 60; i++) { await sleep(500); if (await ev("document.querySelectorAll('#tbody tr.stock').length") > 0) break; }
    await ev("setPreset('storage'); 1");
    await sleep(600);

    /* ---- 打桩：只记"让 tr.seg 数量变化"的 DOM 写入 ---- */
    await ev(`(() => {
      window.__ev = [];
      const snap = () => {
        const tb = document.getElementById('tbody');
        return tb ? { ch: tb.children.length, seg: tb.querySelectorAll('tr.seg').length, st: tb.querySelectorAll('tr.stock').length } : { ch: -1, seg: -1, st: -1 };
      };
      const log = (what, el, a, b, extra) => {
        if (a.seg === b.seg && a.ch === b.ch) return;
        window.__ev.push({ what: what, tag: el ? (el.tagName + '.' + (el.className || '')) : '', a: a, b: b,
          extra: String(extra || '').slice(0, 80), stack: String(new Error().stack || '').split('\\n').slice(2, 5).join(' | ') });
      };
      const d = Object.getOwnPropertyDescriptor(Element.prototype, 'innerHTML');
      Object.defineProperty(Element.prototype, 'innerHTML', {
        get: d.get,
        set: function (v) { const a = snap(); d.set.call(this, v); log('innerHTML', this, a, snap(), v); }
      });
      const ib = Element.prototype.insertBefore;
      Element.prototype.insertBefore = function (n, ref) { const a = snap(); const r = ib.call(this, n, ref); log('insertBefore', this, a, snap(), n && n.className); return r; };
      const ac = Element.prototype.appendChild;
      Element.prototype.appendChild = function (n) { const a = snap(); const r = ac.call(this, n); log('appendChild', this, a, snap(), n && n.className); return r; };
      return 'patched';
    })()`);

    const before = await ev("JSON.stringify({seg:document.querySelectorAll('#tbody tr.seg').length, distinct:[...new Set([...document.querySelectorAll('#tbody tr.seg')].map(t=>t.getAttribute('data-seg')))].length, stock:document.querySelectorAll('#tbody tr.stock').length})");
    console.log("初始：" + before);

    const snap = async label => {
      const s = await ev("JSON.stringify({children:document.getElementById('tbody').children.length,seg:document.querySelectorAll('#tbody tr.seg').length,distinct:[...new Set([...document.querySelectorAll('#tbody tr.seg')].map(t=>t.getAttribute('data-seg')))].length,stock:document.querySelectorAll('#tbody tr.stock').length,structLen:(typeof rowSig!=='undefined'?String(rowSig.struct).length:0)})");
      console.log(label.padEnd(26) + s);
      return JSON.parse(s);
    };
    const run = async (label, expr) => { await ev(expr); await sleep(150); return snap(label); };

    /* ---- 复刻 test_render_diff 第 4 节的动作序列（排序 / 搜索 / 清空），逐步看谁在加行 ---- */
    await run("baseline（8 次 render 后）", "1");
    for (let i = 0; i < 3; i++) await run("render（改一只票） #" + (i + 1), `(() => { const c=[...document.querySelectorAll('#tbody tr.stock')].map(t=>t.getAttribute('data-code'))[0]; state.map[c]=Object.assign({},state.map[c],{f3:${i}+0.25}); render(); return 1; })()`);
    await run("sort=chgD + render", "state.sort='chgD'; render(); 1");
    const nm = await ev("(buildRows()[0]||{}).st ? buildRows()[0].st.name : ''");
    console.log("搜索关键词：" + nm);
    await run("search=名字 + render", "state.search=" + JSON.stringify(nm) + "; render(); 1");
    await run("search=清空 + render", "state.search=''; render(); 1");
    await run("sort=seg + render", "state.sort='seg'; render(); 1");
    await run("再搜索一次 + render", "state.search=" + JSON.stringify(nm) + "; render(); 1");
    await run("再清空 + render", "state.search=''; render(); 1");

    const events = await ev("JSON.stringify(window.__ev.slice(0, 15), null, 1)");
    console.log("\n让 tr.seg/子节点数量发生变化的 DOM 写入（前 15 条）：\n" + events);
    console.log("\n事件总数：" + await ev("window.__ev.length"));
  } catch (e) {
    console.error("探针失败：" + (e && e.stack || e));
    kill(); process.exit(1);
  }
  kill();
  process.exit(0);
})();
