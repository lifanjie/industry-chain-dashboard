param([string]$Zip = "D:\dsh\dist\dashboard-deploy.zip")
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression.FileSystem
$z = [System.IO.Compression.ZipFile]::OpenRead($Zip)
$e = $z.Entries | Where-Object { $_.FullName -eq ".pack_info.txt" }
if (-not $e) { Write-Output "包里没有 .pack_info.txt"; $z.Dispose(); exit 1 }
$sr = New-Object System.IO.StreamReader($e.Open())
Write-Output ("===== " + $Zip + " 内的 .pack_info.txt (" + $e.Length + " 字节) =====")
Write-Output $sr.ReadToEnd()
$sr.Close()
Write-Output ("===== 条目数: " + $z.Entries.Count)
$has = @{}
foreach ($x in $z.Entries) { $has[$x.FullName] = $true }
foreach ($f in @("close_chain.js","daily_bars_long.js","cyq_bars_long.js","index_bars.js","server.js","tools/pack_deploy.js")) {
  Write-Output ("  " + $(if ($has.ContainsKey($f)) { "OK  " } else { "缺失" }) + " " + $f)
}
$z.Dispose()
