/* 反向验证 nginx_lint.js 的 HTTPS 守卫：故意把每一处改坏，经**真实 CLI 子进程**确认会被抓出来。
 * （nginx_lint.js --selftest 是进程内自测；这里是独立可执行文件走 CLI，覆盖"只在进程内自测"的盲区。）
 *
 * 两个前提，都踩过坑：
 *   1. 用 Node 读写（byte-exact UTF-8），避免 PowerShell 5.1 默认编码把中文写坏导致假失败；
 *   2. 改配置必须**锚定到真正的指令行**，不能用裸字符串 replace ——
 *      证书路径在注释里也出现过（chmod 示例），裸替换会先命中注释，
 *      结果是"变异生效了但真指令没变"，用例静默失效（曾因此误判守卫失灵）。 */
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const { execFileSync } = require("child_process");

const src = fs.readFileSync(path.join(__dirname, "..", "deploy", "nginx-dashboard.conf"), "utf8");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "nglint-"));

/* 只改未注释的指令行（^ 后面允许缩进；整行注释以 # 开头，不会命中） */
const setCertPath = (p) => (s) => s.replace(/^([ \t]*ssl_certificate[ \t]+)\S+;/m, "$1" + p + ";");

const cases = [
  ["a_forwarded_proto_变回$scheme",
    s => s.replace(/proxy_set_header X-Forwarded-Proto https;/g, "proxy_set_header X-Forwarded-Proto $scheme;"),
    /Forwarded/i],
  ["b_cert与key同一文件",
    s => s.replace(/^([ \t]*ssl_certificate_key[ \t]+)\S+;/m, (m0, p1, off, all) => {
      const certPath = (/^[ \t]*ssl_certificate[ \t]+(\S+);/m.exec(all) || [])[1];
      return certPath ? p1 + certPath + ";" : m0;
    }), /同一个文件/],
  ["c_80端口直接代理(不跳转)",
    s => s.replace("return 301 https://$host$request_uri;", "proxy_pass http://127.0.0.1:8008;"),
    /直接代理/],
  ["d_删掉ssl_certificate",
    s => s.replace(/^[ \t]*ssl_certificate[ \t][^\r\n]*\r?\n/m, ""),
    /没有 ssl_certificate/],
  ["e_删掉某个X-Forwarded-Proto",
    s => s.replace(/^[ \t]*proxy_set_header X-Forwarded-Proto https;[ \t]*\r?\n/m, ""),
    /Forwarded/i],
  ["f_证书名与server_name不是同域",
    setCertPath("/etc/ssl/example.com.pem"), /不是同一个域/],
];

let caught = 0;
for (const [name, fn, expect] of cases) {
  const mutated = fn(src);
  if (mutated === src) { console.log(`\n!!!! ${name}: 变异未生效，用例本身有问题`); continue; }
  const f = path.join(dir, name.slice(0, 1) + ".conf");
  fs.writeFileSync(f, mutated);
  let out = "", code = 0;
  /* ★ 工程化 P2：lint 与本文件同目录，用 __dirname 定位 —— 不能再靠 CWD 里的裸文件名
   * （搬迁后 CWD 是仓库根、脚本在 tools/，裸名会 ENOENT ⇒ 六个用例全变"漏掉"）。 */
  try { out = execFileSync(process.execPath, [path.join(__dirname, "nginx_lint.js"), f], { encoding: "utf8" }); }
  catch (e) { out = (e.stdout || "") + (e.stderr || ""); code = e.status; }
  const hits = out.split(/\r?\n/).filter(l => /✗|⚠/.test(l));
  /* 用与本用例对应的期望模式匹配，避免"随便报个警告就算抓到"的宽松误判 */
  const relevant = hits.filter(l => expect.test(l));
  const good = relevant.length > 0;
  if (good) caught++;
  console.log(`\n[${good ? "抓到" : "漏掉"}] ${name}  exit=${code}`);
  relevant.forEach(l => console.log("     " + l.trim()));
  if (!relevant.length) console.log("     期望命中 " + expect + "，实际：" + (hits.join(" ｜ ") || "无告警"));
}
console.log(`\n===== ${caught}/${cases.length} 个损坏用例被 lint 抓到 =====`);
fs.rmSync(dir, { recursive: true, force: true });
process.exit(caught === cases.length ? 0 : 1);
