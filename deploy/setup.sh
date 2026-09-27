#!/usr/bin/env bash
# 产业链监控看板 · 腾讯云轻量服务器一键部署脚本
# 用法：在服务器上 cd 到项目目录后执行  bash deploy/setup.sh
# 作用：安装 Node.js(如缺失) → 确保文件在 /opt/dashboard → 安装 systemd 服务 → 启动并自检
set -e

APP_DIR="/opt/dashboard"
PORT="${PORT:-8008}"
# ★ 堆上限（2026-09-25 补，同日随面板缓存 LRU 更新数字）：收盘链的 doPicks 是**同进程**跑
#   picksCore.refresh。加 LRU 之前峰值 3.6–4.1GB（面板缓存无上限），OOM 会**整个进程退出**；
#   现在实测峰值约 2.5–2.9GB（`--export` / `--reexport` 在 3072MB 堆下跑通）。
#   `--expose-gc`：让 picks_core 在安全点主动回收（没带就是空操作），
#   实测峰值 2.5–2.9GB → **约 1.8GB**，所以默认带上。HEAP_MB 默认 4096（够 + 留余量）。
EXPOSE_GC="${EXPOSE_GC:---expose-gc}"
HEAP_MB="${HEAP_MB:-4096}"
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> 1/4 检查 Node.js"
if ! command -v node >/dev/null 2>&1; then
  echo "未检测到 node，尝试安装 Node.js 20 ..."
  installed=""
  if command -v apt-get >/dev/null 2>&1; then
    curl -fsSL https://deb.nodesource.com/setup_20.x | bash - && apt-get install -y nodejs && installed=1
  elif command -v yum >/dev/null 2>&1 || command -v dnf >/dev/null 2>&1; then
    curl -fsSL https://rpm.nodesource.com/setup_20.x | bash - && (yum install -y nodejs || dnf install -y nodejs) && installed=1
  fi
  if [ -z "$installed" ] || ! command -v node >/dev/null 2>&1; then
    echo "  官方源安装失败（大陆 ECS 常见，访问 nodesource 慢/超时），改用 npmmirror 国内镜像二进制安装 ..."
    VER=v20.19.0
    curl -fsSL "https://npmmirror.com/mirrors/node/${VER}/node-${VER}-linux-x64.tar.xz" -o /tmp/node.tar.xz
    if command -v xz >/dev/null 2>&1 || command -v tar >/dev/null 2>&1; then
      tar -xf /tmp/node.tar.xz -C /usr/local --strip-components=1 || { yum install -y xz 2>/dev/null || dnf install -y xz 2>/dev/null || true; tar -xf /tmp/node.tar.xz -C /usr/local --strip-components=1; }
    else
      echo "缺少 tar/xz，请手动安装 Node.js ≥18 后重试（yum install -y xz）"
      exit 1
    fi
    command -v node >/dev/null 2>&1 || { echo "node 仍未就绪，请手动安装 Node.js ≥18（可 yum install -y xz 后重跑本脚本）"; exit 1; }
  fi
fi
echo "Node 版本: $(node -v) 位置: $(command -v node)"

echo "==> 2/4 拷贝文件到 ${APP_DIR}"
mkdir -p "${APP_DIR}"
for f in server.js public/storage_dashboard.html data/fin_data.js data/h1_data.js src/core/quality.js; do
  if [ -f "${SRC_DIR}/${f}" ]; then
    cp -f "${SRC_DIR}/${f}" "${APP_DIR}/${f}"
    echo "  已拷贝 ${f}"
  else
    echo "  !! 缺少 ${f}，跳过（请确认在项目目录执行）"
  fi
done

echo "==> 3/4 安装 systemd 服务"
NODE_BIN="$(command -v node)"
cat > /etc/systemd/system/dashboard.service <<EOF
[Unit]
Description=A-share Industry Chain Dashboard
After=network.target

[Service]
WorkingDirectory=${APP_DIR}
ExecStart=${NODE_BIN} ${EXPOSE_GC} --max-old-space-size=${HEAP_MB} ${APP_DIR}/server.js ${PORT}
Restart=always
RestartSec=3
Environment=NODE_ENV=production
Environment=HOST=127.0.0.1

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable dashboard >/dev/null 2>&1 || true
systemctl restart dashboard

echo "==> 4/4 自检"
sleep 2
HTTP=$(curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:${PORT}/storage_dashboard.html" || echo "000")
if [ "${HTTP}" = "200" ]; then
  echo "✅ 部署成功！服务运行中："
  systemctl status dashboard --no-pager | head -n 6
  echo ""
  echo "  本服务只监听 127.0.0.1:${PORT}（systemd 里已设 HOST=127.0.0.1）。"
  echo "  ⚠ 不要为 ${PORT} 放行公网：一旦放行，就是明文 HTTP 直达后端，"
  echo "     绕过 nginx 的 HTTPS/证书，登录口令也会明文传输。"
  echo ""
  echo "  公网访问请用 nginx 反代（见 deploy.md「域名 + HTTPS」章节）："
  echo "    cp deploy/nginx-dashboard.conf /etc/nginx/conf.d/dashboard.conf"
  echo "    nginx -t && systemctl reload nginx"
  echo "    并把域名解析到本机，放行安全组的 80 与 443"
  echo ""
  echo "  仅本机自测：curl http://127.0.0.1:${PORT}/storage_dashboard.html"
else
  echo "❌ 启动自检失败（HTTP ${HTTP}），查看日志：journalctl -u dashboard -n 50"
  exit 1
fi
