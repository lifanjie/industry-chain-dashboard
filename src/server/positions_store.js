/* =============================================================================
 * positions_store.js — 持仓台账（positions.json）的**唯一实现**
 *
 * 为什么要有这个文件（2026-09-30 实测缺陷）：
 *   原来这段逻辑长在 `server.js` 里，读失败与"文件不存在"是**同一个分支**
 *   （`try { readFileSync + JSON.parse } catch { return { accounts: {} } }`）。
 *   实测（探针 `archive/dev-scripts/_pos_loss_probe.js`，临时数据根 + 真服务）：
 *     · positions.json 被截断/损坏 ⇒ `GET /api/positions` 回 **0 条**（真持仓还在盘上，只是读不出来）
 *     · 紧接着任何一次保存（前端一打开就 PUT 全量）⇒ 把**空 store** 写回盘
 *       ⇒ `603893 瑞芯微` / `300058 蓝色光标` 两条真持仓**永久丢失**（只剩上一份 .bak 能救）
 *   本仓已有同类教训与处置（`auth_core`：users.json 解析失败**拒绝启动**，不当作空库；
 *   `loop_ledger`：台账损坏先改名 `.corrupt-<ts>` **留证**再重开）。
 *   这里照同一套规矩办：
 *     ① **读不出来 ≠ 空**：`read()` 用 `ok:false` 如实说出"判不了"；
 *     ② 损坏的**原件先留证**（改名 `.corrupt-<ts>`，一字节不改），再按空 store 继续；
 *        留证失败（只读卷/权限/被占用）⇒ **收回写权限**（`ok:false` + `quarantineError`），
 *        宁可这一轮存不进去，也绝不把用户的真持仓覆盖成空；
 *     ③ **原子写**（`<file>.tmp` → `renameSync`，与 `auth_core`/`auth_sessions`/`chain_run_log` 同法）：
 *        写一半被读到是"读到半截 JSON"的经典来源，rename 之后读方只可能看到旧全份或新全份；
 *     ④ `.bak` 仍在写前留一份（只在有新内容时写），且 `.bak` **只增不删** —— 它是最后一道人工救援。
 *
 * 结构（v2）：{ updated, accounts: { "<用户名>": [ {code,name,cost,shares,stop,target,buyDate,note} ] } }
 * 兼容旧版：{ updated, positions:[...] } ⇒ 迁移到 admin 名下（**不在这里写回**，由调用方决定）
 *
 * 只依赖 Node 内置模块；不读环境变量（根由调用方注入 `create(dir)`）—— 这样测试能指向临时目录，
 * 也符合 lint 的 `check_data_paths`（数据路径由数据根派生）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const path = require("path");

const FILE = "positions.json";
const MIN_BAK = 40;        // 比这短的旧内容不值得备份（也避免把空白文件当备份）

/* 旧版格式 → v2（纯函数，便于单测） */
function migrate(j) {
  if (j && j.accounts && typeof j.accounts === "object" && !Array.isArray(j.accounts)) {
    return { updated: j.updated || null, accounts: j.accounts, migrated: false };
  }
  if (j && Array.isArray(j.positions)) return { updated: j.updated || null, accounts: { admin: j.positions }, migrated: true };
  return { updated: null, accounts: {}, migrated: false };
}

/* 清洗一条持仓（纯函数）：只认 6 位代码、数值字段取 3 位小数、字符串按上限截断 */
function cleanOne(x, n) {
  if (!x || !/^\d{6}$/.test(String(x.code || ""))) return null;
  return {
    code: String(x.code),
    name: String(x.name || "").slice(0, 20),
    cost: n(x.cost),
    shares: n(x.shares),
    stop: n(x.stop),
    target: n(x.target),
    buyDate: String(x.buyDate || "").slice(0, 10),
    note: String(x.note || "").slice(0, 60)
  };
}
function cleanList(list) {
  if (!Array.isArray(list)) return [];
  const n = v => (v == null || v === "" || isNaN(parseFloat(v))) ? null : Math.round(parseFloat(v) * 1000) / 1000;
  const out = [];
  list.forEach(x => { const r = cleanOne(x, n); if (r) out.push(r); });
  return out;
}

/* `deps.fs` 只为测试注入（模拟 ENOSPC / EPERM / 写一半）；生产一律用真 fs。
 * 之所以要能注入：这份模块的**全部价值**就在"坏情况下会发生什么"，而坏情况没法靠真磁盘造出来。 */
function create(dir, deps) {
  const fsx = (deps && deps.fs) || fs;
  const p = path.join(dir, FILE);
  let chain = Promise.resolve();     // 写队列：同进程内串行（Node 单进程 ⇒ 足够挡住并发 POST 互相覆盖）

  /* 读：**区分**"没有"与"读不出来"，损坏先留证。
   * 返回 { path, ok, store, error, quarantined, quarantineError, missing, migrated }
   *   ok:false ⇒ 调用方**不许**把结果当内容写回（写会丢数据） */
  function read() {
    let raw = null;
    try {
      if (!fsx.existsSync(p)) return { path: p, ok: true, store: { updated: null, accounts: {} }, missing: true, migrated: false };
      raw = fsx.readFileSync(p, "utf8");
    } catch (e) {
      /* 存在但读不出来：权限 / 是目录 / I/O —— 判不了，绝不当作空 */
      return { path: p, ok: false, store: { updated: null, accounts: {} }, error: e.message,
        quarantineError: "文件存在但读不出来（" + e.message + "）⇒ 保留原件、本轮不写回" };
    }
    let j = null, parseErr = null;
    try { j = JSON.parse(raw); } catch (e) { parseErr = e.message; }
    if (parseErr) {
      /* 损坏：先**留证**（改名，一字节不改），再按空 store 继续。这是"救得回来"的前提。
       * ⚠ 并发/重入：另一个实例可能已经把它改名走了（文件在 rename 之前消失）—— 那说明**留证
       *   已经发生过了**，按"已留证"处理，不要判失败（否则会把一次正常的保存拒掉）。 */
      const bad = p + ".corrupt-" + new Date().toISOString().replace(/[:.]/g, "-");
      let saved = null, why = null;
      try {
        if (!fsx.existsSync(p)) { saved = bad; why = "文件已被其它实例留证"; }
        else { fsx.renameSync(p, bad); saved = bad; }
      } catch (e) { why = e.message; }
      if (!saved) {
        return { path: p, ok: false, store: { updated: null, accounts: {} }, error: "JSON 解析失败：" + parseErr,
          quarantineError: "损坏留证失败（" + why + "）⇒ 保留原件、本轮不写回" };
      }
      return { path: p, ok: true, store: { updated: null, accounts: {} }, error: "JSON 解析失败：" + parseErr,
        quarantined: saved, quarantineNote: why, migrated: false };
    }
    const m = migrate(j);
    return { path: p, ok: true, store: { updated: m.updated, accounts: m.accounts }, migrated: m.migrated, migratedFrom: m.migrated ? "旧版 { positions:[…] }" : null };
  }

  /* 写：串行 + 原子 + 写前备份。返回 { ok, error, bak } */
  function write(store) {
    const run = () => {
      try {
        const body = JSON.stringify({ updated: new Date().toISOString(), accounts: (store && store.accounts) || {} }, null, 1);
        try { fsx.mkdirSync(path.dirname(p), { recursive: true }); } catch (e) { /* 建不了就让写操作如实报错 */ }
        let bak = false;
        try {
          if (fsx.existsSync(p)) {
            const cur = fsx.readFileSync(p, "utf8");
            if (cur && cur.length > MIN_BAK) { fsx.writeFileSync(p + ".bak", cur); bak = true; }
          }
        } catch (e) { /* 备份失败不阻塞写入 */ }
        const tmp = p + ".tmp";
        fsx.writeFileSync(tmp, body);
        fsx.renameSync(tmp, p);
        return { ok: true, bak: bak, path: p };
      } catch (e) {
        /* 写失败：把可能残留的 .tmp 清掉，别让它伪装成"未完成的一次写" */
        try { fsx.unlinkSync(p + ".tmp"); } catch (e2) { }
        return { ok: false, error: e.message, path: p };
      }
    };
    chain = chain.then(run, run);
    return chain;
  }

  return { path: p, read: read, write: write, _clean: cleanList };
}

module.exports = { create: create, migrate: migrate, cleanList: cleanList, FILE: FILE, MIN_BAK: MIN_BAK };
