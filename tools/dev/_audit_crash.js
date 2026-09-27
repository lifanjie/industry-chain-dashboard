/* 临时：崩溃向量回归测试（用原始 socket 绕过客户端库的自动编码） */
"use strict";
const net = require("net");
const http = require("http");
const PORT = parseInt(process.argv[2] || "8008", 10);
const USER = process.env.TEST_USER || "admin";
const PASS = process.env.TEST_PASS || "admin123";

function raw(lines) {
  return new Promise(resolve => {
    const s = net.connect(PORT, "127.0.0.1");
    let out = "";
    s.setTimeout(6000);
    s.on("connect", () => { s.write(lines.join("\r\n") + "\r\n\r\n"); });
    s.on("data", d => { out += d.toString("utf8"); });
    s.on("close", () => resolve({ out: out, closed: true }));
    s.on("timeout", () => { s.destroy(); resolve({ out: out, timeout: true }); });
    s.on("error", e => resolve({ out: out, err: e.message }));
  });
}
function req(method, p, body, cookie) {
  return new Promise((res, rej) => {
    const data = body ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const h = {};
    if (data) { h["Content-Type"] = "application/json"; h["Content-Length"] = data.length; }
    if (cookie) h["Cookie"] = cookie;
    const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, headers: h }, s => {
      const ch = []; s.on("data", c => ch.push(c));
      s.on("end", () => res({ code: s.statusCode, body: Buffer.concat(ch).toString("utf8"), setCookie: s.headers["set-cookie"] }));
    });
    r.on("error", rej); if (data) r.write(data); r.end();
  });
}
const alive = async () => { try { const r = await req("GET", "/login"); return r.code === 200; } catch (e) { return false; } };
(async () => {
  let pass = 0, fail = 0;
  const chk = (n, c, e) => { if (c) { pass++; console.log("  ✓ " + n + (e ? " ｜ " + e : "")); } else { fail++; console.log("  ✗ " + n + (e ? " ｜ " + e : "")); } };

  const lg = await req("POST", "/api/auth/login", { name: USER, pass: PASS });
  const ck = ((lg.setCookie || [])[0] || "").split(";")[0];
  console.log("登录:", lg.code, "| Cookie:", ck.slice(0, 16) + "…");
  const me = await req("GET", "/api/health", null, ck);
  chk("会话可用（/api/health 200）", me.code === 200, "HTTP " + me.code);
  if (me.code !== 200) { console.log("会话不可用，后续断言无意义 → 中止"); process.exit(1); }

  console.log("\n=== 崩溃向量（每个都曾在实测中打挂进程） ===");
  const a1 = await raw(["GET /storage_dashboard.html HTTP/1.1", "Host: 127.0.0.1:" + PORT, "Cookie: x=%", "Connection: close"]);
  chk("C1 畸形 Cookie (x=%)", (await alive()) && !a1.timeout, a1.out.split("\r\n")[0] || a1.err);
  const a2 = await raw(["GET /icons/% HTTP/1.1", "Host: 127.0.0.1:" + PORT, "Connection: close"]);
  chk("C2 /icons/% 畸形百分号", (await alive()) && /400/.test(a2.out.split("\r\n")[0] || ""), a2.out.split("\r\n")[0]);
  const a3 = await raw(["GET / HTTP/1.1", "Host: [", "Connection: close"]);
  chk("C3 畸形 Host: [", (await alive()) && /400/.test(a3.out.split("\r\n")[0] || ""), a3.out.split("\r\n")[0]);
  const a4 = await req("GET", "/api/ulist?secids=123456&fallback=1", null, ck);
  chk("H4 ulist 无点号 secid + fallback", (await alive()) && (a4.code === 200 || a4.code === 400), "HTTP " + a4.code);
  const a5 = await req("GET", "/api/kline?secids=123456&src=tx", null, ck);
  chk("H5 kline 无点号 secid + src=tx", (await alive()) && a5.code === 400, "HTTP " + a5.code);

  console.log("\n=== 挂死向量（曾在 4 秒内不返回任何字节） ===");
  let t0 = Date.now();
  const b1 = await Promise.race([req("GET", "/api/kline?secids=,", null, ck), new Promise(r => setTimeout(() => r({ code: 0, timeout: true }), 5000))]);
  chk("H8 空 secid 列表立刻返回", !b1.timeout && b1.code === 400, "HTTP " + b1.code + " / " + (Date.now() - t0) + "ms");
  t0 = Date.now();
  const b2 = await Promise.race([req("GET", "/api/uskline?symbols=,", null, ck), new Promise(r => setTimeout(() => r({ code: 0, timeout: true }), 5000))]);
  chk("H8 空 uskline 列表立刻返回", !b2.timeout && b2.code === 400, "HTTP " + b2.code + " / " + (Date.now() - t0) + "ms");

  console.log("\n=== 正常路径未被破坏 ===");
  const c1 = await req("GET", "/api/kline?secids=0.300058", null, ck);
  chk("东财源 kline 可用", c1.code === 200 && /closes/.test(c1.body), "HTTP " + c1.code);
  const c2 = await req("GET", "/api/kline?secids=0.300058&src=tx", null, ck);
  chk("腾讯源 kline 可用", c2.code === 200 && /closes/.test(c2.body), "HTTP " + c2.code);
  const many = Array.from({ length: 400 }, (_, i) => "0." + String(300000 + i).padStart(6, "0")).join(",");
  const c3 = await req("GET", "/api/kline?secids=" + many, null, ck);
  chk("超量 secid → 413（防上游扇出）", c3.code === 413, "HTTP " + c3.code);
  const c4 = await req("GET", "/api/fflow?secid=1.600000&klt=101%26lmt%3D99999999", null, ck);
  chk("klt 参数注入 → 400", c4.code === 400, "HTTP " + c4.code);
  const c5 = await req("GET", "/api/ulist?secids=0.300058", null, ck);
  chk("ulist 正常可用", c5.code === 200, "HTTP " + c5.code);
  chk("全部畸形请求后服务仍存活", await alive());

  console.log("\n" + "=".repeat(56));
  console.log(fail ? "✗ 失败 " + fail + " / 通过 " + pass : "✓ 全部通过（" + pass + " 项）");
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("异常:", e); process.exit(1); });
