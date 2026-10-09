/* 一次性：把新套件 test_table_align.js 登记进 check / test:all / ci.sh（幂等） */
"use strict";
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", "..");
const FROM = "node test/test_phase_windows.js &&";
const TO = "node test/test_phase_windows.js && node test/test_table_align.js &&";
const targets = ["package.json", path.join("deploy", "ci.sh")];
targets.forEach(rel => {
  const f = path.join(ROOT, rel);
  let s = fs.readFileSync(f, "utf8");
  const n = s.split(FROM).length - 1;
  if (s.indexOf("test_table_align") >= 0) { console.log(rel + "：已登记（跳过）· " + n + " 处 test_phase_windows"); return; }
  s = s.split(FROM).join(TO);
  fs.writeFileSync(f, s, "utf8");
  console.log(rel + "：登记 " + n + " 处");
});
/* 复核 */
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
console.log("package.json check 里含 test_table_align？ " + (pkg.scripts.check.indexOf("test_table_align") >= 0));
console.log("package.json test:all 里含？ " + (pkg.scripts["test:all"].indexOf("test_table_align") >= 0));
const ci = fs.readFileSync(path.join(ROOT, "deploy", "ci.sh"), "utf8");
console.log("ci.sh 里含？ " + (ci.indexOf("test_table_align") >= 0));
