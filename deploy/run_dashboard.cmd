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
rem
rem 2026-11-06 -- the two PowerShell one-liners that used to live here are gone.
rem They were the whole cost of a poll. MEASURED on this box (5 runs each):
rem   `powershell -NoProfile -Command "Get-Date -Format yyyyMMdd"`   ~1131 ms
rem   the TcpClient probe as a PowerShell one-liner                    ~ 900 ms
rem   the wrapper end to end, board already up ("skip")               ~2767 ms
rem and this runs every 5 minutes (~288x/day) whether or not the board is up.
rem Both are now single `node -e` calls (~70 ms each; node is already a hard
rem dependency of this wrapper). MEASURED after the change: ~108 ms end to end
rem (5 runs: 109 / 106 / 110 / 107 / 109 ms, board already up) = 25x cheaper.
rem Why NOT plain %DATE%: MEASURED `echo %DATE%` on this box is a WEEKDAY-prefixed
rem four-token string (`<weekday> yyyy/MM/dd`), so a pure-cmd parse would have to
rem guess the locale -- and a wrong guess silently names the log after the wrong
rem day. The node form is locale-free and arithmetic (yyyy*10000+mm*100+dd).
rem ORDER matters: the probe runs BEFORE the day stamp, so the common case
rem (board already up -> skip) spawns exactly ONE child process instead of two.
rem =============================================================================
setlocal DisableDelayedExpansion
cd /d "%~dp0.."
chcp 65001 >nul 2>&1
rem ---- already listening? (node probe, ~70 ms; was a PowerShell one-liner ~900 ms)
node -e "const n=require('net'),s=n.connect(8008,'127.0.0.1');s.setTimeout(1200);s.on('connect',()=>{s.destroy();process.exit(0)});s.on('error',()=>process.exit(1));s.on('timeout',()=>{s.destroy();process.exit(1)})"
if not errorlevel 1 (
  rem NOTE 2026-10-19 (measured): appending to %LOG% here FAILS with a sharing
  rem violation, because the running server's own redirect holds that file.
  rem So the skip is reported on the CONSOLE only; the persistent evidence is
  rem "no new start line in the log" + the wrapper exiting 0.
  echo [%DATE% %TIME%] ==== port 8008 already responding -- board already up, skip start ====
  exit /b 0
)
rem ---- day stamp for the log name (node, locale-free; was PowerShell) ---------
rem `for /f` + a JS one-liner with no quote characters at all: the only nesting is
rem cmd's own double quotes, so nothing depends on the code page or the locale.
rem 2026-11-10: the day stamp MUST be Asia/Shanghai, not the process TZ. MEASURED: the
rem scheduled task ran at 00:58 local but the old `new Date()` one-liner returned 20261109
rem (the task environment exposes TZ=UTC) => the whole day's log went to yesterday's file.
rem Use epoch + 8h and the UTC getters (China has no DST), so the name does not depend on TZ.
for /f %%i in ('node -e "const d=new Date(Date.now()+8*3600000);process.stdout.write(String(d.getUTCFullYear()*10000+(d.getUTCMonth()+1)*100+d.getUTCDate()))"') do set "DAY=%%i"
if not defined DAY set "DAY=nodate"
if not exist "data\logs" mkdir "data\logs"
set "LOG=data\logs\dashboard-%DAY%.log"
rem NEWS_AGENT_HOUR=9 (user decision 2026-10-05): the nightly news-analysis queue runs at 09:00
rem   instead of the 22:00 default, so the previous evening's queue is analysed BEFORE the open;
rem   src/server/news_push_day.js then pushes the result to production at 11:35 / 15:10.
rem   Trade-off + judgement commands: docs/roadmap.md. To go back: delete this line (or NEWS_AGENT_OFF=1).
set "NEWS_AGENT_HOUR=9"
rem 2026-11-10: picks/leftside are NOT run inside the service any more. Running them here is
rem what produced the 2026-11-09 15:19 V8 heap OOM (exit 134 at 4.07GB / 4288MB limit).
rem They are now a separate scheduled task (dsh-picks, weekdays 15:20, 8192 heap):
rem   deploy\run_picks.cmd  ->  close_chain.js --only=picks,leftside --refetch
rem 2026-11-14 (P2, measured): fetch concurrency for the daily chain steps.
rem   bars_fetch: conc 5 -> 8 = 83.2s -> 52.2s, output byte-identical (byte_diff --mask-time).
rem   cyq_fetch : conc 5 -> 8 = 158.9s -> 125.2s, output identical except the elapsedMs metric.
rem   (defaults stay 5 when these vars are absent; see src/shared/fetch_conc.js)
rem 2026-11-14 (P4): only append today's bar instead of refetching 2220 x 640 everyday.
rem   Any doubt (no day bar / row date mismatch / ex-dividend in pool / calendar drift) falls back to a full
rem   refetch -- see src/fetch/bars_append.js. Delete this line to restore the old always-full behaviour.
set "BARS_APPEND=1"
set "BARS_CONC=8"
set "CYQ_CONC=8"
set "CHAIN_SKIP=picks,leftside"
echo [%DATE% %TIME%] ==== start: node --expose-gc --max-old-space-size=4096 server.js 8008 --host=127.0.0.1 ==== >> "%LOG%"
node --expose-gc --max-old-space-size=4096 server.js 8008 --host=127.0.0.1 >> "%LOG%" 2>&1
echo [%DATE% %TIME%] ==== exited with code %errorlevel% ==== >> "%LOG%"
exit /b %errorlevel%
