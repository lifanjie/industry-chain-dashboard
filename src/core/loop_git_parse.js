/* =============================================================================
 * loop_git_parse.js — `loop_git` 的**路径解析**（读 git 的输出；纯函数，不发任何命令）
 *
 * 为什么单列（2026-09-28，N126）：`loop_git.js` 贴死 `lint.js` 的长度棘轮（基线 232 + 容差 5 = 237 行，
 *   实测就是 **237** ⇒ **0 行余量**），而它是这套东西里最安全攸关的文件（R1/R5 红线：绝不 push/force、
 *   绝不用 `-x`），后面还要改（例如加锁）。按本仓纪律（热点文件只许拆分）把**纯解析**搬出来：
 *   主文件 `require` 回来再导出 ⇒ `LG.unquotePath` / `LG.parsePorcelain` / `LG.parsePorcelainZ` /
 *   `LG.splitRename` 的对外面**一字不改**（`test_loop_safety.js` §9、`scripts/loop_a4_selfcheck.js` 一直在直接调它们）。
 *
 * ⚠ 拆分的**副作用必须堵住**：全仓有两处**静态红线扫描**（`test_loop.js` §8 与 `test_loop_ledger_view.js` §N56）
 *   此前只读 `loop_git.js` 一个文件 —— 把代码搬走就会让扫描面**静默变小**（下一个禁止字面量可以藏在新文件里）。
 *   本轮同时把两处改成扫**所有** `src/core/loop_git*.js`，并要求覆盖面 ≥2 个文件（守卫不许空转）。
 *
 * ⚠ 路径解析的来历：2026-09-27 被两次对抗审计打过，最终方案是**不要再解析 git 的"人类可读"输出**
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
 * 解析 `git status --porcelain -z`（**`loop_git.status()` 的主路径**）。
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

module.exports = { unquotePath, splitRename, parsePorcelain, parsePorcelainZ };
