Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

Dim launcherDir, projectRoot, cmd
launcherDir = fso.GetParentFolderName(WScript.ScriptFullName)
projectRoot = fso.GetParentFolderName(launcherDir)

' Inicia o launcher Node.js de forma 100% invisível (0 = sem janela de console)
WshShell.CurrentDirectory = projectRoot
cmd = "node.exe """ & launcherDir & "\launcher.mjs"""
WshShell.Run cmd, 0, False
