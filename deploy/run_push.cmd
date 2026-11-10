@echo off
rem =============================================================================
rem run_push.cmd -- wrapper that pushes the local news feed to PRODUCTION.
rem (Design + judgement criteria: docs/ news-push-system note, see docs/roadmap.md)
rem
rem Why a wrapper (same reasoning as run_dashboard.cmd):
rem   1) the payload is fixed and reviewable in one place (`scripts\push_news.js`);
rem   2) the redirect cannot carry a date for a bare `node` action, so every run
rem      would pile into one unbounded file -- here it is one log per day;
rem   3) the credential is NOT in this file: push_news.js reads
rem      archive\dev-out\dev-json\_push_cred.json (or DSH_PUSH_CRED). Task command
rem      lines are stored in plain text, so a password here would leak.
rem
rem Exit code is passed through unchanged (`exit /b %errorlevel%`):
rem   push_news.js returns 0 = pushed / nothing to push, 1 = failed, 2 = bad flags.
rem
rem Kept ASCII-only on purpose: cmd parses this file under a legacy code page, and
rem non-ASCII comment bytes have broken parsing here before (see run_dashboard.cmd).
rem =============================================================================
setlocal DisableDelayedExpansion
cd /d "%~dp0.."
chcp 65001 >nul 2>&1
rem 2026-11-10: Asia/Shanghai day stamp, independent of the task process TZ. This was the
rem last wrapper still spawning PowerShell (~1.1s) and trusting the process-local clock --
rem measured on this box: at 00:58 local the scheduled-task environment named the log after
rem YESTERDAY. Same epoch+8h form as run_dashboard/run_picks/run_loop.
for /f %%i in ('node -e "const d=new Date(Date.now()+8*3600000);process.stdout.write(String(d.getUTCFullYear()*10000+(d.getUTCMonth()+1)*100+d.getUTCDate()))"') do set "DAY=%%i"
if not exist "data\logs" mkdir "data\logs"
set "LOG=data\logs\news_push-%DAY%.log"
echo [%DATE% %TIME%] ==== start: node scripts\push_news.js ==== >> "%LOG%"
node scripts\push_news.js >> "%LOG%" 2>&1
set "RC=%errorlevel%"
echo [%DATE% %TIME%] ==== push_news.js exited with code %RC% ==== >> "%LOG%"
exit /b %RC%
