@echo off
chcp 65001 >nul
title Скачать видео
if not exist "%~dp0install.ps1" goto packed
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install.ps1" %*
goto end
:packed
echo Сначала распакуйте архив целиком, потом запустите install.cmd из распакованной папки.
:end
echo.
pause
