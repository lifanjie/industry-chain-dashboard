#!/usr/bin/env node
"use strict";
/* =============================================================================
 * test/test_delegation.js — 事件委托层（`public/js/event_delegate.js`）的离线套件（P2 #9）
 *
 * 为什么必须单独测语义：把内联 `on*` 换成 `data-act` 的过程会**静默**改变交互 ——
 *   ① 内联属性是"冒泡路径上每个带处理函数的祖先都会执行"，只执行最近的一个就变了行为
 *      （实测场景：点浮层内容里的按钮，原先按钮处理 + 浮层 `closeModal` 都会跑 ⇒ 浮层关闭）；
 *   ② `onclick="fn()"` 与 `onclick="fn(event)"` 不是一回事（有函数第一个参数是布尔开关，
 *      多传一个 Event 就变真值）；
 *   ③ `return false` 在内联语义里既取消默认行为**也**停止冒泡。
 * 这套用例用**假 DOM**（不依赖浏览器/jsdom，零 npm 依赖）把这些语义钉死，并额外做一条
 * **静态可解析性**检查：页面上每个 `data-act="X"` 都必须能找到函数 `X` 的定义。
 *
 * 用法：node test/test_delegation.js
 * ==========================================================================*/
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const DIR = path.resolve(__dirname, "..");
const SRC = fs.readFileSync(path.join(DIR, "public", "js", "event_delegate.js"), "utf8");
const PAGES = ["public/storage_dashboard.html", "public/mobile.html", "public/auth.html", "public/news.html", "public/picks.html"];

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
};
const section = t => console.log("\n=== " + t + " ===");

/* ---------- 假 DOM（只实现委托层用到的那几个成员） ---------- */
function el(attrs, parent, id) {
  return {
    nodeType: 1, id: id || "", value: "", checked: false, parentElement: parent || null,
    style: { display: "" },
    _a: attrs || {},
    hasAttribute(n) { return Object.prototype.hasOwnProperty.call(this._a, n); },
    getAttribute(n) { return this.hasAttribute(n) ? this._a[n] : null; }
  };
}
const evOf = target => ({
  target: target, cancelBubble: false, defaultPrevented: false,
  preventDefault() { this.defaultPrevented = true; },
  stopPropagation() { this.cancelBubble = true; }
});

/* 载入委托层：捕获 console.warn（要断言"找不到函数"时的行为），并暴露 fire() 手动派发。 */
function load() {
  const calls = [], warns = [], listeners = {}, byId = {};
  const sandbox = {
    console: { warn: (...a) => warns.push(a.join(" ")) },
    document: {
      addEventListener: (t, fn) => { (listeners[t] = listeners[t] || []).push(fn); },
      getElementById: id => byId[id] || null
    },
    JSON: JSON, Array: Array, Object: Object
  };
  const win = {
    addUSItem: function () { calls.push(["addUSItem", [...arguments]]); },
    closeModal: function () { calls.push(["closeModal", [...arguments]]); },
    openModal: function () { calls.push(["openModal", [...arguments]]); },
    renderEv: function () { calls.push(["renderEv", [...arguments]]); },
    argProbe: function () { calls.push(["argProbe", [...arguments]]); },
    returnsFalse: function () { calls.push(["returnsFalse", [...arguments]]); return false; }
  };
  win.window = win;
  sandbox.window = win;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox);
  return {
    calls, warns, listeners, win, byId,
    delegate: win.EVDelegate,
    fire: (t, ev) => (listeners[t] || []).forEach(f => f(ev))
  };
}

/* ---------- 1. 基本派发：只有带 data-act 的元素才被接管 ---------- */
section("1. 派发与参数语义");
{
  const { calls, fire, delegate } = load();
  const mask = el({ "data-act": "closeModal", "data-arg": "[]" });
  fire("click", evOf(mask));
  chk("data-act + data-arg=[] ⇒ 以**零个参数**调用（不是把 event 顺手传进去）",
    calls.length === 1 && calls[0][0] === "closeModal" && calls[0][1].length === 0,
    JSON.stringify(calls));

  const plain = el({});                                   /* 没有 data-act：老内联属性照旧生效 */
  const before = calls.length;
  fire("click", evOf(plain));
  chk("没有 data-act 的元素：委托层完全不插手", calls.length === before);

  const noArg = el({ "data-act": "openModal" });          /* 缺 data-arg 等价空参数 */
  fire("click", evOf(noArg));
  chk("缺 data-arg 等价于空参数（翻译器永远显式写 data-arg，这里兜底）",
    calls[calls.length - 1][0] === "openModal" && calls[calls.length - 1][1].length === 0);
  chk("计数器记录了派发次数（没有 data-act 的那次不算）", delegate.stats.handled === 2, "handled=" + delegate.stats.handled);
}

/* ---------- 2. 整链执行（复刻冒泡语义）★ 本轮修掉的语义坑 ---------- */
section("2. 整链执行：内层先、外层后（不是「就近胜出」）");
{
  const { calls, fire } = load();
  const mask = el({ "data-act": "closeModal", "data-arg": "[&quot;@event&quot;]".replace(/&quot;/g, '"') });
  const btn = el({ "data-act": "openModal", "data-arg": '["picks"]' }, mask);
  const inner = el({}, btn);
  const ev = evOf(inner);
  fire("click", ev);
  chk("内层与外层**都**执行（与内联冒泡一致）", calls.length === 2, JSON.stringify(calls.map(c => c[0])));
  chk("顺序由内到外", calls[0][0] === "openModal" && calls[1][0] === "closeModal");
  chk("外层拿到的是同一个事件对象（@event 占位符）", calls[1][1][0] === ev);
}

/* ---------- 3. @stop 与 return false 的截断语义 ---------- */
section("3. 截断语义：@stop（=旧 stopPropagation）与 return false");
{
  const { calls, fire } = load();
  const mask = el({ "data-act": "closeModal", "data-arg": "[]" });
  const stop = el({ "data-act": "@stop" }, mask);
  const ev = evOf(stop);
  fire("click", ev);
  chk("@stop 截断整链：外层 closeModal 不再执行（复刻旧 stopPropagation 的效果）",
    calls.length === 0 && ev.cancelBubble === true, "calls=" + calls.length);

  const { calls: c2, fire: f2 } = load();
  const mask2 = el({ "data-act": "closeModal", "data-arg": "[]" });
  const innerBtn = el({ "data-act": "returnsFalse" }, mask2);
  const ev2 = evOf(innerBtn);
  f2("click", ev2);
  chk("处理函数 return false ⇒ 取消默认行为**且**停止冒泡（内联语义）",
    c2.length === 1 && ev2.defaultPrevented === true && c2[0][0] === "returnsFalse");
}

/* ---------- 4. 参数占位符 ---------- */
section("4. 参数占位符 @this / @event / @value / @checked");
{
  const { calls, fire } = load();
  const e = el({ "data-act": "argProbe", "data-arg": '["@this","@event","@value","@checked"]' });
  e.value = "v1"; e.checked = true;
  const ev = evOf(e);
  fire("change", ev);
  const a = calls[0][1];
  chk("@this 是触发元素本身", a[0] === e);
  chk("@event 是事件对象", a[1] === ev);
  chk("@value / @checked 取当前值（表单场景）", a[2] === "v1" && a[3] === true);
  chk("字面量原样传入（字符串/数字/布尔）", (() => {
    const f = load();
    const x = el({ "data-act": "argProbe", "data-arg": '["a",1,true]' });
    f.fire("click", evOf(x));
    const args = f.calls[0][1];
    return args[0] === "a" && args[1] === 1 && args[2] === true;
  })());
}

/* ---------- 4b. 内置动作 @open（旧写法 openModal('x');renderX() 的机械化收口） ---------- */
section("4b. 内置动作 @open / @stop");
{
  const { calls, fire, delegate } = load();
  const mask = el({ "data-act": "@open", "data-arg": '["evMask","renderEv"]' });
  const inner = el({}, mask);
  fire("click", evOf(inner));
  chk("@open：先 openModal(maskId)，再调用无参的第二个函数",
    calls.length === 2 && calls[0][0] === "openModal" && calls[0][1][0] === "evMask" &&
    calls[1][0] === "renderEv" && calls[1][1].length === 0, JSON.stringify(calls.map(c => c[0])));
  chk("@open 不影响内置计数器", delegate.stats.handled === 1);

  const only = load();
  only.fire("click", evOf(el({ "data-act": "@open", "data-arg": '["pkMask"]' })));
  chk("@open：只给一个参数时只开不渲染", only.calls.length === 1 && only.calls[0][0] === "openModal");

  const bad = load();
  let threw = false;
  try { bad.fire("click", evOf(el({ "data-act": "@open", "data-arg": '["xMask","不存在"]' }))); } catch (e) { threw = true; }
  chk("@open：第二个函数不存在时不抛（仅打开浮层）", !threw && bad.calls.length === 1);
}

/* ---------- 4c. @hideSelf / @seq / 跨元素槽位 ---------- */
section("4c. @hideSelf、@seq 与 @checkedOf/@valueOf 槽位");
{
  const t = load();
  const box = el({ "data-act": "@hideSelf" });
  t.fire("click", evOf(box));
  chk("@hideSelf：把自身 display 置 none（旧写法 this.style.display='none'）", box.style.display === "none");

  const parentBox = el({});
  const child = el({ "data-act": "@hideParent" }, parentBox);
  t.fire("click", evOf(child));
  chk("@hideParent：把父节点 display 置 none（旧写法 this.parentNode.style.display='none'）", parentBox.style.display === "none");

  /* @seq：先 closeModal()，再 openModal('pkMask')，最后 @stop 截断（外层不该再执行） */
  const outer = el({ "data-act": "closeModal", "data-arg": "[]" });
  const seqEl = el({ "data-act": "@seq", "data-arg": '[["closeModal",[]],["openModal",["pkMask"]],["@stop",[]]]' }, outer);
  const ev = evOf(seqEl);
  t.fire("click", ev);
  chk("@seq：按顺序执行每一步", t.calls.length === 2 && t.calls[0][0] === "closeModal" && t.calls[1][0] === "openModal" && t.calls[1][1][0] === "pkMask",
    JSON.stringify(t.calls));
  chk("@seq 里的 @stop 同时截断整链（外层 closeModal 不执行）", ev.cancelBubble === true && t.calls.filter(c => c[0] === "closeModal").length === 1);

  const p = load();
  p.byId.bjPerm = { checked: true };
  p.byId.nmIn = { value: "hello" };
  const form = el({ "data-act": "argProbe", "data-arg": '["@checked","@value","@checkedOf:bjPerm","@valueOf:nmIn"]' });
  form.checked = false; form.value = "mine";
  p.fire("change", evOf(form));
  const a = p.calls[0][1];
  chk("@checked / @value 取自身状态", a[0] === false && a[1] === "mine");
  chk("@checkedOf:<id> / @valueOf:<id> 取**另一个元素**的状态（setPerm 那类两开关联动）", a[2] === true && a[3] === "hello");
  chk("@el:<id> 传**元素本身**（closeModal(getElementById(…)) 那类）", (() => {
    const q = load();
    q.byId.mask = { id: "mask", tag: "div" };
    q.fire("click", evOf(el({ "data-act": "argProbe", "data-arg": '["@el:mask"]' })));
    return q.calls[0][1][0] === q.byId.mask;
  })());
  chk("@el:<id> 找不到时给 null（不抛）", (() => {
    const q = load();
    q.fire("click", evOf(el({ "data-act": "argProbe", "data-arg": '["@el:nope"]' })));
    return q.calls[0][1][0] === null;
  })());
  chk("@fn:<名字> 传**函数引用**（`loadNight(true, renderPicksModal)` 那类）", (() => {
    const q = load();
    q.fire("click", evOf(el({ "data-act": "argProbe", "data-arg": '[true,"@fn:closeModal"]' })));
    const a = q.calls[0][1];
    return a[0] === true && typeof a[1] === "function";
  })());
  chk("@fn: 未定义的名字给 undefined（不抛）", (() => {
    const q = load();
    q.fire("click", evOf(el({ "data-act": "argProbe", "data-arg": '["@fn:nope"]' })));
    return q.calls[0][1][0] === undefined;
  })());
  chk("内置动作 @hideById：按 id 关掉指定浮层（旧写法 getElementById('x').style.display='none'）", (() => {
    const q = load();
    q.byId.aAlert = { style: { display: "block" } };
    q.fire("click", evOf(el({ "data-act": "@hideById", "data-arg": '["aAlert"]' })));
    const q2 = load();
    let threw = false;
    try { q2.fire("click", evOf(el({ "data-act": "@hideById", "data-arg": '["nope"]' }))); } catch (e) { threw = true; }
    return q.byId.aAlert.style.display === "none" && !threw;
  })());
  chk("不存在的 id 不抛：@checkedOf 给 false、@valueOf 给 undefined", (() => {
    const q = load();
    q.fire("click", evOf(el({ "data-act": "argProbe", "data-arg": '["@checkedOf:nope","@valueOf:nope"]' })));
    const x = q.calls[0][1];
    return x[0] === false && x[1] === undefined;
  })());

  const m = load();
  m.fire("click", evOf(el({ "data-act": "@seq", "data-arg": '[["不存在",[]],["closeModal",[]]]' })));
  chk("@seq：某一步函数不存在时跳过该步、继续执行其余步（并计入 missing）",
    m.calls.length === 1 && m.calls[0][0] === "closeModal" && m.delegate.stats.missing === 1);

  /* 末尾 `return false` 的内联写法（`doLogoutM();return false`）等价于"执行 + @stop"：
   * 既 preventDefault 又停止冒泡 —— 变换器就是这么翻的。 */
  const rf = load();
  const rfOuter = el({ "data-act": "closeModal", "data-arg": "[]" });
  const rfEl = el({ "data-act": "@seq", "data-arg": '[["argProbe",[-1]],["@stop",[]]]' }, rfOuter);
  const rv = evOf(rfEl);
  rf.fire("click", rv);
  chk("`fn();return false` → @seq 末步 @stop：函数执行、默认行为取消、外层不执行",
    rf.calls.length === 1 && rf.calls[0][0] === "argProbe" && rf.calls[0][1][0] === -1 &&
    rv.defaultPrevented === true && rv.cancelBubble === true);
}

/* ---------- 4d. 键盘路径：data-key 闸门（`onkeydown="if(event.key==='Enter')F()"`） ---------- */
section("4d. 键盘路径 data-key（只认元素自己、且必须显式声明）");
{
  const t = load();
  const outer = el({ "data-act": "closeModal", "data-arg": "[]" });     /* 祖先浮层：键盘路径不该碰它 */
  const inp = el({ "data-act": "addUSItem", "data-arg": "[]", "data-key": "Enter" }, outer);
  const evEnter = evOf(inp); evEnter.key = "Enter";
  t.fire("keydown", evEnter);
  chk("data-key 命中 ⇒ 执行元素自己的动作", t.calls.length === 1 && t.calls[0][0] === "addUSItem", JSON.stringify(t.calls));
  chk("键盘路径**不沿祖先链**（整链执行是点击/change 的语义）", t.calls.filter(c => c[0] === "closeModal").length === 0);

  const evOther = evOf(inp); evOther.key = "a";
  const n = t.calls.length;
  t.fire("keydown", evOther);
  chk("data-key 不匹配 ⇒ 不执行（回车才触发，别的键不触发）", t.calls.length === n);

  const noKey = load();
  const bare = el({ "data-act": "closeModal", "data-arg": "[]" });
  const kev = evOf(bare); kev.key = "Enter";
  noKey.fire("keydown", kev);
  chk("没写 data-key 的元素：键盘事件完全不接管（不会把点击动作误触发）", noKey.calls.length === 0);

  const slot = load();
  const i2 = el({ "data-act": "argProbe", "data-arg": '["@event","@value"]', "data-key": "Enter" });
  i2.value = "300058";
  const e2 = evOf(i2); e2.key = "Enter";
  slot.fire("keydown", e2);
  const a = slot.calls[0][1];
  chk("键盘路径共用槽位解析（@event/@value 都到位）", a[0] === e2 && a[1] === "300058");
  chk("键盘派发计入 handled（浏览器里可用 EVDelegate.stats 核对搬干净了没）", slot.delegate.stats.handled === 1, "handled=" + slot.delegate.stats.handled);
}

/* ---------- 5. 容错：找不到函数、非法 data-arg ---------- */
section("5. 容错");
{
  const { calls, fire, warns, delegate } = load();
  const ghost = el({ "data-act": "notDefinedAnywhere" });
  let threw = false;
  try { fire("click", evOf(ghost)); } catch (e) { threw = true; }
  chk("找不到处理函数：不抛异常，计入 missing 并发 warn（页面里能看见）",
    !threw && delegate.stats.missing === 1 && warns.length === 1, warns[0]);

  const bad = el({ "data-act": "argProbe", "data-arg": "{不是 JSON" });
  let threw2 = false;
  try { fire("click", evOf(bad)); } catch (e) { threw2 = true; }
  chk("data-arg 非法 JSON：不抛，原样当字符串传入", !threw2 && calls[0][1][0] === "{不是 JSON");
}

/* ---------- 6. 与既有 document 监听并存（新老机制并存是迁移前提） ---------- */
section("6. 与既有 document 监听并存");
{
  const { listeners, fire, calls } = load();
  let legacy = 0;
  listeners.click.push(() => legacy++);                   /* 模拟页面原有的 document 级监听 */
  fire("click", evOf(el({ "data-act": "closeModal", "data-arg": "[]" })));
  chk("原有 document 监听照常执行（委托层不吞事件）", legacy === 1 && calls.length === 1);
  chk("委托层为 click/change/input 各注册了一个监听，键盘另注册 keydown（独立路径）",
    listeners.click.length === 2 && listeners.change.length === 1 && listeners.input.length === 1 && listeners.keydown.length === 1,
    Object.keys(listeners).map(k => k + ":" + listeners[k].length).join(" "));
}

/* ---------- 7. 静态可解析性：页面上每个 data-act 都要有同名函数 ---------- */
section("7. 静态可解析性（页面 data-act ↔ 前端函数定义）");
{
  /* 前端代码的统一检索源：三个页面 + public/js/*.js（与 test_dashboard 的做法一致） */
  let front = PAGES.map(p => fs.readFileSync(path.join(DIR, p), "utf8")).join("\n");
  const jsDir = path.join(DIR, "public", "js");
  fs.readdirSync(jsDir).filter(f => f.endsWith(".js")).forEach(f => { front += "\n" + fs.readFileSync(path.join(jsDir, f), "utf8"); });

  const acts = new Set();
  PAGES.forEach(p => {
    const html = fs.readFileSync(path.join(DIR, p), "utf8");
    for (const m of html.matchAll(/data-act="([^"]+)"/g)) acts.add(m[1]);
  });
  const BUILTIN = ["@stop", "@open", "@hideSelf", "@hideParent", "@hideById", "@seq"];
  const missing = [...acts].filter(a => {
    if (BUILTIN.indexOf(a) >= 0) return false;
    const re = new RegExp("(?:function\\s+" + a + "\\b|(?:var|let|const)\\s+" + a + "\\s*=|\\b" + a + "\\s*:\\s*function|window\\." + a + "\\s*=)");
    return !re.test(front);
  });
  const inlineLeft = PAGES.reduce((s, p) => s + (fs.readFileSync(path.join(DIR, p), "utf8").match(/\son[a-z]+\s*=\s*["']/g) || []).length, 0);
  chk("已搬的 " + acts.size + " 个 data-act 处理函数都能在前端源码里找到定义", missing.length === 0, missing.join(", "));
  chk("内联 on* 计数已下降（迁移进度可量）", inlineLeft < 207, "当前 " + inlineLeft + " 处（起点 207）");

  /* ★ data-arg 必须是**结构化**参数：委托层 `argsOf` 解析失败时会把整串当成**一个字符串参数**（静默错参，
   *   点了有反应但参数是垃圾）。实测踩过的写法是字面量单引号：`data-arg="['${code}']"` 在运行期是
   *   `['600000']` —— JSON.parse 失败 ⇒ 处理函数收到字面量 "['600000']"（19 处：点股票名打开空图表、
   *   筛选芯片失效、自选增删传错代码…）。
   *   合法写法是 `data-arg="[&quot;…&quot;]"` 或 JS 拼接 `data-arg="[&quot;' + code + '&quot;]"`（单引号紧邻 `+`）。
   *   判据：属性值里出现 `['`、`']`、`','` 即命中（合法的两种写法都不会产生这三个串）。 */
  const frontFiles = PAGES.map(p => path.join(DIR, p))
    .concat(fs.readdirSync(jsDir).filter(f => f.endsWith(".js")).map(f => path.join(jsDir, f)));
  const badArg = [];
  frontFiles.forEach(p => {
    for (const m of fs.readFileSync(p, "utf8").matchAll(/data-arg="([^"]*)"/g)) {
      if (/\['|'\]|','/.test(m[1])) badArg.push(path.relative(DIR, p) + " :: " + m[1].slice(0, 60));
    }
  });
  chk("data-arg 一律是 JSON 数组（无运行期退化成原始字符串的字面量写法）", badArg.length === 0,
    badArg.length ? badArg.length + " 处，例如 " + badArg[0] : "全部结构化");

  /* ★ 前端脚本里**用 JS 拼出来的** `data-act` 也要有对应函数：内联时代"属性名字拼错"是运行时静默
   * （点了没反应 + 控制台一行 warn），迁移后同类风险变成"data-act 名字拼错" —— 而上面那条只查页面标记，
   * 会漏掉九成（多数 handler 写在 JS 拼的 HTML 字符串里）。这里把检查面扩到**全部前端源码**，
   * 只静态放过动态取值（含 `${}` 或 `+` 拼接的名字 —— 运行期才知道）。 */
  const allActs = new Map();                       /* act → 首次出现的文件（报错时给出处） */
  frontFiles.forEach(p => {
    for (const m of fs.readFileSync(p, "utf8").matchAll(/data-act="([^"]*)"/g)) {
      const a = m[1];
      if (!a || /[$+]/.test(a)) continue;
      if (!allActs.has(a)) allActs.set(a, path.relative(DIR, p));
    }
  });
  const missingJs = [...allActs.keys()].filter(a => {
    if (BUILTIN.indexOf(a) >= 0) return false;
    return !new RegExp("(?:function\\s+" + a + "\\b|(?:var|let|const)\\s+" + a + "\\s*=|\\b" + a + "\\s*:\\s*function|window\\." + a + "\\s*=)").test(front);
  });
  chk("JS 拼出的 data-act 也都有定义（" + allActs.size + " 个名字，含 JS 拼 HTML 的）", missingJs.length === 0,
    missingJs.map(a => a + "@" + allActs.get(a)).join(", "));

  /* ★ 页面里有 data-act，就**必须**加载委托层 —— 否则那些按钮点了完全没反应（CSP 已禁内联 on*）。
   * 上面两条只查"函数定义在不在"，看不见"委托层有没有进页面"这个真空隙：实测踩过 ——
   * auth.html 的标签页与按钮全搬成了 data-act，但页面只引了 auth_app.js，
   * event_delegate.js 没跟着进页面 ⇒ 静态全绿、登录页交互全死（只有按 Enter 侥幸能用）。 */
  const DELEGATE = "event_delegate.js";
  PAGES.forEach(p => {
    const src = fs.readFileSync(path.join(DIR, p), "utf8");
    if (!/data-act="/.test(src)) return;
    const loads = new RegExp("<script[^>]*src=[\"'][^\"']*" + DELEGATE.replace(/\./g, "\\.") + "[\"']").test(src);
    chk("页面 " + p + " 用了 data-act ⇒ 必须加载 " + DELEGATE, loads,
      loads ? "已加载" : "缺 <script src=\"" + DELEGATE + "\">（按钮会全部失效）");
  });
  /* §七百一十九：浅色主题下 #dbe4ee 是近白色，写在 `color:` 上就是白字白底（实测 1.13–1.28:1）。
   * 只查声明、剥掉注释；token 定义（--num/--soft）不算违例。 */
  chk("浅色主题：样式表不把近白 #dbe4ee 写死为正文色", !/color\s*:\s*#dbe4ee/i.test([path.join(DIR, "public", "css", "dashboard.css"), path.join(DIR, "public", "css", "mobile.css")].map(f => fs.readFileSync(f, "utf8").replace(/\/\*[\s\S]*?\*\//g, "")).join("")));
}

/* ★ 2026-10-02：推送弹窗三个按钮的接线契约已单独成文件 `test/test_push_ui.js`
   （原因见那份抬头；本文件是长度棘轮热点，只许拆分）。 */
/* ---------- 汇总 ---------- */
console.log("\n" + "=".repeat(56));
console.log(fail ? "✗ 失败 " + fail + " 项 / 通过 " + pass + " 项" : "✓ 全部通过（" + pass + " 项）");
if (fail) { console.log("失败项：\n  - " + failures.join("\n  - ")); process.exit(1); }
