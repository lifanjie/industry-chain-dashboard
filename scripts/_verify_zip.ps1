$ErrorActionPreference = "Stop"
$zip = "D:\dsh\dist\dashboard-deploy.zip"
$tmp = "D:\dsh\_zipcheck2"
if (Test-Path $tmp) { Remove-Item -Recurse -Force $tmp }
New-Item -ItemType Directory -Path $tmp | Out-Null
Expand-Archive -Path $zip -DestinationPath $tmp -Force

$files = Get-ChildItem $tmp -Recurse -File
$sum = 0
foreach ($f in $files) { $sum += $f.Length }
Write-Output ("解压到 " + $tmp)
Write-Output ("包内文件数: " + $files.Count + "  解压后 " + [math]::Round($sum/1MB,2) + " MB")

Write-Output ""
Write-Output "--- 本次改动过的文件是否都在包里 ---"
$must = @("server.js","src/server/snapshot_core.js","src/core/picks_core.js","src/core/night_core.js","public/js/picks_view.js","src/server/ai_api.js",
          "presets.js","us_data.js","deploy/setup.sh","deploy/dashboard.service","tools/pack_deploy.js","test/test_dashboard.js",
          "test/test_picks.js","docs/deploy.md","docs/ai_api.md","sectors_data.js","src/fetch/fetch_sectors.js","src/server/close_chain.js",
          "src/shared/fresh_require.js","src/core/cyq_core.js","src/server/snapshot.js","src/core/leftside_core.js")
foreach ($f in $must) {
  if (Test-Path (Join-Path $tmp $f)) { Write-Output ("  OK   " + $f) } else { Write-Output ("  MISS " + $f) }
}

Write-Output ""
Write-Output "--- 是否误带开发期/隐私文件 ---"
$never = @("market_latest.json","market_prev.json","users.json","sessions.json","positions.json","memo.json",
           "alerts_log.json","ai_news.json","news_pending.json","AGENTS.md","roadmap.md","dashboard-deploy.zip")
foreach ($f in $never) {
  if (Test-Path (Join-Path $tmp $f)) { Write-Output ("  BAD  " + $f) } else { Write-Output ("  ok   " + $f) }
}
$leak = $files | Where-Object { $_.Name -like "_*" }
if ($leak) { Write-Output ("  BAD  开发期脚本进了包: " + ($leak | ForEach-Object { $_.Name }) -join ", ") }
else { Write-Output "  ok   无 _* 开发期脚本" }

Write-Output ""
Write-Output "--- 关键内容抽查 ---"
$sc = Get-Content (Join-Path $tmp "src/server/snapshot_core.js") -Raw
Write-Output ("  snapshot_core 有交易归属日: " + ($sc -match "dateSrc"))
$sv = Get-Content (Join-Path $tmp "server.js") -Raw
Write-Output ("  server.js 有堆自检: " + ($sv -match "getHeapStatistics"))
$su = Get-Content (Join-Path $tmp "deploy/setup.sh") -Raw
Write-Output ("  setup.sh 有堆参数: " + ($su -match "max-old-space-size"))
$pc = Get-Content (Join-Path $tmp "src/core/picks_core.js") -Raw
Write-Output ("  picks_core 有 breadthAt: " + ($pc -match "function breadthAt"))
$au = Get-Content (Join-Path $tmp "us_data.js") -Raw
Write-Output ("  us_data 有 usKEYS: " + ($au -match "usKEYS"))
$pr = Get-Content (Join-Path $tmp "presets.js") -Raw
Write-Output ("  presets 有 vna 链: " + ($pr -match "vna:"))
$ds = Get-Content (Join-Path $tmp "deploy/dashboard.service") -Raw
Write-Output ("  dashboard.service 有堆参数: " + ($ds -match "max-old-space-size"))
