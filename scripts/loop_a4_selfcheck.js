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

  /* ==========================================================================
   * ★ N225：**真 git 的"事务"此前没有任何门** —— `commit()` / `revert()` 只被夹具的**假 run** 覆盖过，
   *   而它们才是"全自主 + 自动提交"那档真正的危险动作（按**整棵树**还原、`clean` 会删文件、
   *   提交信息里承诺"可逐个 `git revert`"）。这里在一个真仓库里把三件事逐条钉死：
   *     ① commit()：sha / 工作区转干净 / 主题 `loop(round-N): …` / 正文带**照抄式**回滚命令；
   *     ② revert()：卸回**已提交**那版（逐字节）、清未跟踪、`git clean` 的**排除项**一个字节都不碰；
   *     ③ 起点脏 ⇒ **拒绝回滚**且**一个 git 命令都不发**（按整棵树还原会销毁别人未提交的活）。
   *   契约与红线见 `src/core/loop_git.js` 头注释（A5/R3(b)/N15）。
   * ========================================================================== */
  const run = (cmd, args, o) => {
    try { return { code: 0, out: execFileSync(cmd, args, { cwd: (o && o.cwd) || process.cwd(), encoding: "utf8", timeout: (o && o.timeoutMs) || 120000, stdio: ["ignore", "pipe", "pipe"] }) }; }
    catch (e) { return { code: e.status == null ? 1 : e.status, error: String(e.message || "").slice(0, 160), out: String(e.stdout || "") + String(e.stderr || "") }; }
  };
  const TX = fs.mkdtempSync(path.join(os.tmpdir(), "loopgtxn-"));
  try {
    const g = (args) => execFileSync("git", args, { cwd: TX, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
    g(["init", "-q", "-b", "master"]);
    g(["config", "user.email", "loop@localhost"]); g(["config", "user.name", "loop"]); g(["config", "commit.gpgsign", "false"]);
    /* ⚠ 本机 `core.autocrlf=true`（实测），而真仓库靠 `.gitattributes` 的 `* text=auto eol=lf` 把检出钉成 LF
     *   ⇒ 沙箱必须**照抄这份约定**，否则"逐字节回到已提交那版"这条判据会被 CRLF 假红（实测第一版就是这样）。 */
    fs.copyFileSync(path.join(__dirname, "..", ".gitattributes"), path.join(TX, ".gitattributes"));
    fs.writeFileSync(path.join(TX, ".gitignore"), "data/\n", "utf8");   /* 真仓库的数据根是被忽略的（见 dataDirInRepo 那条警告） */
    fs.writeFileSync(path.join(TX, "a.js"), "// v1\n", "utf8");
    fs.writeFileSync(path.join(TX, CN), "一\n", "utf8");
    g(["add", "-A"]); g(["commit", "-q", "-m", "init"]);

    const st0 = GT.status(TX, run);
    chk("★ N225 status()：干净仓库 ⇒ `ok:true` 且**不脏**（真 git，不是假 run）", st0.ok === true && st0.dirty === false,
      JSON.stringify({ ok: st0.ok, dirty: st0.dirty, head: String(st0.head || "").slice(0, 8) }));

    fs.writeFileSync(path.join(TX, CN), "改\n", "utf8");
    fs.writeFileSync(path.join(TX, "新增.js"), "// new\n", "utf8");
    const st1 = GT.status(TX, run);
    chk("★ N225 status()：改动 + 未跟踪都读得出来，且**含中文路径**（不解析 git 的人类可读输出）",
      st1.ok === true && st1.dirty === true && st1.files.length === 2 && st1.files.indexOf(CN) >= 0 && st1.files.some(x => /新增\.js$/.test(x)),
      JSON.stringify(st1.files));

    const cm = GT.commit(TX, run, { round: 7, message: "合成改动", why: ["因为测试"], paths: [CN, "新增.js"], head: st0.head });
    const topic = g(["log", "-1", "--format=%s"]).trim();
    chk("★ N225 commit()：返回 sha、工作区转干净、主题是 `loop(round-N): …`（前缀就是「逐个 revert」的锚）",
      cm.ok === true && /^[0-9a-f]{7,40}$/.test(String(cm.sha)) && topic === "loop(round-7): 合成改动" && GT.status(TX, run).dirty === false,
      "sha=" + String(cm.sha).slice(0, 8) + " 主题=" + topic + " 干净=" + (GT.status(TX, run).dirty === false));
    const body = g(["log", "-1", "--format=%B"]);
    chk("★ N225 commit()：正文带证据与**照抄式**回滚命令（写的是**起点 HEAD** 那个 sha：`git revert <起点>..HEAD` 才覆盖本轮）",
      /证据：/.test(body) && new RegExp("git revert " + String(st0.head).slice(0, 8) + "\\.\\.HEAD").test(body),
      body.trim().split("\n").slice(0, 3).join(" / "));

    /* 模拟"门红"：已跟踪文件有半成品 + 未跟踪垃圾 + data/ 里不可删的东西 */
    fs.writeFileSync(path.join(TX, "a.js"), "// 门红时的半成品\n", "utf8");
    fs.writeFileSync(path.join(TX, "junk.txt"), "x\n", "utf8");
    fs.mkdirSync(path.join(TX, "data"), { recursive: true });
    fs.writeFileSync(path.join(TX, "data", "keep.js"), "// 数据不可删\n", "utf8");
    const rv = GT.revert(TX, run, { untracked: true });
    const st2 = GT.status(TX, run);
    chk("★ N225 revert()：卸暂存 + 还原已跟踪文件 + 清未跟踪，并**复验回到起点**（`commanded`/`restored` 都为真）",
      rv.ok === true && rv.commanded === true && rv.restored === true && st2.dirty === false, rv.detail);
    chk("★ N225 revert()：还原是**逐字节**的（回到已提交那版，不是「看着像」）", fs.readFileSync(path.join(TX, "a.js"), "utf8") === "// v1\n",
      JSON.stringify(fs.readFileSync(path.join(TX, "a.js"), "utf8")));
    chk("★ N225 revert()：开了 `untracked` 才清未跟踪（`junk.txt` 已消失）", !fs.existsSync(path.join(TX, "junk.txt")), "");
    chk("★ N225 revert()：`git clean` 的**排除项真的生效** —— `data/` 一个字节都不许碰（红线：绝不用 `-x`）",
      fs.existsSync(path.join(TX, "data", "keep.js")), "CLEAN_EXCLUDES=" + GT.CLEAN_EXCLUDES.join(","));

    fs.writeFileSync(path.join(TX, "别人的活.js"), "// 别人未提交\n", "utf8");
    const rv2 = GT.revert(TX, run, { startDirty: true });
    chk("★ N225 revert()：起点脏 ⇒ **拒绝回滚**、`commanded:false`、且**一个 git 命令都不发**（按整棵树还原会销毁别人的活）",
      rv2.ok === false && rv2.skipped === true && rv2.commanded === false && rv2.cmds.length === 0 && fs.existsSync(path.join(TX, "别人的活.js")),
      rv2.detail);
    fs.rmSync(path.join(TX, "别人的活.js"), { force: true });

    /* 提交信息里承诺的那条命令，真跑一遍（"可逐个 revert"不是一句好话） */
    let interop = true;
    try { g(["revert", "--no-edit", String(cm.sha)]); } catch (e) { interop = String(e.stderr || e.message).split("\n")[0].slice(0, 140); }
    chk("★ N225 互操作：`git revert <这一次的 sha>` **真能跑通**（逐轮 revert 是提交信息的承诺），且内容回到提交前（含中文路径那一份）",
      interop === true && fs.readFileSync(path.join(TX, "a.js"), "utf8") === "// v1\n" && fs.readFileSync(path.join(TX, CN), "utf8") === "一\n",
      String(interop));

    /* ★ N225 边界（值得钉住，别被"顺手修好"）：**数据根没被 gitignore** 时 —— `clean -e data` 会留下 `?? data/`
     *   ⇒ `restored:false`（如实报"回滚未完全成功"）**但数据一个字节都不许删**。这正是 `dataDirInRepo` 那条
     *   警告要人先修的情形；把这里"顺成 clean" 就等于删数据。 */
    const TX2 = fs.mkdtempSync(path.join(os.tmpdir(), "loopgtxn2-"));
    try {
      const g2 = (args) => execFileSync("git", args, { cwd: TX2, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      g2(["init", "-q", "-b", "master"]); g2(["config", "user.email", "l@l"]); g2(["config", "user.name", "l"]);
      fs.writeFileSync(path.join(TX2, "x.js"), "// v1\n", "utf8");
      g2(["add", "-A"]); g2(["commit", "-q", "-m", "i"]);
      fs.mkdirSync(path.join(TX2, "data"), { recursive: true });
      fs.writeFileSync(path.join(TX2, "data", "keep.js"), "// 不可删\n", "utf8");
      const rv3 = GT.revert(TX2, run, { untracked: true });
      chk("★ N225 边界：数据根**未被 gitignore** ⇒ 如实报「未完全成功」并点名残留（`data/`），但 `data/` 里的文件**仍然在**（宁可报未干净，也不删数据）",
        rv3.ok === false && rv3.restored === false && Array.isArray(rv3.remaining) && rv3.remaining.join(" ").indexOf("data") >= 0 &&
        fs.existsSync(path.join(TX2, "data", "keep.js")),
        "restored=" + rv3.restored + " remaining=" + JSON.stringify(rv3.remaining));
    } finally { try { fs.rmSync(TX2, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }
  } catch (e) {
    chk("★ N225 真 git 事务", false, String(e && e.message).slice(0, 160));
  } finally { try { fs.rmSync(TX, { recursive: true, force: true }); } catch (e) { /* 清理失败不算失败 */ } }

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
