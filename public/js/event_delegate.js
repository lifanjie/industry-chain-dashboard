/* =============================================================================
 * event_delegate.js — 内联 on* 的委托层（工程优化 P2 #9）
 *
 * 为什么需要它：三个页面原先有 **207 处内联事件属性**（`onclick="closeModal()"` 之类）。
 * 它们与"把 CSP 从 Report-Only 收紧为强制"直接冲突 —— `script-src` 一旦去掉 `unsafe-inline`，
 * 内联属性会**全部失效**（而且失败是静默的：点了没反应）。所以先有委托层，再一处一处搬。
 *
 * 翻译约定（由 `tools/inline_events_to_delegation.js` 机械执行，逐字保参数语义）：
 *   onclick="closeModal()"           →  data-act="closeModal" data-arg="[]"
 *   onclick="openModal('picks')"     →  data-act="openModal"  data-arg="[&quot;picks&quot;]"
 *   onclick="chartTab(this, 'cyq')"  →  data-act="chartTab"   data-arg="[&quot;@this&quot;,&quot;cyq&quot;]"
 * 参数占位符：`@this`（触发元素）/ `@event`（事件对象）/ `@value` / `@checked`。
 * **没有 `data-arg` 就等于空参数** —— 内联语义里 `fn()` 与 `fn(event)` 是两回事，
 * 不能让"顺手把 event 传进去"改掉某个布尔开关参数的取值。
 *
 * 匹配规则（★ 保真关键）：从 `event.target` 向上收集**所有**带 `[data-act]` 的祖先，
 *   **由内到外依次执行** —— 这才是内联事件的真实语义（内联属性挂在谁身上谁就被冒泡触发，
 *   一次点击可以触发内层按钮 + 外层浮层两个处理函数）。
 *   ⚠ 早期版本写成"只执行最近的 `data-act`（就近胜出）"，那会**静默改变交互**：
 *     原先"点浮层内容里的按钮 → 按钮处理 + 浮层 `closeModal` 也执行（于是浮层关闭）"，
 *     就近胜出会让浮层不再关闭。所以这里必须整链执行。
 *   停止条件与内联语义一致：`data-act="@stop"`（等价旧的 `onclick="stopPropagation(event)"`）
 *   或处理函数**返回 false**（内联 `return false` 既取消默认行为也停止冒泡）。
 *
 * 迁移顺序（别跳）：
 *   ① 本文件与委托属性同时上线，**新老机制并存**；
 *   ② 按"被内联调用次数"从多到少逐个函数搬，每搬一个跑 test_dashboard（DOM id/重复定义/脚本语法）；
 *   ③ 内联属性计数归零 + 内联 `<script>` 全部外链之后，才把 CSP 改成强制。
 *
 * 计数器：`window.EVDelegate.stats`（handled / missing / byAct）便于在浏览器里核对"搬干净了没"。
 * ==========================================================================*/
(function () {
  "use strict";
  if (window.EVDelegate) return;                       /* 重复引入（页面 + 拆分文件）时只装一次 */

  var EVENTS = ["click", "change", "input"];
  /* 键盘是**另一条路径**（`runKey`）：必须显式 `data-key="Enter"` 才生效，且只执行元素自己的动作、不沿祖先链。
   * 旧写法 `onkeydown="if(event.key==='Enter')posAdd()"` 也只挂在元素自己身上 ——
   * 若沿用整链，在输入框里敲回车会把祖先浮层的 `@hideSelf`/`closeModal` 一起触发（那是"点击"的语义）。 */
  var KEYS = ["keydown"];
  var stats = { handled: 0, missing: 0, byAct: {} };

  /* 内置动作：不依赖页面函数（但可以调用页面函数）。
   *   `@stop`     —— 旧的 `onclick="event.stopPropagation()"`（整链在它这里截断）
   *   `@hideSelf` —— 旧的 `onclick="this.style.display='none'"`（关掉自己）
   *   `@open`     —— 旧的两语句惯用法 `openModal('xMask');renderXModal()`：args = [maskId, 可选收尾函数名]
   *   `@seq`      —— 通用顺序动作：args = [[函数名,[槽位…]], …]，逐条执行（`@stop` 也可作为其中一步）
   * 后两个是为了让**转换器能整体搬走**多语句内联，而不是逐处去业务 JS 里提取具名函数。 */
  var BUILTIN = {
    "@stop": function (ev) { ev.stopPropagation(); ev.preventDefault(); },
    "@hideSelf": function (ev, el) { el.style.display = "none"; },
    "@hideParent": function (ev, el) { if (el.parentElement) el.parentElement.style.display = "none"; },
    /* `@hideById`：旧写法 `document.getElementById('aAlert').style.display='none'`（按 id 关掉某个浮层）。 */
    "@hideById": function (ev, el, a) {
      var n = a && a[0] ? document.getElementById(a[0]) : null;
      if (n) n.style.display = "none";
    },
    "@open": function (ev, el, a) {
      if (typeof window.openModal === "function") window.openModal(a[0]);
      var after = a[1] ? window[a[1]] : null;
      if (typeof after === "function") after();
    },
    "@seq": function (ev, el, a) {
      (a || []).forEach(function (step) {
        if (!step || !step[0]) return;
        var name = step[0];
        var args = resolve(step[1] || [], el, ev);
        var f = BUILTIN[name] || window[name];
        if (typeof f !== "function") { stats.missing++; console.warn("[delegate] @seq 找不到 " + name); return; }
        if (BUILTIN[name]) f.call(el, ev, el, args); else f.apply(el, args);
      });
    }
  };

  /* 从 target 向上收集**整条链**上带 data-act 的元素（由内到外）。 */
  function chainOf(el) {
    var chain = [];
    while (el && el.nodeType === 1) {
      if (el.hasAttribute && el.hasAttribute("data-act")) chain.push(el);
      el = el.parentElement || el.parentNode;
    }
    return chain;
  }

  /* 兼容旧调用（外部可能用 EVDelegate.nearest）；就近胜出的语义已被整链取代。 */
  function nearest(el) { var c = chainOf(el); return c.length ? c[0] : null; }

  /* 槽位解析：`@this`/`@event`/`@value`/`@checked` + 跨元素 `@checkedOf:<id>`/`@valueOf:<id>`。
   * ⚠ **不做 eval** —— `new Function` 在收紧后的 CSP 下是禁止的，而且它会把这层变成任意代码入口。 */
  function resolve(list, el, ev) {
    return (list || []).map(function (a) {
      if (typeof a !== "string") return a;
      if (a === "@this") return el;
      if (a === "@event") return ev;
      if (a === "@value") return el.value;
      if (a === "@checked") return !!el.checked;
      var m = a.match(/^@(valueOf|checkedOf|el):([\w-]+)$/);
      if (m) {
        var n = document.getElementById(m[2]);
        if (m[1] === "el") return n;                       /* 直接要元素本身（closeModal(getElementById(…)) 那类） */
        return m[1] === "valueOf" ? (n ? n.value : undefined) : !!(n && n.checked);
      }
      /* `@fn:<名字>`：参数本来就是"函数引用"（`loadNight(true, renderPicksModal)`）——
       * 显式标注而不是自动猜，避免把普通变量误当函数。 */
      var fm = a.match(/^@fn:([A-Za-z_$][\w$]*)$/);
      if (fm) return window[fm[1]];
      return a;
    });
  }

  function argsOf(el, ev) {
    var raw = el.getAttribute("data-arg");
    if (raw == null || raw === "") return [];
    var list;
    try { list = JSON.parse(raw); } catch (e) { list = [raw]; }
    /* 用 Array.isArray 而不是 `instanceof Array`：后者跨 realm（iframe/测试沙箱）会判假，
     * 于是把 `["x"]` 再包一层变成 `[["x"]]` —— 参数就悄悄传错了。 */
    if (!Array.isArray(list)) list = [list];
    return resolve(list, el, ev);
  }

  function run(ev) {
    var chain = chainOf(ev.target);
    if (!chain.length) return;                         /* 没有 data-act：老内联属性照旧生效 */
    for (var i = 0; i < chain.length; i++) {
      var el = chain[i];
      var act = el.getAttribute("data-act");
      var fn = BUILTIN[act] || window[act];
      if (typeof fn !== "function") {
        stats.missing++;
        console.warn("[delegate] data-act=\"" + act + "\" 找不到处理函数（元素：", el, "）");
        continue;
      }
      stats.handled++;
      stats.byAct[act] = (stats.byAct[act] || 0) + 1;
      var isBuiltin = !!BUILTIN[act];
      /* 内置动作拿 (事件, 元素, 参数表)；页面函数严格按 `data-arg` 传参。
       * ⚠ 早期版本对内置动作也走 argsOf，而 `@stop` 的转换结果本来就不带 data-arg
       * ⇒ 收到 undefined 直接抛异常（被 test_delegation 抓到）。 */
      var a = argsOf(el, ev);
      var ret = isBuiltin ? fn.call(el, ev, el, a) : fn.apply(el, a);
      if (ret === false) ev.preventDefault();
      if (ret === false || ev.cancelBubble) break;     /* cancelBubble 由 stopPropagation() 置起 */
    }
  }
  /* 内联属性语义补充说明：`return false` ⇒ 取消默认行为**并**停止冒泡（上面已实现）。 */

  /* 键盘派发：只认**元素自己**的 `data-act`，且 `data-key` 必须与 `event.key` 完全相等。
   * 槽位（`@value`/`@this`/…）与点击路径共用 `resolve()`，所以位置参数写法一致。 */
  function runKey(ev) {
    var el = ev.target;
    if (!el || el.nodeType !== 1 || typeof el.hasAttribute !== "function") return;
    if (!el.hasAttribute("data-act")) return;
    var key = el.getAttribute("data-key");
    if (!key || ev.key !== key) return;                /* 没写 data-key：键盘路径完全不接管 */
    var act = el.getAttribute("data-act");
    var fn = BUILTIN[act] || window[act];
    if (typeof fn !== "function") {
      stats.missing++;
      console.warn("[delegate] data-act=\"" + act + "\" 找不到处理函数（keydown）");
      return;
    }
    stats.handled++;
    stats.byAct[act] = (stats.byAct[act] || 0) + 1;
    var a = argsOf(el, ev);
    var ret = BUILTIN[act] ? fn.call(el, ev, el, a) : fn.apply(el, a);
    if (ret === false) ev.preventDefault();
  }

  EVENTS.forEach(function (t) { document.addEventListener(t, run, false); });   /* 冒泡阶段：就近胜出 */
  KEYS.forEach(function (t) { document.addEventListener(t, runKey, false); });
  window.EVDelegate = { stats: stats, nearest: nearest, argsOf: argsOf, builtin: BUILTIN };
})();
