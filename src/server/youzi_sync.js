/* =============================================================================
 * youzi_sync.js — 游资名单的**定时同步**（★ 2026-12-03）
 *
 * 数据源（免费、公开）：`quantskills/skill-b7-lhb-monitor` 的 `chore/pandadata-1.0.6` 分支里的
 *   席位标签 CSV（`开发产物/references/seat_data/youzi-seat-label-collection-*.csv`）。
 *   ⚠ 本机 `raw.githubusercontent.com` / `github.com` **不通**，只有 `api.github.com` 通 ⇒ 走 API：
 *     · 最新提交：`/repos/{repo}/commits?sha={branch}&per_page=1`
 *     · 文件内容：`/contents/{path}?ref={sha}`（≤1MB 直出 base64；再大就走 `/git/blobs/{sha}`）
 *
 * 做什么：提交变了 → 取 CSV → 交给**唯一实现** `tools/youzi_seats_update.js --out=<覆盖档>` 写
 *   `data/youzi/seats.json`（运行时覆盖档）。**永不改 `src/`**（不脏工作区、不用重启），
 *   页面下一次 `/api/lhb` 就按新名单打标（`youzi_seats_live` 按 mtime 读）。
 *
 * 纪律：
 *   · 提交 sha 没变 ⇒ 只更新 `checkedAt`，**不写覆盖档**（幂等，一天多次跑也安全）；
 *   · 任何一步失败 ⇒ 旧覆盖档原样保留、`upstream.json` 记 `lastError`，**不写半成品**；
 *   · 时钟点：每天 07:10 / 12:10 / 18:40（+ 启动后 5 分钟若 >24h 未查补一次）；
 *   · API 预算：每次 1–2 请求 × 3 次/天（未认证 60/h 上限，远够）。
 *
 * 用法：node src/server/youzi_sync.js --once [--dry] [--json]
 * 判据：node test/test_lhb_youzi.js（§9 注入 fetch，零网络）
 * ==========================================================================*/
"use strict";
const fs = require("fs"), path = require("path");
const { execFileSync } = require("child_process");

const UPSTREAM = {
  repo: "quantskills/skill-b7-lhb-monitor",
  branch: "chore/pandadata-1.0.6",
  path: "开发产物/references/seat_data/youzi-seat-label-collection-2026-06-24.csv"
};
const MINUTES = [7 * 60 + 10, 12 * 60 + 10, 18 * 60 + 40];
const META = "upstream.json";
let _lastTick = "";

const metaOf = dir => path.join(dir, "youzi", META);
const incomingOf = (dir, sha) => path.join(dir, "youzi", "incoming", String(sha).slice(0, 12) + ".csv");
const overlayOf = dir => path.join(dir, "youzi", "seats.json");

function readMeta(dir) { try { return JSON.parse(fs.readFileSync(metaOf(dir), "utf8")); } catch (e) { return {}; } }
function writeJson(p, obj) { fs.mkdirSync(path.dirname(p), { recursive: true }); const tmp = p + ".tmp"; fs.writeFileSync(tmp, JSON.stringify(obj)); fs.renameSync(tmp, p); }

/** GitHub API GET（注入点：测试可替换）。 */
function httpJson(url) {
  const { get } = require("https");
  return new Promise((resolve, reject) => {
    const req = get(url, { headers: { "User-Agent": "dsh-youzi-sync", "Accept": "application/vnd.github+json" }, timeout: 10000 }, res => {
      let b = ""; res.setEncoding("utf8");
      res.on("data", d => { b += d; });
      res.on("end", () => {
        if (res.statusCode >= 400) return reject(new Error("GitHub " + res.statusCode + " " + String(b).slice(0, 120)));
        try { resolve(JSON.parse(b)); } catch (e) { reject(new Error("非法 JSON：" + String(b).slice(0, 80))); }
      });
    });
    req.on("timeout", () => { req.destroy(new Error("超时 10s")); });
    req.on("error", reject);
  });
}

/**
 * 同步一次。`opts` = { dir, fetch, dry, run, now }（都可注入，测试零网络）。
 * @returns {Promise<{ok:boolean, noop?:boolean, sha?:string, date?:string, n?:number, wrote?:any, why?:string}>}
 */
async function syncOnce(opts) {
  const o = opts || {};
  const dir = o.dir || require("../../data_root.js").DATA;
  const getJ = o.fetch || httpJson;
  const run = o.run || ((args) => execFileSync(process.execPath, args, { cwd: path.join(__dirname, "..", ".."), encoding: "utf8", timeout: 120000 }));
  const now = o.now || new Date();
  const meta = readMeta(dir);
  const base = "https://api.github.com/repos/" + UPSTREAM.repo;
  let sha = null, date = null;
  try {
    const cs = await getJ(base + "/commits?sha=" + encodeURIComponent(UPSTREAM.branch) + "&per_page=1");
    const c0 = (Array.isArray(cs) && cs[0]) || {};
    sha = c0.sha || null;
    date = (c0.commit && c0.commit.committer && c0.commit.committer.date) || null;
    if (!sha) return { ok: false, why: "提交列表为空（分支/仓库改名？）" };
  } catch (e) { return { ok: false, why: "查提交失败：" + e.message }; }
  const day = String(date || "").slice(0, 10) || now.toISOString().slice(0, 10);
  if (meta.sha === sha) {
    if (!o.dry) writeJson(metaOf(dir), Object.assign({}, meta, { checkedAt: now.toISOString(), branch: UPSTREAM.branch }));
    return { ok: true, noop: true, sha: sha, date: date, why: "上游提交未变" };
  }
  if (o.dry) return { ok: true, dry: true, sha: sha, date: date, why: "上游有新提交（dry-run 不下载）" };
  let csv = null;
  try {
    const body = await getJ(base + "/contents/" + UPSTREAM.path.split("/").map(encodeURIComponent).join("/") + "?ref=" + encodeURIComponent(sha));
    if (!body || !body.content) throw new Error("contents 无 content 字段");
    csv = Buffer.from(body.content, "base64");
  } catch (e) { return { ok: false, sha: sha, why: "取 CSV 失败：" + e.message }; }
  const inc = incomingOf(dir, sha);
  fs.mkdirSync(path.dirname(inc), { recursive: true });
  fs.writeFileSync(inc, csv);
  let out = "";
  try {
    out = run(["tools/youzi_seats_update.js", "--from=" + inc, "--version=" + day, "--source=" + UPSTREAM.repo + "@" + String(sha).slice(0, 10), "--include-c", "--out=" + overlayOf(dir)]);
  } catch (e) {
    writeJson(metaOf(dir), Object.assign({}, meta, { sha: meta.sha || null, checkedAt: now.toISOString(), lastError: "更新器失败：" + String((e && e.message) || e).slice(0, 200) }));
    return { ok: false, sha: sha, why: "更新器失败：" + String((e && e.message) || e).slice(0, 200) };
  }
  const n = (() => { try { return Object.keys(JSON.parse(fs.readFileSync(overlayOf(dir), "utf8")).seats || {}).length; } catch (e) { return null; } })();
  if (!fs.existsSync(overlayOf(dir))) return { ok: false, sha: sha, why: "更新器没有写出覆盖档" };
  writeJson(metaOf(dir), { branch: UPSTREAM.branch, sha: sha, date: date, checkedAt: now.toISOString(), appliedAt: now.toISOString(), n: n });
  return { ok: true, sha: sha, date: date, n: n, wrote: overlayOf(dir), log: String(out || "").slice(-300) };
}

/** 启动定时器（boot_timers 调用；失败不抛）。 */
function start(opts) {
  const o = opts || {};
  const dir = o.dir || require("../../data_root.js").DATA;
  const tick = () => {
    try {
      const now = new Date();
      const hm = now.getHours() * 60 + now.getMinutes();
      const key = now.toISOString().slice(0, 10);
      const meta = readMeta(dir);
      const stale = !meta.checkedAt || (Date.now() - Date.parse(meta.checkedAt) > 24 * 3600 * 1000);
      const slot = MINUTES.some(m => hm >= m && hm < m + 2);     /* 2 分钟窗口，容忍 tick 抖动 */
      if (slot && _lastTick !== key + ":" + slot) {
        const slotKey = key + ":" + Math.floor(hm / 60);
        if (_lastTick === slotKey) return;
        _lastTick = slotKey;
        syncOnce({ dir: dir }).then(r => console.log("[youzi-sync] " + (r.ok ? (r.noop ? "无变化" : "已更新 " + r.n + " 席") : "失败：" + r.why))).catch(() => null);
      } else if (stale && hm >= 8 * 60) {
        const bootKey = key + ":boot";
        if (_lastTick === bootKey) return;
        _lastTick = bootKey;
        syncOnce({ dir: dir }).then(r => console.log("[youzi-sync] 启动补查 " + (r.ok ? (r.noop ? "无变化" : "已更新 " + r.n + " 席") : "失败：" + r.why))).catch(() => null);
      }
    } catch (e) { console.log("[youzi-sync] tick 异常：" + ((e && e.message) || e)); }
  };
  setInterval(tick, 60 * 1000);
  setTimeout(tick, 5 * 1000);
  try { tick(); } catch (e) { /* 启动即算一次 */ }
}

if (require.main === module) {
  const KNOWN = ["--once", "--dry", "--json", "--help", "-h"];
  const g = require("../shared/cli_flags.js").apply(process.argv.slice(2), KNOWN, "用法：node src/server/youzi_sync.js --once [--dry] [--json]");
  if (g.exit !== null) process.exit(g.exit);
  const args = process.argv.slice(2);
  const DATA = require("../../data_root.js").DATA;
  syncOnce({ dir: DATA, dry: args.indexOf("--dry") >= 0 }).then(r => {
    if (args.indexOf("--json") >= 0) console.log(JSON.stringify(r, null, 1));
    else console.log((r.ok ? "✓ " : "✗ ") + (r.noop ? "无变化（" + (r.date || "") + "）" : (r.ok ? "已更新 " + r.n + " 席 → " + r.wrote : "失败：" + r.why)));
    process.exit(r.ok ? 0 : 1);
  }).catch(e => { console.error("✗ " + ((e && e.stack) || e)); process.exit(1); });
}

module.exports = { syncOnce, start, httpJson, readMeta, overlayOf, incomingOf, metaOf, UPSTREAM, MINUTES };
