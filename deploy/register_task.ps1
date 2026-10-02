# =============================================================================
# register_task.ps1 -- register the Windows scheduled task for the dashboard:
#   1) start on logon; 2) auto-restart when the process exits (restart-on-failure);
#   3) stdout/stderr appended to <data root>\logs\dashboard-YYYYMMDD.log
#
# Why this shape (measured on this machine, 2026-10-02):
#   * There is NO systemd here (`deploy/dashboard.service` is for Linux), and no
#     scheduled task either => nothing restarts the dashboard. It died 3 times in
#     one day; each time the board went silently offline.
#   * Letting the task run node directly would also restart it, but the redirect
#     cannot carry a date, so all runs pile into one file. The wrapper
#     `deploy/run_dashboard.cmd` pins the flags (including `--host=127.0.0.1`,
#     same as the systemd unit) AND dates the log.
#   * No password is stored: the trigger is AtLogOn, which needs no credentials.
#     Tradeoff: after a reboot the board starts only once a user logs in. For a
#     true "boot without logon" start, add -Startup and let the OS/your account
#     policy supply credentials for AtStartup.
#   * NOTE: this file is intentionally ASCII-only. Windows PowerShell 5.1 reads
#     .ps1 as ANSI unless there is a UTF-8 BOM, so non-ASCII text here would be
#     mis-decoded and could break parsing. The reasoning lives in the (UTF-8,
#     no BOM) docs and repo roadmap instead.
#
# Usage (registering/changing a scheduled task is a system-level change; read first):
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_task.ps1
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_task.ps1 -Startup
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_task.ps1 -Unregister
# =============================================================================
param(
  [string]$TaskName = "dsh-dashboard",
  [string]$Repo = "D:\dsh",
  [switch]$Startup,
  [switch]$Unregister
)
$ErrorActionPreference = "Stop"

if ($Unregister) {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
  Write-Host "[dsh-task] removed scheduled task: $TaskName"
  return
}

$cmd = Join-Path $Repo "deploy\run_dashboard.cmd"
if (-not (Test-Path $cmd)) { throw "wrapper not found: $cmd" }

$action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$cmd`"" -WorkingDirectory $Repo
$triggers = @(New-ScheduledTaskTrigger -AtLogOn)
if ($Startup) { $triggers += New-ScheduledTaskTrigger -AtStartup }

$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
  -StartWhenAvailable -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) `
  -ExecutionTimeLimit (New-TimeSpan -Seconds 0) -MultipleInstances IgnoreNew

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings `
  -Description "A-share dashboard: start on logon + auto-restart on exit (wrapper: deploy\run_dashboard.cmd; logs under <data root>\logs\)" `
  -Force | Out-Null

$t = Get-ScheduledTask -TaskName $TaskName
Write-Host ("[dsh-task] registered: {0} (state {1})" -f $t.TaskName, $t.State)
Write-Host ("[dsh-task] action: cmd.exe /c `"{0}`" (cwd {1})" -f $cmd, $Repo)
Write-Host ("[dsh-task] settings: RestartCount={0} RestartInterval={1}" -f $t.Settings.RestartCount, $t.Settings.RestartInterval)
Write-Host "[dsh-task] start it now:      Start-ScheduledTask -TaskName $TaskName"
Write-Host "[dsh-task] inspect last runs: Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo"
