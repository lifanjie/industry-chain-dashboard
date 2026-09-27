param(
  [Parameter(Mandatory=$true)][string]$Zip,
  [int]$Port = 8098,
  [int]$Wait = 8,
  [string]$TestPass = ""
)
# NOTE: ASCII-only on purpose. Windows PowerShell 5.1 reads BOM-less .ps1 as ANSI(GBK),
# so non-ASCII text in this file corrupts the parser. Keep this file ASCII.
$ErrorActionPreference = 'Continue'
$t = Join-Path $env:TEMP ("dshfresh_" + (Get-Random))
New-Item -ItemType Directory -Path $t | Out-Null
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory($Zip, $t)

# Simulate a FRESH deployment: runtime state files must be absent.
foreach ($f in @('positions.json','positions.json.bak','users.json','memo.json','market_latest.json')) {
  $p = Join-Path $t $f
  if (Test-Path $p) { Remove-Item $p -Force }
}
Write-Output ("dir: " + $t)
Write-Output ("positions.json exists BEFORE: " + (Test-Path (Join-Path $t 'positions.json')))

$srv = Start-Process -FilePath "node" -ArgumentList "server.js", "$Port" -WorkingDirectory $t -PassThru -RedirectStandardOutput "$t\_srv.log" -RedirectStandardError "$t\_srv.err" -WindowStyle Hidden
Start-Sleep -Seconds $Wait
Write-Output ("server pid: " + $srv.Id)

Push-Location $t
if ($TestPass -ne "") { $env:TEST_PASS = $TestPass; Write-Output ("TEST_PASS set to '" + $TestPass + "'") }
else { Remove-Item Env:TEST_PASS -ErrorAction SilentlyContinue }
$out = & node test/test_dashboard.js --deploy $Port 2>&1
$code = $LASTEXITCODE
Remove-Item Env:TEST_PASS -ErrorAction SilentlyContinue
Pop-Location

Stop-Process -Id $srv.Id -Force -ErrorAction SilentlyContinue
Start-Sleep -Seconds 1

Write-Output "=== selfcheck tail ==="
$out | Select-Object -Last 6
Write-Output ("EXIT=" + $code)
$outFile = Join-Path $env:TEMP ("dshfresh_out_" + $Port + ".txt")
$out | Set-Content -Path $outFile -Encoding utf8
Write-Output ("full output -> " + $outFile)
Write-Output "=== lines about login / positions / 401 ==="
$out | Select-String -Pattern 'login|positions|401|403|500' | Select-Object -First 14 | ForEach-Object { Write-Output ("  " + $_.Line.Trim()) }
Write-Output "=== ENOENT hits ==="
$hits = $out | Select-String -Pattern 'ENOENT'
if ($hits) { $hits | Select-Object -First 2 | ForEach-Object { Write-Output ("  " + $_.Line.Trim()) } } else { Write-Output "  (none)" }
Write-Output "=== server stderr (last 6) ==="
Get-Content "$t\_srv.err" -ErrorAction SilentlyContinue | Select-Object -Last 6 | ForEach-Object { Write-Output ("  " + $_) }
Write-Output "=== leftover fake position? ==="
Write-Output ("  positions.json exists AFTER: " + (Test-Path (Join-Path $t 'positions.json')))
Remove-Item $t -Recurse -Force -ErrorAction SilentlyContinue
