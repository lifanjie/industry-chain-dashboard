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
 * ⚠ 路径解析：2026-09-27 被两次对抗审计打过，最终方案是**不要再解析 git 的"人类可读"输出**
 *
 *   第一次（A4）：`--porcelain` 默认 `core.quotepath=true`，非 ASCII 路径写成 C 风格八进制
 *   （`docs/方案.md` → `"\346\226\271\346\241\210.md"`）。旧实现只 strip 引号就把那串字面量
 *   交给 git ⇒ 实测 `git add -A -- "\346…"` → **exit 128 `fatal: Invalid path '/346'`**
 *   ⇒ 含中文路径的提交必然失败且不回滚 ⇒ 永久脏树。本仓文档几乎全是中文路径，一碰就中。
 *
 *   第二次（N3）：上一版的修法是"还原八进制 + `indexOf(' -> ')` 取重命名新名"。
 *   但**箭头可能落在引号内**：`?? "a -> b.md"` 会被切成 `b.md"`；`R  "a -> b.md" -> "c -> d.md"`
 *   会被切得面目全非（复核者用 4 个样本证明"只有新名含箭头、旧名不含"那种才碰巧对）。
 *
 *   结论：`--porcelain -z` 用 **NUL 分隔且从不引用路径**，把"引号 / 转义 / 重命名字段"
 *   这一整类问题一次性消掉。所以 `status()` 只走 `-z`；带引号的文本解析（`parsePorcelain`）
 *   保留下来，但箭头切分改成**引号感知**，供 `-z` 不可用的场合与单测使用。
 * ==========================================================================*/
"use strict";

/* `git clean` 的排除项：即使调用方开了清理，这几棵树也一个字节都不碰。 */
const CLEAN_EXCLUDES = ["data", "dist", "backups", "archive", "history_quarantine", "node_modules"];

/* 读工作区的 git 调用都带上它：非 ASCII 路径原样输出（`-z` 之外的第二道保险）。 */
const CFG = ["-c", "core.quotepath=false"];

/**
 * 还原 `git status --porcelain`（**非 -z**，即带引号的文本）的 C 风格引用路径。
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
    else if (nx === "a") out.push(7);
    else if (nx === "b") out.push(8);
    else if (nx === "f") out.push(12);
    else if (nx === "v") out.push(11);
    else pushUtf8(nx);                            /* \\ 与 \" */
  }
  return Buffer.from(out).toString("utf8");
}

/**
 * 把 `XY <旧路径> -> <新路径>` 切成两半 —— 只认**引号之外**的 ` -> `。
 * git 对含空格的路径一定加引号，而引号内的内容可能含 ` -> `（复核者 N3 的 4 个样本），
 * 所以 `indexOf(" -> ")` 必错。
 *
 * ⚠ **方向必须记牢（2026-09-27 用真 git 实测确定，别凭直觉）**：
 *   文本格式 `R  old.md -> new.md` —— **旧名在前、新名在后**（箭头读作"原来…现在…"）；
 *   `-z` 格式 `R  new.md\0old.md\0` —— **反过来，新名在前**。
 *   取错方向的后果与 A4 一样：`git add` 指向一个已不存在的路径 ⇒ 必然失败 ⇒ 卸载不掉的脏树。
 *   返回 `[旧路径, 新路径|null]`（原样、未去引号）。
 */
function splitRename(body) {
  let inQ = false;
  for (let i = 0; i < body.length; i++) {
    const ch = body.charAt(i);
    if (ch === "\\") { i++; continue; }           /* 跳过被转义的字符（含 \" ） */
    if (ch === '"') { inQ = !inQ; continue; }
    if (!inQ && body.startsWith(" -> ", i)) return [body.slice(0, i), body.slice(i + 4)];
  }
  return [body, null];
}

/** 解析带引号的 `git status --porcelain` 文本（**保底路径**；`status()` 走 `-z`） */
function parsePorcelain(text) {
  const out = [];
  String(text || "").split("\n").forEach(line => {
    if (!line.trim()) return;
    const xy = line.slice(0, 2);
    const halves = splitRename(line.slice(3));
    /* 重命名取**新名** —— 文本格式里它在箭头**之后**（实测 `R  old.md -> new.md`）。
     * trim 只在这里做：git 对首尾带空格的路径一定加引号，所以未加引号的名字 trim 是安全的。 */
    const rawPath = halves[1] == null ? halves[0] : halves[1];
    out.push({ x: xy[0], y: xy[1], path: unquotePath(rawPath.trim()), untracked: xy === "??", renamed: halves[1] != null });
  });
  return out;
}

/**
 * 解析 `git status --porcelain -z`（**status() 的主路径**）。
 * NUL 分隔、**git 从不引用路径**，所以不需要任何反转义，也没有"引号内箭头"这类歧义。
 * 重命名/复制的记录是两段：`XY <新路径>\0<旧路径>\0`（实测）—— **新名在前**，取第一段。
 * ⚠ 不做 `trim()`：带首尾空格的路径在 `-z` 下是**字面量**，trim 会吃掉真字符。
 */
function parsePorcelainZ(text) {
  const parts = String(text || "").split("\0");
  const out = [];
  for (let i = 0; i < parts.length; i++) {
    const rec = parts[i];
    if (rec === "") continue;
    const xy = rec.slice(0, 2);
    const renamed = xy.charAt(0) === "R" || xy.charAt(0) === "C";
    out.push({ x: xy[0], y: xy[1], path: rec.slice(3), untracked: xy === "??", renamed: renamed });
    if (renamed) i++;                             /* 跳过随后的**旧**路径段 */
  }
  return out;
}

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
