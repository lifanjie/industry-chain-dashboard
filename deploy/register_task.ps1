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
#   * The task action is `wscript.exe ... deploy\run_hidden.vbs dashboard`, NOT
#     `cmd.exe /c <wrapper>` (changed 2026-11-06). Reason: a console action in an
#     interactive session shows a console window on EVERY start, and this task
#     polls every 5 minutes. See run_hidden.vbs for the measurement.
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
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_task.ps1 -LogonStart       # no admin needed
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_task.ps1 -RemoveLogonStart
#   powershell -NoProfile -ExecutionPolicy Bypass -File deploy\register_task.ps1 -Unregister
#
# Two ways to get "the board is up right after I log in":
#   A) ELEVATED task with a logon trigger (run this script as administrator) -- richest:
#      AtLogOn + RestartOnFailure(1 min) + StartWhenAvailable + no time limit.
#   B) NO-ADMIN logon item: `-LogonStart` drops a tiny .cmd in the user's Startup
#      folder that just runs `schtasks /Run /TN <task>`. Measured 2026-10-03: a
#      logon-trigger task needs elevation on this box, the Startup folder does not.
#      The TASK remains the single owner of the process (its IgnoreNew policy still
#      prevents a double start); the item only decides WHEN. Once (A) succeeds you no
#      longer need (B): remove it with -RemoveLogonStart.
# =============================================================================
param(
  [string]$TaskName = "dsh-dashboard",
  [string]$Repo = "D:\dsh",
  [switch]$Startup,
  [switch]$LogonStart,
  [switch]$RemoveLogonStart,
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

# The task does NOT run cmd.exe directly any more (2026-11-06). A console action in an
# interactive session creates a VISIBLE console window on every start, and this task
# polls every 5 minutes (~288x/day): MEASURED, each poll flashed a cmd window for ~2.7 s
# even when the wrapper only probed port 8008 and exited. That is the "cmd.exe popups"
# the operator kept seeing. The action is now `wscript.exe` (GUI subsystem => no console
# of its own) + deploy\run_hidden.vbs, which starts the wrapper with a HIDDEN console,
# WAITS for it (so the task still stays Running and IgnoreNew still refuses a second
# start) and passes the wrapper's exit code through UNCHANGED.
# MEASURED at the task layer (same trigger, temp probe tasks): plain cmd action => 1
# visible console window; wscript launcher => 0 visible. Exit-code passthrough checked
# with `cmd /c exit 7` => task/process exit 7.
$vbs = Join-Path $Repo "deploy\run_hidden.vbs"
if (-not (Test-Path $vbs)) { throw "hidden launcher not found: $vbs" }
# Quote only when the path really contains a space: schtasks /TR re-parses its arguments
# and nested double quotes are the classic way to end up with a task that never starts.
$vbsArg = $vbs
if ($vbs -match ' ') { $vbsArg = '"' + $vbs + '"' }
$launchArgs = "//nologo //B $vbsArg dashboard"

# ---------- optional: the no-admin "start it at logon" item (route B) ----------
# It writes exactly one file and does exactly one thing. It is NOT a second owner of
# the server: it asks the task to start (so IgnoreNew still guards against a double
# start). Windows runs Startup-folder items right after the user logs on, which is the
# same moment a logon-trigger task would fire.
$logonItem = Join-Path ([Environment]::GetFolderPath("Startup")) ($TaskName + "-logon.cmd")
if ($RemoveLogonStart) {
  if (Test-Path $logonItem) { Remove-Item $logonItem -Force; Write-Host ("[dsh-task] removed logon item: " + $logonItem) }
  else { Write-Host ("[dsh-task] no logon item at " + $logonItem) }
  Write-Host "[dsh-task] (the scheduled task itself is untouched)"
  return
}
if ($LogonStart) {
  # MEASURED 2026-10-03: inside a .cmd, `schtasks /Run /TN <task>` failed with
  # "ERROR: The stub received bad data." (twice, deterministically) while the scheduler
  # API call `Start-ScheduledTask` from the same .cmd chain returned 0 and brought the
  # board up. So the item uses the API, not schtasks. It costs one powershell process at
  # logon (hidden window), which is cheaper than a board that does not start.
  $body = "@echo off`r`nrem Start the dashboard at logon. This only ASKS the scheduled task to`r`nrem start, so the task stays the single owner of the process (its IgnoreNew`r`nrem policy still prevents a double start).`r`nrem Measured 2026-10-03: schtasks /Run inside a .cmd dies with 'The stub`r`nrem received bad data.' -- the scheduler API below works.`r`npowershell -NoProfile -WindowStyle Hidden -Command `"Start-ScheduledTask -TaskName " + $TaskName + "`"`r`n"
  [IO.File]::WriteAllText($logonItem, $body, [Text.Encoding]::ASCII)
  Write-Host ("[dsh-task] logon item installed: " + $logonItem)
  Write-Host ("[dsh-task]   it runs: Start-ScheduledTask -TaskName " + $TaskName + "  (hidden; the task still owns the process)")
  Write-Host "[dsh-task]   remove it with: -RemoveLogonStart"
  return
}

$action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument $launchArgs -WorkingDirectory $Repo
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
# A task that is currently RUNNING cannot be replaced cleanly (it holds the instance),
# and re-registering would also leave the old server process orphaned. End it first --
# we start it again right after registering, so the board is never left down.
#
# DEFECT FIXED 2026-10-19: on a machine where this task has NEVER been registered,
# `schtasks /Query` writes to stderr; with $ErrorActionPreference="Stop" (set at the
# top of this file) PowerShell turns that into a terminating error and the script
# died BEFORE registering -- i.e. the very first registration could never succeed.
# "The system cannot find the file specified" means "not running", not "abort".
$isRunning = $false
$savedEap = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
  $qRunning = (& schtasks.exe /Query /TN $TaskName /FO LIST 2>$null) -join "`n"
  if ($LASTEXITCODE -eq 0) { $isRunning = $qRunning -match "Running" }
} catch {
  $isRunning = $false
} finally {
  $ErrorActionPreference = $savedEap
}
if ($isRunning) {
  Write-Host "[dsh-task] task is currently running -> ending it before re-registering"
  & schtasks.exe /End /TN $TaskName | Out-Null
  Start-Sleep -Seconds 2
}

$registered = $false
$route = ""
try {
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings `
    -Description "A-share dashboard: start on logon + auto-restart on exit (wrapper: deploy\run_dashboard.cmd, started via deploy\run_hidden.vbs so no console window appears; logs under <data root>\logs\)" `
    -Force | Out-Null
  $registered = $true
  $route = "task-scheduler-api"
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
    <Description>A-share dashboard: start on logon + auto-restart on exit (wrapper: deploy\run_dashboard.cmd, started via deploy\run_hidden.vbs so no console window appears; logs under &lt;data root&gt;\logs\)</Description>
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
    <Exec><Command>wscript.exe</Command><Arguments>$launchArgs</Arguments><WorkingDirectory>$Repo</WorkingDirectory></Exec>
  </Actions>
</Task>
"@
    $xmlPath = Join-Path $env:TEMP ("dsh-task-" + [guid]::NewGuid().ToString("N") + ".xml")
    [IO.File]::WriteAllText($xmlPath, $xml, [Text.Encoding]::Unicode)
    $out = & schtasks.exe /Create /TN $TaskName /XML $xmlPath /F 2>&1
    if ($LASTEXITCODE -ne 0) { throw ("schtasks /Create /XML failed ({0}): {1}" -f $LASTEXITCODE, ($out -join " | ")) }
    Remove-Item $xmlPath -Force -ErrorAction SilentlyContinue
    $registered = $true
    $route = "schtasks-xml"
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
  $tr = "wscript.exe $launchArgs"
  $out = $null
  try {
    $out = & schtasks.exe /Create /TN $TaskName /TR $tr /SC MINUTE /MO 5 /F 2>&1
    if ($LASTEXITCODE -ne 0) { throw ("schtasks /Create /SC MINUTE failed ({0}): {1}" -f $LASTEXITCODE, ($out -join " | ")) }
    $registered = $true
    $route = "schtasks-minute"
    Write-Host ("[dsh-task] registered via schtasks /Create /SC MINUTE /MO 5 (watchdog poll; no elevation): {0}" -f ($out -join " "))
  } catch {
    Write-Host ("[dsh-task] time-based route could not run from this host: {0}" -f $_.Exception.Message)
  }
}

# DEFECT FIXED 2026-10-19: the poll route uses `schtasks /Create`, which CANNOT express
# the watchdog settings and therefore leaves the Task Scheduler DEFAULTS in place.
# MEASURED on this box: ExecutionTimeLimit=PT72H (the scheduler stops the wrapper -- and
# with it the server -- every 3 days) and StartWhenAvailable=False. Set-ScheduledTask IS
# allowed for a task this user owns (only creating a LOGON-trigger task needs elevation
# here), so patch the settings after registering. A failure must not look like success:
# the task would still poll every 5 minutes, but it would kill the board every 3 days --
# so this sets a flag that makes the script exit 1.
$settingsOk = $true
if ($registered -and $route -eq "schtasks-minute") {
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
    Write-Host "[dsh-task] settings patched: ExecutionTimeLimit=PT0S StartWhenAvailable=True MultipleInstances=IgnoreNew"
  } catch {
    Write-Host ("[dsh-task] WARNING: settings NOT patched ({0}) -- the task keeps ExecutionTimeLimit=PT72H (it WILL stop the board every 3 days)" -f $_.Exception.Message)
  }
}

# Same trap as the running-check above: on a machine where nothing got registered,
# `schtasks /Query /XML` writes to stderr; with $ErrorActionPreference="Stop" this
# would abort before printing the "paste this into your own shell" guidance.
$q = $null
$savedEap2 = $ErrorActionPreference
$ErrorActionPreference = "Continue"
try {
  $q = & schtasks.exe /Query /TN $TaskName /XML 2>&1
} catch {
  $q = $null
} finally {
  $ErrorActionPreference = $savedEap2
}
$xmlText = ($q -join "`n")
if (-not $registered) {
  Write-Host "[dsh-task] NOT registered by this script (reasons above). Paste this into your own shell instead:"
  Write-Host ("           schtasks /Create /TN {0} /TR `"wscript.exe {1}`" /SC MINUTE /MO 5 /F" -f $TaskName, $launchArgs)
  Write-Host "           (why MINUTE: a logon trigger and /XML both need rights this account does not have here)"
}
Write-Host ("[dsh-task] action: wscript.exe {0} (cwd {1})" -f $launchArgs, $Repo)
# Honesty check: read the action BACK from the task store and say whether the hidden
# launcher is really what got registered. A task that still runs `cmd.exe` would bring
# the popups back, and "the script ran" must not be reported as "the popups are gone".
$regCmd = [regex]::Match($xmlText, "<Command>([^<]*)</Command>").Groups[1].Value
$regArg = [regex]::Match($xmlText, "<Arguments>([^<]*)</Arguments>").Groups[1].Value
Write-Host ("[dsh-task] as registered: Command='{0}' Arguments='{1}'" -f $regCmd, $regArg)
if ($registered -and ($regCmd -notmatch "wscript" -or $regArg -notmatch "run_hidden")) {
  Write-Host "[dsh-task] WARNING: the registered action is NOT the hidden launcher -- console windows will come back"
  $hiddenOk = $false
} else { $hiddenOk = $true }
Write-Host ("[dsh-task] as registered: MultipleInstancesIgnoreNew={0} RestartOnFailure={1} StartWhenAvailable={2}" -f `
  [bool]($xmlText -match "IgnoreNew"), [bool]($xmlText -match "<RestartOnFailure>"), [bool]($xmlText -match "<StartWhenAvailable>true"))
if ($registered) {
  if ($xmlText -match "<LogonTrigger>") {
    Write-Host "[dsh-task] THIS task has a LOGON trigger -> the board starts by itself when you log on."
    Write-Host "[dsh-task] if you installed the no-admin item earlier, you can drop it now: -RemoveLogonStart"
  } else {
    Write-Host "[dsh-task] this task has NO logon trigger (time-based only) -> after a logon the board is up within <= 5 min."
    Write-Host "[dsh-task] want it up the INSTANT you log on, without elevation?  run: -LogonStart"
    Write-Host "[dsh-task] want the richest task (logon trigger + restart-on-failure)? re-run this script as ADMINISTRATOR."
  }
}
if ($registered) {
  # A logon trigger does NOT fire for the session you are already in, so without this
  # the board would stay down until the next logon/reboot. Start it once, now.
  Write-Host "[dsh-task] starting it once now (a logon trigger will not fire until your next logon)"
  & schtasks.exe /Run /TN $TaskName | Out-Null
}
Write-Host "[dsh-task] inspect last runs: Get-ScheduledTask -TaskName $TaskName | Get-ScheduledTaskInfo"
if (-not $registered -or -not $settingsOk -or -not $hiddenOk) { exit 1 }   # "not registered" / "registered but will be killed after 3 days" / "registered with a console action" must not look like success to a caller
