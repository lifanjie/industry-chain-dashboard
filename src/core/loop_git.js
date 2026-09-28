/* =============================================================================
 * loop_git.js — Loop Engineering 的 **git 事务**（"全自主 + 自动提交"档的安全壳）
 *
 * 本模块只做三件事（表越短越审得动）：
 *   status()  读：工作区干不干净 / HEAD / 分支   → 决定本轮**允不允许**动代码
 *   commit()  写：**每轮一个提交**，前缀 `loop(round-N):`，返回 sha 供人逐个 revert
 *   revert()  撤：`git reset` → `git checkout -- .` → 可选清理未跟踪文件 → **复验回到起点**
 *
 * 红线（逐条由 `test/test_loop.js` 与 `scripts/loop_a4_selfcheck.js` 断言）：
 *   · **绝不 push / pull / fetch / 改远端 / --force / reset --hard**；
 *   · 还原**只走已跟踪文件**；清理未跟踪文件必须显式开启，且**绝不用 `-x`**
 *     （`data/` 逐日存档、`dist/`、`backups/` 停车区都是"删了就没了"的东西）；
 *   · 工作区起点不干净**或读不到** ⇒ 调用方禁用代码动作（这里如实报 `ok`/`dirty`，不替它决定）。
 *
 * ⚠ 路径解析：2026-09-27 被两次对抗审计打过（A4 八进制引用路径 ⇒ `fatal: Invalid path`；N3 引号内的
 *   ` -> ` 被切错），最终方案是**不要再解析 git 的"人类可读"输出** ⇒ `status()` 只走 `--porcelain -z`。
 *   ★ N126：这段**纯解析**已整块搬进 `loop_git_parse.js`（本文件贴死长度棘轮 232+5 = **0 行余量**），
 *   下面 `require` 回来再导出 ⇒ 调用点零改动；完整来历见那个文件的头注释。
 * ==========================================================================*/
"use strict";
/* ★ N126：路径解析的**唯一实现**在 `loop_git_parse.js`（纯函数、不发任何命令）；这里再导出。 */
const { unquotePath, splitRename, parsePorcelain, parsePorcelainZ } = require("./loop_git_parse.js");

/* `git clean` 的排除项：即使调用方开了清理，这几棵树也一个字节都不碰。 */
const CLEAN_EXCLUDES = ["data", "dist", "backups", "archive", "history_quarantine", "node_modules"];

/* 读工作区的 git 调用都带上它：非 ASCII 路径原样输出（`-z` 之外的第二道保险）。 */
const CFG = ["-c", "core.quotepath=false"];

/** 读工作区状态（只读，永不抛；`ok:false` 表示**读不到**，调用方必须与"干净"区分开） */
function status(root, run) {
  const r1 = run("git", CFG.concat(["status", "--porcelain", "-z"]), { cwd: root, timeoutMs: 30000 });
  if (r1.code !== 0) {
    return { ok: false, dirty: null, files: [], error: String(r1.out || r1.error || "").slice(0, 200),
      head: null, branch: null };
  }
  const files = parsePorcelainZ(r1.out);
  const head = run("git", CFG.concat(["rev-parse", "HEAD"]), { cwd: root, timeoutMs: 30000 });
  const br = run("git", CFG.concat(["rev-parse", "--abbrev-ref", "HEAD"]), { cwd: root, timeoutMs: 30000 });
  return {
    ok: true,
    dirty: files.length > 0,
    files: files.map(f => (f.untracked ? "?? " : "") + f.path),
    entries: files,
    head: head.code === 0 ? String(head.out).trim() : null,
    branch: br.code === 0 ? String(br.out).trim() : null
  };
}

/** 本轮改动面：`git status` 与起点比较（agent 改了哪些文件由这里**反推**，不猜） */
function changedSince(root, run) {
  const st = status(root, run);
  if (!st.ok) return { ok: false, files: [], entries: [], dirty: null, detail: st.error };
  return { ok: true, files: (st.entries || []).map(e => e.path), entries: st.entries || [], dirty: st.dirty };
}

/**
 * 提交本轮改动。只 `git add` 明确给出的路径；没给就 `-A`（起点已被要求干净）。
 * ⚠ 调用方必须在**验证阶梯跑完之后**重新取一次改动面再传 paths —— 门禁自己会写文件
 *   （`npm run check` 里的 acceptance 会重生成 `docs/结构体检报告.md`），用跑之前的快照当
 *   pathspec 会漏掉它，提交完工作区仍然是脏的（审计 A5）。
 * ⚠ 提交失败时**不改工作区**（此刻树是脏的），但把话说明白：下一轮 R2 会因此禁用代码动作，
 *   需要人工处理（复核者 N3 指出的"提交失败不回滚"）。
 */
function commit(root, run, opts) {
  const o = opts || {};
  const msg = "loop(round-" + (o.round == null ? "?" : o.round) + "): " + (o.message || "自动环路改动") +
    (o.why && o.why.length ? "\n\n证据：\n" + o.why.map(w => "- " + w).join("\n") : "") +
    "\n\n由 scripts/loop.js 生成；回滚：git revert " + (o.head ? String(o.head).slice(0, 8) + "..HEAD" : "<sha>");
  const addArgs = (o.paths && o.paths.length) ? ["add", "-A", "--"].concat(o.paths) : ["add", "-A"];
  const add = run("git", addArgs, { cwd: root, timeoutMs: 60000 });
  if (add.code !== 0) {
    return { ok: false, dirty: true,
      detail: "git add 失败：" + String(add.out || "").slice(0, 180) +
        " ⇒ 工作区仍是脏的，下一轮会因「起点不干净」禁用代码动作；请人工 `git status` 后处理" };
  }
  const c = run("git", ["commit", "-m", msg], { cwd: root, timeoutMs: 120000 });
  if (c.code !== 0) {
    return { ok: false, dirty: true,
      detail: "git commit 失败：" + String(c.out || "").slice(0, 220) +
        " ⇒ 工作区仍是脏的，下一轮会因「起点不干净」禁用代码动作；请人工处理（或 `git checkout -- .` 丢弃本轮改动）" };
  }
  const sha = run("git", CFG.concat(["rev-parse", "HEAD"]), { cwd: root, timeoutMs: 30000 });
  const hash = sha.code === 0 ? String(sha.out).trim() : null;
  return { ok: true, sha: hash, dirty: false,
    detail: "已提交 " + String(hash || "").slice(0, 8) + "：" + String(c.out || "").split("\n")[0].slice(0, 120) };
}

/**
 * 回滚本轮：卸暂存 → 还原已跟踪文件 →（可选）清理未跟踪文件 → **复验已回到起点**。
 * 审计 R3(b) 点名的缺口：旧实现只看三个命令的退出码，从不检查"是否真的回到了起点"。
 */
function revert(root, run, opts) {
  const o = opts || {};
  const cmds = [];
  /* ★ 起点就脏 ⇒ **一个 git 命令都不发**：本函数按**整个工作区**还原（`reset` + `checkout -- .`），
   *   脏起点意味着树上还有别人未提交的活 ⇒ 回滚就是销毁它。脏起点时 R2 已剔掉全部 code/agent
   *   动作 ⇒ 本轮**没有**该由我清理的改动，拒绝回滚才是正确动作。 */
  if (o.startDirty) return { ok: false, skipped: true, commanded: false, restored: false, remaining: null,
    cmds: cmds, clean: null, detail: "⚠ **拒绝回滚**：轮首工作区就不干净 ⇒ 本轮没有该由我清理的改动（R2 已禁用代码动作）" };
  const reset = run("git", ["reset"], { cwd: root, timeoutMs: 60000 });
  cmds.push("git reset");
  const co = run("git", ["checkout", "--", "."], { cwd: root, timeoutMs: 120000 });
  cmds.push("git checkout -- .");
  let clean = null;
  if (o.untracked) {
    const args = o.dry ? ["clean", "-fd", "-n"] : ["clean", "-fd"];
    CLEAN_EXCLUDES.forEach(e => { args.push("-e", e); });
    const cl = run("git", args, { cwd: root, timeoutMs: 120000 });
    cmds.push("git " + args.join(" "));
    clean = { ok: cl.code === 0, out: String(cl.out || "").slice(0, 400) };
  }
  const after = status(root, run);
  const commanded = reset.code === 0 && co.code === 0 && (!clean || clean.ok);
  const restored = after.ok ? after.dirty === false : false;
  return {
    ok: commanded && restored, commanded: commanded, restored: restored,
    remaining: after.ok ? after.files.slice(0, 8) : null,
    cmds: cmds, clean: clean,
    detail: (commanded && restored ? "已回滚并复验回到起点（" : "⚠ 回滚未完全成功（") + cmds.join(" → ") + "）" +
      (commanded && !restored ? "；工作区仍有：" + (after.ok ? after.files.slice(0, 5).join("、") : "读不到状态") : "") +
      (!commanded && co.code !== 0 ? "；checkout：" + String(co.out || "").slice(0, 160) : "")
  };
}

/** 给人看的回滚命令（每轮打印，照抄即可） */
function revertHint(sha) {
  return sha ? "回滚本轮：git revert " + String(sha).slice(0, 8) : "回滚本轮：git checkout -- .";
}

module.exports = {
  CLEAN_EXCLUDES, CFG, unquotePath, splitRename, parsePorcelain, parsePorcelainZ,
  status, changedSince, commit, revert, revertHint
};
