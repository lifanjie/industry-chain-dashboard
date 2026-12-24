/* test_auth_off_me.js — AUTH_OFF=1 单机模式：/api/auth/me 返回本机 admin（看板 JS 不再被 401 踢回 /login）；关闭时保持 401 */
"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const auth = require(path.join(__dirname, "..", "src", "server", "auth_core.js"));

let pass = 0, fail = 0;
function chk(label, ok, extra) {
  if (ok) { pass++; console.log("  ✓ " + label + (extra ? " — " + extra : "")); }
  else { fail++; console.log("  ✗ " + label + (extra ? " — " + extra : "")); }
}
function callMe() {
  let status = 0, text = "";
  const res = { writeHead(s) { status = s; }, setHeader() { }, end(b) { text = String(b || ""); } };
  const req = { method: "GET", headers: { host: "127.0.0.1:8008", "x-forwarded-for": "127.0.0.1" } };
  const handled = auth.handle(req, res, new URL("http://127.0.0.1:8008/api/auth/me"));
  let j = null; try { j = JSON.parse(text); } catch (e) { }
  return { handled, status, j };
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-auth-off-"));
try {
  auth.init(dir);
  const old = process.env.AUTH_OFF;
  try {
    process.env.AUTH_OFF = "1";
    const r = callMe();
    chk("AUTH_OFF=1：/api/auth/me 被 auth.handle 接管且 200", r.handled === true && r.status === 200, JSON.stringify(r));
    chk("AUTH_OFF=1：返回本机 admin 身份 + auth_off=true", r.j && r.j.user && r.j.user.name === "admin" && r.j.user.role === "admin" && r.j.admin === true && r.j.auth_off === true);
    delete process.env.AUTH_OFF;
    const r2 = callMe();
    chk("未设 AUTH_OFF 且无会话：/api/auth/me 仍 401（正常鉴权不受影响）", r2.handled === true && r2.status === 401 && r2.j && r2.j.login === "/login", JSON.stringify(r2));
    const r3 = auth.currentUser({ headers: {} });
    chk("未设 AUTH_OFF：currentUser 无会话仍为 null", r3 === null || r3 === undefined);
  } finally {
    if (old === undefined) delete process.env.AUTH_OFF; else process.env.AUTH_OFF = old;
  }
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}

console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
process.exit(fail ? 1 : 0);
