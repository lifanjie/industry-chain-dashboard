# AGENTS.md — 产业链每日监控看板（给 AI 助手的工作区约定）

> 这份文件由 DSH 自动加载进每一轮上下文。目的只有一个：**别把时间花在噪音文件上**。
> 工作树（**不含** `.git` / `node_modules`）实测 **779** 个文件 / **160** MB，其中 **96**% 的体积落在
> `data/`+`archive/`+`backups/`+`dist/`+`history_quarantine/`；真正的源码/配置/测试/文档只有 **6** MB。
> ⚠ 这组数**每天都在变**（`data/` 逐日追加、停车区随归档增删）⇒ **唯一实现是 `node scripts/ws_size.js`**，
> 正文只引用它的输出；门禁按**带宽**盯着"量级跑偏或口径被悄悄换掉"（带宽写在 `scripts/constraints.js`
> 的 `ws-size` / `ws-code-mb` 两条 claim 的 `tol` 里 —— 别再往这一页抄一份数字），不抓每天的正常增长。改造前 P0 那份**按文件名分类**的快照（269 文件 / 45.8MB / 非源码 85%）在
> `docs/AI改码效率核查.md` §3.1 —— 那是**历史**，别再拿它当现状。
> ⚠ **工程化改造已完成（分层目录）**：方案见 `docs/工程化改造方案.md`，逐文件分类见 `docs/仓库清单.md`，
>   **结构评估与后续优化**见 `docs/工程结构评估与优化方案.md`，量化基线见 `node scripts/structure_audit.js --write`。
>   P0–P7 已完成：原料 → `archive/research/`、开发期输出 → `archive/dev-out/`、
>   **开发期一次性脚本 → `archive/dev-scripts/`（79 → 留 15，见其 `INDEX.md` 旧路径对照表）**、
>   测试 → `test/`、研发工具 → `tools/`、CLI → `scripts/`、文档 → `docs/`、部署面 → `deploy/`、产物 → `dist/`、
>   **前端 → `public/`（脚本在 `public/js/`、图标在 `public/icons/`）**、数据 → `data/`、源码 → `src/{core,fetch,server,shared}`。
>   **根目录 297 → 11 个文件**（只剩入口 `server.js`、两个根常量与工程配置）。
>   P1 优化（评估方案第一批）已完成：**反向依赖 6 → 0、循环依赖 2 → 0、根目录 14 → 11、
>   `tools/dev` 79 → 15**，并补 `.editorconfig` / `.nvmrc` / `deploy/ci.sh` 与 `npm run audit|check`。
>   P2 进行中：**内联 `on*` 207 → 0**（页面标记与合并源口径都是 0）、内联 `<script>` 0（3568 行外链化）、
>   **页面 `<style>` 0（656 行外链成 `public/css/*.css`，URL 仍扁平）**、
>   **CSP 已从 Report-Only 收紧为强制**（`script-src` 去掉 `unsafe-inline`/`unsafe-eval`）；
>   `picks_core.js` 6676 → **372** 行（拆出 **22** 个模块，**只剩装配根**：requires + init 接线 + 导出表 + 入口 dispatch；
>   每一步都用"冻结输入 + 逐字节一致"验过，第 8–21 步产物**同一哈希** `ea158fb5cac50408`）。
>   ⚠ 改完先跑 **`npm run check`**（一键全绿门）；动选股链再加 `node test/test_picks.js --fast`。
> 修改任何东西之前先读这一页，能省掉一半的探索轮次。

## 0. 工程化改造（动目录结构前必读）

- 方案/阶段计划/地雷图：`docs/工程化改造方案.md`；**当前逐文件分类**：`docs/仓库清单.md`（机器生成，勿手改）。
- **结构评估与后续优化**：`docs/工程结构评估与优化方案.md`（评分 + 三批方案 + "不建议做"清单）；
  量化基线：`node scripts/structure_audit.js --write` → `docs/结构体检报告.md`（分层反向依赖/环/覆盖/卫生，**改造前后都跑它对照**）。
- **P1–P3 验收清单**：`docs/工程优化验收清单.md`（16 项：结构基线 / 拆分与前端 / 机器门，每项都写明判据命令与实测值）；
  跑法 **`npm run acceptance`**（= `node scripts/acceptance.js`，**1 秒**）。⚠ 2026-09-26 起它**已在 `npm run check` 里**
  —— 原先它在 `archive/dev-scripts/_acceptance_check.js`（archive 的约定是"不再维护"）⇒
  **唯一守卫结构不变量的脚本靠人记得跑**，这是本轮补掉的缺口。它管的结构不变量（根目录文件数、`tools/dev` 规模、
  测试覆盖、roadmap 归档、CLI 清单、清理脚本）与 `check` 的"代码层不退化"互补。
- `node scripts/repo_inventory.js` —— 重新分类并刷新清单；新增文件必须能在清单里说得清去向。
- `node scripts/organize.js --phase=N` —— 看搬迁计划（默认 dry-run）；`--apply` 执行；`--rollback` 按日志搬回。
  搬迁器会**自动改写被搬文件自己**的 `require("./x")` 与 `__dirname`（下沉几层补几层），并带**引用守卫**：
  名字被任何代码文件**消费**就不搬（只被写入的输出/日志才允许搬）。
  但它改不了**别人对它的引用**（`path.join(DIR, "x.js")`、`execFileSync(..., ["x.js"])`、文档里的命令）——
  那些按 `--apply` 末尾打印的"引用点清单"逐条同步（P2 的做法见 `tools/dev/_p2_fix_refs.js`）。
- `node scripts/check_requires.js` —— 全仓静态 `require("./…")` 路径完整性（**处数以脚本输出为准**，当前 195 个文件 / 329 处；
  `archive/` 有意排除在外 —— 那里面是历史脚本，不再随重构维护）：每搬一步都要跑。
- **拆大文件的验证链（P2，改 `picks_core.js` 前必读）**：`docs/P2_拆分与逐字节验证.md`。三条固定动作：
  ① 用 **`DSH_DATA_DIR`** 指向**冻结的数据副本**再跑 `--reexport`（产物依赖 `data/` 里逐日增长的存档，
     不冻结就会比出"与拆分无关"的假差异）；② 判据是
     **`node tools/byte_diff.js <基线> <现值> --mask-time`** 打印`✓ 归一化后逐字节一致`
     （产物带生成时间戳，sha256 直接比永远不等）；③ 切哪里用 `node tools/picks_split_plan.js --group=a,b,c` 量
     （"还欠哪些顶层函数"= 拆分真实成本），搬代码用 `node tools/cut_block.js --expect=<符号>`（行号漂了会拒绝执行）。
     ⚠ **`③b 引用的外部模块函数`那一行必须逐条落到新模块的 require/注入里**：② 只认"**当前**在 `picks_core`
     里的顶层声明"，早前几步已拆出去、在 `picks_core` 里只剩别名（`const round = Stats.round`）的名字
     它看不见 —— P2 第 7 步就因此漏了 `round`：静态全绿、`--check` 也过，要等真数据跑到那一行才
     ReferenceError。现在 ③b 会点名（`round（← Stats）`），并且 `test/test_dashboard.js` 8p.9 有一条
     **常驻守卫**（拿 picks_core 的别名清单当靶子扫全部拆分模块，靶子 <10 个即判失败 ⇒ 守卫不会空转）。
  拆出来的模块**不要 `require` 回 `picks_core`**（会成环且静默拿到半成品 exports）：用 `init(CFG)` 注入 + 同名别名，
  调用点与导出名都不用改（注入最多的是 `picks_plans`：12 项；`picks_factors` 是 `{CFG, panelDays, hasOHLC}`）。
- **规矩由机器守（P3）**：`npm run lint` = `scripts/lint.js`，**六条规则** ——
  ① `check_data_paths`（**数据只能走 `DATA`/数据根**：不许 `path.join(ROOT, "<数据文件>")`、不许死导入 `ROOT`；
     它上线当天就抓出 `SNAPSHOT_DIR || ROOT` 与健康面板读 `ROOT` 两个真缺陷）；
  ② 文件长度**棘轮**（基线 `scripts/lint_baseline.json`，超过基线一行即失败；拆分后跑 `npm run lint:baseline` 收紧）；
  ③ 层依赖门禁（= `node scripts/structure_audit.js --check`：反向依赖/环/根目录残留/**测试未覆盖的 src 模块** ⇒ 退出码 1）；
  ④ npm scripts 里引用的 `*.js` 必须存在；
  ⑤ **内联门禁**（CSP 前置）：内联 `<script>` 块必须为 **0**（硬门禁），内联 `on*` 走**棘轮**
     （合并源口径 = 页面 + 前端脚本，含 JS 里拼 HTML 的 handler —— 只数页面标记会**漏掉九成**：
     起点实测页面标记 7 处、合并源 **100** 处；**现已双双为 0**）。
     ⚠ 两个坑都修过：① 数之前必须**逐文件剥注释**（`event_delegate.js` 文档注释里的 `onclick="…"` 示例
     会被数成真属性；拼成一大段再剥，某个文件以引号奇偶不平衡收尾会把状态机带进下一个文件 ⇒ 合并报 3、真实 0）；
     ② 基线键必须是**页面路径**（早期写成 desktop/mobile/auth，与检查侧对不上 ⇒ 棘轮从没生效过）。
     基线在 `lint_baseline.json` 的 `inlineOn`（页面口径）+ `inlineOnMerged`（合并源口径）。
  ⑥ **AI 工程化约束门**（= `node scripts/constraints.js --check`，基线 `scripts/constraints_baseline.json`）——
     上面五条管"**代码写成什么样**"，这一条管"**AI 最容易绕过的四类静默漂移**"：
     ⓐ **文档数字**：`AGENTS.md` 是被注入每轮上下文的说明书，里面的可核数字必须等于实测
       （上线当天它就抓到两处：写着"68 个运行模块"而真实 70、"149 文件/204 处"而真实 170/289
       —— **AI 会照着假数字做判断**）；**句子被删掉也算违例**，不许"删句子过门"。
     ⓑ **门禁只许变强**：`scripts.check` / `test:all` 的命令集合、lint 规则数、每个测试文件的**断言站点数**（`chk(` 计数）
       全部入棘轮 —— 专防"测试红了就删断言、棘轮红了抬基线、门禁烦了从 check 里摘掉"。
     ⓒ **壳缓存指纹**：`sw.js` 的 SHELL 文件内容变了，`CACHE` 就必须升版本（**比对内容指纹**，
       比"版本号 ≥ 基线"结实：忘记 bump 与 bump 了没改文件在版本号上完全一样）；
       内容变了却没升 ⇒ 违例，且 `--update` 会**拒绝**记录 —— **这条路不能用来绕过规则**。
     ⓓ **CI 一致性**：`npm run check` 跑的每个套件都必须在 `deploy/ci.sh` 里也跑（漏登记 = 本机绿、CI 假绿；
       上线当天就抓到 `test_sectors_verify.js` 漏登记）。
     ⚠ SHELL 里的 `./m` 是**服务端路由别名**（`server.js` 里 `/m` → `/mobile.html`），静态解析不到属正常、已入基线；
     新增解析不到的条目会报错（防止真正拼错的路径被当成 note 忽略）。
     ⓔ **文档清单**：`docs/deploy.md` 的「部署文件清单」**每一行都要能解析到真实文件**
       （扁平 URL 名走 `static_paths.resolveStatic`，与 server.js/打包器同一份真相源）。P1–P7 把文件全搬进
       `src/*`/`public/*`/`data/` 之后，"文档列着、文件早改名/搬走"不会让任何测试变红，只会让照文档部署的人撞墙。
     ⓕ **deploy.md 的可核数字**（与 AGENTS.md 同一套 claim 机制）：`presets` 的 32 套/1106 条/929 只、
       `futures_data` 的 8 分组/45 品种/190 条联动、`engines.node` 下限 —— ⚠ 加这条 claim 时**当场抓到一处真漂移**：
       文档写着"7 分组 / 37 个默认品种 / 179 条"，实测 **8 / 45 / 190**（期货扩到三族后没人回来改部署文档）。
     ⓖ **环路方案的可核数字**（2026-09-27 用户点名追加）：`docs/LoopEngineering方案.md` 里的
       **结构性数字**也进了同一套 claim —— `loop-rules`（"16 条"规则）· `loop-phases`（R10 的"8 个"phase）·
       `loop-chain-steps`（"13 步"收盘链）· `loop-ledger-cap`（台账"200 轮"上限）· `loop-recent-days`（R6"默认 7"）。
       ⚠ 加这套 claim 的**当天就抓到一处真漂移**：那份文档写着 `test_loop_safety（71 项）` 而 `assert_counts`
       基线记的是 **73**。行数这类"每改必变"的数字**不进** claim（盯行数的是 ② 的长度棘轮）。
     改 `sw.js` 的 CACHE 或 SHELL 后跑 **`npm run constraints:update`** 同步基线（拒绝绕过那条除外）。
  ⑦ **运行期断言数棘轮**（= `node scripts/assert_counts.js`；**不进 lint，只进 `npm run check`**）——
     ⑥ 的"断言站点棘轮"数的是**源码里的 `chk(` 次数**，拦不住 `if (false) chk(...)` / 提前 `return` /
     `try{}catch{}` 吞掉整节这类**运行期空转**。实测这条盲区是真的：把一条断言改成 `false && chk(...)` ⇒
     静态计数 **222 → 222 不变**、⑥ 判**通过**；本脚本把 9 个套件**真跑一遍**并解析它们自己打印的项数 ⇒ **196 < 197 抓到**。
     ⚠ 代价实测 **+12.7s**（`npm run check` 15.5s → **28.1s**，等于套件跑两遍）；基线 `scripts/assert_counts.json`，
     `--update` **拒绝记低**。假阳性已实测排除：数据缺失时套件是**直接崩**（exit 1）而不是"少跑几项"。
  `npm run check` 末位就是它（`lint` 已含 ③⑥；⑦ 在 `check` 里单独跑；报告仍看 `npm run audit` → `docs/结构体检报告.md`）。
- **前端内联事件 → 事件委托（P2 #9；**已清零 207 → 0**，见下）**：
  `public/js/event_delegate.js` 是委托层（document 级 `click/change/input/keydown`，按 `data-act` + `data-arg` 派发）。
  **CSP 已于 2026-09-25 从 Report-Only 收紧为强制**（`server.js` 的 `Content-Security-Policy`，`script-src` 无
  `unsafe-inline`/`unsafe-eval`）—— 前提是内联 `<script>` 与内联 `on*` 双双为 0，由 `npm run lint` ⑤ 与
  `test/test_delegation.js` 静态门把守；回退只需把头名加回 `-Report-Only`。
  - 转换用 `node tools/inline_events_to_delegation.js`（默认 dry-run，`--only=<动作/函数>` 分批，`--apply` 落盘；
    `--list-manual` 先看"需人工"的**模式频次**，`--probe='<属性体>'`（键盘写 `keydown:if(event.key===…)`）
    单独跑一条看"判定 + 参数切分 + 翻译"）。扫描面 = 三个页面 + `public/js/*.js`
    （内联 `on*` 大多写在 JS 拼 HTML 的字符串里：只扫页面会漏掉九成）。
    转换器会**延用原属性引号**、**跳过注释里的 `on*=`**；拼接参数（`\'' + key + '\'`）原样保留拼接、渲染时才求值。
  - **内置动作**（零参数不写 `data-arg`）：`@stop`（截断整链）· `@hideSelf`（`this.style.display='none'`）·
    `@hideParent`（`this.parentNode.style.display='none'`）· `@hideById`（`getElementById('x').style.display='none'`）·
    `@open`（`openModal(x);renderY()`）· `@seq`（通用顺序动作 `[[函数名,[槽位…]],…]`，末步可写 `["@stop",[]]` 表达旧的 `;return false`）。
  - **槽位**（委托层 `resolve()` 解析，**绝不做 eval**）：`@this` `@event` `@value` `@checked` `@checkedOf:<id>` `@valueOf:<id>`
    `@el:<id>`（元素本身）`@fn:<名字>`（函数引用）；模板字面量参数（`${i}` / `'${x.c}'`）**原样写进 `data-arg`**，由模板插值后成为字面量。
  - **键盘是另一条路径**：`onkeydown="if(event.key==='Enter')F()"` → `data-act="F" data-key="Enter"`。
    链接 `click` 的**整链**语义，键盘只跑**元素自己**的动作（否则输入框里敲回车会把祖先浮层的 `@hideSelf` 一起触发）、
    且**没写 `data-key` 就完全不接管**。
  - ⚠ **`data-arg` 必须是 JSON 数组**：写成字面量单引号（`data-arg="['600000']"`）在运行期是 `['600000']`，
    `JSON.parse` 失败 ⇒ 委托层把整串当成**一个字符串参数**（静默错参：点股票名打开空图表、筛选芯片失效；
    实测 19 处）。合法写法是 `data-arg="[&quot;…&quot;]"` 或 JS 拼接 `data-arg="[&quot;' + code + '&quot;]"`。
    两道机器门：`test/test_delegation.js` 静态扫（禁 `['`/`']`/`','`）+ `test_render_diff.js` 第 7 节真读 DOM 属性。
  - **语义红线（`test/test_delegation.js` 已钉死）**：从 target 向上**整链执行（内→外）**，不是就近胜出；
    `@stop` 或处理函数 `return false` 才截断；`fn()` 与 `fn(event)` 是两回事 ⇒ 永远显式写 `data-arg`。
  - 新增前端脚本要**四处登记**：`node tools/frontend_register.js --add=<x>.js --after=<锚点> --apply`
    （页面 `<script src>` / `sw.js` SHELL / `server.js` STATIC_ALLOW / `pack_deploy` FRONTEND），再用 `--check` 复核。
    ⚠ **改了 `server.js` 的 `STATIC_ALLOW` 之后，运行中的服务进程不会自动生效** —— 新文件的 URL 会 401，
    浏览器套件（`test_render_diff.js` / `test_dashboard.js --server` / `test_cyq.js --browser`）会报
    `X is not defined`。要跑它们**必须先重启服务进程**，别把它当成代码 bug 去"修"。
  - ⚠ **登录页的资源还多第五处登记：`src/server/auth_core.js` 的 `PUBLIC`**（鉴权守卫跑在静态服务**之前**）。
    漏了就是 401 JSON：页面打得开、样式与脚本全被拦 ⇒ "点登录/注册毫无反应"，
    而且只在**没有 Service Worker 缓存**的新访客身上出现（老访客本地有缓存、看着正常）。
    2026-09-26 实测踩过（`auth.css` / `auth_app.js` 都没登记，`test_render_diff` 的登录页 CSS 断言一直靠缓存假绿）。
    判据：匿名 `curl -I /auth.css` 须 200；`test/test_auth.js` 第 13 节按 `auth.html` 实际引用逐条核对。
  - ⚠ **页面里出现 `data-act` 就必须加载 `event_delegate.js`**（CSP 已禁内联 `on*`，委托层不在 = 按钮全死）。
    `test/test_delegation.js` 有通用门禁（三页各一条）；同一轮 `auth.html` 正是漏了它 —— 静态函数定义全在、交互全废。
  - ⚠ **口令规则只有一份前端实现：`public/js/pw_policy.js`**（登录页 / 注册页 / 看板改密共用；
    `auth_app.js`、`dashboard_app.js` 里**不许**再出现第二份 `COMMON_PASS`/`weakReason`，
    `test_dashboard` 有"规则清单不再被副本化"的静态锁，`test_auth` 用同一批口令向量对拍前后端结论）。
    改口令规则要**同时**改 `src/server/auth_core.js`（判定权）与它；看板/登录页要在**用它之前**加载它。
  - ⚠ **行内徽章的布置（2026-09-26 用户拍板）**：名称/代码列里的**左侧**只由信号家族表达 ——
    `🎯低位观察` / `🎯低位转折`（`signals_core` 的 `lsPool`/`lsTurn`，**前端实时重算**），
    **不再**画 `🌅左池` / `🌅转折`（那两枚与它们同一条规则、却由收盘链数据包算 ⇒ 实测 489 vs 491、
    6 只给出不同答案）。右侧保留一枚 `🚀 强势回踩`（数据包 `picks_data.leftside.filterCodes.rightSide`，
    无信号家族对应类）。侧别芯片同理只剩「🚀 强势回踩」，左侧两项用信号芯片的
    「低位观察 / 低位转折」（`SIDE_KEYS` 只剩 `rightSide`；`filterCodes` 也只发它 —— 省 ≈3.4KB）。
    左侧的**面板/CLI/预挂限价**（`leftside_core` + `leftside_watch.js`）完全不受影响，
    `picks_view` 里 `🌅 左侧「预挂单」清单` 那类**区块标题**也保留（不是行内徽章）。
    历史：这件事的来龙去脉（同规则两条管道、6 只不一致的实测）见 `docs/roadmap.md` §一百六十二/一百六十三。
  - **工具栏「条件」下拉与信号行芯片是同一个状态**（`signals_view.js` 的 `sigOnly`）：
    下拉（`#condSel`，`data-act="setCondFilter"` + `@value`）是工具栏上的第二个入口，
    选项由 `fillCondSelect()` 从 `SIDE_KEYS` + `Signals.ORDER/TYPES` **生成**（不许在页面里手写死，
    三枚重点 = 🚀 强势回踩 / 🎯 低位观察 / 🎯 低位转折），`renderSigBar()` 每次渲染与 `sigOnly` 对值。
    芯片是**切换**（再点一次取消）、下拉是**绝对赋值**；两者对未知键都走"不筛选"（`sigPass` 放行）——
    删键/改名后不许把表格筛成空白。
  - **`sigPass` 对未知筛选键一律放行**（`if (!Signals.TYPES[sigOnly]) return true`）：筛选键一旦被改名/删除，
    残留旧值会让 `bt[key]` 为空 ⇒ **整表空白且不报错**。宁可"过滤没生效"，不要"什么都看不见"。
  - ⚠ **历史索引的全局名是 `HistCore`（不是 `HistoryCore`）**：`history_core.js` 末尾 `window.HistCore = api`。
    浏览器侧写成 `window.HistoryCore` / `HistoryCore.buildIndex` 会**永远 undefined** ⇒ `sigHistIndex()` 恒返回 `[]`
    ⇒ **连续净流入/净流出两类信号恒为 0 只**，且「📊 多日对比」只报"history_core.js 未加载"（脚本其实早就在）。
    2026-09-26 实测踩过（探针 `archive/dev-scripts/_histcore_probe.js`）；`test_dashboard` 有静态守卫（剥注释后禁 `HistoryCore`）。
  - ⚠ **多日快照包（`history_recent.js`，820KB）的唯一懒加载入口是 `dashboard_app.loadHistoryPack(cb, force)`**：
    `loadCompare`（对比弹窗）与"条件里选中连续资金流"都走它，**单飞 + 排队**。
    ⚠ 加载成功后必须在它的收尾里 `sigInvalidate()`（`signals_view.js`）：`sigIdx` 只按 `state.lastOk` 的 epoch 缓存，
    "历史变长"不改 epoch —— 少这一步就会"存档明明进来了、两类资金流还是 0 只"（两个入口都踩过）。
  - **筛选条件的空表必须说清原因**（`signals_view.sigEmptyHint()`，桌面 `render_table.js` / 手机 `mobile_app.js` 共用）：
    ① 该类全库 0 只；② 全库 N 只但当前产业链/搜索/勾选里 0 只（两个数都报）；③ 数据没到（存档没加载 / 完整截面不足 /
    **整列缺列**）。为此 `buildRows` 把"信号条件之外的基数"记进 `state.sigBaseN`（信号筛选放在所有其它条件之后，
    全是 AND ⇒ 行集不变）。新增筛选条件时若不给空表理由，用户分不清"没标的"和"条件坏了"。
  - ⚠ **存档缺一天的主力净流入 = 全市场连续资金流归零**：`Signals.flowStreak` 遇 `mainFlow=null` **就停**（不跨缺口硬拼）。
    实测 `2026-09-23` 快照 917 行全为 null（东财资金流没抓到、降级腾讯）⇒ 两类资金流全 0，而界面只会说"今天没有"。
    修法是数据侧：`node src/server/history_backfill.js --flow-gap`；界面侧由 `sigFlowGaps()` 点名日期/行数。
  - ⚠ **板块列表"沿用旧份"必须界面可见（2026-09-26）**：`fetch_sectors.js` 沿用上一份时会写 `boardsStale:true` + `boardsFrom`，
    但**光打标没人读等于没有**（改之前 `public/` 里 0 个消费者）。现在链路是
    `server.js`（读 `sectors_data.js` **尾部**的 `SECTORS_META`）→ `/api/health` → `snapshot_health` 判 **warn** →
    桌面/手机**共用**的健康横幅 + `sectorsHtml` **表旁**各显示一次。
    ⚠ 这两个键在**文件尾**（头 600B 只有注释），既有 `genOf` 那套"只读文件头"的写法**读不到**。
    实测 2026-09-26：生产板块数据静默沿用了 **09-19** 的（东财 push2 所有节点持续失败）⇒ **告警上线当天就命中真实故障**。
  - **两融有独立第二源（上交所官方，2026-09-26）**：`src/fetch/sectors_verify.js` 用
    `query.sse.com.cn/.../queryMargin.do?tabType=mxtype` 逐只对拍东财 `RZYE`（实测 **411/411 完全一致、最大差 0 元**），
    结论落 `SECTORS.margin.verify` + `SECTORS_META.marginVerify`。⚠ 比的是**原始元值**（`raw`），不是四舍五入到"亿"的 `bal`；
    `ok:null`（休市 0 行/接口不通/样本<20）与 `ok:false` **必须区分**（否则节假日会被误报成数据出错）；
    官方端点**单页硬顶 2000 且 `pageNo` 无效**；**只覆盖上交所**（60/68），深市无第二源。
  - **表格范围 = 自选（`visibleStocks() = preset.stocks ∩ watch`），`presets.js` 的"备选池"默认不可见**：
    每条产业链都有 20–40% 的条目是 `def:false`（全池 1106 条 / 929 只代码；备选池 385 条 / **332 个唯一代码**）。
    2026-09-26 用户拍板"把备选池放出来" ⇒ 三档机制（都可逆，存储仍是 `dsh_watch_<preset>` 经 `LS` 命名空间）：
    ① **首次加载自动放出来**：`render_table.js` / `mobile_app.js` 的 `releaseBackupPoolOnce()`，
       版本键 `dsh_watch_release` 只跑一次（挂 `window load` —— `watch` 声明在 `dashboard_app.js`，本文件顶层拿不到）；
    ② 自选编辑弹窗 `＋ 全部加入 N 只`（当前链 `watchAddAll`）/ `🌐 全部链`（32 条链 `watchAddAllChains`）；
    ③ `恢复默认 M 只` 逐链退回（删版本键即可让自动释放再跑一次）。
    ⚠ 改这些壳文件（页面 / `render_table.js` / `mobile_app.js`）后**必须升 `sw.js` 的 `CACHE` 版本**，
    否则老客户端命中旧壳缓存 ⇒ "代码改了但没生效"（v56 → v57；2026-09-26 板块告警那轮 → **v58**）。
  - **工具栏「排序」的唯一定义在 `public/js/sort_registry.js`**：两页下拉（`fillSelect`）、表头点击（`baseOfColumn`）、
    高亮（`columnOf`）、比较器（`sortRows`）全由它生成。`render_table.js` / `mobile_app.js` **不许再抄一份**
    `NUM` / `SORT_KEY`（历史上抄成 5 处、并已漂移：手机少 6 项、`riskD` 无反馈、`cyqk/cyqtw5` 表头点不到）。
    加排序字段只改 `REG` 一处；两端行字段名不同（`mainFlow/amount` vs `flow/amt`）由 `mob` 列显式写出。
  - 改页面接线后，若某测试断言写死了 `onclick="X()"` 的**具体写法**，把它改成"内联或 `data-act` 两种都接受" ——
    断言该看"接到哪个函数"，不是"用什么语法接"。
  - **内联 `<script>` 已全部外链化**（`dashboard_boot/app.js`、`mobile_boot/app.js`、`auth_app.js`，共 3568 行）：
    搬运用 `node tools/extract_inline_script.js --page=… --index=N --name=X.js --apply`（**原地替换**，不挪位置），
    再 `node tools/frontend_register.js --add=X.js --no-page --apply`。
  - **页面 `<style>` 也已外链化**（`public/css/dashboard.css`/`mobile.css`/`auth.css`，三页共 **656 行标记 → 0**；
    页面 846/481/105 → **408/202/75** 行）。URL 仍扁平（`/dashboard.css`），登记面：页面 `<link rel="stylesheet">`
    → `sw.js` SHELL（**并升 `CACHE` 版本**）→ `server.js` STATIC_ALLOW → `pack_deploy` FRONTEND；
    `static_paths.js` 的 `STATIC_ROOTS` 多了 `public/css`。
    ⚠ **"页面还要不要再拆"已经有数字了，别再重新论证**（`archive/dev-scripts/_frontend_split_audit.js`）：
    三页 **685 行 = 空 59 / 注释 51 / 外链登记 58 / 空挂载点 59 / 真标记 458**，其中**重复标记 0 处** ⇒
    再拆只能"把真标记搬进 JS 字符串"（失去静态可检查性）或"分段拉取"（多请求 + 首屏布局抖动），**维持不再拆**。
    ⚠ 两个教训：① 只扫 `<script src>` 的核对脚本会把 CSS 误报成"白名单里没人引用"（`pack_deploy --check` 已扫 `<link>`）；
    ② **外链后所有"读页面拿样式"的断言都会静默变味**（`indexOf("<style>")`=−1 ⇒ `slice(-1,-1)` 空串 ⇒ 假绿），
    本轮就因此抓到两条（`--fs`/`font-size` 与 `tbody td:first-child`）并顺带修掉一条**一直靠巧合通过**的断言
    （`/api/health` 当时只出现在页面 `<style>` 的注释里，检源一直是错的）。真正的证据在浏览器：
    `test_render_diff` 第 8 节读 `document.styleSheets` 确认三张表都真的被解析（规则数达标）。
    ⚠ 各套件的静态断言要查 JS/CSS 内容时必须用 **`test/_frontend_source.js`** 的 `DESKTOP_SRC()/MOBILE_SRC()`
    （页面标记 + 它加载的脚本 + 它 `<link>` 的样式表；**唯一实现** —— `test_dashboard` 以前自己又写了一份
    `srcPlus`，本轮就因为那份没同步而红了 7 条）；**纯标记**断言用 `htmlMarkup`/`mobMarkup`
    —— 混用会误判负向断言与"内联 `on*` 计数"。
- **源码分层（P5+P7，已完成）**：**81** 个运行模块在 `src/`，按职责分四层 ——
  `src/core/`（42：picks/backtest/signals/alerts/cyq/cross/night/leftside/history 各 core + quality/snapshot_health/futures_core
  + **Loop Engineering 六件**（`scripts/loop.js` 是唯一入口）：`loop_observe` 观测面 ·
  `loop_diag` 诊断规则表 + 证据包 · `loop_act` 动作**白名单** · `loop_verify` 验证阶梯 ·
  `loop_git` git 事务 · `loop_core` 编排 + 台账 + 收敛判据
  + **P2 从 picks_core 拆出的 22 个**：`picks_cfg` **配置表 CFG（344 行纯数据，②/③/③b 全 0）** · `picks_cli` **命令行入口（812 行正文；
  唯一由宿主"把宿主交出去"的模块）** · `picks_regime` 宽度/风格措辞 · `picks_stats` 统计与均线叶子（round/round1/round2）· `picks_ledger` 方法论台账 ·
  `picks_screen` 候选筛选/正交化 · `picks_log` 日志台账工具 · `picks_factors` 候选因子与 IC ·
  `picks_plans` 仓位/成本/粘性方案族（costPlan/shortHoldGate/stickyPlan/capPlan；**注入 12 项**）·
  `picks_tools` 运行时/文案工具（GC 回收点·门槛措辞·日志 restamp·wfStats·verifyOut·buildText）·
  `picks_admit` 环节/准入/路由（主基准·连续资金流集合·涨跌停·中线四条·环节强度·族名·建议仓位·状态路由）·
  `picks_load` 数据装载 + **ctx 装配**（9 个 loader + `buildCtx`；`DIR` = **数据根**）·
  `picks_gates` 门槛层（`hasOHLC`/`lockedAt`/`entryOpenAt`/`gatesOf`/`passes`：硬性剔除 + 可成交性）·
  `picks_env` 环境层（`marketRegime` 大盘量能 · `breadthAt` 当日宽度方向 · 市值分档与指数口径交叉核对；**注入 5 项**）·
  `picks_track` 轨道读数族（`trackOf`/`listFieldOf` 轨道解析 · `listDays` 可测量日志日 · `streaks` 连榜 ·
  `verify` 前瞻验证 · `trackMetaOf`/`trackPack` 单轨完整读数；**注入 2 项**）·
  `picks_boards` 作战板方案族（`shortPlan`/`midPlan`/`boardsPlan` + `fmtPctAny` + `REAL_MID_SORT`；
  **注入 2 项，`panelReport` 与 `shortPlan` 都要在 memo 接线后补注**）·
  `picks_engine` 打分与面板引擎族（`scoreAt` 记分卡 · `varKey`/`varOf` 口径 · `selectTop` 选择逻辑 ·
  `pickDay` · `profileOf` 档位表 · `exitOutcome` · `panelDays` 面板；**②=0，只注入 `CFG`**）·
  `picks_panel` 面板与检验族（`SPLIT_H`/`SPLIT_DEFS`/`SPLIT_GROUPS` 面板口径 · `winNetOf` · `panelReport` ·
  `screenPortfolio` · `promotionCheck`；**注入 `CFG` + `factorIC`，后者 memo 接线后补注**）·
  `picks_run` 运行入口 + 台账落盘（`pickBothTracks` 一日两榜的**唯一**入口 · `runToday` · `backfill` ·
  `logPath`/`loadLog`/`saveLog` + `LOG_NAME`）·
  `picks_wf` 滚动前进协议（`WF_NAME`/`wfPath` · `loadWalkforward`/`saveWalkforward` · `wfSeries` ·
  `walkforward`/`walkforwardAll`）·
  `picks_memo` 结果级 memo + 内存探针（`MEMO`/`MEMO_SEP` · `memoCfgDigest`/`memoCtxSig` · `memoWrap` ·
  `memoStats`/`memoClear`/`memoConfig` · `_MT`/`_mt`；三个模块都**只注入 `CFG`**——连同上面两块，
  宿主仍在 memo 接线处把 `panelReport`/`factorIC`/`screenPortfolio`/`shortPlan` 换成包装版）·
  `picks_build` **总装层**（`buildPack` 数据包装配 · `exportData` 写盘 · `doneDay`+`refresh` 收盘后自动跑；
  ③b 词法判据后 36 个符号全部自取，**注入 5 项** = `CFG` + **四个被 memoWrap 重新赋值的函数**
  —— 这四个是"两阶段注入"的**第 4 个应用点**，`injected()` 探针专门盯它）·
  `picks_cli` **命令行入口**（812 行正文：所有 `--xxx` 子命令的解析与打印。**交接方式与其它 21 个相反** ——
  由 `picks_core` 在 `require.main === module` 时 `main(module.exports)` **把宿主交出去**，
  所以它不 require 回 `picks_core`（否则层门禁判环）；33 个符号解构自宿主、`DATA`/`DIR`/`round1` 自取））、
  `src/fetch/`（18：各 `*_fetch` + **futures_bars_fetch 期货日线归档** + character + news/cross/sentiment 存档 +
  **boards_fallback 板块第二源**（腾讯板块排行：`zljlr` 万元→亿元 + 净占比自算；⚠ 覆盖与口径与东财不同
    （行业 31 vs 约 300）⇒ 逐条 `flowSrc:"tencent"` + `SECTORS_META.boardsSrc` + 横幅/表旁都标注；
    用户点名评估的 `datacenter-web` **没有**这个报表（6 个候选 reportName 全 9501，见 roadmap §二百）））、
  `src/server/`（15：close_chain 收盘链 / **auth_core 账号与路由 + auth_sessions 会话台账** / alerts_server / push / ai_api+ai_export / snapshot* / history_* / news_measure / leftside_watch /
  **intraday_repair**（**"不是收盘口径"的存档按本地 K 线修价**，**0 上游请求**）：**两条判据** ——
    ① `trading_days.isBeforeClose(date, ts)`（落盘早于 15:00 收盘；`ts` 缺失=不判）；
    ② **抽样对拍**：均匀取 30 只比**当日涨跌幅**（⚠ 用 `chg` 不用绝对价：日记是**前复权**的，除权会平移价格而 chg 不受影响），
    单只 >0.10pp 算超差、超差占比 >20% 判"非收盘口径"（可比样本 <5 一律**判不了**）。
    实测分离度（19 天全档）：收盘口径的日子超差 **0.0%**、盘中抓取的日子 **83–90%** ⇒ 阈值有约 40 倍余量。
    能修就按 `daily_bars_long.DATES_LONG+c/o/h/l` 把 price/chg/chgAmt/open/high/low/prevClose 换成收盘口径并记
    `_priceFix{...,reason}`；`vol/amount/turnover/pe/mcap/fcap` 本地 K 线没有 ⇒ 不修只记账；
    修不了才让 `writeCoverage` 标 `partial`+`intraday`。实测 2026-09-24（12:27 落盘）修复前只有 4.7% 的价格对得上，
    修后 **928/928 = 100%**；全档 14 个交易日现已是 **0.0% 超差**。开销 **+≈0.5s / 轮**（17MB 日记每进程只载一次）。
    守卫见 `test/test_loop_regressions.js` §N14（含"收盘后落盘 + chg 对得上 ⇒ 一个字都不许动"的反面用例））、
  `src/shared/`（6：fresh_require、tz、**req_body**（请求体 JSON 读取的**唯一实现**：`server.js` 与 `auth_core.js` 共用；415/413/400/408 与上限都由 `opts` 给）、
  **sina_flow**（新浪日级资金流的**唯一实现**：URL 参数组合 / 取数 / 5 分钟缓存 —— ⚠ 那个接口**会忽略 `num`**，
    漏 `page=1&sort=opendate&asc=0` 就回全部历史 1067KB/只，实测 `server.js` 两处 + `snapshot_core` 一处漏过；
    `test/test_sina_flow.js` 有静态守卫：全仓只许它持有该接口的字面 URL）、
  **upstream_backoff**（上游限流「止损 + 指数退避」的**唯一实现**：`isConnFail` 把**连接层失败**（ECONNRESET/超时）
    与 HTTP 5xx 分开、`createBackoff({baseMs,maxMs})` 管"失败退避 / 冷却期零请求 / 成功即归零"；
    ⚠ 实测东财 push2 是**按连接**限流（静默 90s 后第 1 发成、第 2 发立刻被 RST）⇒ 越重试越封，
    `snapshot_core`（15min→2h）与 `server.js` 的 `/api/ulist`（2min→15min）共用它；守卫见 `test/test_snapshot_backoff.js`）、
  **trading_days**（**真实交易日历的唯一实现**：读 `data/daily_bars_long.js` 的 `DATES_LONG`（bars_fetch 由各股
    真实日期并集生成、只留覆盖 ≥50% 标的的日期）—— ⚠ **只读文件头 512KB**：日历在第 8 行，`require` 整个
    16.9MB 实测 **362ms / +89MB RSS**，读头解析 **5ms**；`isTradingDay()` 有**三段判据**（日历范围内=权威、
    含节假日；`(末日, 日线生成日]` 内=确实没开市；**再往外一律返回 `null`=判不了，绝不假装"不是交易日"**）。
    `nonTradeOf()` 供观测层用：**日历优先，判不了才退回存档自标** —— 2026-09-25 中秋就是存档那份
    "只认周末"的标漏掉的，日历能判对；守卫见 `test/test_loop_regressions.js` §N12）。
  ⚠ 目录数会随拆分增长（脚本口径：`docs/结构体检报告.md` 的"测试文件里完全没提到的 src 模块（0/N）"那句里的 N）；
  改完目录结构请顺手核对本节数字，否则这里会变成假话。
  根目录只留 **入口 `server.js`**（部署契约：systemd / `deploy/setup.sh` / 文档都按它启动）与 `data_root.js`、`static_paths.js`。
  `static_paths.js` 的 URL 根逐个列出 `src/<子目录>`（`alerts_core.js` / `signals_core.js` 这类"浏览器也要的共享逻辑"仍按扁平 URL 取）。
  ⚠ 红线：**跨目录引用要按目标算相对路径**（`require("../core/x.js")`、`path.join(__dirname, "../fetch/y.js")`）——
  跨目录搬迁用 `noRewrite` 模式，路径由 `tools/dev/_src_split_refs.js` 精确重算并事后自证；
  `close_chain.js` 的步骤表模块名是**相对它自己**（`../fetch/character.js`）。
- **数据分层（P4，已完成）**：生成数据、运行期台账、四个逐日存档目录都在 `data/`
  （`data_root.js` 给 `ROOT` / `DATA` 两个根；`DSH_DATA_DIR` 可整体重定向）。
  数据专用模块的 `DIR` 语义 = **数据目录**；代码一律走 `require("./x.js")`；`static_paths.js` 的第三个根是 `data`（URL 不变）。
  ⚠ 红线：**写数据一律用 `DATA`/`dir`**，绝不用 `ROOT` —— 用错不会报错，只会把数据写到根目录、读取方在 `data/` 找不到。
  运行期状态文件（`positions.json` / `memo.json` / `market_latest.json` / `snapshot_fail.txt`）都在数据根；
  `SNAPSHOT_DIR` 可显式覆盖它们的位置，**默认值就是数据根**（历史上有两处写成 `|| ROOT`，
  表现为"前端改了预警阈值、推送按旧阈值走"和"持仓列表看着是空的" —— P3 lint 的 `check_data_paths` 抓的正是这一类，
  判据包含 `path.join(<任意含 ROOT 的表达式>, "<数据文件>")`）。
- **前端分层（P3）**：页面/sw/manifest 在 `public/`、浏览器脚本在 `public/js/`、**页面样式在 `public/css/`**、图标在 `public/icons/`，
  但 **URL 空间保持扁平**（`/storage_dashboard.html`、`/ui_core.js`、`/dashboard.css`、`/presets.js`）——
  URL→文件 的解析在 `static_paths.js`（`server.js` / `test/test_dashboard.js` / `tools/pack_deploy.js` 共用同一份）。
  改前端文件位置时：**改这张表 + 打包清单里的磁盘路径**即可，`STATIC_ALLOW` / `sw.js` 的 `SHELL` /
  两个页面的 40 个 `<script src>` 都不用动（它们登记的是 URL 名）。
- 地雷图（P0 实测，改造前）：`__dirname` ×108（84 个文件；模块进子目录会让"数据根"指错）、`require("./x")` ×171、
  `STATIC_ALLOW` 37 项**扁平键**、两个页面 40 个 `<script src>`、`pack_deploy.js` 8 张清单。
  → **目录结构与这三张扁平清单必须同批改**，否则服务起得来、功能静默降级。
- 每阶段出口判据：`node test/test_dashboard.js` + `node tools/pack_deploy.js --check` + `node scripts/check_requires.js`
  （改选股链再加 `node test/test_picks.js --fast`）全绿。

## 0b. 一句话结构

零 npm 依赖的 Node 单进程看板：`server.js`（HTTP + 静态 + 代理 + 收盘链）→ 浏览器端
`public/storage_dashboard.html`（桌面）与 `public/mobile.html`（手机）→ 计算核心 `picks_core.js`（选股/IC/四关/留出）、
`cyq_core.js`、`signals_core.js`、`alerts_core.js`、`night_core.js`、`cross_core.js`、`backtest_core.js`。
文档入口：`docs/deploy.md`（部署与变更）、`docs/roadmap.md`（逐轮日志）、`docs/methodology.md`（方法与规律）。

## 0c. Loop Engineering（自主环路：自己观测 / 自愈 / 验证 / 记账）

`node scripts/loop.js` 是**唯一的自主入口**，一轮 = 观测 → 诊断 → 行动 → 验证 → 记账。
方案与"不建议做"清单在 `docs/LoopEngineering方案.md`；守卫在**三套**（共用 `test/_loop_fixtures.js` 的夹具）：
`test/test_loop.js`（§1–§8 观测/诊断/计划/白名单）+ `test/test_loop_safety.js`（§9–§12 git/验证/编排/CLI）
+ `test/test_loop_regressions.js`（实跑回归：数值参数必须 exit 2 / 数据根"被忽略"的判据是**写入物**），
**都已在 `npm run check` 与 `deploy/ci.sh` 里**（⚠ **项数不写在这里**：它漂过三次——
"项数由套件自己打印"是本仓自己的纪律，见 §4 那张表的开头一句）。核心纪律五条：

- **观测面不重复实现任何已有判定**：数据健康走 `GET /api/health`（唯一实现仍是 `snapshot_health.js`），
  链产物清单走 `close_chain.js` 的 `STEPS` 表。只有「历史存档 `mainFlow` 为空 / 搬移口径」是循环自己算的
  —— `/api/health` 在这一层只看得到"存档行数"，看不到这两件事（实测 0923 空 917/917、0925–0927 几乎全是 carried；
  ⚠ 其中**非交易日**的搬移是正常的：存档自标 `nonTrade`／自报 date 早于文件名，规则按 N11 降为 info 且不给动作）。
- **动作是白名单**（`loop_act.js`）：白名单外的动作 id **拒执行**；会**写门禁基线**的动作
  （`constraints --update` / `lint --update-baseline` / `assert-counts --update`）默认只出人工命令，
  要显式 `--allow-baseline-update`；有**外部副作用**的动作（收盘链 `alerts` 会真推送告警）要 `--allow-push`。
  拦截点在 `executeOne` **调用 run 之前**，不靠动作自己的首行自觉；派生子进程前还会**删掉三个
  `*_ALLOW_*` 环境变量**（否则启动环境里残留一个就成了"把门禁改松"的洗白通道）。
- **验证判据是"问题消失"，不是"命令退出码 0"**：`history_backfill --flow-gap` 在无缺口时同样退出 0，
  拿退出码当判据会让循环每轮都"成功"却什么都没修。代码动作一律过 `npm run check`，红了按 R3 自动回滚。
  L1 另有三条硬判据：缺口行数必须下降、**存档可读天数不得减少**、**after 不得出现新的 blocker**。
- **红线**（三套套件逐条断言）：绝不 `push`/`--force`/`reset --hard`；起点不干净**或
  `git status` 读不到**都禁用代码动作；**起点不干净还必须禁用回滚** —— `revert()` 是 `reset` +
  `checkout -- .`，按**整棵树**还原，会连别人未提交的活一起销毁（2026-09-27 运维自查抓到过：
  脏起点照样跑全门、门红就走回滚；守卫 `§N15` 正反两向都钉着）；`git status --porcelain` 的**八进制转义必须还原**（本仓文档全是中文路径，
  不还原则提交必然 `fatal: Invalid path`）；清理未跟踪文件**绝不用 `-x`**；每轮一个提交、可逐个 `git revert`。
- **失败必须是失败**：`phase` 一律从 `executed` + 阶梯的**分档**结论派生
  （`failed`/`blocked`/`deferred`/`nochange`/`unsafe`/`noop`），**退出码 4 = `blocked`**
  （有 blocker 但没有可用动作 —— 那是"我修不了"，**不是收敛**）；`unsafe` = git 中途读不到、
  改了什么无法确认（不提交、不回滚，要人看）。
  `converged = 计划为空 && 无 blocker`；`stop` 是独立判据（否则 `--rounds=5` 会把上游很重的动作重打 5 遍）。
  ⚠ **阶梯分 `codeOk`/`dataOk`**：决定回不回滚只看 `codeOk` —— 数据侧没复核成功
  **绝不该**回滚已过 `npm run check` 的代码（这是审计 A3 的残留形态）。

台账 `data/loop_log.json` + 证据包 `data/loop_briefs/round-N.md`（都在数据根、不入版本，与 `picks_log.json` 同一处置）。
证据包与台账**同寿命**：更早轮次的证据包是**孤儿**（不可重生成的唯一证据）⇒ `cleanup.js` **默认永不删**（含 `--apply`），
清孤儿要显式 `node scripts/cleanup.js --only=briefs --days=N --apply`，且**台账读不出来时一律不删**。
台账在**提交之后**写（记账不该被提交失败连累），所以别把它挪到提交之前去追"提交后工作区全干净"。
常用：`npm run loop:dry`（只看诊断与计划，不写任何文件）· `npm run loop:status`（看台账）·
`npm run loop -- --once --auto-commit --health-url=http://127.0.0.1:8008/api/health`（全自主一轮）。

⚠ **确定性修复器库之外的改进靠 `--agent-cmd`**：循环提供的是可信执行外壳（干净起点 → 证据包 → 门外验证 →
绿了提交 / 红了回滚），它**不自称能发明因子**（那属方法论证伪）。

⚠ **来历**：这套东西上线当天就被一次对抗性审计打出 **18 条确证缺陷（4 条高危）**，R2/R3/R4/R6/R7 全部有漏洞；
18 条现已全修并各带负向用例。**改 `loop_*.js` 之前先把 `docs/LoopEngineering方案.md` §2 的红线表读一遍**——
那张表逐条点名守着它的断言，别再让"文档说成立、代码不成立"重演。

## 1. 别读、别手改的文件（生成物）

| 文件 | 大小 | 说明 |
|---|---|---|
| `data/daily_bars_long.js` / `data/daily_bars.js` | **≈17MB / 0.5MB** | 日线长/短历史，`bars_fetch.js` 生成。⚠ **逐日增长**，量级以 `node scripts/ws_size.js` 为准（别再往这一页抄精确值） |
| `data/flows_long.js` | 7.7MB（**12 行**） | 资金流长历史，一行 ~650KB，**读一行就废掉一段上下文** |
| `data/cyq_bars_long.js` / `data/cyq_data.js` / `data/cyq_trend.js` / `data/cyq_hist.js` | ≈4.9MB（合计） | 筹码长历史与快照，`cyq_fetch.js` 生成 |
| `data/index_bars.js`、`data/events_data.js`、`data/character_data.js`、`data/fin_data.js`、`data/h1_data.js`、`data/sectors_data.js`、`data/history_recent.js`、`data/picks_data.js`、`data/night_data.js` | 0.06–0.78MB | 收盘链生成 |
| `data/picks_log.json`（**单行 0.7MB**）、`data/market_latest.json`、`data/alerts_log.json`、`data/leftside_watch.json`、`data/walkforward.json` | | 运行期状态/台账（P4 起都在 `data/`） |
| `dist/dashboard-deploy.zip` | **≈12MB**（`--slim` ≈3.3MB） | 部署包产物（`node tools/pack_deploy.js` 可重生成；大小随打包清单变，以它的输出为准） |
| `archive/research/` 下的 `art_*.html`、`jk*.html`、`sina_*.html`、`jsst_*.html`、`zhk_ss.html`、`rf_*.html/txt`、`ls_*.txt`、`qt.txt` | 2.5MB | 2026-08 抓取的文章/财报原始原料，**无代码引用**，只作人工参考（P1 已归档，勿再放回根目录） |
| `archive/dev-out/` 下的 `_*.txt` / `*.log` | 2.2MB | 开发期一次性脚本的历史输出与日志，可重生成（P1 已归档） |
| `backups/`、`history_quarantine/`、`*.bak`、`*.pre400` | **≈93MB**（`longhist/` 44.3 + `pre_p2_data/` 40.8 + `root-cleanup/` 1.5 + `*.pre400` 5.2 + `*.tar.gz` 1.0，另 `history_quarantine/` 0.5） | 备份与迁移前副本，**不是源码**。⚠ 逐清理周期变化 ⇒ 明细与退役判据看 `node scripts/cleanup.js` / `docs/停车区清理方案.md` |

**规则**：这些文件只允许"被程序读"，不允许手改；要改内容就改生成器（`*_fetch.js` / `*_core.js`）后重跑。
需要看它们的结构时，用 `node -e` 打印摘要，不要整文件读进来。

## 2. 检索纪律（最省时间的一条）

`grep` 默认扫全工作区（含 ignored/hidden）。裸搜一个跨文件符号会返回上百条命中，其中
**~70–90% 来自测试、`_*` 脚本、文档与生成数据**（实测：`scoreAt` 103 条里只有 11 条在源码）。

- 找代码：**永远**带上 `include`（如 `include: "*.js"`）或收窄 `path`（如 `path: "picks_core.js"`）。
- 找定义/调用：优先 `path` 指向具体文件；需要跨文件再放宽。
- `archive/dev-scripts/*.js`（P1#6 归档的 64 个一次性脚本，**旧路径 `tools/dev/<名>` 见其 `INDEX.md` 对照表**）、
  `tools/dev/*.js`（现只剩 15 个还有活下游的：打包器 `--with-test`／本文件命令表／`docs/deploy.md` 命令）、
  `archive/dev-out/_*.txt`（历史输出）都是**开发期一次性产物**（不进部署包），阅读价值低。
  找代码先看这三处：`test/`（套件）、`tools/`（研发工具）、`scripts/`（CLI）—— 根目录只剩运行链本身（server/核心/抓取/前端/数据）。
- 别用 `grep` 找数据：数据在生成物里，用 `node -e "console.log(require('./x.js').y)"` 或已有 CLI 看。

## 3. 编辑纪律

- 中文文件**一律用 `edit`/`write` 工具**（字节安全）。**不要**用 PowerShell
  `Get-Content | Set-Content` 改中文文件：曾把 `docs/deploy.md` 写成双重编码、不可逆（roadmap §四十三·8）。
- 确实要用 shell 时显式写 `-Encoding utf8`。
- 全部文本是 UTF-8（无 BOM）。
- 大文件（`test/test_picks.js` 4100 行、`src/core/picks_core.js` 2200 行、`docs/roadmap.md` 与 `docs/deploy.md` 各 100KB+）
  用 `grep` 定位行号再 `read offset/limit`，不要整读。

## 4. 验证阶梯（耗时量级为实测；**项数以运行输出为准**）

> 为什么不写死项数：这张表里的"319 项 / 81 项 / 681 项"曾经在一周内漂成 407 / 83 / 737，
> 每次加断言都要回来改文档，改漏了文档就在说假话。**项数由套件自己打印**，这里只留"跑什么、多久、什么时候跑"。

| 命令 | 耗时量级 | 何时跑 |
|---|---|---|
| `node --check <file>.js` | <0.2s | 每次改完立刻 |
| `node test/test_dashboard.js` | 数秒 | 改 server/前端/数据健康/打包器后（含全仓静态一致性） |
| `node test/test_delegation.js` | <1s | 改 `public/js/event_delegate.js`，或把内联 `on*` 换成 `data-act` 后（语义 + 静态可解析性） |
| `node test/test_auth.js` | ~5s（`--browser` 约 +12s） | 改 `src/server/auth_core.js` / 登录页（`auth.html` / `auth_app.js` / `auth.css`）后。自带临时数据目录与 HTTP 服务（**不需要服务在跑**），`--browser` 再自起 `server.js` + headless Chrome 真点一遍按钮 |
| `node test/test_ai.js` | ~1s | 改 `ai_api.js` / `ai_export.js` 后 |
| `node test/test_cyq.js` | <1s | 改筹码链后 |
| `node test/test_futures.js` | ~1s | 改期货链后 |
| `node test/test_picks_split.js` | **< 1s** | 拆/改 `src/core/picks_*.js` 拆分模块后（导出面 / 宿主别名同源 / `init` 守卫；`npm run check` 已含它）。新拆一个模块就往它的 `SPLIT` 表加一行 |
| `node test/test_sectors_verify.js` | <1s | 改 `src/fetch/sectors_verify.js`（两融官方第二源）后（纯函数 + 注入 HTTP，零网络） |
| `node test/test_sina_flow.js` | **< 1s** | 改 `src/shared/sina_flow.js` 或**任何抓新浪日级资金流的地方**后（URL 参数 / 缓存 / 失败回退 + **静态守卫**：全仓只许该模块持有接口字面 URL）。⚠ 新浪那个接口**会忽略 `num`**：漏 `page=1&sort=opendate&asc=0` 就回 4020 天 / **1067KB**（实测 `server.js` 两处 + `snapshot_core` 一处都漏过）⇒ 手机页每 15 秒轮询一次、每只票白下 1MB |
| `node test/test_constraints.js` | <1s | 改 `scripts/constraints.js` 或它的基线后（含**负向用例**：喂坏数据必须报错） |
| `node scripts/constraints.js --check` | <1s | 改 `AGENTS.md` / `docs/deploy.md` / **`docs/LoopEngineering方案.md`** 的**数字/清单** / `sw.js` 的 SHELL 或 CACHE / `package.json` 的 check / 增删测试文件后（`npm run lint` 的 ⑥ 已含它；`--list` 只看现状，`--update --reason=` 重设基线） |
| `npm run assert-counts` | **~13s** | 改任何测试套件后（**已在 `npm run check` 里**）——真跑全部套件、核对**运行期**项数未下降（防 `if (false) chk(...)` 这类运行期空转；`--update` 拒绝记低） |
| `npm run acceptance` | **1s** | 动**目录结构 / 拆分面 / 根目录文件 / CI 清单**后（16 项结构不变量；**已在 `npm run check` 里**，判据见 `docs/工程优化验收清单.md`） |
| `node tools/pack_deploy.js --check` | 数秒 | 加/删文件、改 `STATIC_ALLOW` / 打包清单后 |
| `node tools/pack_deploy.js [--slim]` | 数秒 | 上线打包（`--slim` 去掉服务端长历史，11MB → 3.2MB） |
| `node src/server/close_chain.js --list` | <1s | 想知道收盘链有哪些步骤、按什么顺序、各产出什么 |
| `node --expose-gc --max-old-space-size=4096 src/server/close_chain.js` | 数分钟 | **服务器上补跑一次收盘链**（换机/重启/漏了一天） |
| `node --max-old-space-size=8192 test/test_picks.js` | **~24 分钟** | **只在收尾/提交前跑**，不要每改一处就跑。⚠ **这一格不可省**：`--fast`/`--only` 跳过的 HEAVY 小节（11c/11g/11i…）里藏过 P4/P5 遗留的"路径写死在仓库根"断言与空转守卫 —— 2026-09-26 一次抓到 5 处（roadmap §一百六十九） |
| `node test/test_picks.js --fast` | ~20s | 改选股链但只想验结构/语义时（跳重算小节并逐条播报） |
| `node test/test_picks.js --only=11j3` | 视小节 | 改一处只想验那一处时（`--list` 看 id） |
| `node test/test_picks.js --only=13` | 0.1s | 动了 `fresh_require.js` / `memoWrap` 后 |
| `node tools/dev/_perf_picks.js [--fast]` | 7 分钟 / 1 分钟 | 想证明"到底哪一步慢"时（归因专用） |
| `node tools/dev/_mem_probe.js` | 数分钟 | 想量"面板/ctx 各占多少内存"时（只读，见 §4b） |
| `node tools/chase_audit.js [--indep]` | **~2s** | 想判断"某只上榜股是不是已经追高"或改**短线准入**前（只读）——把**信号日次日开盘 → 第 3 日收盘**的池内超额按三组读数分组：A 不可成交（开盘已跨过止盈/止损线）· B 距 MA5 偏离 · C 信号日涨幅。⚠ 结论文档在 `picks_ledger` 的 **L36**：**隔夜跳空均值 −0.30%（60% 低开）⇒「晚一天买=追高」不成立**；三组里只有 C 同向且非重叠组合层 t −0.77（< 2）⇒ 证据不足、**不许据此加门槛**。已落地两件（roadmap §一百九十七）：入场**计划价不可成交**标记（`picks_gates.entryRiskOf` → `picks_track.enrichRisk` → 看板 `⚠` 徽章；**服务时算** —— 日志逐日写入、历史行不会被回放重写）与把该读数变成候选的 `pmom`（`CFG.VARIANTS` + `WALKFORWARD.candidates`，2026-09-26 冻结；⚠ 只是那条过滤的**代理**） |

> ⚠ **内存（2026-09-25 实测更新）**。两处改动，别只看一处：
> ① **面板缓存现在是 `Map + LRU 上限`**（`CFG.PANEL_CACHE_MAX`，默认 2 份，`PICKS_PANEL_CACHE` 可覆盖）。
> 之前无上限时一次导出会把十来份面板（每份 240–330MB：`_mem_probe.js` 实测 295/240/273/331/297/311MB）
> 同时留在堆里 —— 那正是峰值 3.6–4.1GB 的来源（是**活对象**，GC 收不掉）。现在缓存常驻 ≤ 2 份 ≈ 0.6GB。
> ② **picks 在安全点主动回收**（`gcPoint`，`buildPack` 里跟在 panelReport×3 / shortPlan / midPlan /
> walkforward / leftside / 面板缓存释放 / factorIC / screenPortfolio / promotionCheck / costPlan /
> stickyPlan / capPlan 之后）。**只有带 `--expose-gc` 才生效**，没带就是空操作（行为与从前逐字节一致）。
>
> 实测（`picks_core.js --export`，同一份数据）：
>
> | 配置 | heapUsed 峰值 | 耗时 |
> |---|---|---|
> | 旧（无 LRU、无 gcPoint） | 3.6–4.1GB | — |
> | LRU 上限 2 份 | **2792MB** | 392.6s |
> | LRU + `--expose-gc`（3072MB 堆） | **约 1.8GB** | ~365s |
>
> 所以：**单条链**（`--export` / `--reexport` / `close_chain.js`）用
> `--expose-gc --max-old-space-size=4096` 很宽裕（不带 `--expose-gc` 时 3072 也能跑通；
> 实测 2560MB 刚好跑通、**2048MB 会 OOM**）。
> **全套 `test_picks.js`**：LRU 改造前它在默认堆下必崩（984s / 堆 4051MB）；改造后
> **默认堆实测跑通 737/737（exit 0）**，但余量不大（同一批数据单链峰值已到 2.8GB，测试还要建十几个 ctx），
> 所以**仍建议加 `--max-old-space-size=8192`** —— 加它只花内存、不改变任何数值。`--fast` 不跑那两节，不需要该参数。
>
> ⚠ 堆上限本身会影响读到的峰值：堆给得越大、V8 越晚回收 —— 同一份 `--reexport`
> 在 8192MB 堆下报 4.2GB、在 4096MB 下 2.8GB。所以"峰值高"不总是"活对象多"，
> 先看 `_mem_probe.js` / `PICKS_MEMTRACE=1` 的实测再下结论。
>
> ⚠ `picks_core.js --export` **先写日志、后写数据包**，OOM 时会留下
> "`picks_log.json` 已有当日、`picks_data.js` 还是前一天"的中间态；
> 补法是 `node --max-old-space-size=8192 src/core/picks_core.js --reexport`（只按现有日志重算数据包、不动日志）。
> 用 `close_chain.js` 跑则不会有这个中间态歧义（它按步骤报 ok/skipped/error 并核对产物 mtime）。

`test_picks.js` 慢的**实测归因**（完整表见 `docs/AI改码效率核查.md` §2.3）：不是装载
（指纹缓存已把装载压到 0ms/0.4s），而是**重算** —— `buildPack` 首次 **250–290s**、`shortPlan` **85s**、
`factorIC` **40s**、`promotionCheck` **45s**、`panelDays` 单次 6–7s（**常驻 234–273MB**）。
其中一部分**重复输入**的计算已被结果级 memo 消掉（同会话 1036s → 676–687s），剩下的主要是
两份 `buildPack`（short / swing）与各变体的**固有**证据计算。
内循环请用 `--fast` / `--only=`，或定向单跑：

```bash
node src/core/picks_core.js --promote        # 晋级检验单跑
node src/core/picks_core.js --sticky         # 换手粘性单跑
node tools/dev/_perf_picks.js --fast          # 只量便宜项（约 1 分钟）
```

## 4b. 结果级 memo（改 `picks_core.js` 前必读）

`picks_core.js` 顶部有一个结果级缓存 `memoWrap`，包了 `panelReport` / `factorIC` / `screenPortfolio` /
`shortPlan` 四个函数（**缓存"整次调用的返回值"，不是面板**）：

- **不要在派生 ctx 上期待命中**：只有 `buildCtx()` 返回的 ctx 带（不可枚举的）`__fileBacked` 标记，
  `Object.assign({}, ctx, …)` 的副本一律绕过缓存 —— 这是防"两个不同 ctx 撞键 → 静默错数"的闸门；
- **数据/配置一变就自动失效**：键含 `fresh_require.fingerprintDigest()`（sha1：size+mtime+ctime+头尾 64B）
  与 `JSON.stringify(CFG)`，不需要手工清理；
- **调用方拿到的是深拷副本**，可以就地改（`buildPack` 就 `delete A.raw`）—— 但别指望"我改了返回值能传给下一个调用方"；
- **怀疑数字不对时**：`PICKS_MEMO=0 node test/test_picks.js` 跑一遍对照，或 `PC.memoStats()` 看命中；
  要加新目标函数，先答三问（只依赖 数据/ctx/opts/CFG？有没有别处就地改返回值？能否 `structuredClone`？）；
- **别再打"把 `panelDays` 面板缓存搬到进程级"的主意**：一份面板常驻 **234–273MB**（旧注释写 80MB 已过时），
  一次调用要 5–10 份，收益上限 18% —— 实测结论写在 `docs/AI改码效率核查.md` §2.4。

## 5. 数据新鲜度（别绕过）

生产模块里 `require`「收盘链会重新生成的数据文件」**必须**走 `FR.freshRequire`
（`fresh_require.js`）；只有 `fresh_require.STATIC_OK` 列出的代码/配置模块允许裸 `require`。
裸 `require` 会让同进程"先写后读"静默拿到旧数据 —— `test/test_dashboard.js` 8m 有硬断言钉住这一点。

**⚠ 「当日是否已经在日线里」只有一个定义**：`signals_core.js` 的 `Signals.liveBarState()`
（单只）+ `Signals.snapHasNewQuote()`（整份快照）；消费方是 `lsState` / `volBreak` / `alerts_core.prevAvgVol`，
**都不许再自己写 `lastDate === today` 那种日期比较**（`test_dashboard` 有静态守卫）。
「快照交易日」一律**优先取 `snap.date`**（`snapshot_core` 按各票报价日期多数票定出），
`snap.ts` 只是**文件写入时间** —— 休市日服务器照样刷新它（2026-09-25 中秋：ts→09-26、date=09-24、
报价与日线末根逐只相同 926/926），只看 ts 会把同一根 K 线算两遍。
`dateSrc === "tradingDayOf"` 是"一张票都没抓到时的日历兜底"，**周末对、节假日错** ⇒ 不许当交易日用。

## 6. 文档纪律

`docs/roadmap.md` 只追加（每轮一节），**不要整体读**：用 `grep -n` 定位章节后按 `offset/limit` 读。
**往期按季归档**：主文件只留最近若干节，更早的整节在 `docs/roadmap/2026-Q3.md`；
再归档用 `node scripts/archive_roadmap.js --keep=N [--apply]`（幂等，节内文字逐字节照搬）。
⚠ **这条规则曾经失效很久**：实测 2026-09-26 主文件已 **61 节 / 4036 行 / 307KB**，而本节原写"只留 40 节（约 185KB）"——
因为归档是**手动**的、没有任何门禁提醒。现在：
  · **瘦身方案与实测收益表**（`--keep` 取 5/10/15/25/40 的回收率、66 处交叉引用的成本、不建议做的事）见 **`docs/roadmap瘦身方案.md`**；
  · `npm run check` 的约束门有一条 **`roadmap-bloat`**：**主文件**超过上限（现 1500 行）或**归档单片**超过上限（现 2500 行）
    即失败并打印对应命令（**两个上限都只许调低**）；
  · 找旧节号：`grep -rn "§一百四十五" docs/roadmap.md docs/roadmap/`（主文件找不到就去归档区，归档索引块给出 `§from → §to` 映射）。
**归档区自己也会长成胖子**：`--keep=15` 之后主文件 1185 行，而 `2026-Q3.md` 到了 **9987 行**（主文件的 12 倍）——
所以归档器带**分片**：
  · `--max-lines=2500`（默认）：装不下就另起 `2026-Q3-2.md`…；**既有分片一律不改写**（实测规则：
    已超限的旧片不追加、新节按上限**分散**写入多个新片）；
  · `--rebalance --apply --max-lines=2500`：把**已超限**的片按整节重新分配（节内逐字节照搬，先写 `.tmp` 再改名，失败按内存快照回滚）；
  · 一次实跑：**9987 行 → 5 片（2357/2417/2388/2460/385），175 节逐字节保全、零丢失、幂等**；
  · ⚠ 归档器**有端到端测试**（`test/test_constraints.js` §8，在临时目录里跑真脚本）—— 上一轮它连出三个"跑第二次才暴露"的
    bug（索引过期 / 索引叠份 / `quarterOf` 正则吃掉 `2026-Q3.md` 的 `3` ⇒ 分片静默失效），现在都有回归守卫。
**归档区带保留期（保留 4 季）**：`docs/roadmap/` 只留最近 **4** 个季度，更早的**移出仓库**（**不是删**）到
`backups/roadmap-archive/`（`.gitignore` 忽略 `backups/` ⇒ 离开版控、**仍在本机**；**归档器**只移不删 ——
删审计链是另一个决定，只由 `cleanup.js` 的显式档位做，见下）：
  · `node scripts/archive_roadmap.js --keep-quarters=4 --apply`（默认就是 4；`--keep-quarters=0` = 关闭清理）；
  · 约束门同名一条：磁盘上的**真季度**数 > 4 即失败并打印上面这条命令（`unknown` 这种非季度名永不清理）；
    上限 `maxQuarters` 与主文件/单片两个上限一样**只许调低**；
  · ⚠ 这条**在本仓当前状态下永远 no-op**（归档区只有 `2026-Q3` 一季）—— "移错 / 删了"只有端到端测试看得见：
    `test/test_constraints.js` §8 ④ 在临时目录里造 6 季，验"只剩 4 季 / 被移出的逐字节落在停车区 /
    零丢失 / 幂等 / `0` 关闭 / 非整数入参必须报错"。
**停车区（`backups/roadmap-archive/`）默认压缩；删除必须显式点名 + 先验 git**（2026-09-26；方案与实测见 `docs/停车区清理方案.md`）：
  · 移出的季度默认当场 gzip 成 `<季>.md.gz`（实测 **2.30x**，**内容一字不丢**：先内存回读比对、落盘后再验一次才删原件；
    任何一步失败都保留原件）；`--no-park-gzip` 保留原始 `.md`，`--keep-quarters=0` = 完全不管停车区；
    只认 `^\d{4}-Q\d(-\d+)?\.md$` —— 停车区里混进的其它文件**一个都不碰**；
  · `scripts/cleanup.js` 把它**报出来**；**默认路径（含全量 `--apply`）永远不碰停车区**，
    只有**显式** `--only=park --days=N --apply` 才删，而且**逐文件先验「内容能从 git 逐字节取回」**
    （`git cat-file blob HEAD:docs/roadmap/<同名>` 与本地**比内容**，不是比路径 —— 提交后又改过的会被拒；
    验不过要额外 `--force`）；年龄按**季度结束日**算（压缩会刷新 mtime，用 mtime 旧季度永远不到期）。
    归档分片已进 git（`4d64bb3`，6 文件逐字节验过）⇒ 之后移出的季度都"删得放心"；
    `pruneQuarters()` 移出前还会逐个分片验并打印 `✓ 都能从 git 取回` / `⚠ N/M 个不在 git 里`；
  · 同一份报告还会点出 `backups/` 里**判据碰不到的字节**（实测 **85.61 MB**：`longhist/` 44.34 + `pre_p2_data/` 40.79 + …）——
    老的清理规则只按 `*.bak / *.pre400 / *.tar.gz` 文件名匹配，**那些目录一直是隐形的**；逐目录退役判据见方案 §3；
  · 「停车区在哪/什么算停着的季度文件/季度结束多少天/能否从 git 取回」的**唯一真相源在归档器**：
    `node scripts/archive_roadmap.js --list-park`（JSON），`cleanup.js` 问它、不另抄正则。
`docs/roadmap/` 是**归档区**：里面的内容不要再改（要改就改主文件的新节；**分片是搬家，不是改写**）。
同类：`docs/deploy.md` 147KB、`docs/methodology.md` 100KB。
写完改动后：在 `docs/roadmap.md` 追加本轮小节（含实测数字），必要时同步 `docs/deploy.md` 的变更清单。
