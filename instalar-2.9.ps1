# LOQ Runtime: instala a 2.9.0 de teste e guarda a versao atual para poder voltar.
function Install-Loq29 {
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
  $t = Join-Path $env:TEMP ('loq-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $t | Out-Null
  try {
    Write-Host '1/4 Baixando...'
    Invoke-WebRequest -UseBasicParsing 'https://raw.githubusercontent.com/lojaquinoo-del/loq-runtime/teste-1-pacote/LOQ-Runtime-2.9.0-teste.zip' -OutFile "$t\n.zip"
    Write-Host '2/4 Conferindo...'
    if ((Get-FileHash -LiteralPath "$t\n.zip" -Algorithm SHA256).Hash -ne '6c4a5cfb70c0c0717e9770b38f489e66975bbfa98713c4fd763cf4ed53e3f012') { throw 'O pacote veio incompleto. Rode de novo.' }
    Expand-Archive -LiteralPath "$t\n.zip" -DestinationPath "$t\novo" -Force
    if ((Get-FileHash -LiteralPath "$d\vodka.exe" -Algorithm SHA256).Hash -ne '128a9c734c891687d2d8825545bfe61614909cfe6b0814f6c0293a33cd464f27') {
      Write-Host '3/4 Guardando a versao atual...'
      if (Test-Path -LiteralPath $v) { Remove-Item -LiteralPath $v -Recurse -Force }
      New-Item -ItemType Directory -Path $v | Out-Null
      foreach ($n in 'LOQ-Runtime.exe','vodka.exe','shader-replace') { Copy-Item -LiteralPath (Join-Path $d $n) -Destination $v -Recurse -Force }
    }
    Write-Host '4/4 Instalando...'
    Remove-Item -LiteralPath "$d\shader-replace" -Recurse -Force
    Copy-Item -Path "$t\novo\*" -Destination $d -Recurse -Force
    # O programa do Teste 1 era da 2.8.0 e nao combina com o motor novo.
    $desk = [Environment]::GetFolderPath('Desktop')
    foreach ($p in "$d\LOQ-Runtime-Teste1.exe", "$desk\LOQ Runtime TESTE 1.lnk") { if (Test-Path -LiteralPath $p) { Remove-Item -LiteralPath $p -Force } }
    Write-Host 'Pronto: LOQ Runtime 2.9.0 instalado. Abra pelo atalho "LOQ Runtime".' -ForegroundColor Green
  } catch {
    Write-Host ('Nao deu certo: ' + $_.Exception.Message) -ForegroundColor Red
  } finally { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue }
}
Install-Loq29
