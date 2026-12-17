# LOQ Runtime: instala do zero ou atualiza. Mantem ajustes, saves e cache.
function Install-Loq {
  $ErrorActionPreference = 'Stop'
  $ProgressPreference = 'SilentlyContinue'
  [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
  $u = 'https://raw.githubusercontent.com/lojaquinoo-del/loq-runtime/atualizacoes'
  $t = Join-Path ([IO.Path]::GetTempPath()) ('loq-' + [guid]::NewGuid().ToString('N'))
  try {
    if (Get-Process -Name 'vodka', 'larp' -ErrorAction SilentlyContinue) {
      Write-Host 'O jogo esta aberto. Salve, feche o jogo e rode o comando de novo. Nada foi alterado.' -ForegroundColor Yellow; return
    }
    $d = Join-Path (Join-Path $HOME 'Downloads') 'LOQ-Runtime-win64'
    $p = @(Get-Process -Name 'LOQ-Runtime' -ErrorAction SilentlyContinue)
    if ($p.Count -gt 0) {
      if ($p[0].Path) { $d = Split-Path -Parent $p[0].Path }
      Write-Host 'Fechando o LOQ Runtime...'
      $p | Stop-Process -Force
      Start-Sleep -Seconds 2
    }
    New-Item -ItemType Directory -Path $t | Out-Null
    $r = Invoke-RestMethod -UseBasicParsing "$u/latest.json"
    $v = $r.tag_name
    if ($v -notmatch '^v\d+\.\d+\.\d+$') { throw 'Nao consegui ler a versao mais nova.' }
    Write-Host "1/4 Baixando a $v..."
    $z = Join-Path $t 'n.zip'
    $s = Join-Path $t 's.txt'
    Invoke-WebRequest -UseBasicParsing "$u/download/$v/LOQ-Runtime-win64.zip" -OutFile $z
    Invoke-WebRequest -UseBasicParsing "$u/download/$v/SHA256SUMS.txt" -OutFile $s
    Write-Host '2/4 Conferindo...'
    $soma = ((Get-Content -LiteralPath $s -Raw).Trim() -split '\s+')[0]
    if ((Get-FileHash -LiteralPath $z -Algorithm SHA256).Hash -ne $soma) { throw 'O download veio incompleto. Rode de novo.' }
    $n = Join-Path $t 'novo'
    Expand-Archive -LiteralPath $z -DestinationPath $n -Force
    Write-Host "3/4 Instalando em $d..."
    New-Item -ItemType Directory -Path $d -Force | Out-Null
    $exe = Join-Path $d 'LOQ-Runtime.exe'
    $old = $exe + '.old'
    if (Test-Path -LiteralPath $old) { Remove-Item -LiteralPath $old -Force }
    $sh = Join-Path $d 'shader-replace'
    if (Test-Path -LiteralPath $sh) { Remove-Item -LiteralPath $sh -Recurse -Force }
    Get-ChildItem -LiteralPath $n -Force | Copy-Item -Destination $d -Recurse -Force
    foreach ($f in 'LOQ-Runtime.exe', 'vodka.exe') {
      if ((Get-FileHash -LiteralPath (Join-Path $d $f)).Hash -ne (Get-FileHash -LiteralPath (Join-Path $n $f)).Hash) { throw "$f nao foi copiado." }
    }
    Write-Host '4/4 Abrindo...'
    try {
      $a = Join-Path ([Environment]::GetFolderPath('Desktop')) 'LOQ Runtime.lnk'
      if (-not (Test-Path -LiteralPath $a)) {
        $l = (New-Object -ComObject WScript.Shell).CreateShortcut($a)
        $l.TargetPath = $exe; $l.WorkingDirectory = $d; $l.Save()
      }
    } catch { Write-Host 'Nao criei o atalho na area de trabalho, mas o resto esta certo.' }
    try { Start-Process -FilePath $exe -WorkingDirectory $d } catch { Write-Host "Abra por aqui: $exe" }
    Write-Host "Pronto: LOQ Runtime $v instalado." -ForegroundColor Green
  } catch {
    Write-Host ('Nao deu certo: ' + $_.Exception.Message) -ForegroundColor Red
    Write-Host 'Tire um print desta tela.' -ForegroundColor Red
  } finally { Remove-Item -LiteralPath $t -Recurse -Force -ErrorAction SilentlyContinue }
}
Install-Loq
