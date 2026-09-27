#!/usr/bin/env node
/* =============================================================================
 * scripts/loop_a4_selfcheck.js — **真 git** 的 A4 往返自检（唯一跑真 git 的守卫）
 *
 * 为什么它不写在 `test/test_loop.js` 里：
 *   那套件的契约是**离线、注入、不跑真 git / 真网络、< 1s**（它用假 fs + 假执行器覆盖
 *   几十条分支）。而 A4 这个缺陷的性质是"**git 实际吐出的字节**我没还原对"——
 *   只测我自己写的解析器等于自证。两者要的东西不一样，所以分开：
 *     · `test_loop.js` 用夹具覆盖解析器的**分支**（八进制、引号、空格、重命名）；
 *     · 本脚本用**真 git** 覆盖"git 的字节 → 还原 → 再交给 git"这条**往返**。
 *   另一个现实原因：`test_loop.js` 已接近长度硬上限，而这条检查必须一次说清，
 *   塞进去会挤掉别的用例（见 roadmap §二百零二 G）。
 *
 * 为什么值得单列一条：
 *   旧实现只 strip 了引号，把 `"\346\226\271\346\241\210.md"` 的字面量当路径交给 git，
 *   于是**含中文路径的提交必然 `fatal: Invalid path '/346'` 且不回滚** ⇒ 永久脏树。
 *   本仓文档几乎全是中文路径，所以这是"一碰就中"，不是边角。下面最后一条断言
 *   **刻意把旧的错误输入喂给 git**，确认它真的会失败 —— 否则"新路径能用"这句
 *   可能只是碰巧（反向对照，防的是"测试恒真"）。
 *
 * 用法：node scripts/loop_a4_selfcheck.js
 * 退出码：0 通过 / 1 有断言失败 / 2 环境不可用（没有 git）
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const GT = require("../src/core/loop_git.js");

let pass = 0, fail = 0;
const chk = (label, cond, extra) => {
  if (cond) pass++; else fail++;
  console.log((cond ? "  ✓ " : "  ✗ ") + label + (extra ? " ｜ " + extra : ""));
};

let tmp = null;
try {
  try { execFileSync("git", ["--version"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
  catch (e) { console.log("○ 跳过：环境里没有可用的 git（本自检只在有 git 的地方跑）"); process.exit(2); }

  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "loopa4-"));
  const git = (args) => execFileSync("git", args, { cwd: tmp, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  git(["init", "-q", "-b", "master"]);
  git(["config", "user.email", "loop@localhost"]);
  git(["config", "user.name", "loop selfcheck"]);

  const CN = "方案.md";
  fs.writeFileSync(path.join(tmp, CN), "一\n", "utf8");
  git(["add", "-A"]);
  git(["commit", "-q", "-m", "init"]);
  fs.writeFileSync(path.join(tmp, CN), "二\n", "utf8");        /* 制造"已跟踪且已修改" */

  const rawQuoted = git(["status", "--porcelain"]);            /* git 默认 core.quotepath=true */
  const rawPlain = git(["-c", "core.quotepath=false", "status", "--porcelain"]);
  console.log("  （git 默认输出：" + JSON.stringify(rawQuoted.trim()) + "）");
  console.log("  （关引号输出：" + JSON.stringify(rawPlain.trim()) + "）");

  const p1 = (GT.parsePorcelain(rawQuoted)[0] || {}).path;
  const p2 = (GT.parsePorcelain(rawPlain)[0] || {}).path;
  chk("默认 quotepath 的八进制输出 ⇒ 还原成真中文文件名", p1 === CN, String(p1));
  chk("core.quotepath=false 的原样 UTF-8 ⇒ 也正确", p2 === CN, String(p2));

  let addOk = true, addErr = "";
  try { git(["add", "-A", "--", p1]); } catch (e) { addOk = false; addErr = String(e.stderr || e.message).split("\n")[0].slice(0, 110); }
  chk("还原后的路径能被 git 直接接受（旧实现在这里 fatal）", addOk, addErr);

  /* ★ 反向对照：确认"旧的错误输入"真的会让 git 失败 —— 否则上面那条可能只是碰巧成立 */
  let badOk = true, badErr = "";
  try { git(["add", "-A", "--", "\\346\\226\\271\\346\\241\\210.md"]); }
  catch (e) { badOk = false; badErr = String(e.stderr || e.message).split("\n")[0].slice(0, 110); }
  chk("反向对照：旧实现交的字面量**确实**让 git 失败（否则本检查无意义）", badOk === false, badErr);

  /* 含空格 + 中文的嵌套路径（引号与转义会同时出现） */
  const WEIRD = "子目录/带 空格 的文档.md";
  fs.mkdirSync(path.join(tmp, "子目录"));
  fs.writeFileSync(path.join(tmp, WEIRD), "x\n", "utf8");
  git(["add", "-A"]);
  const names = GT.parsePorcelain(git(["status", "--porcelain"])).map(x => x.path);
  chk("含空格 + 中文的嵌套路径也能还原", names.indexOf(WEIRD) >= 0, names.join(" / ") || "（空）");

  /* ★ 重命名的**方向**（2026-09-27 用真 git 定论，别凭直觉）：
   *   文本格式 `R  <旧> -> <新>` —— **新名在后**；`-z` 格式 `R  <新>\0<旧>\0` —— **新名在前**。
   *   方向取错的后果与 A4 一模一样：`git add` 指向一个已不存在的路径 ⇒ 必然失败 ⇒ 卸不掉的脏树。 */
  git(["commit", "-q", "-m", "wip"]);
  const NEWNAME = "改名后.md";
  git(["mv", CN, NEWNAME]);
  const rawRText = git(["status", "--porcelain"]);
  const rawRZ = git(["status", "--porcelain", "-z"]);
  console.log("  （重命名文本：" + JSON.stringify(rawRText.trim()) + "）");
  console.log("  （重命名 -z ：" + JSON.stringify(rawRZ.replace(/\0/g, "<NUL>").trim()) + "）");
  const rText = (GT.parsePorcelain(rawRText)[0] || {}).path;
  const rZ = (GT.parsePorcelainZ(rawRZ)[0] || {}).path;
  chk("重命名：文本格式取**箭头之后**的新名", rText === NEWNAME, String(rText));
  chk("重命名：`-z` 格式取**第一段**的新名", rZ === NEWNAME, String(rZ));
  let mvOk = true, mvErr = "";
  try { git(["add", "-A", "--", rText, rZ]); } catch (e) { mvOk = false; mvErr = String(e.stderr || e.message).split("\n")[0].slice(0, 110); }
  chk("重命名后的新名能被 git 直接接受", mvOk, mvErr);
} catch (e) {
  chk("真 git 往返", false, String(e && e.message).slice(0, 160));
} finally {
  if (tmp) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }
}

console.log("");
console.log(fail ? "✗ A4 真 git 自检未过：" + fail + " 项" : "✓ A4 真 git 自检通过（" + pass + " 项）");
process.exit(fail ? 1 : 0);
