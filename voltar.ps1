# LOQ Runtime: volta para a versao guardada antes da 2.9.0.
function Restore-Loq {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $d = Join-Path $env:USERPROFILE 'Downloads\LOQ-Runtime-win64'
  $v = Join-Path $d '_versao-anterior'
  if (-not (Test-Path -LiteralPath (Join-Path $d 'LOQ-Runtime.exe'))) {
    Write-Host "Nao achei o LOQ Runtime em $d. Nada foi alterado." -ForegroundColor Red; return
  }
  if (Get-Process -Name 'LOQ-Runtime','LOQ-Runtime-Teste1','vodka' -ErrorAction SilentlyContinue) {
    Write-Host 'Feche o jogo e o LOQ Runtime e rode o comando de novo. Nada foi alterado.' -ForegroundColor Yellow; return
  }
  foreach ($n in 'LOQ-Runtime.exe','vodka.exe','shader-replace') {
    if (-not (Test-Path -LiteralPath (Join-Path $v $n))) { Write-Host 'Nao ha versao guardada. Nada foi alterado.' -ForegroundColor Red; return }
  }
  try {
    Remove-Item -LiteralPath "$d\shader-replace" -Recurse -Force
    Copy-Item -Path "$v\*" -Destination $d -Recurse -Force
    Write-Host 'Pronto: voltou para a versao anterior.' -ForegroundColor Green
  } catch { Write-Host ('Nao deu certo: ' + $_.Exception.Message) -ForegroundColor Red }
}
Restore-Loq
