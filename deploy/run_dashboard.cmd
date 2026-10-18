@echo off
rem =============================================================================
rem run_dashboard.cmd -- launch wrapper for the dashboard service on Windows.
rem (The Linux equivalent is deploy/dashboard.service.)
rem
rem Why a wrapper: Task Scheduler only watches the process it started. Running
rem node directly would still be restartable, but the redirect cannot carry a
rem date, so every run would pile into one unbounded file. This wrapper does both:
rem   1) starts the board with the right heap flags and bound to LOOPBACK ONLY
rem      (`--host=127.0.0.1`, same policy as the systemd unit);
rem   2) appends stdout/stderr to <data root>\logs\dashboard-YYYYMMDD.log (one file per day).
rem   3) probes 127.0.0.1:8008 first: a second invocation (a manual run, or the
rem      logon item racing a previous start) must NOT start another server -- it
rem      would die with EADDRINUSE and log a fake failure. If 8008 answers, exit 0.
rem
rem NOTE: exit code is passed through unchanged (`exit /b %errorlevel%`) because
rem Task Scheduler restart-on-failure keys off it; swallowing it would silently
rem disable auto-restart. Kept ASCII-only on purpose (cmd runs under legacy code
rem pages; non-ASCII comments here have broken parsing before). Reasoning lives in
rem docs/deploy.md and the repo roadmap.
rem =============================================================================
setlocal DisableDelayedExpansion
cd /d "%~dp0.."
chcp 65001 >nul 2>&1
for /f %%i in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd"') do set "DAY=%%i"
if not exist "data\logs" mkdir "data\logs"
set "LOG=data\logs\dashboard-%DAY%.log"
rem NEWS_AGENT_HOUR=9 (user decision 2026-10-05): the nightly news-analysis queue runs at 09:00
rem   instead of the 22:00 default, so the previous evening's queue is analysed BEFORE the open;
rem   src/server/news_push_day.js then pushes the result to production at 11:35 / 15:10.
rem   Trade-off + judgement commands: docs/roadmap.md. To go back: delete this line (or NEWS_AGENT_OFF=1).
set "NEWS_AGENT_HOUR=9"
rem ---- already listening? (DEFECT FIXED 2026-10-19) ---------------------------
rem The scheduler starts this wrapper every 5 minutes. While the server runs the
rem wrapper BLOCKS and the task stays Running, so IgnoreNew refuses the extra
rem start BEFORE this action runs (LastTaskResult 0x800710E0 = "the operator or
rem administrator has refused the request"). That refusal is HEALTHY: the log
rem has no second start line and the server keeps running.
rem The probe below is for the OTHER invocations: a manual run_dashboard.cmd, or
rem the logon item racing a previous start. Without it that second copy starts
rem node, dies with EADDRINUSE and exits 1 -- a fake failure in the log.
powershell -NoProfile -Command "try { $c = New-Object System.Net.Sockets.TcpClient; $c.Connect('127.0.0.1', 8008); $c.Close(); exit 0 } catch { exit 1 }" >nul 2>&1
if not errorlevel 1 (
  rem NOTE 2026-10-19 (measured): appending to %LOG% here FAILS with a sharing
  rem violation, because the running server's own redirect holds that file.
  rem So the skip is reported on the CONSOLE only; the persistent evidence is
  rem "no new start line in the log" + the wrapper exiting 0.
  echo [%DATE% %TIME%] ==== port 8008 already responding -- board already up, skip start ====
  exit /b 0
)
echo [%DATE% %TIME%] ==== start: node --expose-gc --max-old-space-size=4096 server.js 8008 --host=127.0.0.1 ==== >> "%LOG%"
node --expose-gc --max-old-space-size=4096 server.js 8008 --host=127.0.0.1 >> "%LOG%" 2>&1
echo [%DATE% %TIME%] ==== exited with code %errorlevel% ==== >> "%LOG%"
exit /b %errorlevel%
