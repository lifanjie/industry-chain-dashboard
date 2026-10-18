/* =============================================================================
 * dsh_env.js — 给 `dsh headless` 子进程准备**凭据环境**（`DEEPSEEK_API_KEY`）的唯一实现。
 *
 * 为什么需要（2026-10-19 实测）：桌面 profile 的默认模型走 `deepseek-account`（账号登录），
 *   而 `headless` profile 走 `deepseek-official` + API key ⇒ 无人值守那条链（环路的 `agent.dossier`、
 *   22:00 的消息面 agent）每次都在 **1.8 秒**内以
 *     `MISSING_CREDENTIAL: llm-deepseek: no API key for provider route "deepseek-official"`
 *   退出。两份台账（`<数据根>/loop_agent_runs.json` / `news_agent_runs.json`）因此一次成功记录都没有。
 *   而那把 key **已经在这台机器上**：`<DSH_HOME>/.credentials.yaml` 的 `refs.DEEPSEEK_API_KEY`
 *   （DSH 的 Web「Models」页写进去的就是它）。这里只做一件事：把它交给 headless 子进程的 env。
 *
 * 纪律三条（都是「判不了就说判不了」的同一课）：
 *   ① **环境里已有就以环境为准** —— 显式覆盖优先，也避免凭据文件过期时把新值盖掉；
 *   ② 读不出来（没有文件 / 没有这一项 / 值是 `${env:…}` 这类**引用**）⇒ 返回 `null` + `why`，
 *      **不塞空值、不假装有**；子进程照旧报 MISSING_CREDENTIAL —— 那才是诚实的行为；
 *   ③ **密钥值永远不进日志、也不进返回值的诊断字段**（只回 `from` / `why` / `path`），
 *      所以本模块的返回值可以安全打印、可以整体写进台账。
 *
 * ⚠ 只认 `<DSH_HOME>` 下的那一个文件（`DSH_HOME` 优先，否则 `~/.dsh`）—— 不去翻 profiles 目录：
 *   headless 与 desktop 共用的是**同一个** DSH_HOME 凭据存储（实测 headless 读不到它才报的错，
 *   不是"存在别处"）。
 * ==========================================================================*/
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");

const KEY = "DEEPSEEK_API_KEY";
/** DSH 的凭据文件名（与 `@deepseek-ai/dsh-credentials` 的存储同名）。 */
const CRED_FILE = ".credentials.yaml";

/** `<DSH_HOME>`：环境变量优先，否则 `~/.dsh`（与 DSH 自己的默认一致）。 */
function dshHome(env) {
  const e = env || process.env;
  const raw = String(e.DSH_HOME || "").trim();
  return raw || path.join(os.homedir(), ".dsh");
}

/** 去掉 YAML 标量的引号与行尾注释（只处理本文件里会出现的形状，不假装是完整 YAML 解析器）。 */
function scalar(v) {
  let s = String(v == null ? "" : v).trim();
  if (!s) return "";
  const q = s[0];
  if ((q === '"' || q === "'") && s.length >= 2) {
    const end = s.indexOf(q, 1);
    if (end > 0) return s.slice(1, end);
  }
  const hash = s.search(/\s#/);
  if (hash > 0) s = s.slice(0, hash).trim();
  return s;
}

/**
 * 从凭据文件的 `refs:` 段里取一个值。
 * @returns {{value:string|null, why:string}} 取不到时 `value:null` 且 `why` 说清是哪一步（**不抛**）
 */
function refValue(text, name) {
  const lines = String(text == null ? "" : text).split(/\r?\n/);
  let inside = false, seenSection = false;
  for (const line of lines) {
    if (/^refs:\s*(#.*)?$/.test(line)) { inside = true; seenSection = true; continue; }
    if (!inside) continue;
    /* 离开 `refs:`：第一个**顶格**且非空、非注释的行（`records:` 等） */
    if (/^\S/.test(line) && !/^\s*#/.test(line)) { inside = false; continue; }
    const m = /^\s+([A-Za-z0-9_]+)\s*:\s*(.*)$/.exec(line);
    if (!m || m[1] !== name) continue;
    const raw = scalar(m[2]);
    if (!raw) return { value: null, why: "`refs." + name + "` 存在但**值是空的**" };
    if (/^\$\{.*\}$/.test(raw) || /^env[:.]/.test(raw)) {
      return { value: null, why: "`refs." + name + "` 是一条**环境变量引用**（" + raw + "），不是可直接使用的密钥" };
    }
    return { value: raw, why: "" };
  }
  return { value: null, why: seenSection ? ("`refs:` 段里没有 `" + name + "`") : "凭据文件里没有 `refs:` 段" };
}

/**
 * 从 `<DSH_HOME>/.credentials.yaml` 读 `refs.DEEPSEEK_API_KEY`。
 * @param {string} [home] 覆盖 DSH_HOME（测试注入用）
 * @param {{fs?:object}} [deps] 注入文件系统（测试用假 fs）
 * @returns {{key:string|null, path:string, why:string}}
 */
function readApiKey(home, deps) {
  const fsx = (deps && deps.fs) || fs;
  const p = path.join(String(home || dshHome()), CRED_FILE);
  let txt;
  try { txt = fsx.readFileSync(p, "utf8"); }
  catch (e) {
    const enoent = !!(e && e.code === "ENOENT");
    return { key: null, path: p, why: enoent ? ("没有凭据文件 " + p) : ("凭据文件**读不出来**：" + p + "（" + String((e && e.message) || e) + "）") };
  }
  const r = refValue(txt, KEY);
  return { key: r.value, path: p, why: r.why };
}

/**
 * headless 子进程该拿到的环境：`base` 的副本 + （必要时）`DEEPSEEK_API_KEY`。
 * @param {object} [base] 基线环境（默认 `process.env`）
 * @param {{home?:string, deps?:object}} [opts]
 * @returns {{env:object, from:"env"|"credentials"|"none", why:string, path:string}}
 *   `from:"credentials"` 只说明"这次是从凭据文件取的"，**不含值本身**。
 */
function headlessEnv(base, opts) {
  const o = opts || {};
  const env = Object.assign({}, base === undefined ? process.env : base);
  const cur = String(env[KEY] || "").trim();
  if (cur) return { env: env, from: "env", why: "", path: "" };
  const r = readApiKey(o.home, o.deps);
  if (r.key) { env[KEY] = r.key; return { env: env, from: "credentials", why: "", path: r.path }; }
  return { env: env, from: "none", why: r.why, path: r.path };
}

module.exports = { KEY, CRED_FILE, dshHome, scalar, refValue, readApiKey, headlessEnv };
