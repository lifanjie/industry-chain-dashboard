/* =============================================================================
 * presets_edit.js — 对 `data/presets.js` 做**保排版/保注释**的文本手术（唯一实现）
 *
 * 为什么单开一个模块（2026-11-06）：这套「字符串/注释感知的括号配平 + 定位某个链的 stocks 数组」
 *   原来只活在 `tools/presets_merge.js` 里（一次性并池）。现在**每天**都要用（收盘链第一步
 *   `src/server/chain_fill.js` 补链/过期），两份副本必然漂移 ⇒ 抽出来，两个消费方都 require 这里。
 *
 * 纪律：
 *   · **只做文本层面的事**：不解析业务语义、不判断该不该写（那是调用方与它的闸门）；
 *   · 手术**不重排**已有行、不重写注释 —— 改动只有「插入整行」与「删除整行」两种；
 *   · 返回值一律是新字符串（不改入参）。
 * ==========================================================================*/
"use strict";
const vm = require("vm");

/** 从 `start`（指向 `{`）起做字符串/注释感知的括号配平，返回配对 `}` 的下标（找不到返回 -1） */
function matchBrace(s, start) {
  let d = 0, i = start, st = "n";
  while (i < s.length) {
    const c = s[i], n = s[i + 1];
    if (st === "n") {
      if (c === "/" && n === "/") { st = "lc"; i += 2; continue; }
      if (c === "/" && n === "*") { st = "bc"; i += 2; continue; }
      if (c === '"' || c === "'" || c === "`") { st = c; i++; continue; }
      if (c === "{") d++;
      else if (c === "}") { d--; if (d === 0) return i; }
    } else if (st === "lc") { if (c === "\n") st = "n"; }
    else if (st === "bc") { if (c === "*" && n === "/") { st = "n"; i += 2; continue; } }
    else { /* 字符串内 */
      if (c === "\\") { i += 2; continue; }
      if (c === st) st = "n";
    }
    i++;
  }
  return -1;
}

/** 找 `const NAME = {` 那个对象的 [起, 止]（止 = 配对 `}` 的下标） */
function container(text, name) {
  const re = new RegExp("const\\s+" + name + "\\s*=\\s*\\{");
  const m = re.exec(text);
  if (!m) throw new Error("没找到 const " + name + " = {");
  const start = text.indexOf("{", m.index);
  const end = matchBrace(text, start);
  if (end < 0) throw new Error(name + " 的括号不配平");
  return { start: start, end: end };
}

/** 在容器内找 `\n  key: {` 的块，返回 `{s, e, objS, objE}`（e = 对象 `}` 之后、含可选逗号与行尾） */
function keyBlock(text, range, key) {
  const body = text.slice(range.start, range.end + 1);
  const re = new RegExp("\n[ \\t]*" + key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "\\s*:\\s*\\{");
  const m = re.exec(body);
  if (!m) throw new Error("容器内没找到键 " + key);
  const bs = range.start + body.indexOf("{", m.index);
  const be = matchBrace(text, bs);
  let e = be + 1;
  if (text[e] === ",") e++;
  if (text[e] === "\r") e++;
  if (text[e] === "\n") e++;
  return { s: range.start + m.index, e: e, objS: bs, objE: be };
}

/** 从 `pos`（某行的换行符位置）往前吃掉**纯注释行**（`//` / `/*` / `*` / 空行），返回起始下标 */
function stripPrecedingComments(text, pos) {
  let s = pos;
  for (;;) {
    const nl = text.lastIndexOf("\n", s - 1);
    if (nl < 0) break;
    const line = text.slice(nl + 1, s);
    const t = line.trim();
    if (t === "" || t.indexOf("//") === 0 || t.indexOf("/*") === 0 || t.indexOf("*") === 0) { s = nl; continue; }
    break;
  }
  return s;
}

/** 统一双引号转义（含中文/反斜杠） */
const jsonStr = s => JSON.stringify(String(s));

/** 某个链对象内 `stocks: [ … ]` 数组的 [起, 止]（指向 `[` 与 `]`） */
function stocksArray(text, objS, objE) {
  const body = text.slice(objS, objE);
  const sk = /\n[ \t]*stocks\s*:\s*\[/.exec(body);
  if (!sk) throw new Error("没找到 stocks 数组");
  const arrS = objS + body.indexOf("[", sk.index);
  let d = 0, i = arrS, st = "n", arrE = -1;
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (st === "n") {
      if (c === "/" && n === "/") { st = "lc"; i += 2; continue; }
      if (c === "/" && n === "*") { st = "bc"; i += 2; continue; }
      if (c === '"' || c === "'" || c === "`") { st = c; i++; continue; }
      if (c === "[") d++;
      else if (c === "]") { d--; if (d === 0) { arrE = i; break; } }
    } else if (st === "lc") { if (c === "\n") st = "n"; }
    else if (st === "bc") { if (c === "*" && n === "/") { st = "n"; i += 2; continue; } }
    else { if (c === "\\") { i += 2; continue; } if (c === st) st = "n"; }
    i++;
  }
  if (arrE < 0) throw new Error("stocks 数组括号不配平");
  return { s: arrS, e: arrE };
}

/** 一条标的 → 源码里的**一行**（字段顺序固定：name/code/seg/note/def[/board][/auto/added]） */
function entryLine(o) {
  const parts = ["name:" + jsonStr(o.name), "code:" + jsonStr(o.code), "seg:" + jsonStr(o.seg),
    "note:" + jsonStr(o.note), "def:" + (o.def ? "true" : "false")];
  if (o.board) parts.push("board:" + jsonStr(o.board));
  if (o.auto) parts.push("auto:" + jsonStr(o.auto));
  if (o.added) parts.push("added:" + jsonStr(o.added));
  return "{" + parts.join(", ") + "}";
}

/** 往某个链的 `stocks` 数组末尾追加若干行（保持原有缩进风格；返回新文本） */
function appendStocks(text, chain, lines, indent) {
  const range = container(text, "PRESETS");
  const kb = keyBlock(text, range, chain);
  const arr = stocksArray(text, kb.objS, kb.objE);
  let j = arr.e - 1;
  while (j > arr.s && /\s/.test(text[j])) j--;
  const needComma = text[j] !== "[" && text[j] !== ",";
  const pad = indent || "      ";
  const block = (needComma ? "," : "") + "\n" + lines.map(l => pad + l).join(",\n") + "\n    ";
  return text.slice(0, arr.e) + block + text.slice(arr.e);
}

/* 折掉孤立逗号：`[a,,\n,]` 合法 JS 但产生空数组元素（实测 chips 因此 2 洞；只处理数组开头与逗号行） */
function collapseOrphanCommas(text) { let out = String(text || "").replace(/(\[\s*),\s*/g, "$1"); for (let i = 0; i < 50 && /,\s*\n\s*,\s*\n/.test(out); i++) out = out.replace(/,\s*\n\s*,\s*\n/g, ",\n"); return out; }
/** 删掉若干**整行**（spans 是 [start, end) 且必须按 start 升序；返回新文本）。
 *  删除后若在数组末尾留下悬空逗号也没关系（`[a, b,]` 是合法 JS）——闸门仍会解析一遍。 */
function dropLines(text, spans) {
  let out = text;
  spans.slice().sort((a, b) => b.s - a.s).forEach(sp => {
    let e = sp.e;
    if (out[e] === "\r") e++;
    if (out[e] === "\n") e++;
    out = out.slice(0, sp.s) + out.slice(e);
  });
  return collapseOrphanCommas(out);
}

/** 在 `data/presets.js` 的源码里跑一遍 vm，取回 `PRESETS` / `SEG_TIER`（与各生成器同一手法） */
function readPresets(text) {
  const sb = {};
  vm.createContext(sb);
  vm.runInContext(String(text) + "\n; this.__P = PRESETS; this.__T = (typeof SEG_TIER !== \"undefined\" ? SEG_TIER : null);", sb);
  return { P: sb.__P, T: sb.__T };
}

/** 池子的可核数字：链数 / 条目数 / 唯一标的数 / `def:true` 条数 */
function counts(P) {
  const chains = Object.keys(P || {});
  let entries = 0, defTrue = 0;
  const uniq = {};
  chains.forEach(k => (P[k].stocks || []).forEach(s => { entries++; if (s.def) defTrue++; uniq[s.code] = 1; }));
  return { chains: chains.length, entries: entries, unique: Object.keys(uniq).length, defTrue: defTrue };
}

module.exports = { matchBrace: matchBrace, container: container, keyBlock: keyBlock,
  stripPrecedingComments: stripPrecedingComments, jsonStr: jsonStr, stocksArray: stocksArray,
  entryLine: entryLine, appendStocks: appendStocks, dropLines: dropLines, collapseOrphanCommas: collapseOrphanCommas,
  readPresets: readPresets, counts: counts };
