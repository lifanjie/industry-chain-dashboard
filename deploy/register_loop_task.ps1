# =============================================================================
# register_loop_task.ps1 -- register the Windows scheduled task for the
# Loop Engineering agent (the board's ops agent):
#   weekdays 17:30 (after the 15:00 close + the chain window the loop waits for),
#   running `deploy/run_loop.cmd` -> `node scripts/loop.js --once --auto-commit
#   --health-session=auto`, stdout/stderr appended to
#   <repo>\data\logs\loop-YYYYMMDD.log.
#
# Why this shape (measured 2026-10-03):
#   * Before this, the loop had NO trigger at all: 63 ledger rounds, every one of
#     them started by a human typing the command. Rule `ledger.stale-trading`
#     exists precisely to report "the loop missed a day it should have run".
#   * The wrapper (not raw node) because the log must carry a date and the exit
#     code must pass through (0 / 1 / 4 -- see run_loop.cmd).
#   * 17:30 = the same `Mon..Fri 17:30` window AGENTS.md and the plan document
#     name: the close chain runs after 15:05, so a loop round started at 17:30
#     sees that day's chain products instead of the previous day's.
#   * NO restart-on-failure on purpose: a round that exits 1 records WHY in the
#     ledger. Re-running it immediately would repeat the same work and hammer
#     upstream sources (R6). A missed window is covered by -StartWhenAvailable.
#   * No password is stored: registering/changing a scheduled task is itself a
#     system-level change and needs an elevated shell (this script does NOT
#     elevate itself).
#
# Usage (read first; this changes this machine's schedule):
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_loop_task.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_loop_task.ps1 -Time 16:10
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_loop_task.ps1 -Unregister
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_loop_task.ps1 -WhatIfOnly
#
# NOTE: ASCII-only on purpose. Windows PowerShell 5.1 reads .ps1 as ANSI unless
# there is a UTF-8 BOM, so non-ASCII here would be mis-decoded (this exact trap
# broke the first version of register_task.ps1). Reasoning lives in docs.
# =============================================================================
param(
  [string]$TaskName = "dsh-loop",
  [string]$Repo = "D:\dsh",
  [string]$Time = "17:30",
  [switch]$Unregister,
  [switch]$WhatIfOnly
)
$ErrorActionPreference = "Stop"

if ($Unregister) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "[dsh-loop] removed scheduled task: $TaskName"
  return
}

$cmd = Join-Path $Repo "deploy\run_loop.cmd"
if (-not (Test-Path $cmd)) { throw "wrapper not found: $cmd" }

# The task does NOT run cmd.exe directly any more (2026-11-06): a console action in an
# interactive session shows a console window every time it fires. The action is now
# `wscript.exe` (GUI subsystem, no console of its own) + deploy\run_hidden.vbs, which
# starts the wrapper with a HIDDEN console, WAITS for it, and passes the wrapper's exit
# code (0 / 1 / 4 -- see run_loop.cmd) through UNCHANGED. The 4 is the one a human must
# read; a launcher that rewrote it would erase the only signal an unattended run gives.
$vbs = Join-Path $Repo "deploy\run_hidden.vbs"
if (-not (Test-Path $vbs)) { throw "hidden launcher not found: $vbs" }
$vbsArg = $vbs
if ($vbs -match ' ') { $vbsArg = '"' + $vbs + '"' }   # quote only when it is really needed
$launchArgs = "//nologo //B $vbsArg loop"

$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument $launchArgs -WorkingDirectory $Repo
$triggers = @(New-ScheduledTaskTrigger -Weekly -DaysOfWeek Monday, Tuesday, Wednesday, Thursday, Friday -At $Time)

# StartWhenAvailable: if the machine was off at 17:30, run as soon as it is back.
# ExecutionTimeLimit 0 = no time limit (a round may run minutes; the loop has its
# own --budget switch and the runner does not pass one).
# MultipleInstances IgnoreNew = never two concurrent rounds (the loop also has a
# lock file, but the scheduler should not create the race in the first place).
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew

if ($WhatIfOnly) {
  Write-Host ("[dsh-loop] would register: {0} at {1} Mon-Fri" -f $TaskName, $Time)
  Write-Host ("[dsh-loop] action: wscript.exe {0} (cwd {1})" -f $launchArgs, $Repo)
  Write-Host ("[dsh-loop] settings: StartWhenAvailable=True ExecutionTimeLimit=0 MultipleInstances=IgnoreNew (NO restart-on-failure)")
  return
}

# Two registration routes. Measured on this machine (2026-10-03):
#   * Register-ScheduledTask (CIM)  -> "Unspecified error" (0x80004005) in a
#     NORMAL shell: writing C:\Windows\System32\Tasks needs elevation.
#   * schtasks.exe /Create          -> SUCCESS in the same normal shell, with
#     plainer settings (no StartWhenAvailable, so a missed 17:30 window is simply
#     skipped that day). Verified: `schtasks /Query` showed Next Run Time = the
#     next Monday 17:30 and Status = Ready.
# So: try the CIM route (best settings); if it is refused, fall back to
# schtasks and SAY WHICH ONE WAS USED -- silently pretending we got the richer
# settings would be the kind of false record the repo forbids.
$registered = $false
try {
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings `
      -Description "A-share dashboard ops agent (Loop Engineering): weekly Mon-Fri at $Time, wrapper deploy\run_loop.cmd, logs under data\logs\; exit code 0/1/4 must be read (see AGENTS.md)." `
      -Force | Out-Null
    $registered = $true
    $t = Get-ScheduledTask -TaskName $TaskName
    Write-Host ("[dsh-loop] registered via Register-ScheduledTask: {0} (state {1})" -f $t.TaskName, $t.State)
    Write-Host ("[dsh-loop] settings: StartWhenAvailable={0} RestartCount={1} MultipleInstances={2}" -f $t.Settings.StartWhenAvailable, $t.Settings.RestartCount, $t.Settings.MultipleInstances)
  } else {
    Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings `
      -Description "A-share dashboard ops agent (Loop Engineering): weekly Mon-Fri at $Time, wrapper deploy\run_loop.cmd, logs under data\logs\; exit code 0/1/4 must be read (see AGENTS.md)." `
      -Force | Out-Null
    $registered = $true
    Write-Host ("[dsh-loop] registered via Register-ScheduledTask: {0}" -f $TaskName)
  }
} catch {
  Write-Host ("[dsh-loop] Register-ScheduledTask refused ({0}) -> falling back to schtasks.exe" -f $_.Exception.Message)
}

if (-not $registered) {
  $tr = "wscript.exe $launchArgs"
  $out = & schtasks.exe /Create /TN $TaskName /SC WEEKLY /D MON,TUE,WED,THU,FRI /ST $Time /TR $tr /F 2>&1
  if ($LASTEXITCODE -ne 0) { throw ("schtasks /Create failed ({0}): {1}" -f $LASTEXITCODE, ($out -join " | ")) }
  Write-Host ("[dsh-loop] registered via schtasks.exe (PLAINER settings: no StartWhenAvailable -- a missed {0} window is skipped that day; existing tasks are left alone otherwise): {1}" -f $Time, $out)
}

Write-Host ("[dsh-loop] action: wscript.exe {0} (cwd {1})" -f $launchArgs, $Repo)
Write-Host ("[dsh-loop] trigger: weekly Mon-Fri at {0}" -f $Time)
# Honesty check: read the action BACK from the task store. "The script ran" is not
# "the task now starts without a console window"; a task left with `cmd.exe` would
# flash a window at 17:30 again and nothing else would say so.
$t = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
$hiddenOk = $true
if ($t) {
  $regCmd = $t.Actions[0].Execute
  $regArg = $t.Actions[0].Arguments
  Write-Host ("[dsh-loop] as registered: Command='{0}' Arguments='{1}'" -f $regCmd, $regArg)
  if ($regCmd -notmatch "wscript" -or $regArg -notmatch "run_hidden") {
    Write-Host "[dsh-loop] WARNING: the registered action is NOT the hidden launcher -- it will show a console window when it fires"
    $hiddenOk = $false
  }
}
Write-Host "[dsh-loop] run it once now:   Start-ScheduledTask -TaskName $TaskName"
Write-Host "[dsh-loop] read the result:   Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo"
Write-Host "[dsh-loop] ledger (the real read): npm run loop:status"
if (-not $hiddenOk) { exit 1 }   # "registered with a console action" must not look like success
