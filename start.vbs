Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

Dim projectRoot
projectRoot = fso.GetParentFolderName(WScript.ScriptFullName)

' Delega para o novo launcher oculto (mantém compatibilidade com atalhos antigos)
WshShell.Run "wscript.exe """ & projectRoot & "\launcher\start.vbs""", 0, False
