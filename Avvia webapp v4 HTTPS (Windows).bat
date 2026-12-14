@echo off
chcp 65001 >nul
cd /d "%~dp0"
title Webapp TEST HTTPS (fotocamera)
set "PY="
where py >nul 2>nul && set "PY=py"
if not defined PY ( where python >nul 2>nul && set "PY=python" )
if not defined PY ( echo Python non trovato. & pause & exit /b 1 )
if exist "..\webapp-v3\data\cards-it.json" xcopy /Y /Q /E "..\webapp-v3\data\*" "data\" >nul
netsh advfirewall firewall show rule name="Webapp Scanner Pokemon HTTPS 8443" >nul 2>nul
if errorlevel 1 (
  echo Apro la porta 8443 nel firewall di Windows. Premi SI alla richiesta.
  powershell -NoProfile -Command "Start-Process netsh -ArgumentList 'advfirewall firewall add rule name=\"Webapp Scanner Pokemon HTTPS 8443\" dir=in action=allow protocol=TCP localport=8443 profile=any' -Verb RunAs -Wait" >nul 2>nul
)
echo.
echo   Sul telefono: apri l'indirizzo https mostrato qui sotto.
echo   Compare "connessione non privata": premi AVANZATE, poi PROCEDI ^(Safari: Mostra dettagli, poi visita il sito^).
echo   Succede una volta sola. Poi la fotocamera si apre dentro la pagina.
echo.
%PY% https_server.py
pause
