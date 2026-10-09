#!/bin/bash
# 步骤 6：包名规范 + 旧包留证
echo "=== step6 收尾 ==="
TODAY=$(date +%Y%m%d)
if [ -f /opt/dashboard-deploy.zip ]; then
  mv -n /opt/dashboard-deploy.zip "/opt/dashboard-deploy.zip.old-$TODAY" 2>/dev/null
  echo "旧包已改名: /opt/dashboard-deploy.zip.old-$TODAY"
fi
cp -f /opt/dashboard-deploy-new.zip /opt/dashboard-deploy.zip && rm -f /opt/dashboard-deploy-new.zip
echo "规范名已更新: $(ls -l /opt/dashboard-deploy.zip | awk '{print $5"B"}')"
echo "当前驻留包清单:"
ls -l /opt/dashboard-deploy*.zip* 2>/dev/null | awk '{print "  "$NF" ("$5"B)"}'
