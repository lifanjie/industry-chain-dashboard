@echo off
rem =============================================================================
rem run_loop.cmd -- unattended runner for the Loop Engineering agent (Windows).
rem (The Linux equivalent would be a systemd timer; docs/deploy.md carries the
rem  dry-run unit used for the first rollout.)
rem
rem Why a wrapper (same two reasons as run_dashboard.cmd):
rem   1) the redirect must carry a DATE, otherwise every round piles into one
rem      unbounded file;
rem   2) the exit code MUST pass through unchanged -- that is the ONLY thing an
rem      unattended reader gets. 0 = no failed round / ledger written;
rem      1 = some round failed, or the ledger was not written;
rem      4 = blocked (there are blockers but nothing could be done -> a human
rem      must look). Do NOT read 0 as "the data is fine": re-read the ledger
rem      with `npm run loop:status` for that.
rem
rem `--health-session=auto` lets the loop pick an UNEXPIRED session from
rem `<data root>\sessions.json`. It is an explicit opt-in: the credential file is
rem never read unless this switch (or another credential route) is given. Without
rem it the loop cannot see /api/health, and every health-driven data action
rem (re-running sectors / bars / index / picks / leftside) stays dormant.
rem
rem NOT passed on purpose: --allow-baseline-update, --allow-push, --allow-restart.
rem Opening any gate is a human decision (AGENTS.md red lines); this runner must
rem stay on the default-closed side.
rem
rem 2026-11-06 -- the day stamp no longer spawns PowerShell. MEASURED on this box:
rem `powershell -NoProfile -Command "Get-Date -Format yyyyMMdd"` ~1131 ms, the
rem `node -e` form ~70 ms. Why not plain %DATE%: MEASURED `echo %DATE%` here is a
rem WEEKDAY-FIRST, four-token string => a pure-cmd parse has to guess the locale
rem and a wrong guess silently names the log after the wrong day. The node form is
rem locale-free (yyyy*10000+mm*100+dd) and node is already a hard dependency.
rem
rem NOTE: ASCII-only on purpose. cmd runs under legacy code pages and non-ASCII
rem comments here have broken parsing before (see docs/deploy.md section 3b).
rem =============================================================================
setlocal DisableDelayedExpansion
cd /d "%~dp0.."
chcp 65001 >nul 2>&1
rem 2026-11-10: Asia/Shanghai day stamp, independent of the task process TZ (measured TZ=UTC
rem made the old `new Date()` one-liner name the log after yesterday at 00:58).
for /f %%i in ('node -e "const d=new Date(Date.now()+8*3600000);process.stdout.write(String(d.getUTCFullYear()*10000+(d.getUTCMonth()+1)*100+d.getUTCDate()))"') do set "DAY=%%i"
if not defined DAY set "DAY=nodate"
if not exist "data\logs" mkdir "data\logs"
set "LOG=data\logs\loop-%DAY%.log"
echo [%DATE% %TIME%] ==== start: node scripts\loop.js --once --auto-commit --health-session=auto ==== >> "%LOG%"
node scripts\loop.js --once --auto-commit --health-session=auto >> "%LOG%" 2>&1
set "RC=%errorlevel%"
echo [%DATE% %TIME%] ==== exited with code %RC% (0=ok / 1=failed round or ledger not written / 4=blocked) ==== >> "%LOG%"
exit /b %RC%
