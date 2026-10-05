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
echo [%DATE% %TIME%] ==== start: node --expose-gc --max-old-space-size=4096 server.js 8008 --host=127.0.0.1 ==== >> "%LOG%"
node --expose-gc --max-old-space-size=4096 server.js 8008 --host=127.0.0.1 >> "%LOG%" 2>&1
echo [%DATE% %TIME%] ==== exited with code %errorlevel% ==== >> "%LOG%"
exit /b %errorlevel%
