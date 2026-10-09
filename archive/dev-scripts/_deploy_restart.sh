#!/bin/bash
# 重启并确认加载了更新的 presets.js
echo "=== restart + verify presets ==="
systemctl restart dashboard.service
sleep 8
echo "is-active: $(systemctl is-active dashboard.service)"
echo "NRestarts: $(systemctl show dashboard.service -p NRestarts --value)"
echo "MainPID:   $(systemctl show dashboard.service -p MainPID --value)"
echo "root_8008: $(curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:8008/)"
echo "login:     $(curl -s -o /dev/null -w '%{http_code}' https://lifanjie.cn/login)"
echo "presets.js 生产: monitor=$(grep -c 'monitor: {' /opt/dashboard/data/presets.js) sha=$(sha256sum /opt/dashboard/data/presets.js | cut -c1-12)"
echo "presets 经站点可取: $(curl -s -o /dev/null -w '%{http_code}' https://lifanjie.cn/presets.js)"
echo "站点取到的 presets 含 monitor: $(curl -s https://lifanjie.cn/presets.js | grep -c 'monitor')"
echo "--- 启动日志 ---"
journalctl -u dashboard --no-pager -n 8 | tail -8
