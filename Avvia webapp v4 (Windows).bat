@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Webapp Scanner Pokemon - VERSIONE 4 - UTENTI
set "PY="
where py >nul 2>nul && set "PY=py"
if not defined PY ( where python >nul 2>nul && set "PY=python" )
if not defined PY ( echo Python non trovato. & pause & exit /b 1 )

rem usa gli stessi dati della versione che funziona (se presenti)
if exist "..\webapp-v3\data\cards-it.json" xcopy /Y /Q /E "..\webapp-v3\data\*" "data\" >nul

netsh advfirewall firewall show rule name="Webapp Scanner Pokemon v4 8082" >nul 2>nul
if errorlevel 1 (
  echo Apro la porta 8082 nel firewall di Windows. Premi SI alla richiesta.
  powershell -NoProfile -Command "Start-Process netsh -ArgumentList 'advfirewall firewall add rule name=\"Webapp Scanner Pokemon v4 8082\" dir=in action=allow protocol=TCP localport=8082 profile=any' -Verb RunAs -Wait" >nul 2>nul
)

echo ============================================================
echo   VERSIONE 4 - UTENTI  ^(la versione che funziona non viene toccata: porta 8080^)
echo   Novita': accesso con utenti, admin, modifica ed elimina carte.
echo.
echo   SUL TELEFONO ^(stessa Wi-Fi^):
powershell -NoProfile -Command "Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.IPv4Address } | ForEach-Object { '      http://' + $_.IPv4Address.IPAddress + ':8082      (' + $_.InterfaceAlias + ')' }"
echo.
echo   PC:  http://localhost:8082          Per chiudere: Ctrl+C
echo ============================================================
start "" http://localhost:8082
%PY% -m http.server 8082 --bind 0.0.0.0
pause
