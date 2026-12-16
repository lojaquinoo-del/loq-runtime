@echo off
cd /d "%~dp0"
if not exist LOQ-Runtime.exe goto pasta
if not exist vodka-piloto.exe goto pasta
tasklist /fi "imagename eq LOQ-Runtime.exe" | find /i "LOQ-Runtime.exe" >nul && goto aberto
tasklist /fi "imagename eq vodka.exe" | find /i "vodka.exe" >nul && goto aberto
if not exist vodka-original.exe copy /y vodka.exe vodka-original.exe >nul || goto falha
copy /y vodka-piloto.exe vodka.exe >nul || goto falha
set LARP_AUTOPILOT=1
start "" LOQ-Runtime.exe
exit /b 0
:pasta
echo Coloque estes arquivos dentro da pasta do LOQ Runtime, junto do LOQ-Runtime.exe.
pause
exit /b 1
:aberto
echo Feche o jogo e o LOQ Runtime e tente de novo.
pause
exit /b 1
:falha
echo Nao consegui copiar o motor. Confira o espaco no disco e tente de novo.
pause
exit /b 1
