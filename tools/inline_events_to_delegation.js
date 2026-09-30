#!/usr/bin/env node
"use strict";
/* =============================================================================
 * tools/inline_events_to_delegation.js — 把内联 `on*` 机械地翻成事件委托属性（P2 #9）
 *
 * 背景：三个页面有 **207 处内联 `on*`**（`onclick` 200 / `onchange` 5 / `oninput` 2），
 * 不清零就没法把 CSP 从 Report-Only 收紧为强制。手改 207 处必然出错，所以做成**可复核的翻译**：
 *
 *   onclick="closeModal()"            →  data-act="closeModal" data-arg="[]"
 *   onclick="openModal('picks')"      →  data-act="openModal"  data-arg="[&quot;picks&quot;]"
 *   onclick="chartTab(this, 'cyq')"   →  data-act="chartTab"   data-arg="[&quot;@this&quot;,&quot;cyq&quot;]"
 *   onclick="stopPropagation(event)"  →  data-act="@stop"      data-arg="[&quot;@event&quot;]"
 *
 * 为什么**显式写 `data-arg`**（哪怕空数组）：内联属性的参数语义必须逐字保留 ——
 * `fn()` 与 `fn(event)` 在 JS 里是两回事（有些函数第一个参数是布尔开关，多传一个 Event 就变成真值）。
 * 委托层因此规定：没有 `data-arg` 就等于 `[]`，`@this`/`@event`/`@value`/`@checked` 是占位符。
 *
 * 只翻**能机械判定**的两种形态（A：`fn()`；B：`fn(字面量|this|event|数字|true/false)`），
 * 其余（多语句、三元、`&&`、`return false`、对象方法调用）一律**不动**并列入"需人工"清单 ——
 * 宁少翻不翻错：漏翻的仍能用（内联还留着），翻错的会静默改变交互。
 *
 * 用法：
 *   node tools/inline_events_to_delegation.js                    # 计划（dry-run），打印分类与人工清单
 *   node tools/inline_events_to_delegation.js --only=closeModal  # 只翻这些处理函数（逗号分隔）
 *   node tools/inline_events_to_delegation.js --only=closeModal --apply
 * ==========================================================================*/
/* ★ N293：入参闸门（唯一实现 `src/shared/cli_flags.js`）—— `--help` 退 0、未知标志退 2，都在**任何事之前**（连 require 都不做）。研发面最后一批收口，见 docs/roadmap.md §四百八十八。 */
const KNOWN = ["--apply","--only","--pages","--list-manual","--probe","--help","-h"]; const _g = require("../src/shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node tools/inline_events_to_delegation.js [--apply] [--only] [--pages] [--list-manual] [--probe]"); if (_g.exit !== null) process.exit(_g.exit);
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");
const args = process.argv.slice(2);
const APPLY = args.indexOf("--apply") >= 0;
const ONLY = (args.find(a => a.indexOf("--only=") === 0) || "").slice(7).split(",").filter(Boolean);
const PAGES = (args.find(a => a.indexOf("--pages=") === 0) || "").slice(8).split(",").filter(Boolean);

/* 页面里内联事件也出现在 JS 拼的 HTML 串里（本轮统计的 200 处大多如此），所以按整文件文本处理。 */
/* ★ 默认还要扫**前端脚本**：外链化之后，内联 `on*` 大多写在 JS 拼 HTML 的字符串里
 * （`'<button onclick="…">'`），它们在 DOM 里同样是内联属性、同样被 CSP 拦。
 * 实测只扫三个页面 = 7 处，连 `public/js/*.js` 一起 = **100 处** —— 后者才是 CSP 要清零的真数。 */
const FILES = (PAGES.length ? PAGES : ["public/storage_dashboard.html", "public/mobile.html", "public/auth.html"])
  .concat(PAGES.length ? [] : fs.readdirSync(path.join(ROOT, "public", "js"))
    .filter(f => f.endsWith(".js")).sort().map(f => "public/js/" + f));

/* `@stop` 是委托层内置动作：等价于原来的 stopPropagation(event)。 */
const BUILTIN = { stopPropagation: "@stop" };

/* `--list-manual`：把"需人工处理"的整段属性体按出现次数列出来（去重后看模式）。
 * 拆 200 处内联事件最容易犯的错是"一处一处看" —— 先看频次表，往往几个模式就覆盖大半。 */
const LIST_MANUAL = args.indexOf("--list-manual") >= 0;
const manualBodies = {};

const LITERAL = /^(?:'([^'\\]*)'|"([^"\\]*)"|(-?\d+(?:\.\d+)?)|(true|false))$/;

/* ---------- 参数"槽位"：能机械翻译的实参形态 ----------
 * 返回 {kind, val}：kind ∈ lit | raw | this | event | checked | value | idChecked | idValue
 *   raw        —— 含 `${…}` 的模板字面量参数：**原样写进 data-arg**，渲染时被插值成字面量
 *                 （`${i}` 保持数字形态 ⇒ 不加引号；`'${x.c}'` 带引号 ⇒ 写成 JSON 字符串）
 *   idChecked  —— `document.getElementById('X').checked`
 * 这些槽位的解析在委托层（`resolve()`），**不做任何 eval**（CSP 下 `new Function` 是禁的）。 */
/* 已知**函数名**索引（懒加载）：只有确认"这个名字在前端源码里是函数声明"，才把裸标识符参数
 * 翻成 `@fn:<名字>`。否则 `fn(x)` 里的 x 是循环变量，翻了就把变量当函数传（静默错）。 */
let FN_INDEX = null;
function knownFunction(name) {
  if (!FN_INDEX) {
    FN_INDEX = new Set();
    FILES.forEach(rel => {
      let t = "";
      try { t = fs.readFileSync(path.join(ROOT, rel), "utf8"); } catch (e) { return; }
      const re = /function\s+([A-Za-z_$][\w$]*)\s*\(/g;
      let m;
      while ((m = re.exec(t))) FN_INDEX.add(m[1]);
    });
  }
  return FN_INDEX.has(name);
}

function slot(s) {
  if (s === "this") return { kind: "this" };
  if (s === "event") return { kind: "event" };
  if (s === "this.checked") return { kind: "checked" };
  if (s === "this.value") return { kind: "value" };
  const idq = s.match(/^document\.getElementById\(\s*\\?['"]([\w-]+)\\?['"]\s*\)\.(checked|value)$/);
  if (idq) return { kind: idq[2] === "checked" ? "idChecked" : "idValue", val: idq[1] };
  /* 直接传**元素本身**（`closeModal(document.getElementById('usmapMask'))`）—— 委托层给 `@el:<id>`。 */
  const idEl = s.match(/^document\.getElementById\(\s*\\?['"]([\w-]+)\\?['"]\s*\)$/);
  if (idEl) return { kind: "idEl", val: idEl[1] };
  if (s.indexOf("${") >= 0) return { kind: "raw", val: s };
  /* ★ 字符串拼接里的"包一层引号"。源码形态是**不对称**的：
   *   `\'' + key + '\'`  →  头 `\''`（反斜杠+引号 结束上一段 JS 串，后面那个引号是串边界）
   *                          尾 `'\'`（引号 开下一段 JS 串，然后 `\'` 产出字面引号）
   * 之前按"两头都是 `\''`"写，于是永远不匹配（实测 `\\''` 头匹配 true、尾匹配 false）。
   * 翻译方式：头尾各换成 JSON 的引号（属性里写 `&quot;`），**中间保持原样的拼接**。 */
  const cat = s.match(/^\\''\s*\+\s*([\s\S]+?)\s*\+\s*'\\'$/) || s.match(/^\\''\s*\+\s*([\s\S]+?)\s*\+\s*\\''$/);
  if (cat) return { kind: "concat", val: cat[1] };
  const lit = s.match(LITERAL);
  if (lit) {
    if (lit[1] !== undefined) return { kind: "lit", val: lit[1] };
    if (lit[2] !== undefined) return { kind: "lit", val: lit[2] };
    if (lit[3] !== undefined) return { kind: "lit", val: Number(lit[3]) };
    return { kind: "lit", val: lit[4] === "true" };
  }
  /* 转义过的单引号字面量：`\'on\'` / `\'all\'`（这些属性本来就写在单引号 JS 串里）。 */
  const esc = s.match(/^\\'([^'\\]*)\\'$/);
  if (esc) return { kind: "lit", val: esc[1] };
  /* 裸标识符且**确认是函数名** → 当作"函数引用"传（`loadNight(true, renderPicksModal)`）。 */
  if (/^[A-Za-z_$][\w$]*$/.test(s) && knownFunction(s)) return { kind: "fnRef", val: s };
  return null;
}
/* 拆实参列表（处理嵌套括号/引号里的逗号） */
function splitArgs(raw) {
  const out = [];
  let depth = 0, q = null, cur = "";
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    /* ⚠ 转义引号（`\'`）要当成**普通字符**：这些属性体写在单引号 JS 串里，源码里到处是 `\'' + expr + '\'`。
     * 关键细节：`\'` 之后紧跟的那个 `'` 是**JS 字符串的边界**（不是"又开了一个字符串"）——
     * 所以要把 `\''` 三个字符一起当字面量吃掉，否则收尾引号会被误判成字符串开始、
     * 后面的逗号不再分割参数（实测：`\'on\', this.checked` 被当成一个参数）。 */
    if (ch === "\\" && i + 1 < raw.length) {
      cur += ch + raw[i + 1];
      i++;
      if (raw[i + 1] === "'") { cur += raw[i + 1]; i++; }
      continue;
    }
    if (q) { cur += ch; if (ch === q) q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; }
    if (ch === "(" || ch === "[" || ch === "{") depth++;
    if (ch === ")" || ch === "]" || ch === "}") depth--;
    if (ch === "," && depth === 0) { out.push(cur); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim() !== "" || out.length) out.push(cur);
  return out.map(s => s.trim()).filter(s => s !== "");
}
/* 把槽位（可嵌套数组，`@seq` 用）渲染成 data-arg 的**属性文本**：
 * raw 槽位不加引号（保持插值后的类型），其余按 JSON 写法，最后把 `"` 转成 `&quot;`
 * （浏览器解析属性时会还原成 `"`）。 */
function renderValue(v) {
  if (v instanceof Array) return "[" + v.map(renderValue).join(",") + "]";
  if (v && v.kind) {
    if (v.kind === "raw") return v.val;
    /* 拼接槽位：JSON 的引号用实体写，中间是**原样的 `' + expr + '`**（渲染时才求值）。 */
    if (v.kind === "concat") return "&quot;' + " + v.val + " + '&quot;";
    if (v.kind === "lit") return JSON.stringify(v.val);
    if (v.kind === "this") return '"@this"';
    if (v.kind === "event") return '"@event"';
    if (v.kind === "checked") return '"@checked"';
    if (v.kind === "value") return '"@value"';
    if (v.kind === "idChecked") return '"@checkedOf:' + v.val + '"';
    if (v.kind === "idEl") return '"@el:' + v.val + '"';
    if (v.kind === "fnRef") return '"@fn:' + v.val + '"';
    return '"@valueOf:' + v.val + '"';
  }
  return JSON.stringify(v);
}
/* 属性文本：**延用原来的引号字符**（`q`）。
 * ⚠ 这一点在扫 `public/js/*.js` 时是硬要求：页面标记里属性几乎总是双引号，但 JS 拼 HTML 的字符串里
 * 既有 `'<button onclick="…">'` 也有 `"<button onclick='…'>"` —— 统一改成双引号会把后者的 JS 字符串**提前闭合**，
 * 直接变成语法错误（实测：不延用引号时 dry-run 出来的片段无法通过 `node --check`）。 */
function argAttr(value, q) {
  q = q || "\"";
  const json = renderValue(value).replace(/"/g, "&quot;");
  return "data-arg=" + q + json + q;
}
/* 统一出口：`@stop`/`@hideSelf`/`@hideParent` 这种"零参数内置动作"不写 data-arg，其余都显式写。 */
const NO_ARG_ACTIONS = ["@stop", "@hideSelf", "@hideParent"];
function emit(act, value, q) {
  q = q || "\"";
  return " data-act=" + q + act + q + (NO_ARG_ACTIONS.indexOf(act) >= 0 ? "" : " " + argAttr(value, q));
}

/* 把**注释区间**抹成等长空格（偏移不变）⇒ 只有完全落在非注释区的匹配才处理。
 * 为什么需要：`public/js/event_delegate.js` 自己的文档注释里就写着 `on*=…`（3 处），
 * 把注释里的文字"翻译"成属性毫无意义、还会改坏文档。 */
function blankComments(text) {
  const out = text.split("");
  let i = 0, mode = null, q = null;                       /* mode: "line" | "block"；q: 当前字符串引号 */
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (mode === "line") { if (c === "\n") mode = null; else out[i] = " "; i++; continue; }
    if (mode === "block") {
      if (c === "*" && n === "/") { out[i] = out[i + 1] = " "; i += 2; mode = null; continue; }
      out[i] = (c === "\n" ? "\n" : " "); i++; continue;
    }
    if (q) { if (c === "\\") { i += 2; continue; } if (c === q) q = null; i++; continue; }
    if (c === "\"" || c === "'" || c === "`") { q = c; i++; continue; }
    if (c === "/" && n === "/") { mode = "line"; out[i] = out[i + 1] = " "; i += 2; continue; }
    if (c === "/" && n === "*") { mode = "block"; out[i] = out[i + 1] = " "; i += 2; continue; }
    i++;
  }
  return out.join("");
}

/* `--probe=<属性体>`：把一条 `on*` 的属性体单独跑一遍分类，打印判定与翻译结果。
 * 排查"某条为什么判成需人工"时，比在整仓库 dry-run 里翻输出快得多。 */
const PROBE = (args.find(a => a.indexOf("--probe=") === 0) || "").slice(8);

/* 高频"惯用法"模式：多语句或方法调用，但形态固定、可以 100% 机械化。
 * 实测 83 处"需人工"里，这两条就占 ~42 处（`event.stopPropagation()` 22 + `openModal(x);renderY()` ~20）。 */
function patternOf(body) {
  const t = body.trim().replace(/;$/, "").trim();
  if (t === "event.stopPropagation()") return { act: "@stop", value: [] };
  /* `this.style.display='none'`：关掉自己（浮层/提示条）—— 零参数内置动作 */
  if (/^this\.style\.display\s*=\s*['"]none['"]$/.test(t)) return { act: "@hideSelf", value: [] };
  /* `this.parentNode.style.display='none'`：关掉父节点（行内"删除这一条"的旧写法） */
  if (/^this\.parentNode\.style\.display\s*=\s*['"]none['"]$/.test(t)) return { act: "@hideParent", value: [] };
  /* `document.getElementById('X').style.display='none'`：按 id 关掉某个浮层 → 内置动作 `@hideById`。 */
  const hideById = t.match(/^document\.getElementById\(\s*\\?['"]([\w-]+)\\?['"]\s*\)\.style\.display\s*=\s*['"]none['"]$/);
  if (hideById) return { act: "@hideById", value: [hideById[1]] };
  /* ⚠ 引号可能是**转义过的**：这些属性常写在 JS 的单引号模板串里（`'<div onclick="openModal(\'evMask\')…">'`），
   * 于是源码里是 `\'evMask\'`。早期版本只认裸引号，漏掉了 7 处（13 vs 20）。 */
  const two = t.match(/^openModal\(\s*\\?['"]([\w-]+)\\?['"]\s*\)\s*;\s*([A-Za-z_$][\w$]*)\(\s*\)$/);
  if (two) return { act: "@open", value: [two[1], two[2]] };
  /* 2–3 条语句的顺序动作 → `@seq`：`[[函数名,[槽位…]], …]`，其中 `event.stopPropagation()` 记作 `@stop`。
   * 为什么值得做：内联里"先关浮层再打开另一个/先挡冒泡再删一条"这类写法很多，
   * 逐处提取具名函数既慢又要改业务 JS；`@seq` 让转换器把它们整体搬走。 */
  const stmts = t.split(";").map(s => s.trim()).filter(Boolean);
  if (stmts.length >= 2 && stmts.length <= 3) {
    const steps = [];
    for (const st of stmts) {
      if (st === "event.stopPropagation()") { steps.push(["@stop", []]); continue; }
      /* 内联里的 `return false` = preventDefault **且**停止冒泡 —— 与 `@stop` 语义完全一致，
       * 于是 `doLogoutM();return false` 这类也能机械翻译（实测 4 处）。 */
      if (st === "return false") { steps.push(["@stop", []]); continue; }
      if (/^this\.parentNode\.style\.display\s*=\s*['"]none['"]$/.test(st)) { steps.push(["@hideParent", []]); continue; }
      if (/^this\.style\.display\s*=\s*['"]none['"]$/.test(st)) { steps.push(["@hideSelf", []]); continue; }
      const hb = st.match(/^document\.getElementById\(\s*\\?['"]([\w-]+)\\?['"]\s*\)\.style\.display\s*=\s*['"]none['"]$/);
      if (hb) { steps.push(["@hideById", [hb[1]]]); continue; }
      const m = st.match(/^([A-Za-z_$][\w$]*)\s*\((.*)\)$/);
      if (!m) return null;
      const raw = m[2].trim();
      const slots = [];
      for (const p of (raw === "" ? [] : splitArgs(raw))) {
        const s = slot(p);
        if (!s) return null;                       /* 有不可翻译的参数 ⇒ 整体留给人工 */
        slots.push(s);
      }
      steps.push([m[1], slots]);
    }
    return { act: "@seq", value: steps };
  }
  return null;
}
function classify(body) {
  const t = body.trim().replace(/;$/, "").trim();
  if (t === "return false") return { cls: "manual", why: "return false（要 preventDefault 语义）" };
  if (/[;]/.test(t)) return { cls: "manual", why: "多语句" };
  const m = t.match(/^([A-Za-z_$][\w$]*)\s*\((.*)\)$/);
  if (!m) return { cls: "manual", why: "不是简单函数调用" };
  const fn = m[1], raw = m[2].trim();
  if (raw === "") return { cls: "ok", fn: fn, slots: [] };
  const out = [];
  for (const p of splitArgs(raw)) {
    const s = slot(p);
    if (!s) return { cls: "manual", why: "参数不是可机械翻译的槽位：" + p.slice(0, 30) };
    out.push(s);
  }
  return { cls: "ok", fn: fn, slots: out };
}
const attr = args2 => "data-arg=\"" + JSON.stringify(args2).replace(/"/g, "&quot;") + "\"";

let totalOk = 0, totalManual = 0;
const manualByWhy = {}, okByFn = {};

/* 单条 `on*` → 委托属性的**完整判定**（主循环与 `--probe` 共用一份，避免"探针说能翻、主循环翻出来不一样"）。
 * 键盘属性多一层 `data-key` 闸门，见下。 */
function translate(evName, body, q) {
  q = q || '"';
  let keyAttr = "";
  if (evName === "keydown") {
    /* `onkeydown="if(event.key==='Enter')F()"` → 委托层**键盘路径**：`data-key` 闸门 + 原动作。
     * 键盘与点击语义不同（委托层 runKey 只跑元素自己的动作、不沿祖先链），所以 data-key 必须显式写出来 ——
     * 这也是"没有 data-key 就不接管"的迁移前提。引号沿用原属性的引号字符（理由同 argAttr）。 */
    const km = body.match(/^if\s*\(\s*event\.key\s*===\s*\\?['"]([^'"]+)\\?['"]\s*\)\s*([\s\S]+)$/);
    if (!km) return { manual: "keydown 但不是 `if(event.key===…)<动作>` 形态", body: body };
    keyAttr = " data-key=" + q + km[1] + q;
    body = km[2];
  }
  const pat = patternOf(body);
  if (pat) return { act: pat.act, value: pat.value, keyAttr: keyAttr, fn: pat.act };
  const c = classify(body);
  if (c.cls === "manual") return { manual: c.why, body: body };
  return { act: BUILTIN[c.fn] || c.fn, value: c.slots, keyAttr: keyAttr, fn: c.fn };
}

/* `--probe=<属性体>`：单独跑一条，打印判定、参数切分与翻译结果（排查"为什么判成需人工"）。
 * 键盘属性写成 `--probe='keydown:if(event.key===…)'`（带事件名前缀）。 */
if (PROBE) {
  const pi = PROBE.indexOf(":");
  const evName = pi > 0 && /^[a-z]+$/.test(PROBE.slice(0, pi)) ? PROBE.slice(0, pi) : "";
  const pBody = evName ? PROBE.slice(pi + 1) : PROBE;
  const r = translate(evName, pBody, "'");
  if (!r.manual) { console.log("翻译：" + emit(r.act, r.value, "'") + r.keyAttr); process.exit(0); }
  console.log("manual：" + r.manual);
  const m = pBody.trim().replace(/;$/, "").match(/^([A-Za-z_$][\w$]*)\s*\((.*)\)$/);
  if (m) {
    const argv = splitArgs(m[2].trim());
    console.log("参数切分（" + argv.length + " 个）：");
    argv.forEach((a, i) => console.log("  [" + i + "] " + JSON.stringify(a) + "  → slot=" + JSON.stringify(slot(a))));
  }
  process.exit(0);
}

for (const rel of FILES) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) continue;
  let html = fs.readFileSync(p, "utf8");
  const blanked = blankComments(html);
  const stats = { ok: 0, manual: 0, comment: 0 };
  const markManual = (why, bodyText) => {
    stats.manual++; totalManual++;
    manualByWhy[why] = (manualByWhy[why] || 0) + 1;
    const key = bodyText.trim().replace(/\s+/g, " ");
    manualBodies[key] = manualBodies[key] || { n: 0, pages: {} };
    manualBodies[key].n++;
    manualBodies[key].pages[rel] = (manualBodies[key].pages[rel] || 0) + 1;
  };
  html = html.replace(/\son([a-z]+)\s*=\s*(["'])([\s\S]*?)\2/g, (whole, ev, q, body, offset) => {
    /* 注释里的 `on*=…`（文档示例）不改 —— 抹成空格的副本上这一整段是空白。 */
    if (blanked.slice(offset, offset + whole.length).trim() === "") { stats.comment++; return whole; }
    const r = translate(ev, body, q);
    if (r.manual) { markManual(r.manual, body); return whole; }
    if (ONLY.length && ONLY.indexOf(r.act) < 0 && ONLY.indexOf(r.fn) < 0) { stats.manual++; return whole; }   /* 本轮没点名 → 原样留着 */
    stats.ok++; totalOk++;
    okByFn[r.fn] = (okByFn[r.fn] || 0) + 1;
    /* `@stop`/`@hideSelf` 是零参数内置动作；其余保留显式 data-arg（槽位在委托层解析）。 */
    return emit(r.act, r.value, q) + r.keyAttr;
  });
  if (APPLY && stats.ok) fs.writeFileSync(p, html, "utf8");
  console.log((APPLY && stats.ok ? "✓ 已改写 " : "· ") + rel + "：可机械翻译 " + stats.ok + " 处，保留原样 " + stats.manual +
    (stats.comment ? "，注释里 " + stats.comment + " 处（跳过）" : ""));
}

console.log("");
console.log("按处理函数统计（可翻译，" + (ONLY.length ? "本轮限定 --only=" + ONLY.join(",") : "全部") + "）：");
Object.entries(okByFn).sort((a, b) => b[1] - a[1]).forEach(([fn, n]) => console.log("  " + fn.padEnd(22) + n + " 处"));
console.log("");
console.log("需人工处理（" + totalManual + " 处）按原因：");
Object.entries(manualByWhy).sort((a, b) => b[1] - a[1]).forEach(([why, n]) => console.log("  " + why.padEnd(34) + n + " 处"));

if (LIST_MANUAL) {
  console.log("");
  console.log("需人工处理的**代码模式**（去重后按出现次数降序，共 " + Object.keys(manualBodies).length + " 种）：");
  Object.entries(manualBodies).sort((a, b) => b[1].n - a[1].n).forEach(([body, info]) => {
    console.log("  " + String(info.n).padStart(3) + " 处  " + body.slice(0, 108) + (body.length > 108 ? "…" : ""));
  });
}
console.log("");
if (!APPLY) console.log("（dry-run：未写盘。加 --apply 执行；只想先搬一两个函数用 --only=closeModal）");
