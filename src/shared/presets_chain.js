/* =============================================================================
 * presets_chain.js — 产业链「**新增一条链 / 给链加一段 / 删一条链**」的**唯一文本手术实现**
 *
 * 为什么单开（2026-11-11 用户点名「如果没有产业链，就新增产业链」）：
 *   `presets_edit.js` 只提供「往已有链追加行 / 删行」；而 `chain_fill` 现在要在**行业查不到链**时
 *   真的建一条链，并且当这条链 30 天后一只票都不剩时把整条链删掉（否则 `test_presets_integrity` ②
 *   「segOrder 里没有空段」会红）。这类手术**只做一次**也要可复跑、可解析、可回滚 ⇒ 单独成模块。
 *
 * 纪律（与 `presets_edit.js` 同一套）：
 *   · 只做文本插入/删除，**不重排已有行、不改写注释**；返回值一律是新字符串（不改入参）；
 *   · 每个函数都在返回前用 `readPresets` 自证「新文本能解析」；形状不对就**抛错**（调用方据此不写盘）；
 *   · 自动链 key 一律 `auto_<sha1(行业名) 前 8 位>`：确定性、ASCII、同名行业必然同 key（幂等的基础）。
 * ==========================================================================*/
"use strict";
const crypto = require("crypto");
const PE = require("./presets_edit.js");

const AUTO_PREFIX = "auto_";
const AUTO_ICON = "🧩";
const AUTO_LABEL_SUFFIX = "（自动）";

/** 行业名 → 稳定的自动链 key（同一行业永远同一个 key；空名直接抛） */
function autoKey(ind) {
  const s = String(ind == null ? "" : ind).trim();
  if (!s) throw new Error("autoKey：行业名为空");
  return AUTO_PREFIX + crypto.createHash("sha1").update(s, "utf8").digest("hex").slice(0, 8);
}
/** 自动链的显示名（带 🧩 前缀，与既有链「emoji + 空格 + 名称」的风格一致） */
function autoLabel(ind) {
  const s = String(ind == null ? "" : ind).trim();
  if (!s) throw new Error("autoLabel：行业名为空");
  return AUTO_ICON + " " + s + AUTO_LABEL_SUFFIX;
}
function isAutoKey(k) { return String(k == null ? "" : k).indexOf(AUTO_PREFIX) === 0; }

const reOf = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 容器内（`start` 指向 `{`、`end` 指向配对 `}`）**最后一个代码字符**的下标（跳过注释与空白）。
 *  为什么不用"往前看最后一个非空字符"：`data/presets.js` 的 PRESETS 结尾有一大段**悬空注释**
 *  （vna 链删除后留下的行注释 + 块注释），最后一个非空字符是块注释收尾的 `/`，会误判成"上一条没逗号"
 *  ⇒ 多插一个 `,` ⇒ 整份文件语法错（2026-11-11 实测踩到）。这里按状态机走，注释里的字符一律不算。 */
function lastCodeChar(s, start, end) {
  let st = "n", last = -1;
  for (let i = start; i < end; i++) {
    const c = s[i], n = s[i + 1];
    if (st === "n") {
      if (c === "/" && n === "/") { st = "lc"; i++; continue; }
      if (c === "/" && n === "*") { st = "bc"; i++; continue; }
      if (c === '"' || c === "'" || c === "`") { st = c; last = i; i++; continue; }
      if (!/\s/.test(c)) last = i;
    } else if (st === "lc") { if (c === "\n") st = "n"; }
    else if (st === "bc") { if (c === "*" && n === "/") { st = "n"; i++; continue; } }
    else { if (c === "\\") { i++; last = i; continue; } last = i; if (c === st) st = "n"; }
  }
  return last;
}
const needsComma = (s, start, end) => { const i = lastCodeChar(s, start, end); return !(i >= 0 && s[i] === ","); };
const hasKeyIn = (text, containerName, key) => {
  const range = PE.container(text, containerName);
  return new RegExp("\\n[ \\t]*" + reOf(key) + "\\s*:").test(text.slice(range.start, range.end + 1));
};

/** 是否已有这条链（只看 PRESETS） */
function hasChain(text, key) { return hasKeyIn(text, "PRESETS", key); }

/** 新链的源码块（多行，缩进与既有链一致；**末尾不带逗号** —— 逗号由 appendChain 处理） */
function chainBlock(key, spec) {
  const label = String((spec && spec.label) || "").trim();
  const seg = String((spec && spec.seg) || "").trim();
  const lines = (spec && spec.lines) || [];
  if (!label || !seg) throw new Error("chainBlock：label/seg 不能为空");
  if (!lines.length) throw new Error("chainBlock：新链至少要有一条标的（空链会让 test_presets_integrity ② 红）");
  return ["  " + key + ": {",
    "    label: " + PE.jsonStr(label) + ",",
    "    segOrder: [" + PE.jsonStr(seg) + "],",
    "    stocks: [",
    lines.map(l => "      " + l).join(",\n"),
    "    ]",
    "  }"].join("\n");
}

/** 往 `const SEG_TIER = {…}` 里登记/追加一个段（`tier=null` = 有意不分层） */
function appendTierEntry(text, chain, seg, tier) {
  const range = PE.container(text, "SEG_TIER");
  const body = text.slice(range.start, range.end + 1);
  const keyRe = new RegExp("\\n[ \\t]*" + reOf(chain) + "\\s*:");
  const val = tier === null ? "null" : PE.jsonStr(tier);
  if (keyRe.test(body)) {
    const kb = PE.keyBlock(text, range, chain);
    const inner = text.slice(kb.objS + 1, kb.objE);
    if (new RegExp("[\"']" + reOf(seg) + "[\"']\\s*:").test(inner)) return text;   /* 已有，幂等 */
    const head = text.slice(0, kb.objE);
    const needComma = needsComma(text, kb.objS, kb.objE);
    return head + (needComma ? "," : "") + PE.jsonStr(seg) + ":" + val + text.slice(kb.objE);
  }
  const needComma = needsComma(text, range.start, range.end);
  return text.slice(0, range.end) + (needComma ? "," : "") + "\n  " + chain + ": {" + PE.jsonStr(seg) + ":" + val + "}\n" + text.slice(range.end);
}

/** 新增一条链：PRESETS 里插块 + SEG_TIER 登记（`spec.lines` = 已经排好版的 entryLine 数组） */
function appendChain(text, key, spec) {
  if (hasChain(text, key)) throw new Error("appendChain：链已存在 " + key);
  const range = PE.container(text, "PRESETS");
  const block = chainBlock(key, spec);
  const needComma = needsComma(text, range.start, range.end);
  const next = text.slice(0, range.end) + (needComma ? "," : "") + "\n" + block + "\n" + text.slice(range.end);
  const withTier = appendTierEntry(next, key, String(spec.seg).trim(), null);
  PE.readPresets(withTier);                    /* 自证：解析不过就抛，调用方不许写盘 */
  return withTier;
}

/** 给已有链的 `segOrder` 追加一段（同时登记 SEG_TIER）；已存在则原样返回 */
function appendSeg(text, chain, seg) {
  const name = String(seg == null ? "" : seg).trim();
  if (!name) throw new Error("appendSeg：段名为空");
  const range = PE.container(text, "PRESETS");
  const kb = PE.keyBlock(text, range, chain);
  const body = text.slice(kb.objS, kb.objE + 1);
  const sm = /\n[ \t]*segOrder\s*:\s*\[/.exec(body);
  if (!sm) throw new Error("appendSeg：" + chain + " 找不到 segOrder");
  const arrS = kb.objS + body.indexOf("[", sm.index);
  let d = 0, arrE = -1, st = "n";
  for (let i = arrS; i < text.length; i++) {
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
  }
  if (arrE < 0) throw new Error("appendSeg：" + chain + " 的 segOrder 括号不配平");
  const inner = text.slice(arrS + 1, arrE);
  if (new RegExp("[\"']" + reOf(name) + "[\"']").test(inner)) return text;        /* 已有，幂等 */
  const hasItem = inner.replace(/[\s,]/g, "").length > 0;
  const next = text.slice(0, arrE) + (hasItem ? "," : "") + PE.jsonStr(name) + text.slice(arrE);
  const withTier = appendTierEntry(next, chain, name, null);
  PE.readPresets(withTier);
  return withTier;
}

/** 删掉某个容器里的一整项（找不到就原样返回，**不猜**） */
function dropKeyBlock(text, containerName, key) {
  let range, kb;
  try { range = PE.container(text, containerName); } catch (e) { return text; }
  try { kb = PE.keyBlock(text, range, key); } catch (e) { return text; }
  return text.slice(0, kb.s) + text.slice(kb.e);
}

/** 删掉一整条链（PRESETS 的块 + SEG_TIER 的登记）；返回 `{text, dropped}`（dropped=false 表示本来就没有） */
function dropChain(text, key) {
  if (!hasChain(text, key)) return { text: text, dropped: false };
  const next = dropKeyBlock(dropKeyBlock(text, "PRESETS", key), "SEG_TIER", key);
  PE.readPresets(next);
  return { text: next, dropped: true };
}

module.exports = { AUTO_PREFIX: AUTO_PREFIX, AUTO_ICON: AUTO_ICON, autoKey: autoKey, autoLabel: autoLabel,
  isAutoKey: isAutoKey, hasChain: hasChain, chainBlock: chainBlock, appendChain: appendChain,
  appendSeg: appendSeg, appendTierEntry: appendTierEntry, dropChain: dropChain };
