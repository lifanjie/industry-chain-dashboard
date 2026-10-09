/* 一次性：一次跑完"生成候选 + 就地验证"，杜绝读到旧临时目录（只读真数据） */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path"), cp = require("child_process"), vm = require("vm");
const ROOT = path.join(__dirname, "..", "..");
/* 用工具当前会写的那份：让工具保持临时根，再在这个进程里直接读它 */
const dirs = fs.readdirSync(os.tmpdir()).filter(d => /^dsh-poolmon-/.test(d)).sort();
const newest = dirs[dirs.length - 1];
const f = path.join(os.tmpdir(), newest, "presets.js");
console.log("最近一次临时根：" + newest);
if (!fs.existsSync(f)) { console.log("里面没有 presets.js"); process.exit(1); }
const st = fs.statSync(f);
const t = fs.readFileSync(f, "utf8");
console.log("文件大小（stat=" + st.size + " · read=" + t.length + "）");
console.log("含 `const monitor = {`？ " + (t.indexOf("const monitor = {") >= 0) + " · 含 000546？ " + (t.indexOf("000546") >= 0));
const i = t.indexOf("const monitor = {");
if (i >= 0) console.log("块首 200 字：" + JSON.stringify(t.slice(i, i + 200)));
console.log("块尾 120 字：" + JSON.stringify(t.slice(t.indexOf("  ]\n}", i), t.indexOf("  ]\n}", i) + 140)));
/* 同一个进程里用 vm 解析（与 loader 同一手法） */
const sb = {}; vm.createContext(sb);
try { vm.runInContext(t + "\n; this.__K = Object.keys(PRESETS);", sb); console.log("解析 OK · 链数 " + sb.__K.length + " · monitor 在？ " + (sb.__K.indexOf("monitor") >= 0)); }
catch (e) { console.log("解析失败：" + e.message); }
