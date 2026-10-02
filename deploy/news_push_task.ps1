# =============================================================================
# news_push_task.ps1 -- register the "push local news to production" job.
#   Wrapper: deploy\run_push.cmd  (runs `node scripts\push_news.js`, one log per
#   day under <data root>\logs\news_push-YYYYMMDD.log)
#
# Why a scheduled task: the push is a LOCAL-side job (analysis runs here, the
# production board only receives it). Without a trigger, the only thing that
# pushes is "someone remembers to run one command after the nightly analysis".
#
# Two rules:
#   1) DRY RUN by default: without -Register nothing is created or changed.
#   2) The password never enters the task definition. The task runs the wrapper,
#      which runs push_news.js, which reads the credential from
#      archive\dev-out\dev-json\_push_cred.json (or DSH_PUSH_CRED). Task command
#      lines are stored in plain text on the system.
#
# Registering a scheduled task is a system-level change; read and dry-run first.
# NOTE: this file is intentionally ASCII-only. Windows PowerShell 5.1 reads .ps1
# as ANSI unless there is a UTF-8 BOM, so non-ASCII text here would be mis-decoded
# and could break parsing. The reasoning lives in the (UTF-8) repo docs.
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\news_push_task.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\news_push_task.ps1 -Register
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\news_push_task.ps1 -Register -Time 23:45
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\news_push_task.ps1 -Unregister
# =============================================================================
param(
  [string]$TaskName = "dsh-news-push",
  [string]$Time = "23:30",
  [string]$Repo = "D:\dsh",
  [switch]$Register,
  [switch]$Unregister
)
$ErrorActionPreference = "Stop"

if ($Unregister) {
  if (-not $Register) {
    Write-Host "[push-task] would remove scheduled task: $TaskName"
    Write-Host "[push-task] dry run: add -Register to really remove it"
    return
  }
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "[push-task] removed scheduled task: $TaskName"
  return
}

$cmd = Join-Path $Repo "deploy\run_push.cmd"
if (-not (Test-Path $cmd)) { throw "wrapper not found: $cmd" }
$cred = Join-Path $Repo "archive\dev-out\dev-json\_push_cred.json"
$logDir = Join-Path $Repo "data\logs"

$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$cmd`"" -WorkingDirectory $Repo
$trigger = New-ScheduledTaskTrigger -Daily -At $Time
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30) -MultipleInstances IgnoreNew

Write-Host "[push-task] repo     : $Repo"
Write-Host "[push-task] task     : $TaskName   (daily at $Time)"
Write-Host "[push-task] action   : cmd.exe /c `"$cmd`"   (cwd $Repo)"
Write-Host "[push-task] logs     : $logDir\news_push-YYYYMMDD.log   (exit code kept: 0 ok / 1 failed / 2 bad flags)"
if (Test-Path $cred) { Write-Host "[push-task] cred     : found $cred  (password stays out of the task)" }
else { Write-Host "[push-task] cred     : NOT FOUND -> $cred  (every run would fail; create it first)" }
Write-Host ""
Write-Host "[push-task] verify the wrapper ONCE before handing it to the scheduler:"
Write-Host ("  cmd /c `"" + $cmd + "`"")
Write-Host ""

if (-not $Register) {
  Write-Host "[push-task] dry run finished: nothing was created (add -Register to create it)"
  return
}

if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Force -Path $logDir | Out-Null }
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings `
  -Description "A-share dashboard: push local news to production (wrapper: deploy\run_push.cmd; logs under <data root>\logs\)" `
  -Force | Out-Null
$t = Get-ScheduledTask -TaskName $TaskName
Write-Host ("[push-task] registered: {0} (state {1})" -f $t.TaskName, $t.State)
Write-Host "[push-task] run it now:      Start-ScheduledTask -TaskName $TaskName"
Write-Host "[push-task] inspect last run: Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo"
