@echo off
chcp 65001 >nul
set "PATH=C:\Program Files\nodejs;%PATH%"
title Testy modeli w Camundzie
cd /d "%~dp0"
echo Testuje siedem modeli w lokalnej Camundzie (19 scenariuszy). Jira nie jest uzywana.
echo.
node test_camunda.mjs ..\modele
echo.
pause
