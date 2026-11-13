@echo off
rem =============================================================================
rem run_picks.cmd -- run the heavy close-chain steps (picks + leftside) OUTSIDE
rem the dashboard service process, with a bigger V8 heap.
rem
rem Why this wrapper (2026-11-10):
rem   * The service used to run `picks` in-process (step 8/16 of its close chain).
rem     MEASURED 2026-11-09 15:19: that run died with exit code 134 and
rem     "FATAL ERROR: Ineffective mark-compacts near heap limit" at ~4.07GB / a
rem     4288MB heap. The event killed the whole dashboard process.
rem   * picks/leftside are now skipped by the service (CHAIN_SKIP=picks,leftside
rem     in run_dashboard.cmd) and run here, in a separate process, with
rem     --max-old-space-size=5120 with PICKS_PANEL_CACHE=0. The process exits when done, so the board's
rem     long-running service stays in the few-hundred-MB range.
rem
rem Why the guard: the task uses StartWhenAvailable, so a missed 15:20 window
rem   fires at the next boot. `close_chain --refetch` bypasses the steps' own
rem   "before 15:05" guard, so a 09:00 catch-up would use yesterday's bars.
rem   deploy\picks_guard.js refuses anything outside a real trading day,
rem   15:05-23:30. Guard exit 1 is a normal SKIP (this wrapper exits 0 then).
rem
rem Exit code: the picks command's code is passed through unchanged
rem   (0 = chain ok / 1 = a step failed / 2 = bad CLI args).
rem
rem ASCII-only on purpose: cmd runs under a legacy code page and non-ASCII
rem comment bytes have broken parsing here before (same rule as run_dashboard).
rem =============================================================================
setlocal DisableDelayedExpansion
cd /d "%~dp0.."
chcp 65001 >nul 2>&1
rem 2026-11-10: Asia/Shanghai day stamp, independent of the task process TZ (measured TZ=UTC
rem made the old `new Date()` one-liner name the log after yesterday at 00:58).
for /f %%i in ('node -e "const d=new Date(Date.now()+8*3600000);process.stdout.write(String(d.getUTCFullYear()*10000+(d.getUTCMonth()+1)*100+d.getUTCDate()))"') do set "DAY=%%i"
if not defined DAY set "DAY=nodate"
if not exist "data\logs" mkdir "data\logs"
set "LOG=data\logs\picks-%DAY%.log"
echo [%DATE% %TIME%] ==== picks-guard ==== >> "%LOG%"
node deploy\picks_guard.js >> "%LOG%" 2>&1
rem 2026-11-10: keep the SKIP echo free of round brackets. Inside an if-block an unescaped
rem closing bracket ends the block early and cmd aborts with 255 BEFORE evaluating the
rem condition -- measured: the 15:20 task printed the guard RUN line and died with 255,
rem so the heavy chain never started. Guarded by test/_picks_guard_cases.js.
if errorlevel 1 (
  echo [%DATE% %TIME%] ==== SKIP: picks-guard refused -- see the line above; nothing was run ==== >> "%LOG%"
  exit /b 0
)
rem 2026-11-14: same 8GB memory profile as the Linux unit (cache 0 + GC_AT 0.45 + 5120 heap).
set "PICKS_PANEL_CACHE=0"
set "PICKS_MEMPEAK=1"
set "PICKS_GC_AT=0.45"
echo [%DATE% %TIME%] ==== start: node --expose-gc --max-old-space-size=5120 src/server/close_chain.js --only=picks,leftside --refetch ==== >> "%LOG%"
node --expose-gc --max-old-space-size=5120 src/server/close_chain.js --only=picks,leftside --refetch >> "%LOG%" 2>&1
set "RC=%errorlevel%"
echo [%DATE% %TIME%] ==== exited with code %RC% ==== >> "%LOG%"
exit /b %RC%
