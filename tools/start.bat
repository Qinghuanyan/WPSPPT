@echo off
rem start.bat - launch the teleprompter (portable build if present, else dev electron)
cd /d "%~dp0.."
if exist "dist\win-unpacked\WPS提词器.exe" (
  start "" "dist\win-unpacked\WPS提词器.exe"
) else (
  start "" "node_modules\electron\dist\electron.exe" "."
)
