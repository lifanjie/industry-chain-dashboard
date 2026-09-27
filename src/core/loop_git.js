/* =============================================================================
 * loop_git.js — Loop Engineering 的 **git 事务**（"全自主 + 自动提交"档的安全壳）
 *
 * 用户选的是最强自主档：循环可以自己改代码、自己提交。既然如此，
 * **可回滚性就不是"锦上添花"，而是这套东西能不能存在的前提**。本模块只做三件事，
 * 而且刻意只做这三件（表越短越审得动）：
 *
 *   status()  读：工作区干不干净 / HEAD / 分支   → 决定本轮**允不允许**动代码
 *   commit()  写：**每轮一个提交**，前缀 `loop(round-N):`，返回 sha 供人逐个 revert
 *   revert()  撤：`git reset`（卸掉 agent 可能做的 add）→ `git checkout -- .`（还原已跟踪文件）
 *              → 可选清理**本轮新增**的未跟踪文件（默认不做）→ **复验已回到起点**
 *
 * 红线（逐条由 test/test_loop.js 断言）：
 *   · **绝不 push / pull / fetch / 改远端 / --force / reset --hard**；
 *   · 还原**只走已跟踪文件**；清理未跟踪文件必须显式开启，且**绝不用 `-x`**（`-x` 会连
 *     `.gitignore` 覆盖的生成物一起删）。本仓 `data/`（逐日存档）、`dist/`（部署包）、
 *     `backups/`（停车区）都是"删了就没了"的东西，必须被排除在外；
 *   · 工作区起点不干净 ⇒ 调用方**禁用代码动作**（这里如实报 `dirty`/`ok`，不替它决定）。
 *
 * ⚠ 2026-09-27 对抗审计修掉的两条（都是**实测**过的，不是推测）：
 *
 *   **A4 中文路径**：`git status --porcelain` 默认 `core.quotepath=true`，非 ASCII 路径会被写成
 *   C 风格八进制字节序列 —— `docs/方案.md` 变成 `"\346\226\271\346\241\210.md"`。
 *   旧实现只 strip 了首尾引号，于是把那一串字面量当路径交给 git：
 *     实测 `git add --dry-run -A -- "\346\226\271\346\241\210.md"` → **exit 128 `fatal: Invalid path '/346'`**
 *   ⇒ 提交必然失败（而**失败不回滚**）⇒ 永久脏树 ⇒ 下一轮 R2 永久禁用代码动作。
 *   本仓文档几乎全是中文路径，所以这条是"一碰就中"，不是边角。
 *   修法两层：调用侧带 `-c core.quotepath=false`（非 ASCII 原样输出）+ `unquotePath()` 兜底还原。
 *
 *   **A2 `git status` 失败**：旧实现在失败时返回 `dirty:null`，而调用方只判 `dirty` 的真假 ——
 *   `if (git.dirty)` 为假 ⇒ 代码动作照跑；`!git.dirty` 为真 ⇒ 允许提交。**"读不到"被当成了"干净"**。
 *   现在 `ok:false` 是一个调用方**必须**处理的状态（loop_core 见到就丢弃代码动作并禁止提交）。
 * ==========================================================================*/
"use strict";

/* `git clean` 的排除项：即使调用方开了清理，这几棵树也一个字节都不碰。
 * （`data/` 是逐日累积的存档、`backups/` 是归档停车区 —— 它们被 .gitignore 覆盖，
 *   所以理论上 `git clean -fd` 本就碰不到；仍然显式写出，因为"理论"不该是唯一防线。） */
const CLEAN_EXCLUDES = ["data", "dist", "backups", "archive", "history_quarantine", "node_modules"];

/**
 * 还原 `git status --porcelain` 的 C 风格引用路径（纯函数，可离线单测）。
 * 只在"被引号包起来且含反斜杠"时才做字节级还原 —— 含非 ASCII 但未被引用的路径直接返回，
 * 免得把 UTF-16 码元当字节截断。
 */
function unquotePath(raw) {
  const s0 = String(raw == null ? "" : raw);
  const quoted = s0.length >= 2 && s0.charAt(0) === '"' && s0.charAt(s0.length - 1) === '"';
  const body = quoted ? s0.slice(1, -1) : s0;
  if (body.indexOf("\\") < 0) return body;
  const out = [];
  const pushUtf8 = (ch) => { const b = Buffer.from(ch, "utf8"); for (let k = 0; k < b.length; k++) out.push(b[k]); };
  for (let i = 0; i < body.length; i++) {
    const ch = body.charAt(i);
    if (ch !== "\\") { pushUtf8(ch); continue; }
    const nx = body.charAt(++i);
    if (nx === "") break;
    if (nx >= "0" && nx <= "7") {
      let oct = nx;
      while (oct.length < 3) {
        const c2 = body.charAt(i + 1);
        if (!(c2 >= "0" && c2 <= "7")) break;
        oct += body.charAt(++i);
      }
      out.push(parseInt(oct, 8) & 255);          /* 八进制是**原始字节**，交给 Buffer 按 UTF-8 解码 */
    } else if (nx === "n") out.push(10);
    else if (nx === "t") out.push(9);
    else if (nx === "r") out.push(13);
    else pushUtf8(nx);                            /* \\ 与 \" */
  }
  return Buffer.from(out).toString("utf8");
}

/** 解析 `git status --porcelain` 的输出（纯函数，可离线单测） */
function parsePorcelain(text) {
  const out = [];
  String(text || "").split("\n").forEach(line => {
    if (!line.trim()) return;
    const xy = line.slice(0, 2);
    let p = line.slice(3);
    const arrow = p.indexOf(" -> ");                    /* 重命名：取新名（两侧各自可能被引用） */
    if (arrow >= 0) p = p.slice(arrow + 4);
    const path = unquotePath(p.trim());
    out.push({ x: xy[0], y: xy[1], path: path, untracked: xy === "??" });
  });
  return out;
}

/* 所有读工作区的 git 调用都带上它：非 ASCII 路径原样输出，不写成八进制转义。
 * 这是 A4 的第一层修法；`unquotePath()` 是第二层（防旧版 git / 别处仍传回转义串）。 */
const CFG = ["-c", "core.quotepath=false"];

/** 读工作区状态（只读，永不抛；`ok:false` 表示**读不到**，调用方必须与"干净"区分开） */
function status(root, run) {
  const r1 = run("git", CFG.concat(["status", "--porcelain"]), { cwd: root, timeoutMs: 30000 });
  if (r1.code !== 0) {
    return { ok: false, dirty: null, files: [], error: String(r1.out || r1.error || "").slice(0, 200),
      head: null, branch: null };
  }
  const files = parsePorcelain(r1.out);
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
 * 提交本轮改动。
 * 只 `git add` 明确给出的路径；没给就 `-A`（起点已被要求干净，此时 `-A` 等价于"本轮的全部改动"）。
 * ⚠ 调用方必须在**验证阶梯跑完之后**重新取一次改动面再传 paths —— 门禁自己会写文件
 *   （`npm run check` 里的 acceptance 会重生成 `docs/结构体检报告.md`），用跑之前的快照当
 *   pathspec 会漏掉它，提交完工作区仍然是脏的（审计 A5）。
 */
function commit(root, run, opts) {
  const o = opts || {};
  const msg = "loop(round-" + (o.round == null ? "?" : o.round) + "): " + (o.message || "自动环路改动") +
    (o.why && o.why.length ? "\n\n证据：\n" + o.why.map(w => "- " + w).join("\n") : "") +
    "\n\n由 scripts/loop.js 生成；回滚：git revert " + (o.head ? String(o.head).slice(0, 8) + "..HEAD" : "<sha>");
  const addArgs = (o.paths && o.paths.length) ? ["add", "-A", "--"].concat(o.paths) : ["add", "-A"];
  const add = run("git", addArgs, { cwd: root, timeoutMs: 60000 });
  if (add.code !== 0) return { ok: false, detail: "git add 失败：" + String(add.out || "").slice(0, 200) };
  const c = run("git", ["commit", "-m", msg], { cwd: root, timeoutMs: 120000 });
  if (c.code !== 0) return { ok: false, detail: "git commit 失败：" + String(c.out || "").slice(0, 300) };
  const sha = run("git", CFG.concat(["rev-parse", "HEAD"]), { cwd: root, timeoutMs: 30000 });
  const hash = sha.code === 0 ? String(sha.out).trim() : null;
  return { ok: true, sha: hash, detail: "已提交 " + String(hash || "").slice(0, 8) + "：" + String(c.out || "").split("\n")[0].slice(0, 120) };
}

/**
 * 回滚本轮：卸暂存 → 还原已跟踪文件 →（可选）清理未跟踪文件 → **复验已回到起点**。
 * 审计 R3(b) 点名的缺口：旧实现只看三个命令的退出码，从不检查"是否真的回到了起点"。
 * 现在多跑一次 `status()`，`restored:false` 是一个调用方必须看到的结论。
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

module.exports = { CLEAN_EXCLUDES, CFG, unquotePath, parsePorcelain, status, changedSince, commit, revert, revertHint };
