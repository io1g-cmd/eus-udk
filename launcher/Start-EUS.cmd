@echo off
setlocal
title EUS Launcher
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [EUS] Node.js not found. Installing Node.js LTS via winget...
  where winget >nul 2>&1
  if errorlevel 1 (
    echo [EUS] Please install Node.js LTS from https://nodejs.org/ and re-run Start-EUS.cmd
    pause
    exit /b 1
  )
  winget install -e --id OpenJS.NodeJS.LTS --accept-package-agreements --accept-source-agreements
  set "PATH=%ProgramFiles%\nodejs;%LOCALAPPDATA%\Programs\nodejs;%PATH%"
)

node "%~dp0eus-launcher.mjs" %*
if errorlevel 1 pause
