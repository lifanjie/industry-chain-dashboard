/* 临时：检查部署包里 shell 脚本的换行符（Linux 上 CRLF 会导致 bad interpreter） */
"use strict";
const fs = require("fs");
const files = ["deploy/setup.sh", "deploy/backup.sh", "deploy/dashboard.service"];
let bad = 0;
for (const f of files) {
  const b = fs.readFileSync("D:/dsh/" + f);
  const crlf = (b.toString("binary").match(/\r\n/g) || []).length;
  const lf = (b.toString("binary").match(/\n/g) || []).length;
  const eol = crlf ? "CRLF" : "LF";
  console.log("  " + f.padEnd(20) + eol + "  (CRLF " + crlf + " / LF " + lf + ")");
  if (crlf) bad++;
}
console.log(bad ? "\n⚠ " + bad + " 个文件是 CRLF，需要转成 LF" : "\n✓ 全部 LF，可直接在 Linux 执行");
