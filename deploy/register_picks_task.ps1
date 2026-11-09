# =============================================================================
# register_picks_task.ps1 -- register the Windows scheduled task that runs the
# heavy close-chain steps (picks + leftside) OUTSIDE the dashboard service.
#
#   weekdays 15:20  ->  deploy\run_picks.cmd
#                       -> guard (real trading day, 15:05-23:30)
#                       -> node --expose-gc --max-old-space-size=8192
#                            src/server/close_chain.js --only=picks,leftside --refetch
#   logs: <repo>\data\logs\picks-YYYYMMDD.log
#
# Why 15:20: the dashboard's close chain starts after the 15:05 snapshot and
# writes bars/index/history first; 15:20 leaves room for that. The dsh-loop task
# was moved to 16:30 so it observes a finished picks run.
#
# Why a separate task (measured 2026-11-09 15:19):
#   Running picks inside the service hit a V8 heap OOM (exit 134) at ~4.07GB /
#   4288MB and killed the whole board. This task is the same 8192-heap command
#   that has enough room, in its own process.
#
# Why no restart-on-failure: a round that fails writes WHY to its log and the
# loop/ledger sees stale products. Re-running a multi-GB job immediately only
# piles on memory pressure. StartWhenAvailable is kept, and the guard refuses a
# next-morning catch-up that would use stale bars.
#
# NOTE: ASCII-only on purpose. Windows PowerShell 5.1 reads .ps1 as ANSI unless
# there is a UTF-8 BOM, so non-ASCII here would be mis-decoded and could break
# parsing (this exact trap broke the first version of register_task.ps1).
#
# Usage (read first; this changes this machine's schedule):
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_picks_task.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_picks_task.ps1 -Time 15:30
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_picks_task.ps1 -WhatIfOnly
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_picks_task.ps1 -Unregister
# =============================================================================
param(
  [string]$TaskName = "dsh-picks",
  [string]$Repo = "D:\dsh",
  [string]$Time = "15:20",
  [switch]$Unregister,
  [switch]$WhatIfOnly
)
$ErrorActionPreference = "Stop"

if ($Unregister) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "[dsh-picks-task] removed scheduled task: $TaskName"
  return
}

$cmd = Join-Path $Repo "deploy\run_picks.cmd"
if (-not (Test-Path $cmd)) { throw "wrapper not found: $cmd" }
$vbs = Join-Path $Repo "deploy\run_hidden.vbs"
if (-not (Test-Path $vbs)) { throw "hidden launcher not found: $vbs" }
$vbsArg = $vbs
if ($vbs -match ' ') { $vbsArg = '"' + $vbs + '"' }
$launchArgs = "//nologo //B $vbsArg picks"

$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument $launchArgs -WorkingDirectory $Repo
$triggers = @(New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At $Time)
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew

if ($WhatIfOnly) {
  Write-Host ("[dsh-picks-task] would register: {0} at {1} Mon-Fri" -f $TaskName, $Time)
  Write-Host ("[dsh-picks-task] action: wscript.exe {0} (cwd {1})" -f $launchArgs, $Repo)
  Write-Host "[dsh-picks-task] settings: StartWhenAvailable=True ExecutionTimeLimit=0 MultipleInstances=IgnoreNew (NO restart-on-failure)"
  return
}

# Two registration routes, same as the other wrappers: try the richer CIM API
# first; if this account cannot write the task store, fall back to schtasks.
$registered = $false
$route = ""
try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings `
    -Description "A-share dashboard heavy chain steps: picks+leftside, weekdays $Time, wrapper deploy\run_picks.cmd (8192 heap, guard 15:05-23:30), logs under data\logs\." `
    -Force | Out-Null
  $registered = $true
  $route = "task-scheduler-api"
  $t = Get-ScheduledTask -TaskName $TaskName
  Write-Host ("[dsh-picks-task] registered via Register-ScheduledTask: {0} (state {1})" -f $t.TaskName, $t.State)
} catch {
  Write-Host ("[dsh-picks-task] Register-ScheduledTask refused ({0}) -> falling back to schtasks.exe" -f $_.Exception.Message)
}

if (-not $registered) {
  $tr = "wscript.exe $launchArgs"
  $out = & schtasks.exe /Create /TN $TaskName /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST $Time /TR $tr /F 2>&1
  if ($LASTEXITCODE -ne 0) { throw ("schtasks /Create failed ({0}): {1}" -f $LASTEXITCODE, ($out -join " | ")) }
  $registered = $true
  $route = "schtasks-weekly"
  Write-Host ("[dsh-picks-task] registered via schtasks.exe: {0}" -f ($out -join " "))
}

# schtasks cannot express the settings above; patch them afterwards and say so.
$settingsOk = $true
if ($registered -and $route -eq "schtasks-weekly") {
  $settingsOk = $false
  try {
    $cur = Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop
    $set = $cur.Settings
    $set.ExecutionTimeLimit = "PT0S"
    $set.StartWhenAvailable = $true
    $set.DisallowStartIfOnBatteries = $false
    $set.StopIfGoingOnBatteries = $false
    $set.MultipleInstances = "IgnoreNew"
    Set-ScheduledTask -TaskName $TaskName -Settings $set -ErrorAction Stop | Out-Null
    $settingsOk = $true
    Write-Host "[dsh-picks-task] settings patched: ExecutionTimeLimit=PT0S StartWhenAvailable=True MultipleInstances=IgnoreNew"
  } catch {
    Write-Host ("[dsh-picks-task] WARNING: settings NOT patched ({0}) -- the task keeps default limits" -f $_.Exception.Message)
  }
}

# Honesty check: read the action back from the task store. A task left running
# cmd.exe would flash a console window every weekday; "the script ran" is not
# "the hidden launcher is registered".
$t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
$hiddenOk = $true
if ($t) {
  $regCmd = $t.Actions[0].Execute
  $regArg = $t.Actions[0].Arguments
  Write-Host ("[dsh-picks-task] as registered: Command='{0}' Arguments='{1}'" -f $regCmd, $regArg)
  if ($regCmd -notmatch "wscript" -or $regArg -notmatch "run_hidden") {
    Write-Host "[dsh-picks-task] WARNING: the registered action is NOT the hidden launcher -- it will show a console window when it fires"
    $hiddenOk = $false
  }
  Write-Host ("[dsh-picks-task] trigger: weekly Mon-Fri at {0}" -f $Time)
  Write-Host ("[dsh-picks-task] settings: StartWhenAvailable={0} MultipleInstances={1}" -f $t.Settings.StartWhenAvailable, $t.Settings.MultipleInstances)
}
Write-Host "[dsh-picks-task] inspect last runs: Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo"
Write-Host "[dsh-picks-task] log: data\logs\picks-YYYYMMDD.log"
if (-not $registered -or -not $settingsOk -or -not $hiddenOk) { exit 1 }
