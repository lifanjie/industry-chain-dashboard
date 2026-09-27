/* 一次性（P2 #8）：单独探一下三个页面在**登录态浏览器**里到底加载了哪张样式表。
 * 用法：node archive/dev-scripts/_p2_8_css_probe.js <端口>
 */
const path = require("path");
const http = require("http");
const { spawn } = require("child_process");
const PORT = parseInt(process.argv[2] || "8031", 10);
const CHROME = process.env.CHROME_PATH || [
  "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
].find(p => { try { return require("fs").existsSync(p); } catch (e) { return false; } });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const httpReq = (o, b) => new Promise((res, rej) => {
  const r = http.request(o, rr => { let s = ""; rr.on("data", d => s += d); rr.on("end", () => res({ code: rr.statusCode, headers: rr.headers, body: s })); });
  r.on("error", rej); if (b) r.write(b); r.end();
});
const getJSON = u => new Promise((res, rej) => { http.get(u, r => { let b = ""; r.on("data", d => b += d); r.on("end", () => { try { res(JSON.parse(b)); } catch (e) { res(b); } }); }).on("error", rej); });

(async () => {
  const lb = JSON.stringify({ name: "admin", pass: process.env.TEST_PASS || "admin123" });
  const lg = await httpReq({ host: "127.0.0.1", port: PORT, path: "/api/auth/login", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(lb) } }, lb);
  console.log("登录：" + lg.code);
  const cookie = ((lg.headers["set-cookie"] || [])[0] || "").split(";")[0];
  const CDP = 8795;
  const chrome = spawn(CHROME, ["--headless", "--disable-gpu", "--no-sandbox", "--remote-debugging-port=" + CDP,
    "--user-data-dir=" + path.join(process.env.TEMP, "cssprobe" + process.pid), "about:blank"], { stdio: "ignore" });
  let ver = null;
  for (let i = 0; i < 60; i++) { try { ver = await getJSON(`http://127.0.0.1:${CDP}/json/version`); if (ver && ver.webSocketDebuggerUrl) break; } catch (e) { } await sleep(200); }
  const ws = new globalThis.WebSocket(ver.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0; const pend = new Map();
  ws.onmessage = e => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (m, p, s) => new Promise(r => { const i = ++id; pend.set(i, r); ws.send(JSON.stringify(s ? { id: i, method: m, params: p, sessionId: s } : { id: i, method: m, params: p })); });
  const t = await send("Target.createTarget", { url: "about:blank" });
  const at = await send("Target.attachToTarget", { targetId: t.result.targetId, flatten: true });
  const sid = at.result.sessionId;
  await send("Network.enable", {}, sid);
  await send("Network.setCookie", { name: cookie.split("=")[0], value: cookie.split("=").slice(1).join("="), domain: "127.0.0.1", path: "/" }, sid);
  const ev = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, returnByValue: true, awaitPromise: true }, sid);
    if (r.result && r.result.exceptionDetails) throw new Error(JSON.stringify(r.result.exceptionDetails).slice(0, 200));
    return r.result && r.result.result ? r.result.result.value : undefined;
  };
  for (const file of ["storage_dashboard.html", "mobile.html", "auth.html", "login"]) {
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/" + file }, sid);
    await sleep(2500);
    const info = await ev(`JSON.stringify({
      url: location.pathname,
      title: document.title,
      links: Array.from(document.querySelectorAll('link[rel="stylesheet"]')).map(l => l.getAttribute('href')),
      sheets: Array.from(document.styleSheets).filter(s => s.href && /\\.css(\\?|$)/.test(s.href)).map(s => s.href.split('/').pop() + '(' + (function(){try{return s.cssRules.length}catch(e){return -1}})() + ')')
    })`);
    console.log(file + " → " + info);
  }
  console.log("--- 清 cookie 后再访问 /login ---");
  await send("Network.deleteCookies", { name: cookie.split("=")[0], domain: "127.0.0.1", path: "/" }, sid);
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/login" }, sid);
  await sleep(2500);
  console.log("deleteCookies 后 → " + await ev(`JSON.stringify({ url: location.pathname, sheets: Array.from(document.styleSheets).filter(s => s.href && /\\.css(\\?|$)/.test(s.href)).map(s => s.href.split('/').pop()) })`));
  await send("Network.clearBrowserCookies", {}, sid);
  await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/login" }, sid);
  await sleep(2500);
  console.log("clearBrowserCookies 后 → " + await ev(`JSON.stringify({ url: location.pathname, sheets: Array.from(document.styleSheets).filter(s => s.href && /\\.css(\\?|$)/.test(s.href)).map(s => s.href.split('/').pop()) })`));
  ws.close(); chrome.kill();
  process.exit(0);
})();
