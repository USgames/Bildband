@echo off
chcp 65001 >nul
title Bildband laeuft - Fenster schliessen beendet Bildband
cd /d "%~dp0"
python -E -P bildband.py --browser
rem Bei einem Fehler offen bleiben, damit man die Meldung lesen kann; sonst schliesst sich das Fenster.
if errorlevel 1 pause
