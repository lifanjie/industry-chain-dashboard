#!/bin/bash
# 步骤 2：停 → 确认释放 → 全量备份（复制，不移动）
echo "=== 步骤2 停服务 + 备份 ==="
systemctl stop dashboard.service
sleep 2
echo "服务状态: $(systemctl is-active dashboard.service)"
for i in 1 2 3 4 5 6 7 8; do
  if ss -ltn 2>/dev/null | grep -q ':8008'; then sleep 1; else break; fi
done
echo "8008 监听数: $(ss -ltn 2>/dev/null | grep -c ':8008')  (0=已释放)"
TS=$(date +%Y%m%d-%H%M%S)
DEST="/opt/dashboard-backup-$TS"
cp -a /opt/dashboard "$DEST"
echo "备份目录: $DEST"
echo "备份体积: $(du -sh "$DEST" | cut -f1)"
echo "备份内 data 文件数: $(find "$DEST/data" -type f | wc -l)"
echo "TS=$TS" > /tmp/dsh_deploy_ts
echo "（时间戳已记到 /tmp/dsh_deploy_ts）"
