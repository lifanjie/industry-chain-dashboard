/* 一次性：单独验证 saveResult 成功时是否真删掉 market_snapshot_error.json（只写临时目录） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "dsh-err-"));
const SC = require(path.join(ROOT, "src", "server", "snapshot_core.js"));
const errPath = path.join(dir, "market_snapshot_error.json");
const mk = (failed, n) => ({ ts: "2026-10-09T02:00:00.000Z", date: "2026-10-09", count: n == null ? 3 : n, source: "test",
  stocks: { "600000": { chg: 1 }, "000001": { chg: 2 }, "300750": { chg: 3 } }, failed: failed });
console.log("① 零成功 ⇒", JSON.stringify(SC.saveResult(mk([], 0), dir, false)), "· 错误文件在？", fs.existsSync(errPath));
console.log("   内容：", fs.existsSync(errPath) ? fs.readFileSync(errPath, "utf8").replace(/\s+/g, " ").slice(0, 90) : "-");
const r2 = SC.saveResult(mk([], 3), dir, false);
console.log("② 成功一轮 ⇒", JSON.stringify(r2), "· 错误文件在？", fs.existsSync(errPath), fs.existsSync(errPath) ? "**没清掉**" : "已清 ✓");
fs.rmSync(dir, { recursive: true, force: true });
