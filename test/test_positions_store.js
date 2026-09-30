#!/usr/bin/env node
"use strict";
/* =============================================================================
 * test/test_positions_store.js — 持仓台账（`src/server/positions_store.js`）的专项套件
 *
 * 为什么单独一套：这里守的是**用户报的那类故障**——"持仓数据会丢"。
 *   2026-09-30 实测（探针 `archive/dev-scripts/_pos_loss_probe.js`，临时数据根 + 真 server.js）：
 *   `positions.json` 一旦读不出来（截断/权限/是目录），**旧实现**把它与"文件不存在"当成同一个分支
 *   ⇒ `GET /api/positions` 静默回 0 条 ⇒ 紧接着一次保存把空 store 写回盘 ⇒ 真持仓**永久丢失**。
 *   本套件把"读判据"与"写闸门"逐条钉死（纯离线、临时目录、不碰 data/）：
 *     ① 纯函数：旧版格式迁移 / 清洗（非法代码丢弃、数值 3 位小数、长文本截断）
 *     ② 读：**没有**（正常，可写）与**读不出来**（判不了，**禁写**）必须分得开
 *     ③ 损坏：先改名 `.corrupt-<ts>` **留证**（原件逐字节不改），再按空 store 继续
 *     ④ 写：原子（tmp + rename）/ 写前 .bak / 失败时不留 .tmp / 串行队列不互相覆盖
 *     ⑤ 接线：server.js 真的用这份唯一实现，且**读判据不通过时一个字都不写**
 * 用法：node test/test_positions_store.js
 * ==========================================================================*/
const fs = require("fs");
const os = require("os");
const path = require("path");

const DIR = path.resolve(__dirname, "..");
const MOD = path.join(DIR, "src", "server", "positions_store.js");
const PS = require(MOD);

let pass = 0, fail = 0;
const failures = [];
const chk = (label, cond, extra) => {
  if (cond) { pass++; console.log("  ✓ " + label + (extra ? " ｜ " + extra : "")); }
  else { fail++; failures.push(label); console.log("  ✗ " + label + (extra ? " ｜ " + extra : "")); }
};
const section = t => console.log("\n=== " + t + " ===");
const tmp = tag => fs.mkdtempSync(path.join(os.tmpdir(), "dsh-pos-" + tag + "-"));
const rm = d => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { } };
const readF = p => fs.readFileSync(p, "utf8");

const ROW = { code: "603893", name: "瑞芯微", cost: 190.071, shares: 200, stop: null, target: null, buyDate: "2026-09-21", note: "" };
const ROW2 = { code: "300058", name: "蓝色光标", cost: 13.875, shares: 4800, stop: 12.5, target: 15.5, buyDate: "2026-09-15", note: "不该丢" };
const TWO = [ROW, ROW2];

(async () => {
  /* ---------------- 1. 纯函数 ---------------- */
  section("1. 纯函数：旧版迁移 + 清洗");
  {
    const m1 = PS.migrate({ updated: "T", accounts: { admin: TWO } });
    chk("v2 结构原样返回（accounts 保持对象）", m1.migrated === false && m1.accounts.admin.length === 2, "migrated=" + m1.migrated);
    const m2 = PS.migrate({ updated: "T", positions: TWO });
    chk("旧版 { positions:[…] } 迁移到 admin", m2.migrated === true && m2.accounts.admin.length === 2 && m2.updated === "T");
    const m3 = PS.migrate({ accounts: [] });
    chk("accounts 是数组（行不像持仓）⇒ 不当成 v2（退回空 store）", m3.migrated === false && Object.keys(m3.accounts).length === 0);
    chk("null / 垃圾输入 ⇒ 空 store（不抛）", !!PS.migrate(null).accounts && !!PS.migrate("x").accounts);

    const cl = PS.cleanList([ROW, ROW2, { code: "abc" }, { code: "12" }, null,
      { code: "600000", name: "x".repeat(50), note: "y".repeat(200), cost: "13.14159" }]);
    chk("非法代码被丢弃（只认 6 位数字）", cl.length === 3, cl.map(x => x.code).join(","));
    chk("数值字段归一到 3 位小数", cl[2].cost === 13.142, "cost=" + cl[2].cost);
    chk("字符串按上限截断（name ≤20 / note ≤60）", cl[2].name.length === 20 && cl[2].note.length === 60);
    chk("空串/NaN 数值 ⇒ null（不当 0）", PS.cleanList([{ code: "600000", cost: "", shares: "x", stop: null }])[0].shares === null);
    chk("非数组 ⇒ 空数组（不抛）", PS.cleanList(null).length === 0 && PS.cleanList({}).length === 0);
    chk("清洗不改原对象（按值返回）", ROW.cost === 190.071);
  }

  /* ---------------- 2. 读：没有 vs 读不出来 ---------------- */
  section("2. 读：'没有'与'读不出来'必须分得开");
  {
    /* 2a 文件不存在 = 全新部署的正常初始状态 ⇒ ok，允许写 */
    const d = tmp("missing"), S = PS.create(d);
    const r = S.read();
    chk("文件不存在 ⇒ ok + missing（可写；不是错误）", r.ok === true && r.missing === true && Object.keys(r.store.accounts).length === 0);
    chk("路径由注入的根派生（不写死 data/）", r.path === path.join(d, "positions.json"), r.path);

    /* 2b 正常往返 */
    const w1 = await S.write({ accounts: { admin: TWO } });
    chk("写入成功", w1.ok === true);
    const r2 = S.read();
    chk("回读一致（2 条）", r2.ok && r2.store.accounts.admin.length === 2);
    chk("落盘内容与写入一致（代码/成本/目标价）",
      r2.store.accounts.admin[1].code === "300058" && r2.store.accounts.admin[1].cost === 13.875 && r2.store.accounts.admin[1].target === 15.5);
    chk("原子写：写完后不留 .tmp", !fs.existsSync(path.join(d, "positions.json.tmp")));
    chk("首次写入无旧内容 ⇒ 不生成 .bak（备份的是'旧内容'）", !fs.existsSync(path.join(d, "positions.json.bak")));

    /* 2c 第二次写 ⇒ 生成 .bak（最后一道人工救援） */
    const first = readF(path.join(d, "positions.json"));
    await S.write({ accounts: { admin: [ROW] } });
    chk("第二次写生成 .bak，内容 = 写前的上一份", fs.existsSync(path.join(d, "positions.json.bak")) && readF(path.join(d, "positions.json.bak")) === first);
    rm(d);

    /* 2d 文件是目录（权限/占位类故障的等价物）⇒ 判不了，**禁止写** */
    const d2 = tmp("dir"), S2 = PS.create(d2), P2 = path.join(d2, "positions.json");
    fs.mkdirSync(P2);
    const r3 = S2.read();
    chk("★ 文件存在但读不出来 ⇒ ok:false（**不许**当成'空持仓'）", r3.ok === false, r3.error || "");
    chk("★ 读不出来时说明'不写回'的理由（hint 非空）", !!r3.quarantineError);
    chk("读不出来时未擅自改盘上那份（目录仍在）", fs.statSync(P2).isDirectory());
    rm(d2);
  }

  /* ---------------- 3. 损坏：留证优先 ---------------- */
  section("3. 损坏：原件先留证，再按空 store 继续");
  {
    const d = tmp("corrupt"), S = PS.create(d), P = path.join(d, "positions.json");
    await S.write({ accounts: { admin: TWO } });
    /* 截断（模拟写一半 / 断电 / 磁盘满） */
    const truncated = '{"updated":"T","accounts":{"admin":[{"code":"6038';
    fs.writeFileSync(P, truncated, "utf8");
    const r = S.read();
    chk("损坏 ⇒ ok（留证成功 ⇒ 可以继续用空台账）", r.ok === true, r.error || "");
    chk("留证文件名是 positions.json.corrupt-<ts>", !!r.quarantined && /positions\.json\.corrupt-/.test(path.basename(r.quarantined)));
    chk("★ 留证内容是**原件逐字节**（不是'尽力解析出来的一部分'）", readF(r.quarantined) === truncated);
    chk("损坏信息如实带出（JSON 解析失败）", /JSON/.test(r.error || ""));
    chk("留证后原路径已被移走（不会两个文件都在）", !fs.existsSync(P));
    /* 留证之后：空台账可写，且这次写**不会**碰到留证文件 */
    const w = await S.write({ accounts: { admin: [ROW] } });
    chk("留证后仍可保存（用户能继续用）", w.ok === true);
    chk("★ 留证文件仍在（保存不许把它一起清掉）", fs.existsSync(r.quarantined) && readF(r.quarantined) === truncated);
    rm(d);

    /* 3b 留证失败 ⇒ 必须**收回写权限**（宁可这一轮存不进去，也不覆盖真持仓） */
    const d2 = tmp("quarfail"), P2 = path.join(d2, "positions.json");
    fs.writeFileSync(P2, "{bad json", "utf8");
    const fsx = Object.assign({}, fs, {
      renameSync: () => { const e = new Error("EPERM: operation not permitted"); e.code = "EPERM"; throw e; }
    });
    const S2 = PS.create(d2, { fs: fsx });
    const r2 = S2.read();
    chk("★ 留证失败 ⇒ ok:false（判不了就不许写）", r2.ok === false && !!r2.quarantineError, r2.quarantineError || "");
    chk("留证失败时原件还在原处（没被删/没被截断）", readF(P2) === "{bad json");
    rm(d2);
  }

  /* ---------------- 4. 形状不对（能解析）：能救的救、不能救的留证 ---------------- */
  section("4. 形状不对：解析成功 ≠ 形状对（旧实现在这里静默回空 ⇒ 下次保存覆盖真持仓）");
  {
    const put = txt => { const d = tmp("shape"); fs.writeFileSync(path.join(d, "positions.json"), txt, "utf8"); return { d, r: PS.create(d).read() }; };
    const rowsOf = r => Object.values(r.store.accounts || {}).reduce((a, x) => a + (Array.isArray(x) ? x.length : 0), 0);

    /* 4a 裸数组（老客户端 POST 裸数组、老格式）⇒ 救回 admin 名下 */
    const bare = put(JSON.stringify(TWO));
    chk("★ 顶层裸数组 ⇒ 迁移到 admin（2 行不丢）", bare.r.ok && bare.r.migrated && bare.r.store.accounts.admin.length === 2, "migratedFrom=" + bare.r.migratedFrom);
    chk("裸数组不该被当成损坏（没有 .shapes-bad / .corrupt）", !bare.r.shapeEvidence && !bare.r.quarantined);
    rm(bare.d);

    /* 4b accounts 字段是数组 ⇒ 救回 admin 名下 */
    const acc = put(JSON.stringify({ accounts: TWO }));
    chk("★ accounts 是数组 ⇒ 迁移到 admin（2 行不丢）", acc.r.ok && acc.r.migrated && acc.r.store.accounts.admin.length === 2, "migratedFrom=" + acc.r.migratedFrom);
    rm(acc.d);

    /* 4c 认不出的形状 ⇒ 留证（`.shapes-bad`，固定名）+ 按空台账读 + 原件逐字节不改 */
    const strange = [["未知对象 {\"rows\":[…]}", JSON.stringify({ rows: TWO })], ["标量 null", "null"],
      ["标量字符串", JSON.stringify("两条持仓")], ["accounts 不是对象/数组", JSON.stringify({ accounts: "x" })],
      ["positions 不是行数组", JSON.stringify({ positions: [{ nope: 1 }] })]];
    strange.forEach(([name, txt]) => {
      const { d, r } = put(txt);
      const base = path.basename(r.shapeEvidence || "");
      chk("★ 形状认不出 ⇒ 留证并说明（" + name + "）", r.ok && !!r.shapeEvidence && rowsOf(r) === 0 && /^positions\.json\.shapes-bad$/.test(base), base || r.error || "");
      if (r.shapeEvidence) chk("留证是**原件逐字节**（" + name + "）", readF(r.shapeEvidence) === txt);
      rm(d);
    });

    /* 4d 留证只存**第一次**（固定名，不许被后一份覆盖 —— 与 loop_ledger 的 shapeEvidence 同约定） */
    const d4 = tmp("shape2"), P4 = path.join(d4, "positions.json"), S4 = PS.create(d4);
    fs.writeFileSync(P4, JSON.stringify({ first: 1, rows: TWO }), "utf8");
    const r4a = S4.read();
    fs.writeFileSync(P4, JSON.stringify({ second: 2, rows: TWO }), "utf8");
    const r4b = S4.read();
    chk("★ 形状留证只存第一次（后一份不覆盖前一份）",
      !!r4a.shapeEvidence && r4a.shapeEvidence === r4b.shapeEvidence && /"first"/.test(readF(r4a.shapeEvidence)),
      "留证仍含 first=" + /"first"/.test(readF(r4a.shapeEvidence)));
    /* 4e 空对象是全新部署的合理初态 ⇒ **不**留证（否则每次全新部署都多一个噪音文件） */
    const empty = put("{}");
    chk("空对象 ⇒ 按空台账读、不留证（全新部署初态）", empty.r.ok && !empty.r.shapeEvidence && !empty.r.quarantined);
    rm(empty.d);
    /* 4f 留证文件不许被后续保存清掉 */
    const r4c = await S4.write({ accounts: { admin: [ROW] } });
    chk("★ 形状留证在后续保存之后仍在（保存不许把它清掉）", r4c.ok && fs.existsSync(r4a.shapeEvidence));
    rm(d4);
  }

  /* ---------------- 5. 写：原子 / 队列 ---------------- */
  section("4. 写：原子、失败不留半成品、串行不互相覆盖");
  {
    /* 4a rename 失败（磁盘满/被占用）⇒ 原文件完好、不留 .tmp */
    const d = tmp("atomic"), P = path.join(d, "positions.json"), S = PS.create(d);
    await S.write({ accounts: { admin: TWO } });
    const before = readF(P);
    const fsx = Object.assign({}, fs, { renameSync: () => { const e = new Error("ENOSPC: no space left on device"); e.code = "ENOSPC"; throw e; } });
    const S2 = PS.create(d, { fs: fsx });
    const w = await S2.write({ accounts: { admin: [ROW] } });
    chk("★ rename 失败 ⇒ write 返回 ok:false（不谎报成功）", w.ok === false && /ENOSPC/.test(w.error || ""), w.error || "");
    chk("★ 失败后盘上仍是**旧的全份**（不是写了一半的 JSON）", readF(P) === before);
    chk("失败后不留 .tmp（否则下次会被误当'一次未完成的写'）", !fs.existsSync(P + ".tmp"));

    /* 4b 串行队列：两次并发写不交错（最终是最后一次的内容，且两份都不是半截 JSON） */
    const fsl = Object.assign({}, fs, {
      writeFileSync: (p2, b, o) => {
        try { JSON.parse(String(b)); } catch (e) { badBodies.push(path.basename(p2) + "：" + e.message); }
        fs.writeFileSync(p2, b, o);
      }
    });
    const badBodies = [];
    const S3 = PS.create(d, { fs: fsl });
    const [wA, wB] = await Promise.all([S3.write({ accounts: { admin: [ROW2] } }), S3.write({ accounts: { admin: [ROW] } })]);
    chk("两次并发写都成功（队列没有把后一次丢掉）", wA.ok && wB.ok, JSON.stringify([wA.ok, wB.ok]));
    chk("★ 落定的每一份都是**合法且完整**的 JSON（没有写了一半的载荷）", badBodies.length === 0, badBodies.join("；") || "两处写入都合法");
    chk("最终内容 = 最后一次写的（队列按序落定）", JSON.parse(readF(P)).accounts.admin[0].code === "603893");
    rm(d);
  }

  /* ---------------- 5. 接线：server.js 用唯一实现且守写闸门 ---------------- */
  section("5. 接线：server.js（静态守卫，防这个坑再犯）");
  {
    const srv = readF(path.join(DIR, "server.js"));
    chk("server.js 引用唯一实现 src/server/positions_store.js", /require\("\.\/src\/server\/positions_store\.js"\)/.test(srv));
    chk("POS_PATH 由 store 实例给出（不再自己拼路径）", /const POS_PATH = posStore\.path/.test(srv));
    chk("★ 读判据不通过时不回 200（GET 说明原因）", /if \(!rr\.ok\) \{[\s\S]{0,400}?持仓文件读不出来/.test(srv));
    chk("★ 写闸门：读判据不通过时**拒绝保存**（不覆盖盘上那份）", /拒绝保存：盘上的持仓文件读不出来/.test(srv));
    chk("★ 写之前再读一次（异步读体的窗口里别人的改动不被抹掉）", /const rr2 = posStore\.read\(\)/.test(srv) && /拒绝保存：读不回当前持仓/.test(srv));
    chk("旧的两行实现已不存在（读失败⇒空 store 的写法不许复活）",
      !/function readPosStore\(\)/.test(srv) && !/function writePosStore\(store\)/.test(srv));
    chk("清单位置仍走同一份 cleanPositions（旧调用方兼容）", /const cleanPositions = list => posStore\._clean\(list\)/.test(srv));

    const storeSrc = readF(MOD);
    chk("★ 字节层收口到 ledger_file.js（positions_store 只留形状/迁移/清洗）",
      /require\("\.\/ledger_file\.js"\)/.test(storeSrc) && /LedgerFile\.create\(dir, FILE, deps\)/.test(storeSrc) &&
      !/fs\.writeFileSync\(/.test(storeSrc) && !/fs\.renameSync\(/.test(storeSrc) && !/fs\.existsSync\(/.test(storeSrc));
    const ledgerSrc = readF(path.join(DIR, "src", "server", "ledger_file.js"));
    chk("原子写用 tmp + rename（与 auth_core/auth_sessions 同法）", /const tmp = p \+ "\.tmp"/.test(ledgerSrc) && /fsx\.renameSync\(tmp, p\)/.test(ledgerSrc));
    chk("损坏留证的写法正是 .corrupt-<ts>（与 loop_ledger 同约定）", /CORRUPT_SUFFIX \+ "-" \+ SHA1_FREE_TS\(\)/.test(ledgerSrc) && /new Date\(\)\.toISOString\(\)\.replace\(\/\[:\.\]\/g, "-"\)/.test(ledgerSrc));
    chk("形状留证是固定名 .shapes-bad（只存第一次 —— 与 loop_ledger 的 shapeEvidence 同后缀）",
      /SHAPE_SUFFIX = "\.shapes-bad"/.test(ledgerSrc) && /已有更早的一份留证，本次不再覆盖/.test(ledgerSrc));
    chk("读判据不通过时 write() 拒写（blockWrite 闸门）", /if \(blockWrite\) return Promise\.resolve\(\{ ok: false, blocked: true/.test(ledgerSrc));
    chk("★ 写是**同步**执行（原来是 Promise 队列 ⇒ 下一次读会看到旧内容；实测两次 addSub 去重判据红、removeSub 被撤销）",
      /function write\(text\) \{\s*if \(blockWrite\)/.test(ledgerSrc) && /return Promise\.resolve\(res\);/.test(ledgerSrc) &&
      !/pendingText/.test(ledgerSrc) && !/let chain = Promise\.resolve\(\)/.test(ledgerSrc));
    chk("模块不读环境变量、根由调用方注入（可测 + 数据根纪律）", !/process\.env/.test(storeSrc) && !/process\.env/.test(ledgerSrc) && /function create\(dir/.test(storeSrc));

    /* ★ N299 的客户端守卫（"服务端回空、本地有 ⇒ 不许覆盖本地"）必须常驻：
     * 它在真浏览器里验过（探针 `_pos_client_probe.js`，11 项），但那条探针要 Chrome+服务、进不了离线门，
     * 所以在这里加一条**静态锁**——把服务端这条 500/空响应变成"本地缓存再也不被覆盖"的那行代码钉住。 */
    const cli = readF(path.join(DIR, "public", "js", "positions.js"));
    chk("★ 客户端守卫在：服务端回空而本地有时不覆盖本地（三连同句）",
      /positions\.length\s*&&\s*!j\.positions\.length/.test(cli) && /posDirty\s*=\s*true;\s*return;/.test(cli) && /posLoaded\s*=\s*true;\s*posDirty\s*=\s*true/.test(cli));
    chk("★ 本地缓存的键走按账号隔离的命名空间（同一浏览器切账号不串账）",
      /function posLocalKey\(\)\s*\{\s*return\s*"dsh_positions";\s*\}/.test(cli) && /const LS\b|LS\.getItem/.test(readF(path.join(DIR, "public", "js", "dashboard_boot.js"))));

    /* ---------------- 6. 同一族的其余台账（N302） ----------------
     * `ledger_file.js` 现在是**五个**台账的字节层；这里覆盖另外三个模块的**行为**：
     *   `alerts_stores.js`（push_subs/alerts_log）· `alerts_server.js`（转发）· `api_ledgers.js`（/api/sync 与 /api/push/*）。 */
    section("6. 同一族其余台账：alerts_stores / api_ledgers（行为判据，临时目录）");
    {
      const AS = require(path.join(DIR, "src", "server", "alerts_stores.js"));
      const d = tmp("alerts-store"), S6 = AS.init(d);
      const r0 = S6.subs.readState();
      chk("订阅表：文件不存在 ⇒ 可读空表（全新部署初态）", r0.ok === true && S6.subs.read().subs.length === 0);
      const a1 = S6.subs.add({ endpoint: "https://push.example/A", keys: { p256dh: "k", auth: "a" } }, "admin");
      const a2 = S6.subs.add({ endpoint: "https://push.example/A", keys: { p256dh: "k2", auth: "a2" } }, "admin");
      chk("订阅表：按 endpoint 去重（重复只更新）", a1.added === true && a2.added === false && a2.total === 1, JSON.stringify(a2));
      chk("订阅表：键值真的落了盘（原子写）", fs.existsSync(path.join(d, "push_subs.json")) && /push\.example\/A/.test(readF(path.join(d, "push_subs.json"))));
      chk("订阅表：删除生效", S6.subs.remove("https://push.example/A").removed === 1);
      /* 损坏 ⇒ 留证 + 拿回写权限（下一步能存） */
      fs.writeFileSync(path.join(d, "push_subs.json"), '{"subs":[{"endpoint":"x"', "utf8");
      const rz = S6.subs.readState();
      chk("★ 订阅表损坏 ⇒ 留证 `.corrupt-<ts>`（不静默当空）", !!rz.corrupt && /push_subs\.json\.corrupt-/.test(path.basename(rz.corrupt)), rz.corrupt || "");
      chk("★ 损坏留证后仍能继续登记订阅（用户侧可用）", S6.subs.add({ endpoint: "https://push.example/B", keys: { p256dh: "k", auth: "a" } }, "admin").added === true);
      /* 读不出来（目录占位）⇒ 拒写，原始目录不动 */
      const d2 = tmp("alerts-store2"), P2 = path.join(d2, "push_subs.json");
      fs.mkdirSync(P2);
      const S7 = AS.init(d2);
      const bad = S7.subs.add({ endpoint: "https://push.example/C", keys: { p256dh: "k", auth: "a" } }, "admin");
      chk("★ 订阅表读不出来 ⇒ 拒写且如实带 error（路由据此回 500）", !bad.added && !!bad.error && fs.statSync(P2).isDirectory());
      rm(d2);
      /* 告警历史：损坏 ⇒ 留证；`force` 是唯一允许覆盖的入口（--clear-log） */
      fs.writeFileSync(path.join(d, "alerts_log.json"), '{"items":[{"code":"600519"', "utf8");
      const lz = AS.init(d);
      const lr = lz.log.read();
      chk("★ 告警历史损坏 ⇒ 按空读 + 留证（不静默）", !!lr && lr.items.length === 0 && fs.readdirSync(d).some(f => /^alerts_log\.json\.corrupt-/.test(f)));
      chk("★ `--clear-log` 那条路（force）仍能清空", lz.log.write({ items: [] }, true) === true && JSON.parse(readF(path.join(d, "alerts_log.json"))).items.length === 0);
      rm(d);

      /* api_ledgers：唯一实现 + 只暴露 handle/init（server.js 委派它，不再自己实现） */
      const led = readF(path.join(DIR, "src", "server", "api_ledgers.js"));
      chk("★ /api/sync 与 /api/push/* 都住在 api_ledgers.js（唯一实现）",
        /p === "\/api\/sync"/.test(led) && /\/api\/push\/key/.test(led) && /\/api\/push\/subscribe/.test(led));
      chk("★ 写闸门在：配置读不出来时**拒写**（POST 不回 200）", /拒绝保存：盘上的配置读不出来/.test(led));
      chk("★ 同步白名单仍在（perm 等 15 个键）", /const SKEY = new Set\(\[/.test(led) && /"perm"\]/.test(led));
      chk("★ 订阅的错误分类：读不出来/写入被拒 ⇒ 500，参数错 ⇒ 400",
        /读不出来\|写入被拒/.test(led) && /codeOf/.test(led));
      chk("api_ledgers 只导出 init/handle（不 require server.js，成环会被层门禁抓）",
        /module\.exports = \{ init: init, handle: handle/.test(led) && !/require\("\.\.\/\.\.\/server\.js"\)/.test(led));
      chk("alerts_server 的订阅/日志符号转发到 alerts_stores（对外签名不变）",
        /const addSub = \(sub, user\) => Stores\.subs\.add/.test(readF(path.join(DIR, "src", "server", "alerts_server.js"))));
    }
  }

  console.log("\n" + (fail ? "✗ 失败 " + fail + " 项" : "✓ 全部通过（" + pass + " 项）"));
  if (fail) console.log("失败项：\n  - " + failures.join("\n  - "));
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error("套件自身抛错：" + (e && e.stack)); process.exit(1); });
