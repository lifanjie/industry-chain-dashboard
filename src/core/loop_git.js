/* =============================================================================
 * loop_git.js — Loop Engineering 的 **git 事务**（"全自主 + 自动提交"档的安全壳）
 *
 * 用户选的是最强自主档（方案 §2）：循环可以自己改代码、自己提交。既然如此，
 * **可回滚性就不是"锦上添花"，而是这套东西能不能存在的前提**。本模块只做三件事，
 * 而且刻意只做这三件（表越短越审得动）：
 *
 *   status()  读：工作区干不干净 / HEAD / 分支   → 决定本轮**允不允许**动代码（R2）
 *   commit()  写：**每轮一个提交**，前缀 `loop(round-N):`，返回 sha 供人逐个 revert（R7）
 *   revert()  撤：先 `git reset`（卸掉 agent 可能做的 add）→ `git checkout -- .`（还原已跟踪文件）
 *              → 可选清理**本轮新增**的未跟踪文件（默认不做）
 *
 * 红线（逐条由 test/test_loop.js 断言）：
 *   · **绝不 push / pull / fetch / 改远端 / --force / reset --hard**（源码里连这些字面量都不许有）；
 *   · 还原**只走已跟踪文件**；清理未跟踪文件必须显式开启，且**绝不用 `-x`**（`-x` 会连
 *     `.gitignore` 覆盖的生成物一起删）。本仓 `data/`（逐日存档）、`dist/`（部署包）、
 *     `backups/`（停车区）都是"删了就没了"的东西，必须被排除在外；
 *   · 工作区起点不干净 ⇒ 调用方**禁用代码动作**（这里只如实报 `dirty`，不替它决定）。
 * ==========================================================================*/
"use strict";

/* `git clean` 的排除项：即使调用方开了清理，这几棵树也一个字节都不碰。
 * （`data/` 是逐日累积的存档、`backups/` 是归档停车区 —— 它们被 .gitignore 覆盖，
 *   所以理论上 `git clean -fd` 本就碰不到；仍然显式写出，因为"理论"不该是唯一防线。） */
const CLEAN_EXCLUDES = ["data", "dist", "backups", "archive", "history_quarantine", "node_modules"];

/** 解析 `git status --porcelain` 的输出（纯函数，可离线单测） */
function parsePorcelain(text) {
  const out = [];
  String(text || "").split("\n").forEach(line => {
    if (!line.trim()) return;
    const xy = line.slice(0, 2);
    let p = line.slice(3);
    const arrow = p.indexOf(" -> ");                    /* 重命名：取新名 */
    if (arrow >= 0) p = p.slice(arrow + 4);
    out.push({ x: xy[0], y: xy[1], path: p.replace(/^"|"$/g, ""), untracked: xy === "??" });
  });
  return out;
}

/** 读工作区状态（只读，永不抛） */
function status(root, run) {
  const r1 = run("git", ["status", "--porcelain"], { cwd: root, timeoutMs: 30000 });
  if (r1.code !== 0) return { ok: false, dirty: null, files: [], error: String(r1.out || r1.error || "").slice(0, 200) };
  const files = parsePorcelain(r1.out);
  const head = run("git", ["rev-parse", "HEAD"], { cwd: root, timeoutMs: 30000 });
  const br = run("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd: root, timeoutMs: 30000 });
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
function changedSince(root, run, baselineClean) {
  const st = status(root, run);
  if (!st.ok) return { ok: false, files: [], detail: st.error };
  return { ok: true, files: (st.entries || []).map(e => e.path), entries: st.entries || [], dirty: st.dirty };
}

/**
 * 提交本轮改动。
 * ```js
 * commit(root, run, { round: 3, message: "...", why: ["flow.gaps=0"], paths: ["src/core/x.js"] })
 * ```
 * 只 `git add` 明确给出的路径；没给就 `-A`（起点已被要求干净，此时 `-A` 等价于"本轮的全部改动"）。
 */
function commit(root, run, opts) {
  const o = opts || {};
  const msg = "loop(round-" + (o.round == null ? "?" : o.round) + "): " + (o.message || "自动环路改动") +
    (o.why && o.why.length ? "\n\n证据：\n" + o.why.map(w => "- " + w).join("\n") : "") +
    "\n\n由 scripts/loop.js 生成；回滚：git revert " + (o.head ? String(o.head).slice(0, 8) + "..HEAD" : "<sha>");
  if (o.paths && o.paths.length) {
    const add = run("git", ["add", "-A", "--"].concat(o.paths), { cwd: root, timeoutMs: 60000 });
    if (add.code !== 0) return { ok: false, detail: "git add 失败：" + String(add.out || "").slice(0, 200) };
  } else {
    const add = run("git", ["add", "-A"], { cwd: root, timeoutMs: 60000 });
    if (add.code !== 0) return { ok: false, detail: "git add -A 失败：" + String(add.out || "").slice(0, 200) };
  }
  const c = run("git", ["commit", "-m", msg], { cwd: root, timeoutMs: 120000 });
  if (c.code !== 0) return { ok: false, detail: "git commit 失败：" + String(c.out || "").slice(0, 300) };
  const sha = run("git", ["rev-parse", "HEAD"], { cwd: root, timeoutMs: 30000 });
  const hash = sha.code === 0 ? String(sha.out).trim() : null;
  return { ok: true, sha: hash, detail: "已提交 " + String(hash || "").slice(0, 8) + "：" + String(c.out || "").split("\n")[0].slice(0, 120) };
}

/**
 * 回滚本轮：卸暂存 → 还原已跟踪文件 →（可选）清理未跟踪文件。
 * @param opts { untracked:false, dry:false }
 */
function revert(root, run, opts) {
  const o = opts || {};
  const cmds = [];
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
  const ok = reset.code === 0 && co.code === 0 && (!clean || clean.ok);
  return {
    ok: ok, cmds: cmds, clean: clean,
    detail: (ok ? "已回滚（" : "⚠ 回滚未完全成功（") + cmds.join(" → ") + "）" +
      (co.code !== 0 ? "；checkout：" + String(co.out || "").slice(0, 160) : "")
  };
}

/** 给人看的回滚命令（每轮打印，照抄即可） */
function revertHint(sha) {
  return sha ? "回滚本轮：git revert " + String(sha).slice(0, 8) : "回滚本轮：git checkout -- .";
}

module.exports = { CLEAN_EXCLUDES, parsePorcelain, status, changedSince, commit, revert, revertHint };
