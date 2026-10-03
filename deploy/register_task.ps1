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

# Two registration routes. Measured on this machine (2026-10-03):
#   * Register-ScheduledTask (CIM)  -> "Unspecified error" (0x80004005) in a NORMAL
#     shell: writing C:\Windows\System32\Tasks needs elevation.
#   * schtasks.exe /Create /XML     -> SUCCESS in the same normal shell, and the XML
#     form can carry RestartOnFailure (== CIM's RestartCount/RestartInterval), which
#     plain `/Create` cannot. That restart-on-failure is the whole point here (the
#     board died 3 times in one day and nothing pulled it back up).
# So: try CIM (richer/self-documenting); if refused, fall back to schtasks /XML and
# SAY WHICH ROUTE WAS USED -- silently pretending we got the same settings would be
# exactly the kind of false record this repo forbids.
$registered = $false
try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings `
    -Description "A-share dashboard: start on logon + auto-restart on exit (wrapper: deploy\run_dashboard.cmd; logs under <data root>\logs\)" `
    -Force | Out-Null
  $registered = $true
  $t = Get-ScheduledTask -TaskName $TaskName
  Write-Host ("[dsh-task] registered via Register-ScheduledTask: {0} (state {1})" -f $t.TaskName, $t.State)
} catch {
  Write-Host ("[dsh-task] Register-ScheduledTask refused ({0}) -> falling back to schtasks.exe /XML" -f $_.Exception.Message)
}

if (-not $registered) {
  # Route 2: schtasks /Create /XML -- the richest form (logon trigger + RestartOnFailure,
  # which the plain command line cannot express).
  #   MEASURED 2026-10-03 on this box: /XML is LAUNCH-BLOCKED -- powershell reports
  #   "Program 'schtasks.exe' failed to run: Access is denied" BEFORE schtasks ever runs.
  #   Kept as a route because on a machine without that policy it is the best option;
  #   when it is blocked we say so and move on (never silently pretend we got it).
  try {
    $boot = ""
    if ($Startup) { $boot = "    <BootTrigger><Enabled>true</Enabled></BootTrigger>`r`n" }
    $xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>A-share dashboard: start on logon + auto-restart on exit (wrapper: deploy\run_dashboard.cmd; logs under &lt;data root&gt;\logs\)</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger><Enabled>true</Enabled></LogonTrigger>
$boot  </Triggers>
  <Principals>
    <Principal id="Author"><LogonType>InteractiveToken</LogonType><RunLevel>LeastPrivilege</RunLevel></Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Enabled>true</Enabled>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>cmd.exe</Command><Arguments>/c "$cmd"</Arguments><WorkingDirectory>$Repo</WorkingDirectory></Exec>
  </Actions>
</Task>
"@
    $xmlPath = Join-Path $env:TEMP ("dsh-task-" + [guid]::NewGuid().ToString("N") + ".xml")
    [IO.File]::WriteAllText($xmlPath, $xml, [Text.Encoding]::Unicode)
    $out = & schtasks.exe /Create /TN $TaskName /XML $xmlPath /F 2>&1
    if ($LASTEXITCODE -ne 0) { throw ("schtasks /Create /XML failed ({0}): {1}" -f $LASTEXITCODE, ($out -join " | ")) }
    Remove-Item $xmlPath -Force -ErrorAction SilentlyContinue
    $registered = $true
    Write-Host ("[dsh-task] registered via schtasks /Create /XML (logon trigger + RestartOnFailure): {0}" -f ($out -join " "))
  } catch {
    Write-Host ("[dsh-task] XML route refused ({0}) -> falling back to a time-based poll" -f $_.Exception.Message)
  }
}

if (-not $registered) {
  # Route 3 -- the one that actually worked here, and needs NO elevation.
  # A logon trigger and /XML are both denied for this (non-admin) account, but a
  # TIME-based trigger is allowed (proven by the sibling dsh-loop task).
  # Why a 5-minute poll is an honest watchdog rather than a downgrade:
  #   * run_dashboard.cmd BLOCKS while the server runs  => the task stays "Running";
  #   * the default MultipleInstancesPolicy is IgnoreNew => a second start is impossible,
  #     so we can never double-bind port 8008;
  #   * when the server dies the action exits => the task returns to Ready and the NEXT
  #     poll (<= 5 min) starts it again.
  # What it costs vs. route 2: start lands within <= 5 min of logon (not instantly) and
  # recovery is <= 5 min (not 1 min). MEASURED 2026-10-03: killed pid 19420 ->
  # schtasks /Run -> new pid in data\server_started.json within ~2 s, http 200.
  # MEASURED 2026-10-03 (this box): from a NESTED powershell (this script runs as
  # `powershell -File …` under the agent/CI shell) launching schtasks with /XML OR going
  # through cmd.exe is refused at PROCESS LAUNCH ("Program 'schtasks.exe' failed to run:
  # Access is denied" / "cmd.exe : Access is denied"), while the same `schtasks /Create
  # /SC MINUTE` line typed in the operator's own shell SUCCEEDS. So this route is wrapped:
  # we try it, and if the host refuses to even start the process we print the exact line
  # for a human to paste -- never a silent "registered" that isn't there.
  $tr = "cmd /c `"$cmd`""
  $out = $null
  try {
    $out = & schtasks.exe /Create /TN $TaskName /TR $tr /SC MINUTE /MO 5 /F 2>&1
    if ($LASTEXITCODE -ne 0) { throw ("schtasks /Create /SC MINUTE failed ({0}): {1}" -f $LASTEXITCODE, ($out -join " | ")) }
    $registered = $true
    Write-Host ("[dsh-task] registered via schtasks /Create /SC MINUTE /MO 5 (watchdog poll; no elevation): {0}" -f ($out -join " "))
  } catch {
    Write-Host ("[dsh-task] time-based route could not run from this host: {0}" -f $_.Exception.Message)
  }
}

$q = & schtasks.exe /Query /TN $TaskName /XML 2>&1
$xmlText = ($q -join "`n")
if (-not $registered) {
  Write-Host "[dsh-task] NOT registered by this script (reasons above). Paste this into your own shell instead:"
  Write-Host ("           schtasks /Create /TN {0} /TR `"cmd /c {1}`" /SC MINUTE /MO 5 /F" -f $TaskName, $cmd)
  Write-Host "           (why MINUTE: a logon trigger and /XML both need rights this account does not have here)"
}
Write-Host ("[dsh-task] action: cmd.exe /c `"{0}`" (cwd {1})" -f $cmd, $Repo)
Write-Host ("[dsh-task] as registered: MultipleInstancesIgnoreNew={0} RestartOnFailure={1} StartWhenAvailable={2}" -f `
  [bool]($xmlText -match "IgnoreNew"), [bool]($xmlText -match "<RestartOnFailure>"), [bool]($xmlText -match "<StartWhenAvailable>true"))
Write-Host "[dsh-task] start it now:      Start-ScheduledTask -TaskName $TaskName"
Write-Host "[dsh-task] inspect last runs: Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo"
if (-not $registered) { exit 1 }   # "not registered" must not look like success to a caller
