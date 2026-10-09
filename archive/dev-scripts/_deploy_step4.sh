#!/bin/bash
# 步骤 4：重启既有服务 + 读运行态
echo "=== 步骤4 重启 ==="
systemctl restart dashboard.service
sleep 8
echo "is-active: $(systemctl is-active dashboard.service)"
echo "MainPID: $(systemctl show dashboard.service -p MainPID --value)"
echo "NRestarts（重启后应为 0）: $(systemctl show dashboard.service -p NRestarts --value)"
echo "--- 运行态 argv（与 drop-in 是否一致） ---"
PID=$(systemctl show dashboard.service -p MainPID --value)
if [ -n "$PID" ] && [ "$PID" != "0" ]; then tr '\0' ' ' < /proc/$PID/cmdline; echo; fi
echo "--- systemctl cat 里的堆上限与 CHAIN_SKIP ---"
systemctl cat dashboard.service | grep -E 'max-old-space-size|CHAIN_SKIP|ExecStart=' | head -6
echo "--- 8008 监听 ---"
ss -ltn 2>/dev/null | grep ':8008' | head -2
