@echo off
cd /d "%~dp0"
if not exist vodka-original.exe goto nada
tasklist /fi "imagename eq LOQ-Runtime.exe" | find /i "LOQ-Runtime.exe" >nul && goto aberto
tasklist /fi "imagename eq vodka.exe" | find /i "vodka.exe" >nul && goto aberto
copy /y vodka-original.exe vodka.exe >nul || goto falha
del vodka-original.exe
echo Pronto. O motor original voltou.
pause
exit /b 0
:nada
echo O motor original ja esta em uso.
pause
exit /b 0
:aberto
echo Feche o jogo e o LOQ Runtime e tente de novo.
pause
exit /b 1
:falha
echo Nao consegui copiar o motor. Tente de novo.
pause
exit /b 1
