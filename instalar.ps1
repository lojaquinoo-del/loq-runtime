# LOQ Runtime: instala a 2.8.0 normal e coloca o Teste 1 ao lado dela.
function Install-LoqTeste1 {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $d = Join-Path $env:USERPROFILE 'Downloads\LOQ-Runtime-win64'
  if (-not (Test-Path -LiteralPath (Join-Path $d 'LOQ-Runtime.exe'))) {
    Write-Host "Nao achei o LOQ Runtime em $d. Nada foi alterado." -ForegroundColor Red; return
  }
  if (Get-Process -Name 'LOQ-Runtime','LOQ-Runtime-Teste1','vodka' -ErrorAction SilentlyContinue) {
    Write-Host 'Feche o jogo e o LOQ Runtime e rode o comando de novo. Nada foi alterado.' -ForegroundColor Yellow; return
  }
  $t = Join-Path $env:TEMP ('loq-' + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Path $t | Out-Null
  try {
    $b = 'https://raw.githubusercontent.com/lojaquinoo-del/loq-runtime'
    Write-Host '1/3 Baixando...'
    Invoke-WebRequest -UseBasicParsing "$b/atualizacoes/download/v2.8.0/LOQ-Runtime-win64.zip" -OutFile "$t\n.zip"
    Invoke-WebRequest -UseBasicParsing "$b/teste-1-pacote/LOQ-Runtime-Teste1.exe" -OutFile "$t\t.exe"
    Write-Host '2/3 Conferindo os arquivos...'
    if ((Get-FileHash "$t\n.zip" -Algorithm SHA256).Hash -ne '3ad077396129244b101d43962b079a3c1a8d99c29959fa8bbba7b8a874ffd38e') { throw 'O pacote 2.8.0 veio incompleto.' }
    if ((Get-FileHash "$t\t.exe" -Algorithm SHA256).Hash -ne 'cc23f6ad4b58e54743c60baaff135952de6a2621490b6f678e55503120cb8877') { throw 'O Teste 1 veio incompleto.' }
    Expand-Archive -LiteralPath "$t\n.zip" -DestinationPath "$t\novo" -Force
    Write-Host '3/3 Instalando...'
    Copy-Item -LiteralPath "$d\LOQ-Runtime.exe" -Destination "$d\LOQ-Runtime-anterior.bak" -Force
    Copy-Item -Path "$t\novo\*" -Destination $d -Recurse -Force
    Copy-Item -LiteralPath "$t\t.exe" -Destination "$d\LOQ-Runtime-Teste1.exe" -Force
    $s = New-Object -ComObject WScript.Shell
    $desk = [Environment]::GetFolderPath('Desktop')
    foreach ($i in @(@('LOQ Runtime','LOQ-Runtime.exe'), @('LOQ Runtime TESTE 1','LOQ-Runtime-Teste1.exe'))) {
      $l = $s.CreateShortcut((Join-Path $desk ($i[0] + '.lnk')))
      $l.TargetPath = Join-Path $d $i[1]; $l.WorkingDirectory = $d; $l.Save()
    }
    Write-Host 'Pronto. Na area de trabalho: "LOQ Runtime" (2.8.0 normal) e "LOQ Runtime TESTE 1".' -ForegroundColor Green
  } catch {
    Write-Host ('Nao deu certo: ' + $_.Exception.Message) -ForegroundColor Red
  } finally { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue }
}
Install-LoqTeste1
