' run_hidden.vbs -- start a deploy wrapper with NO console window.
'
' Usage:  wscript.exe //nologo //B <this file> dashboard|loop
'         (roles map to deploy\run_dashboard.cmd and deploy\run_loop.cmd, resolved
'          relative to THIS file, so the repo can live at any path.)
'
' Why this file exists: Task Scheduler runs the action in the INTERACTIVE session,
' so a console-subsystem action (cmd.exe / node.exe) creates a real console window
' on every start. MEASURED 2026-11-06: `dsh-dashboard` fires every 5 minutes
' (~288x/day) and, with a plain `cmd /c` action, each fire produced one VISIBLE
' console window -- even when the wrapper only probed port 8008 and exited. That is
' the "cmd.exe popups" the operator sees all day.
'
' wscript.exe is a GUI-subsystem host: it has no console of its own, and
' Run(..., 0, True) asks Windows to create the child console HIDDEN while still
' WAITING for it. MEASURED (same action string, task layer): plain cmd action =>
' 1 visible console window; this launcher => 0 visible (the child window exists but
' is not visible). Consequences, all on purpose:
'   * no window;
'   * the wrapper still blocks while the board runs => the task stays "Running" and
'     IgnoreNew keeps refusing a second start (semantics unchanged);
'   * the wrapper's exit code (0 = ok / 1 = failed round or ledger not written /
'     4 = blocked) is passed through UNCHANGED -- that code is the only thing an
'     unattended reader gets, so it must never be swallowed here.
'
' Exit codes raised BY THIS FILE: 9003 = missing/unknown role or wrapper not found,
' 9001 = WScript.Shell / FileSystemObject unavailable, 9002 = Run failed.
' They are deliberately distinct from 0/1/4 so a broken launcher can never look
' like a clean run. `//B` suppresses script-error dialogs (a dialog would be the
' very popup we are removing); every failure path is turned into a code instead.
Option Explicit
On Error Resume Next
Dim fso, sh, base, role, wrapper, cmd, rc
If WScript.Arguments.Count < 1 Then WScript.Quit 9003
role = LCase(WScript.Arguments(0))
If role <> "dashboard" And role <> "loop" And role <> "picks" Then WScript.Quit 9003
Set fso = CreateObject("Scripting.FileSystemObject")
If Err.Number <> 0 Then WScript.Quit 9001
base = fso.GetParentFolderName(WScript.ScriptFullName)
wrapper = base & "\run_" & role & ".cmd"
If Not fso.FileExists(wrapper) Then WScript.Quit 9003
Set sh = CreateObject("WScript.Shell")
If Err.Number <> 0 Then WScript.Quit 9001
cmd = "cmd.exe /c " & Chr(34) & wrapper & Chr(34)
rc = sh.Run(cmd, 0, True)
If Err.Number <> 0 Then WScript.Quit 9002
WScript.Quit rc
